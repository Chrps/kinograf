/** Reads of `public.movies` — the cached TMDB catalogue.
 *
 *  The table is world-readable and has no insert policy at all, so this module
 *  only ever selects. It is filled by scripts/tmdb-sync.ts, never by the app.
 *
 *  Every film the app has seen is also kept in a local cache. That is what lets
 *  the log render signed out, offline, or for a film obscure enough that the
 *  backfill never picked it up — `user_movies` has no foreign key to `movies`
 *  precisely so that case is allowed to exist. */

import { createSignal } from "solid-js";
import { createStore, produce } from "solid-js/store";
import { isConfigured, supabase } from "./supabase";
import type { MovieRow } from "../types/db";

const CACHE_KEY = "kinolog.films.v1";
const CACHE_LIMIT = 4000;

function readCache(): Record<number, MovieRow> {
  try {
    const raw = localStorage.getItem(CACHE_KEY);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return {};
    return parsed as Record<number, MovieRow>;
  } catch {
    return {};
  }
}

const [films, setFilms] = createStore<Record<number, MovieRow>>(readCache());
export { films };

/** Whether the catalogue is reachable at all. Screens use this to tell "no
 *  films match these filters" apart from "there is no catalogue configured".
 *
 *  `dev-seed` is a fourth answer and deliberately not folded into `ready`: the
 *  films are real rows from a local backfill, but it is a fixed slice loaded
 *  from disk, not a live catalogue. A stand-in that claims to be the real thing
 *  is worse than an empty screen. */
export type CatalogueState = "ready" | "unconfigured" | "dev-seed" | "error";
const [catalogueState, setCatalogueState] = createSignal<CatalogueState>(
  isConfigured() ? "ready" : "unconfigured",
);
export { catalogueState };

let persistTimer: ReturnType<typeof setTimeout> | undefined;

function persist() {
  clearTimeout(persistTimer);
  persistTimer = setTimeout(() => {
    try {
      const entries = Object.entries(films);
      // Trim oldest-inserted first; the cache is a convenience, not a store of
      // record, and blowing the localStorage quota would break the actual log.
      const trimmed = entries.length > CACHE_LIMIT ? entries.slice(-CACHE_LIMIT) : entries;
      localStorage.setItem(CACHE_KEY, JSON.stringify(Object.fromEntries(trimmed)));
    } catch {
      // Ignore: the app works from memory for the rest of the session.
    }
  }, 500);
}

export function cacheFilms(rows: MovieRow[]): void {
  if (!rows.length) return;
  setFilms(
    produce((draft: Record<number, MovieRow>) => {
      for (const row of rows) draft[row.tmdb_id] = row;
    }),
  );
  persist();
}

export function cachedFilm(tmdb_id: number): MovieRow | undefined {
  return films[tmdb_id];
}

/** Load the dev seed, if there is one.
 *
 *  `import.meta.glob` rather than a plain import on purpose: it resolves to an
 *  empty object when the file is absent, so a checkout without a seed — every
 *  CI build, since the file is gitignored — neither fails to compile nor carries
 *  the data. The DEV guard means a production build never calls this even if a
 *  seed happens to be lying around.
 *
 *  Returns the number of films loaded, 0 when there was nothing to load. */
export async function loadDevSeed(): Promise<number> {
  if (!import.meta.env.DEV) return 0;
  // A real project is authoritative; the seed is only for when there isn't one.
  if (isConfigured()) return 0;

  const modules = import.meta.glob<{ default: MovieRow[] }>("../dev/catalogue.json");
  const load = Object.values(modules)[0];
  if (!load) return 0;

  try {
    const rows = (await load()).default;
    if (!Array.isArray(rows) || rows.length === 0) return 0;
    cacheFilms(rows);
    setCatalogueState("dev-seed");
    return rows.length;
  } catch {
    // A malformed seed is a dev inconvenience, not a reason to fail to boot.
    return 0;
  }
}

const SELECT =
  "tmdb_id,title,release_date,poster_path,genre_ids,vote_average,vote_count,popularity,original_language,runtime";

function fail(message: string): never {
  setCatalogueState("error");
  throw new Error(message);
}

/** Fetch the rows for a set of ids, using the cache for everything already
 *  known. Ids the catalogue has never heard of simply come back missing —
 *  the caller renders what it has rather than erroring. */
export async function loadFilms(ids: number[]): Promise<MovieRow[]> {
  const missing = ids.filter((id) => !films[id]);
  if (missing.length && supabase) {
    // Postgrest puts the filter in the URL, so chunk it rather than build a
    // request long enough to be rejected.
    for (let i = 0; i < missing.length; i += 200) {
      const chunk = missing.slice(i, i + 200);
      const { data, error } = await supabase.from("movies").select(SELECT).in("tmdb_id", chunk);
      if (error) fail(error.message);
      cacheFilms((data ?? []) as MovieRow[]);
      setCatalogueState("ready");
    }
  }
  return ids.map((id) => films[id]).filter((f): f is MovieRow => f !== undefined);
}

export async function loadFilm(tmdb_id: number): Promise<MovieRow | undefined> {
  const found = await loadFilms([tmdb_id]);
  return found[0];
}

/** Title search against the local catalogue. Instant by design — the trigram
 *  index on lower(title) is what makes `ilike '%…%'` cheap enough to run on
 *  every keystroke. The TMDB fallback is a separate, deliberate second step. */
export async function searchCatalogue(query: string, limit = 40): Promise<MovieRow[]> {
  const q = query.trim();
  if (!q) return [];

  if (!supabase) {
    // No project configured: search what this device has cached, so a local-only
    // user can still find something they have logged.
    const needle = q.toLowerCase();
    return Object.values(films)
      .filter((f) => f.title.toLowerCase().includes(needle))
      .sort((a, b) => b.vote_count - a.vote_count)
      .slice(0, limit);
  }

  const { data, error } = await supabase
    .from("movies")
    .select(SELECT)
    .ilike("title", `%${q}%`)
    .order("vote_count", { ascending: false })
    .limit(limit);
  if (error) fail(error.message);

  const rows = (data ?? []) as MovieRow[];
  cacheFilms(rows);
  setCatalogueState("ready");
  return rows;
}

/** The pool the recommender draws from: popular, well-voted films, biggest
 *  first. Scoring and exclusion happen client-side in recommender.ts, which
 *  keeps that logic testable without a network. */
export async function candidatePool(limit = 300, minVotes = 200): Promise<MovieRow[]> {
  if (!supabase) return Object.values(films);

  const { data, error } = await supabase
    .from("movies")
    .select(SELECT)
    .gte("vote_count", minVotes)
    .order("popularity", { ascending: false, nullsFirst: false })
    .limit(limit);
  if (error) fail(error.message);

  const rows = (data ?? []) as MovieRow[];
  cacheFilms(rows);
  setCatalogueState("ready");
  return rows;
}

/** "More like this" — genre overlap, best-voted first. Cheap because
 *  movies_genre_ids_idx is a GIN index on the array. */
export async function similarFilms(film: MovieRow, limit = 8): Promise<MovieRow[]> {
  if (!supabase || film.genre_ids.length === 0) return [];

  const { data, error } = await supabase
    .from("movies")
    .select(SELECT)
    .overlaps("genre_ids", film.genre_ids)
    .neq("tmdb_id", film.tmdb_id)
    .gte("vote_count", 200)
    .order("vote_average", { ascending: false, nullsFirst: false })
    .limit(limit);
  if (error) fail(error.message);

  const rows = (data ?? []) as MovieRow[];
  cacheFilms(rows);
  return rows;
}
