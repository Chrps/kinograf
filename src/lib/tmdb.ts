/** TMDB, reached through the Supabase edge function that holds the key.
 *
 *  Three caches sit in front of every detail fetch, cheapest first:
 *
 *    1. IndexedDB on this device      (detail-cache.ts, ~5,000 films, 6 months)
 *    2. `public.tmdb_cache` in Postgres, shared by every user, 50 MB, 6 months
 *    3. TMDB itself
 *
 *  So the second person to open a film pays nothing upstream, and the second
 *  time *you* open it costs no network at all.
 *
 *  Images are not part of any of that, and deliberately so: image.tmdb.org
 *  needs no API key and already returns `cache-control: public, max-age=31919000`,
 *  so the browser's own HTTP cache handles posters better than we could. One
 *  w342 poster is ~45 KB — more than fifty times a trimmed detail record — so
 *  copying them into our storage would blow both budgets to do a CDN's job. */

import { supabase } from "./supabase";
import { readDetail, writeDetail } from "./detail-cache";
import type { CachedDetail, CastTuple, TmdbSearchResult } from "../types/tmdb";

export type { CachedDetail, TmdbSearchResult };

const IMAGE_CDN = "https://image.tmdb.org/t/p/";

/** Poster width per context, bound to the surface rather than chosen freely, so
 *  a phone grid never pulls a 500px asset. Measured mean weights: w92 5 KB,
 *  w154 12 KB, w185 17 KB, w342 45 KB, w500 109 KB. `original` is never used. */
export type PosterSize = "w92" | "w154" | "w185" | "w342" | "w500";

export function posterUrl(path: string | null, size: PosterSize): string | null {
  return path ? `${IMAGE_CDN}${size}${path}` : null;
}

/** The one full-bleed image in the app: the detail hero band. 164 KB at w1280,
 *  against 165 KB for `original` — so `original` buys nothing and is not used. */
export function backdropUrl(path: string | null): string | null {
  return path ? `${IMAGE_CDN}w1280${path}` : null;
}

export interface Credit {
  name: string;
  character: string;
}

/** Tuples are a storage decision, not an interface one. */
export function castList(detail: CachedDetail | undefined): Credit[] {
  return (detail?.cast ?? []).map(([name, character]: CastTuple) => ({ name, character }));
}

function functionsBase(): string | null {
  const url = import.meta.env.VITE_SUPABASE_URL as string | undefined;
  if (!url || !supabase) return null;
  return `${url.replace(/\/$/, "")}/functions/v1/tmdb`;
}

export function isProxyConfigured(): boolean {
  return functionsBase() !== null;
}

async function call<T>(path: string): Promise<T> {
  const base = functionsBase();
  if (!base) throw new Error("TMDB proxy is not configured in this build.");

  const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY as string;
  const { data } = await supabase!.auth.getSession();
  // The function verifies nothing but the bucket key when signed out; anonymous
  // callers get the tighter rate limit rather than being turned away, because
  // signed-out use is a feature.
  const token = data.session?.access_token ?? anonKey;

  const response = await fetch(`${base}${path}`, {
    method: "GET",
    headers: { apikey: anonKey, Authorization: `Bearer ${token}` },
  });

  if (response.status === 429) {
    throw new Error("TMDB requests are rate limited right now. Try again shortly.");
  }
  if (response.status === 404) {
    throw new Error("TMDB has no such film.");
  }
  if (!response.ok) {
    throw new Error(`TMDB is not responding (${response.status}).`);
  }
  return (await response.json()) as T;
}

/** One request per film — credits come appended, so opening a film page costs a
 *  single upstream call rather than two. */
export async function movieDetail(tmdb_id: number): Promise<CachedDetail> {
  const cached = await readDetail(tmdb_id);
  if (cached) return cached;

  const detail = await call<CachedDetail>(`/movie/${tmdb_id}`);
  // A cache write must never fail the read that populated it.
  void writeDetail(tmdb_id, detail).catch(() => {});
  return detail;
}

/** The explicit "search all of TMDB" step. Not cached anywhere but the browser's
 *  own five-minute window: a search is a query, not an entity, and yesterday's
 *  results for "the" are worth nothing. */
export async function searchTmdb(query: string): Promise<TmdbSearchResult[]> {
  const body = await call<{ results?: TmdbSearchResult[] }>(
    `/search?q=${encodeURIComponent(query.slice(0, 200))}`,
  );
  return body.results ?? [];
}

/** The attribution notice their terms of use dictate, quoted exactly. It is not
 *  paraphrased on purpose: the terms give the sentence to display, so "uses TMDB
 *  and the TMDB APIs" and "endorsed, certified, or otherwise approved" are their
 *  words, not a summary of them. Editing this is a compliance change.
 *
 *  Their terms also require the TMDB logo alongside it, less prominent than our
 *  own branding — both are rendered together by `components/Attribution.tsx`.
 *  See docs/tmdb-cache.md. */
export const TMDB_ATTRIBUTION =
  "This product uses TMDB and the TMDB APIs but is not endorsed, certified, or otherwise approved by TMDB.";

/** Ours, and kept separate from the required notice above so that the quoted
 *  sentence stays quotable. */
export const TMDB_CREDIT = "Film metadata and poster artwork are supplied by TMDB.";

/** Where the attribution links. Their terms ask that the credit point back to
 *  them, so this is not decorative. */
export const TMDB_URL = "https://www.themoviedb.org";
