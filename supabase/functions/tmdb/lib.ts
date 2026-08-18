/** Pure logic for the TMDB proxy: routing, upstream URL construction, payload
 *  trimming, CORS resolution.
 *
 *  Deliberately free of Deno APIs and network calls so it can be exercised with
 *  Bun — `index.ts` holds everything that touches the outside world. The rules
 *  enforced here are the ones from docs/tmdb-proxy-hardening.md, and they are
 *  the reason the proxy is not usable as a general-purpose TMDB relay. */

export const TMDB_BASE = "https://api.themoviedb.org/3";

/** Their terms cap us at six months. Everything else follows from this. */
export const MAX_CACHE_AGE_DAYS = 180;

export type Route =
  | { kind: "detail"; tmdbId: number }
  | { kind: "search"; query: string; page: number }
  | { kind: "preflight" }
  | { kind: "reject"; status: number; message: string };

/** Matched exactly, never by prefix, and never by concatenating a
 *  caller-supplied path onto the TMDB base URL. `/discover` is absent on
 *  purpose: it is the bulk endpoint, the sync job's job, and exposing it would
 *  turn this into a catalogue scraper. */
export function parseRoute(method: string, rawUrl: string): Route {
  if (method === "OPTIONS") return { kind: "preflight" };
  if (method !== "GET") return { kind: "reject", status: 405, message: "Method not allowed." };

  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    return { kind: "reject", status: 400, message: "Bad request." };
  }

  // Supabase mounts the function at /functions/v1/tmdb; local invocations may
  // omit the prefix. Normalise, then match the remainder exactly.
  const path = url.pathname
    .replace(/^\/functions\/v1/, "")
    .replace(/^\/tmdb/, "")
    .replace(/\/+$/, "");

  const detail = /^\/movie\/(\d{1,9})$/.exec(path);
  if (detail) {
    const tmdbId = Number(detail[1]);
    if (!Number.isSafeInteger(tmdbId) || tmdbId <= 0) {
      return { kind: "reject", status: 404, message: "Not found." };
    }
    return { kind: "detail", tmdbId };
  }

  if (path === "/search") {
    const query = (url.searchParams.get("q") ?? "").trim();
    if (!query) return { kind: "reject", status: 400, message: "Missing query." };
    if (query.length > 200) return { kind: "reject", status: 400, message: "Query too long." };
    // Clamped rather than rejected: a caller walking pages is not an error, but
    // deep pagination is how a search endpoint becomes a bulk endpoint.
    const page = Math.min(Math.max(Number(url.searchParams.get("page") ?? 1) || 1, 1), 5);
    return { kind: "search", query, page };
  }

  // Anything else — including /movie/{id}/credits, which the detail route now
  // carries, and /discover, which is not proxied at all — never touches TMDB.
  return { kind: "reject", status: 404, message: "Not found." };
}

/** Built from scratch with only the parameters the route needs. The caller's
 *  query string is never forwarded. */
export function upstreamUrl(route: Route): string {
  if (route.kind === "detail") {
    // One request, not two: credits appended costs nothing extra upstream and
    // halves the quota a film detail page spends.
    return `${TMDB_BASE}/movie/${route.tmdbId}?language=en-US&append_to_response=credits`;
  }
  if (route.kind === "search") {
    const params = new URLSearchParams({
      query: route.query,
      language: "en-US",
      include_adult: "false",
      page: String(route.page),
    });
    return `${TMDB_BASE}/search/movie?${params.toString()}`;
  }
  throw new Error("Route has no upstream call.");
}

/** How many cast members survive the trim. The film screen shows a single line
 *  of names; TMDB returns the entire cast, which for one measured film was 138
 *  people and 47 KB. */
export const CAST_LIMIT = 8;

/** `[name, character]` rather than `{name, character}`: the key names would add
 *  roughly 240 bytes per film, which is ~10 MB across a full cache. The client
 *  turns these back into objects at its edge so components stay readable. */
export type CastTuple = [string, string];

export interface CachedDetail {
  id: number;
  overview: string | null;
  backdrop_path: string | null;
  runtime: number | null;
  tagline: string | null;
  original_title: string | null;
  genre_ids: number[];
  cast: CastTuple[];
  directors: string[];
}

interface RawDetail {
  id?: number;
  overview?: string | null;
  backdrop_path?: string | null;
  runtime?: number | null;
  tagline?: string | null;
  original_title?: string | null;
  genres?: { id: number; name: string }[];
  credits?: {
    cast?: { name?: string; character?: string }[];
    crew?: { name?: string; job?: string }[];
  };
}

