/** The wire shape of the TMDB proxy's responses.
 *
 *  Authoritative definition lives in `supabase/functions/tmdb/lib.ts`, which is
 *  what actually produces these. It is restated rather than imported because
 *  the function is deployed as its own Deno bundle and cannot depend on `src/`.
 *  If one side changes, change both. */

/** `[name, character]` rather than `{name, character}`. The key names would cost
 *  roughly 240 bytes per film — about 10 MB across a full server-side cache —
 *  for information the position already carries. `castList()` in lib/tmdb.ts
 *  turns them back into objects so components never see the tuples. */
export type CastTuple = [name: string, character: string];

/** Exactly the fields `public.movies` deliberately does not store, fetched one
 *  film at a time. Averages ~850 bytes; TMDB's untrimmed detail-plus-credits
 *  response averages 49 KB. */
export interface CachedDetail {
  id: number;
  overview: string | null;
  backdrop_path: string | null;
  /** Minutes. Written back into `public.movies` by the proxy when it fills a gap. */
  runtime: number | null;
  tagline: string | null;
  original_title: string | null;
  genre_ids: number[];
  cast: CastTuple[];
  directors: string[];
}

/** A search hit, trimmed to the columns the catalogue holds, so a film found
 *  through TMDB can be cached and logged with no further request. */
export interface TmdbSearchResult {
  id: number;
  title: string;
  release_date: string | null;
  poster_path: string | null;
  genre_ids: number[];
  vote_average: number | null;
  vote_count: number;
  original_language: string | null;
}
