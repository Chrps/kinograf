/** The TMDB proxy.
 *
 *  The browser calls this; this calls TMDB with the key from `supabase secrets`.
 *  The key never reaches the bundle, which is the whole reason the function
 *  exists. Everything else here exists because the function's own URL is public
 *  and unauthenticated: the key does not leak through it, but our quota does,
 *  and sustained abuse gets the key flagged exactly as if we had scraped TMDB
 *  ourselves. See docs/tmdb-proxy-hardening.md.
 *
 *  Request path, in order — each step is cheaper than the one after it:
 *
 *    kill switch -> CORS -> route allowlist -> rate limit -> cache -> TMDB
 *
 *  Deploy with `--no-verify-jwt`: signed-out use is a feature, so the anonymous
 *  path cannot be closed. It gets the tighter bucket instead.
 *
 *  NOTE: the pure logic lives in ./lib.ts and is unit tested. This file is the
 *  I/O around it and needs the Supabase CLI to exercise.
 */

// @ts-nocheck -- Deno runtime; the app's tsc only type-checks ./lib.ts.
import { createClient } from "npm:@supabase/supabase-js@2";
import {
  MAX_CACHE_AGE_DAYS,
  bucketKey,
  clientIp,
  corsHeaders,
  parseRoute,
  resolveOrigin,
  trimDetail,
  trimSearch,
  upstreamUrl,
  type CachedDetail,
} from "./lib.ts";

const TMDB_TOKEN = Deno.env.get("TMDB_READ_TOKEN") ?? "";
const ALLOWED_ORIGINS = (Deno.env.get("ALLOWED_ORIGINS") ?? "")
  .split(",")
  .map((o) => o.trim())
  .filter(Boolean);

/** Lets abuse be stopped without a redeploy. */
const DISABLED = Deno.env.get("TMDB_PROXY_DISABLED") === "1";

/** TMDB uses the user-agent to identify traffic and to find someone to contact
 *  before they reach for a block, so the URL has to resolve. There is no
 *  GITHUB_REPOSITORY here as there is in the sync job, so the repository is
 *  named directly; APP_REPO_URL overrides it for a fork.
 *
 *    supabase secrets set APP_REPO_URL=https://github.com/<you>/<repo>
 */
const CONTACT_URL = Deno.env.get("APP_REPO_URL") ?? "https://github.com/Chrps/kinograf";
const USER_AGENT = `kinograf/1.0 (+${CONTACT_URL})`;

/** Well above what real UI use needs, far below anything that would worry TMDB.
 *  Anonymous callers get the tighter of the two. */
const RATE = { authenticated: { perMinute: 60, burst: 20 }, anonymous: { perMinute: 30, burst: 10 } };

/** Detail barely changes; search is a query, not an entity. */
const BROWSER_TTL = { detail: 86_400, search: 300 };

// Injected by Supabase at runtime, never stored in this repo. service_role is
// required because the cache tables deliberately have no write policy — a
// shared cache the client can write is one a single user can poison for all.
const admin = createClient(
  Deno.env.get("SUPABASE_URL") ?? "",
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "",
  { auth: { persistSession: false } },
);

function json(body: unknown, status: number, headers: Record<string, string>): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", ...headers },
  });
}

/** Upstream error bodies can echo request details, so they are never passed
 *  through. Callers get our status and our wording. */
function fail(status: number, message: string, headers: Record<string, string>): Response {
  return json({ error: message }, status, headers);
}

async function callTmdb(url: string): Promise<{ ok: true; body: unknown } | { ok: false; status: number }> {
  const response = await fetch(url, {
    headers: {
      Authorization: `Bearer ${TMDB_TOKEN}`,
      accept: "application/json",
      "user-agent": USER_AGENT,
    },
  });

  if (!response.ok) {
    // Read and discard: leaving the body unconsumed leaks the connection.
    await response.body?.cancel();
    return { ok: false, status: response.status };
  }
  return { ok: true, body: await response.json() };
}

async function readCache(tmdbId: number): Promise<CachedDetail | null> {
  // service_role bypasses RLS, so the six-month window that the read policy
  // applies for the browser has to be applied explicitly here. Forgetting this
  // is how the proxy would end up serving data we are no longer allowed to hold.
  const cutoff = new Date(Date.now() - MAX_CACHE_AGE_DAYS * 86_400_000).toISOString();
  const { data, error } = await admin
    .from("tmdb_cache")
    .select("payload, last_accessed_at")
    .eq("tmdb_id", tmdbId)
    .gt("fetched_at", cutoff)
    .maybeSingle();

  if (error || !data) return null;

  // Bump only when it has gone stale, so a read does not cost a write each time.
  const lastAccessed = Date.parse(data.last_accessed_at as string);
  if (Number.isNaN(lastAccessed) || Date.now() - lastAccessed > 86_400_000) {
    void admin
      .from("tmdb_cache")
      .update({ last_accessed_at: new Date().toISOString() })
      .eq("tmdb_id", tmdbId)
      .then(() => {});
  }

  return data.payload as CachedDetail;
}