/** The whole point of the cache budget. Measured over ten films: TMDB's
 *  detail-plus-credits response averages 49 KB; this averages 832 bytes. */
export function trimDetail(raw: unknown): CachedDetail {
  const d = (raw ?? {}) as RawDetail;
  return {
    id: Number(d.id ?? 0),
    // Empty strings are how TMDB says "no overview"; store the absence as null
    // so the UI's missing-data handling has something to test.
    overview: d.overview ? d.overview : null,
    backdrop_path: d.backdrop_path ?? null,
    runtime: typeof d.runtime === "number" && d.runtime > 0 ? d.runtime : null,
    tagline: d.tagline ? d.tagline : null,
    original_title: d.original_title ?? null,
    genre_ids: (d.genres ?? []).map((g) => g.id).filter((id) => Number.isFinite(id)),
    cast: (d.credits?.cast ?? [])
      .slice(0, CAST_LIMIT)
      .map((c): CastTuple => [c.name ?? "", c.character ?? ""])
      .filter((c) => c[0] !== ""),
    directors: (d.credits?.crew ?? [])
      .filter((c) => c.job === "Director")
      .map((c) => c.name ?? "")
      .filter(Boolean),
  };
}

export interface TrimmedSearchResult {
  id: number;
  title: string;
  release_date: string | null;
  poster_path: string | null;
  genre_ids: number[];
  vote_average: number | null;
  vote_count: number;
  original_language: string | null;
}

interface RawSearch {
  results?: {
    id?: number;
    title?: string;
    release_date?: string | null;
    poster_path?: string | null;
    genre_ids?: number[];
    vote_average?: number | null;
    vote_count?: number;
    original_language?: string | null;
    // Present in the response, deliberately dropped: overview, popularity,
    // adult, video, backdrop_path, original_title.
  }[];
}

/** Search results are trimmed to the columns `public.movies` holds, so a film
 *  found here can be cached and logged with no further request. */
export function trimSearch(raw: unknown, limit = 20): TrimmedSearchResult[] {
  const body = (raw ?? {}) as RawSearch;
  return (body.results ?? [])
    .filter((r) => typeof r.id === "number" && typeof r.title === "string")
    .slice(0, limit)
    .map((r) => ({
      id: r.id!,
      title: r.title!,
      release_date: r.release_date ? r.release_date : null,
      poster_path: r.poster_path ?? null,
      genre_ids: r.genre_ids ?? [],
      vote_average: typeof r.vote_average === "number" ? r.vote_average : null,
      vote_count: r.vote_count ?? 0,
      original_language: r.original_language ?? null,
    }));
}

/** CORS is not doing the security work here — it does not stop curl, which is
 *  why the rate limiter exists. It stops a random page from spending our quota
 *  through a visitor's browser. */
export function resolveOrigin(origin: string | null, allowed: string[]): string | null {
  if (!origin) return null;
  if (allowed.includes(origin)) return origin;
  // Dev servers only; the port is not knowable in advance.
  if (/^http:\/\/(localhost|127\.0\.0\.1)(:\d{1,5})?$/.test(origin)) return origin;
  return null;
}

export function corsHeaders(origin: string | null): Record<string, string> {
  if (!origin) return {};
  return {
    "access-control-allow-origin": origin,
    "access-control-allow-headers": "authorization, apikey, content-type",
    "access-control-allow-methods": "GET, OPTIONS",
    "access-control-max-age": "86400",
    vary: "origin",
  };
}

/** The rate-limit bucket key.
 *
 *  The `sub` claim is read without verifying the signature, which is safe for
 *  this one purpose because the client IP is part of the key: forging a `sub`
 *  buys an attacker nothing that rotating it does not already require rotating
 *  the IP for. Verifying properly would mean an auth round trip on every
 *  request, including cache hits. Nothing but the bucket key trusts this value. */
export function bucketKey(authorization: string | null, ip: string): string {
  const token = authorization?.replace(/^Bearer\s+/i, "") ?? "";
  const parts = token.split(".");
  if (parts.length === 3) {
    try {
      const payload = JSON.parse(
        atob(parts[1]!.replace(/-/g, "+").replace(/_/g, "/")),
      ) as { sub?: string; role?: string };
      if (payload.sub && payload.role === "authenticated") return `u:${payload.sub}|${ip}`;
    } catch {
      // Malformed token: fall through to the anonymous bucket.
    }
  }
  return `a:${ip}`;
}

/** `x-forwarded-for` is a list; the client is the first entry. */
export function clientIp(forwardedFor: string | null): string {
  const first = (forwardedFor ?? "").split(",")[0]?.trim();
  return first || "unknown";
}
