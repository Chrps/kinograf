#!/usr/bin/env bun
/**
 * TMDB catalogue sync — fills and maintains `public.movies`.
 *
 *   bun run scripts/tmdb-sync.ts backfill   one-off sweep of the whole catalogue
 *   bun run scripts/tmdb-sync.ts refresh    periodic top-up (new + trending)
 *
 * Runs in GitHub Actions, not in the browser and not in an edge function: it
 * needs a long wall clock and a direct Postgres connection. See
 * docs/tmdb-ingest.md for the operational side.
 *
 * Being a polite client is the top priority here — a flagged API key breaks the
 * whole app. Every request goes through one serial rate limiter well below
 * TMDB's published ceiling, 429s slow the limiter down permanently for the rest
 * of the run, an auth failure aborts immediately rather than retrying, and
 * finished slices are recorded so a restart never refetches what we already
 * have.
 */

import { SQL } from "bun";

// ---------------------------------------------------------------------------
// Configuration
// ---------------------------------------------------------------------------

/**
 * TMDB documents its limit as "somewhere in the 40 requests per second range"
 * and asks callers not to bulk scrape needlessly. We run an order of magnitude
 * under that. The whole backfill is only ~3.5k requests, so the extra patience
 * costs about fifteen minutes and buys a lot of safety margin.
 */
const DEFAULT_RPS = 4;

/** Discover refuses to paginate past this; ranges that exceed it get bisected. */
const MAX_PAGES = 500;

/** Rows per multi-row upsert. */
const BATCH_SIZE = 500;

/** Give up on a slice after this many consecutive failed requests. */
const MAX_CONSECUTIVE_FAILURES = 5;

/** Per-request retry attempts (on 429 / 5xx / network error). */
const MAX_RETRIES = 5;

/**
 * The vote-count floor that defines the corpus. Both workflows pass this
 * explicitly, and the default has to agree with them: backfill and refresh must
 * maintain the *same* corpus, or the refresh quietly stops topping up films the
 * sweep collected. Changing it means changing it in three places — here,
 * tmdb-backfill.yml and tmdb-refresh.yml — and re-running the backfill with
 * `fresh=true`, because lowering it leaves the new tail unfetched.
 */
const DEFAULT_MIN_VOTE_COUNT = 20;

/**
 * TMDB reads the user-agent to work out who is generating traffic, and when
 * something looks wrong it is how they find someone to contact *before* they
 * reach for a block. So the contact URL has to resolve — a placeholder that
 * 404s is worse than no URL at all, because it removes that step while looking
 * like it satisfied it.
 *
 * In Actions, GITHUB_REPOSITORY is always set and yields the real URL for free,
 * surviving a repository rename. Locally it falls back to the repository this
 * code lives in, overridable with APP_REPO_URL for a fork.
 */
const REPO_URL = "https://github.com/Chrps/kinograf";

const CONTACT_URL = process.env.GITHUB_REPOSITORY
  ? `https://github.com/${process.env.GITHUB_REPOSITORY}`
  : (process.env.APP_REPO_URL ?? REPO_URL);

const USER_AGENT = CONTACT_URL
  ? `kinograf-catalogue-sync/1.0 (+${CONTACT_URL})`
  : "kinograf-catalogue-sync/1.0";

const config = {
  readToken: process.env.TMDB_READ_TOKEN ?? "",
  apiKey: process.env.TMDB_API_KEY ?? "",
  databaseUrl: process.env.DATABASE_URL ?? "",
  // Overridable so the crawl loop can be exercised against a local mock without
  // spending real requests. Never point this anywhere but TMDB in production.
  baseUrl: process.env.TMDB_BASE_URL ?? "https://api.themoviedb.org/3",
  rps: Number(process.env.TMDB_RPS ?? DEFAULT_RPS),
  minVoteCount: Number(process.env.TMDB_MIN_VOTE_COUNT ?? DEFAULT_MIN_VOTE_COUNT),
  startYear: Number(process.env.TMDB_START_YEAR ?? 1900),
};