async function writeCache(tmdbId: number, payload: CachedDetail): Promise<void> {
  const now = new Date().toISOString();
  // The upsert is also the eviction of the previous version: new data arriving
  // replaces old data for that film, and fetched_at restarts its six months.
  const { error } = await admin
    .from("tmdb_cache")
    .upsert(
      { tmdb_id: tmdbId, payload, fetched_at: now, last_accessed_at: now },
      { onConflict: "tmdb_id" },
    );
  if (error) console.error("tmdb_cache upsert failed", error.message);

  // Runtime write-back. Discover results do not carry runtime, so this is how
  // the column gets filled for the films people actually look at — which is
  // what "hours watched" on the dashboard aggregates over. Only ever fills a
  // gap; the sync job likewise never overwrites it.
  if (payload.runtime != null) {
    const { error: rtError } = await admin
      .from("movies")
      .update({ runtime: payload.runtime })
      .eq("tmdb_id", tmdbId)
      .is("runtime", null);
    if (rtError) console.error("runtime write-back failed", rtError.message);
  }
}

Deno.serve(async (request: Request): Promise<Response> => {
  const origin = resolveOrigin(request.headers.get("origin"), ALLOWED_ORIGINS);
  const cors = corsHeaders(origin);

  const route = parseRoute(request.method, request.url);
  if (route.kind === "preflight") return new Response(null, { status: 204, headers: cors });

  if (DISABLED) return fail(503, "The TMDB proxy is temporarily disabled.", cors);
  if (!TMDB_TOKEN) return fail(503, "The TMDB proxy is not configured.", cors);
  if (route.kind === "reject") return fail(route.status, route.message, cors);

  // A browser request with an origin we do not know is refused before it can
  // spend anything. curl sends no origin and is caught by the limiter instead.
  if (request.headers.get("origin") && !origin) {
    return fail(403, "Origin not allowed.", {});
  }

  const ip = clientIp(request.headers.get("x-forwarded-for"));
  const key = bucketKey(request.headers.get("authorization"), ip);
  const limit = key.startsWith("u:") ? RATE.authenticated : RATE.anonymous;

  const { data: allowed, error: limitError } = await admin.rpc("tmdb_rate_take", {
    p_caller: key,
    p_per_minute: limit.perMinute,
    p_burst: limit.burst,
  });

  if (limitError) {
    // Fail closed: if the limiter is unavailable we do not know whether this
    // caller has spent their budget, and an unmetered proxy is the thing we are
    // most trying to avoid.
    console.error("rate limiter unavailable", limitError.message);
    return fail(503, "Temporarily unavailable.", cors);
  }
  if (allowed === false) {
    return fail(429, "Too many requests.", { ...cors, "retry-after": "60" });
  }

  if (route.kind === "detail") {
    const cached = await readCache(route.tmdbId);
    if (cached) {
      return json(cached, 200, {
        ...cors,
        "cache-control": `public, max-age=${BROWSER_TTL.detail}`,
        "x-kinograf-cache": "hit",
      });
    }

    const upstream = await callTmdb(upstreamUrl(route));
    if (!upstream.ok) {
      if (upstream.status === 404) return fail(404, "No such film on TMDB.", cors);
      if (upstream.status === 401 || upstream.status === 403) {
        console.error("TMDB rejected our credentials");
        return fail(503, "The TMDB proxy is not configured.", cors);
      }
      return fail(502, "TMDB is not responding.", cors);
    }

    const trimmed = trimDetail(upstream.body);
    // Cache write failures must not fail the request — the caller has the data.
    await writeCache(route.tmdbId, trimmed).catch((e) => console.error(e));

    return json(trimmed, 200, {
      ...cors,
      "cache-control": `public, max-age=${BROWSER_TTL.detail}`,
      "x-kinograf-cache": "miss",
    });
  }

  // Search is a query rather than an entity, so it is not persisted — a short
  // browser TTL is the whole cache it gets.
  const upstream = await callTmdb(upstreamUrl(route));
  if (!upstream.ok) return fail(502, "TMDB is not responding.", cors);

  return json({ results: trimSearch(upstream.body) }, 200, {
    ...cors,
    "cache-control": `public, max-age=${BROWSER_TTL.search}`,
  });
});