// ---------------------------------------------------------------------------
// TMDB types (only the fields we consume)
// ---------------------------------------------------------------------------

interface DiscoverResult {
  id: number;
  title: string;
  release_date?: string;
  poster_path: string | null;
  genre_ids?: number[];
  vote_average?: number;
  vote_count?: number;
  popularity?: number;
  original_language?: string;
  video?: boolean;
}

interface DiscoverResponse {
  page: number;
  results: DiscoverResult[];
  total_pages: number;
  total_results: number;
}

/** A movie as stored — the bare minimum for listing, filtering and recommending. */
interface MovieRow {
  tmdb_id: number;
  title: string;
  release_date: string | null;
  poster_path: string | null;
  genre_ids: number[];
  vote_average: number | null;
  vote_count: number;
  popularity: number | null;
  original_language: string | null;
}

// ---------------------------------------------------------------------------
// Rate limiting
// ---------------------------------------------------------------------------

/**
 * Serial minimum-interval limiter. Requests are issued one at a time — at these
 * rates concurrency would buy nothing, and serial issue means there is exactly
 * one knob controlling how hard we hit TMDB.
 */
class RateLimiter {
  #intervalMs: number;
  #nextAt = 0;

  constructor(rps: number) {
    this.#intervalMs = 1000 / rps;
  }

  get currentRps(): number {
    return 1000 / this.#intervalMs;
  }

  async take(): Promise<void> {
    const now = Date.now();
    const at = Math.max(now, this.#nextAt);
    this.#nextAt = at + this.#intervalMs;
    if (at > now) await Bun.sleep(at - now);
  }

  /** Called on a 429. Permanent for the rest of the run — we do not speed back up. */
  backOff(): void {
    this.#intervalMs = Math.min(this.#intervalMs * 2, 10_000);
    log(`rate limited by TMDB — slowing to ${this.currentRps.toFixed(2)} req/s`);
  }
}

/** Hard ceiling on requests per run, so a logic bug cannot turn into a scrape. */
class RequestBudget {
  #spent = 0;
  constructor(private readonly max: number) {}

  spend(): void {
    if (this.#spent >= this.max) {
      throw new FatalError(
        `request budget of ${this.max} exhausted — stopping rather than continuing to call TMDB`,
      );
    }
    this.#spent++;
  }

  get spent(): number {
    return this.#spent;
  }
}

/** An error that must stop the run outright rather than trigger a retry. */
class FatalError extends Error {}

// ---------------------------------------------------------------------------
// TMDB client
// ---------------------------------------------------------------------------

class Tmdb {
  constructor(
    private readonly limiter: RateLimiter,
    private readonly budget: RequestBudget,
  ) {}

  #headers(): Record<string, string> {
    const headers: Record<string, string> = {
      accept: "application/json",
      // Identify ourselves; an anonymous bulk caller is what gets blocked.
      "user-agent": USER_AGENT,
    };
    if (config.readToken) headers.authorization = `Bearer ${config.readToken}`;
    return headers;
  }

  async get<T>(path: string, params: Record<string, string>): Promise<T> {
    const url = new URL(`${config.baseUrl}${path}`);
    for (const [key, value] of Object.entries(params)) {
      url.searchParams.set(key, value);
    }
    // v3 key goes in the query string; v4 read token goes in the header. Prefer
    // the token when both are set.
    if (!config.readToken && config.apiKey) {
      url.searchParams.set("api_key", config.apiKey);
    }

    for (let attempt = 0; ; attempt++) {
      await this.limiter.take();
      this.budget.spend();

      let response: Response;
      try {
        response = await fetch(url, { headers: this.#headers() });
      } catch (error) {
        if (attempt >= MAX_RETRIES) throw new Error(redact(error));
        await Bun.sleep(backoffMs(attempt));
        continue;
      }

      if (response.ok) return (await response.json()) as T;

      // Bad credentials or a forbidden key. Retrying makes it look like an
      // attack; stop the run instead.
      if (response.status === 401 || response.status === 403) {
        throw new FatalError(
          `TMDB returned ${response.status} — check TMDB_READ_TOKEN / TMDB_API_KEY. ` +
            `Not retrying, to avoid hammering the API with bad credentials.`,
        );
      }

      if (response.status === 429) {
        this.limiter.backOff();
        if (attempt >= MAX_RETRIES) {
          throw new FatalError("still rate limited after retries — stopping");
        }
        const retryAfter = Number(response.headers.get("retry-after"));
        const waitMs = Number.isFinite(retryAfter) && retryAfter > 0
          ? retryAfter * 1000 + 500
          : backoffMs(attempt);
        log(`429 received, waiting ${Math.round(waitMs / 1000)}s`);
        await Bun.sleep(waitMs);
        continue;
      }

      if (response.status >= 500) {
        if (attempt >= MAX_RETRIES) {
          throw new Error(`TMDB ${response.status} after ${MAX_RETRIES} retries`);
        }
        await Bun.sleep(backoffMs(attempt));
        continue;
      }

      throw new Error(`TMDB ${response.status} for ${url.pathname}: ${await response.text()}`);
    }
  }

  /** One page of /discover/movie, filtered to the catalogue we care about. */
  discover(opts: {
    page: number;
    sortBy: string;
    gte?: string;
    lte?: string;
  }): Promise<DiscoverResponse> {
    const params: Record<string, string> = {
      include_adult: "false",
      include_video: "false",
      language: "en-US",
      page: String(opts.page),
      sort_by: opts.sortBy,
      "vote_count.gte": String(config.minVoteCount),
    };
    if (opts.gte) params["primary_release_date.gte"] = opts.gte;
    if (opts.lte) params["primary_release_date.lte"] = opts.lte;
    return this.get<DiscoverResponse>("/discover/movie", params);
  }
}

/**
 * Strip a v3 key out of anything on its way to a log.
 *
 * The v4 read token travels in a header and so never appears in a URL, but a v3
 * key is a query parameter and fetch's own network errors quote the full URL.
 * GitHub masks registered secrets in its logs; this covers everywhere else.
 */
function redact(value: unknown): string {
  return String(value).replace(/(api_key=)[^&\s]+/gi, "$1REDACTED");
}

/** Exponential backoff with jitter, starting around two seconds. */
function backoffMs(attempt: number): number {
  const base = 2000 * 2 ** attempt;
  return Math.min(base, 60_000) * (0.5 + Math.random());
}

// ---------------------------------------------------------------------------
// Database
// ---------------------------------------------------------------------------

/**
 * Open a connection from DATABASE_URL.
 *
 * The dev database listens on a unix socket only, spelled the libpq way
 * (`postgresql:///movie2?host=/tmp`) so one value works for psql, ./scripts/db.sh
 * and this script alike. Bun.sql does not understand that spelling, so translate
 * it here; ordinary TCP URLs — what Supabase hands you — pass straight through.
 */
export function connect(url: string): SQL {
  const parsed = new URL(url);
  const socketDir = parsed.searchParams.get("host");

  // Single connection, deliberately. The job is serial, so a pool buys nothing,
  // and the run lock below is a session-scoped advisory lock — it must not end up
  // on a pooled connection that gets recycled out from under us.
  const pool = { max: 1 };

  if (!(socketDir?.startsWith("/") ?? !parsed.hostname)) {
    return new SQL({ url, ...pool });
  }

  // Unix socket. Two Bun.sql quirks to work around: it cannot parse libpq's
  // `?host=` spelling, and it merges DATABASE_URL from the environment even when
  // explicit options are given — which would reintroduce the form we are
  // avoiding. So hide the variable while the connection is constructed.
  const saved = process.env.DATABASE_URL;
  delete process.env.DATABASE_URL;
  try {
    return new SQL({
      path: socketDir ?? "/tmp",
      database: decodeURIComponent(parsed.pathname.replace(/^\//, "")),
      ...(parsed.username ? { username: decodeURIComponent(parsed.username) } : {}),
      ...pool,
    });
  } finally {
    if (saved !== undefined) process.env.DATABASE_URL = saved;
  }
}

/**
 * Refuse to start if another sync is already running against this database.
 *
 * The rate limiter governs one process. Two concurrent runs — a forgotten
 * terminal, a workflow overlapping a manual run — would silently double the
 * request rate against TMDB, which is precisely the kind of accident that gets a
 * key flagged. A Postgres advisory lock is session-scoped, so it is released
 * automatically when the process exits or crashes; there is no stale lock file
 * to clean up.
 */
async function acquireRunLock(sql: SQL): Promise<boolean> {
  const rows = (await sql`
    select pg_try_advisory_lock(8410771) as locked
  `) as Array<{ locked: boolean }>;
  return rows[0]?.locked === true;
}

/**
 * Upsert a batch of movies.
 *
 * `runtime` is deliberately absent from the update list: discover results do not
 * carry it, so it is filled in separately by the detail-fetch path and must not
 * be clobbered back to null on every sync.
 */
export async function upsertMovies(sql: SQL, rows: MovieRow[]): Promise<number> {
  if (rows.length === 0) return 0;

  let written = 0;
  for (let i = 0; i < rows.length; i += BATCH_SIZE) {
    const batch = rows.slice(i, i + BATCH_SIZE);
    await sql.unsafe(
      `insert into public.movies (
         tmdb_id, title, release_date, poster_path, genre_ids,
         vote_average, vote_count, popularity, original_language, updated_at
       )
       select tmdb_id, title, release_date, poster_path, genre_ids,
              vote_average, vote_count, popularity, original_language, now()
       from jsonb_to_recordset($1::jsonb) as r(
         tmdb_id int, title text, release_date date, poster_path text,
         genre_ids smallint[], vote_average real, vote_count int,
         popularity real, original_language text
       )
       on conflict (tmdb_id) do update set
         title             = excluded.title,
         release_date      = excluded.release_date,
         poster_path       = excluded.poster_path,
         genre_ids         = excluded.genre_ids,
         vote_average      = excluded.vote_average,
         vote_count        = excluded.vote_count,
         popularity        = excluded.popularity,
         original_language = excluded.original_language,
         updated_at        = now()`,
      // Passed as a live array, not JSON text: Bun.sql encodes objects to JSON
      // itself, so pre-stringifying yields a jsonb *string* rather than an array.
      [batch],
    );
    written += batch.length;
  }
  return written;
}

/** Slices already completed for a job, so a resumed run can skip them. */
async function completedSlices(sql: SQL, job: string): Promise<Set<string>> {
  const rows = (await sql`
    select slice from public.tmdb_sync where job = ${job}
  `) as Array<{ slice: string }>;
  return new Set(rows.map((row) => row.slice));
}

async function recordSlice(
  sql: SQL,
  job: string,
  slice: string,
  pages: number,
  movies: number,
): Promise<void> {
  await sql`
    insert into public.tmdb_sync (job, slice, completed_at, pages, movies)
    values (${job}, ${slice}, now(), ${pages}, ${movies})
    on conflict (job, slice) do update set
      completed_at = now(),
      pages        = excluded.pages,
      movies       = excluded.movies
  `;
}

// ---------------------------------------------------------------------------
// Mapping
// ---------------------------------------------------------------------------

function toRow(result: DiscoverResult): MovieRow | null {
  // Occasional entries come through with no usable title; skip rather than
  // storing a placeholder row the UI would have to special-case.
  if (!result.id || !result.title) return null;
  return {
    tmdb_id: result.id,
    title: result.title,
    release_date: result.release_date ? result.release_date : null,
    poster_path: result.poster_path ?? null,
    genre_ids: result.genre_ids ?? [],
    vote_average: result.vote_average ?? null,
    vote_count: result.vote_count ?? 0,
    popularity: result.popularity ?? null,
    original_language: result.original_language ?? null,
  };
}

// ---------------------------------------------------------------------------
// Crawling
// ---------------------------------------------------------------------------

interface CrawlStats {
  pages: number;
  movies: number;
}

/**
 * Walk every page of one discover query, bisecting the date range if it is too
 * large to paginate through.
 *
 * The bisection is what makes the backfill correct without depending on an
 * undocumented page ceiling: whatever the real limit turns out to be, a range
 * reporting more pages than we are willing to walk gets split in half and each
 * half is crawled separately.
 */
async function crawlRange(
  tmdb: Tmdb,
  sql: SQL,
  opts: { gte: string; lte: string; sortBy: string; dryRun: boolean },
): Promise<CrawlStats> {
  const stats: CrawlStats = { pages: 0, movies: 0 };
  const first = await tmdb.discover({ page: 1, sortBy: opts.sortBy, gte: opts.gte, lte: opts.lte });
  stats.pages++;

  if (first.total_results === 0) return stats;

  if (first.total_pages > MAX_PAGES) {
    const halves = bisect(opts.gte, opts.lte);
    if (halves) {
      log(
        `  ${opts.gte}..${opts.lte}: ${first.total_results} results over ` +
          `${first.total_pages} pages — splitting`,
      );
      for (const [gte, lte] of halves) {
        const sub = await crawlRange(tmdb, sql, { ...opts, gte, lte });
        stats.pages += sub.pages;
        stats.movies += sub.movies;
      }
      return stats;
    }
    // A single day with more than MAX_PAGES of results. Not reachable at any
    // sane vote threshold, but take what we can rather than failing the run.
    log(`  ${opts.gte}: cannot split further, taking the first ${MAX_PAGES} pages`);
  }

  stats.movies += await persist(sql, first.results, opts.dryRun);

  const lastPage = Math.min(first.total_pages, MAX_PAGES);
  let consecutiveFailures = 0;
  for (let page = 2; page <= lastPage; page++) {
    try {
      const response = await tmdb.discover({
        page,
        sortBy: opts.sortBy,
        gte: opts.gte,
        lte: opts.lte,
      });
      stats.pages++;
      stats.movies += await persist(sql, response.results, opts.dryRun);
      consecutiveFailures = 0;
    } catch (error) {
      if (error instanceof FatalError) throw error;
      consecutiveFailures++;
      log(`  page ${page} failed (${consecutiveFailures}/${MAX_CONSECUTIVE_FAILURES}): ${error}`);
      if (consecutiveFailures >= MAX_CONSECUTIVE_FAILURES) {
        throw new FatalError(`${MAX_CONSECUTIVE_FAILURES} consecutive failures — stopping`);
      }
    }
  }

  return stats;
}

async function persist(sql: SQL, results: DiscoverResult[], dryRun: boolean): Promise<number> {
  const rows = results
    .filter((result) => result.video !== true) // trailers/extras miscatalogued as films
    .map(toRow)
    .filter((row): row is MovieRow => row !== null);
  if (dryRun) return rows.length;
  return upsertMovies(sql, rows);
}

/** Split an inclusive date range in half. Returns null if it is a single day. */
function bisect(gte: string, lte: string): Array<[string, string]> | null {
  const start = Date.parse(`${gte}T00:00:00Z`);
  const end = Date.parse(`${lte}T00:00:00Z`);
  if (!Number.isFinite(start) || !Number.isFinite(end) || start >= end) return null;

  const day = 86_400_000;
  const midpoint = start + Math.floor((end - start) / 2 / day) * day;
  if (midpoint <= start || midpoint >= end) return null;

  return [
    [gte, isoDate(midpoint)],
    [isoDate(midpoint + day), lte],
  ];
}

function isoDate(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

// ---------------------------------------------------------------------------
// Jobs
// ---------------------------------------------------------------------------

/**
 * One-off sweep of the whole catalogue, one calendar year at a time.
 *
 * A year is the unit of resumption: it is recorded as complete only once its
 * entire (possibly bisected) tree has been crawled, so an interrupted run
 * re-fetches at most one year rather than starting over.
 */
async function backfill(tmdb: Tmdb, sql: SQL, opts: { fresh: boolean; dryRun: boolean }) {
  const endYear = new Date().getUTCFullYear() + 1;
  const done = opts.fresh ? new Set<string>() : await completedSlices(sql, "backfill");

  log(
    `backfill: years ${config.startYear}..${endYear}, vote_count >= ${config.minVoteCount}, ` +
      `${done.size} already complete`,
  );

  for (let year = config.startYear; year <= endYear; year++) {
    const slice = String(year);
    if (done.has(slice)) continue;

    const stats = await crawlRange(tmdb, sql, {
      gte: `${year}-01-01`,
      lte: `${year}-12-31`,
      // Stable within a slice: popularity shifts constantly and would reshuffle
      // rows between pages while we are walking them.
      sortBy: "primary_release_date.asc",
      dryRun: opts.dryRun,
    });

    if (!opts.dryRun) await recordSlice(sql, "backfill", slice, stats.pages, stats.movies);
    if (stats.movies > 0) log(`${year}: ${stats.movies} movies over ${stats.pages} pages`);
  }
}

/**
 * Periodic top-up. Deliberately cheap — a couple of hundred requests:
 *
 *  - `recent` catches new releases and the vote-count churn that matters most,
 *    which is concentrated in films from the last couple of years.
 *  - `trending` catches anything currently popular regardless of age, including
 *    older films that have just crossed the vote threshold.
 *
 * Rows are only ever upserted, never deleted. A film dropping out of a discover
 * page is not a reason to evict it; that would just make rows flap.
 *
 * Drift that neither pass catches — an old film slowly accumulating votes, a
 * retitle — is picked up by the monthly full re-sweep (`backfill --fresh`).
 */
async function refresh(tmdb: Tmdb, sql: SQL, opts: { dryRun: boolean }) {
  const now = new Date();
  const endYear = now.getUTCFullYear() + 1;
  const startYear = now.getUTCFullYear() - 2;

  log(`refresh: recent releases ${startYear}..${endYear}, then trending`);

  const recent = await crawlRange(tmdb, sql, {
    gte: `${startYear}-01-01`,
    lte: `${endYear}-12-31`,
    sortBy: "primary_release_date.asc",
    dryRun: opts.dryRun,
  });
  if (!opts.dryRun) await recordSlice(sql, "refresh", "recent", recent.pages, recent.movies);
  log(`recent: ${recent.movies} movies over ${recent.pages} pages`);

  // Top popularity pages across all time. Capped: this is a top-up, not a sweep.
  const TRENDING_PAGES = 25;
  const stats: CrawlStats = { pages: 0, movies: 0 };
  for (let page = 1; page <= TRENDING_PAGES; page++) {
    const response = await tmdb.discover({ page, sortBy: "popularity.desc" });
    stats.pages++;
    stats.movies += await persist(sql, response.results, opts.dryRun);
    if (page >= response.total_pages) break;
  }
  if (!opts.dryRun) await recordSlice(sql, "refresh", "trending", stats.pages, stats.movies);
  log(`trending: ${stats.movies} movies over ${stats.pages} pages`);
}

/**
 * Reconnaissance. Makes exactly **one** request and writes nothing.
 *
 * Confirms the token works and reports how large a full sweep would actually be,
 * so the backfill can be sized from a real number instead of an estimate. Run
 * this before the first sweep.
 */
async function estimate(tmdb: Tmdb, limiter: RateLimiter) {
  const probe = await tmdb.discover({ page: 1, sortBy: "popularity.desc" });

  const PER_PAGE = 20;
  const pages = Math.ceil(probe.total_results / PER_PAGE);
  // Year slicing costs one extra probe per slice, and bisection a few more.
  const slices = new Date().getUTCFullYear() + 1 - config.startYear + 1;
  const projected = pages + slices;
  const seconds = Math.round(projected / limiter.currentRps);
  const duration = seconds < 90
    ? `${seconds}s`
    : `${Math.floor(seconds / 60)}m ${seconds % 60}s`;

  log(`token accepted — TMDB answered normally`);
  log(`films with vote_count >= ${config.minVoteCount}: ${probe.total_results.toLocaleString()}`);
  log(`full sweep ≈ ${projected.toLocaleString()} requests ≈ ${duration} at ${limiter.currentRps} req/s`);
  log(`suggested ceiling: --max-requests=${Math.ceil(projected * 1.4)}`);
}

// ---------------------------------------------------------------------------
// Entry point
// ---------------------------------------------------------------------------

function log(message: string): void {
  console.log(`[${new Date().toISOString()}] ${message}`);
}

async function main() {
  const args = process.argv.slice(2);
  const job = args[0];
  const dryRun = args.includes("--dry-run");
  const fresh = args.includes("--fresh");

  const maxRequestsArg = args.find((arg) => arg.startsWith("--max-requests="));
  const defaultBudget = job === "estimate" ? 1 : job === "refresh" ? 400 : 8000;
  const maxRequests = maxRequestsArg
    ? Number(maxRequestsArg.split("=")[1])
    : defaultBudget;

  if (job !== "backfill" && job !== "refresh" && job !== "estimate") {
    console.error(
      "usage: bun run scripts/tmdb-sync.ts <estimate|backfill|refresh> " +
        "[--fresh] [--dry-run] [--max-requests=N]\n\n" +
        "  estimate  one request, writes nothing — sizes the sweep before you run it\n" +
        "  backfill  full catalogue sweep, resumable\n" +
        "  refresh   daily top-up",
    );
    process.exit(1);
  }
  if (!config.readToken && !config.apiKey) {
    console.error("set TMDB_READ_TOKEN (v4 read access token) or TMDB_API_KEY (v3 key)");
    process.exit(1);
  }
  if (!config.databaseUrl) {
    console.error("set DATABASE_URL");
    process.exit(1);
  }

  const limiter = new RateLimiter(config.rps);
  const budget = new RequestBudget(maxRequests);
  const tmdb = new Tmdb(limiter, budget);
  const sql = connect(config.databaseUrl);

  const startedAt = Date.now();

  try {
    if (!(await acquireRunLock(sql))) {
      log("another sync is already running against this database — refusing to start");
      log("(the rate limit only governs one process; two would double the load on TMDB)");
      process.exitCode = 1;
      return;
    }

    log(
      `${job} starting at ${limiter.currentRps} req/s, budget ${maxRequests} requests` +
        `${dryRun ? " (dry run)" : ""}`,
    );

    if (job === "estimate") await estimate(tmdb, limiter);
    else if (job === "backfill") await backfill(tmdb, sql, { fresh, dryRun });
    else await refresh(tmdb, sql, { dryRun });

    const elapsed = Math.round((Date.now() - startedAt) / 1000);
    log(`${job} complete: ${budget.spent} requests in ${elapsed}s`);
  } catch (error) {
    log(`${job} stopped after ${budget.spent} requests: ${redact(error)}`);
    // Completed slices are already recorded, so re-running resumes rather than
    // starting over.
    process.exitCode = 1;
  } finally {
    await sql.close();
  }
}

if (import.meta.main) {
  await main();
}
