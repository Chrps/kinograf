/** Row types mirroring db/schema.sql. That file is authoritative; if a column
 *  changes there, it changes here. */

/** public.movies — the cached TMDB catalogue. Public reference data, no owner.
 *  Only the fields a list, filter, sort or recommend pass needs; overview,
 *  cast and backdrops are fetched on demand through the TMDB proxy. */
export interface MovieRow {
  tmdb_id: number;
  title: string;
  release_date: string | null;
  poster_path: string | null;
  genre_ids: number[];
  vote_average: number | null;
  vote_count: number;
  popularity: number | null;
  original_language: string | null;
  /** Minutes. Null until a detail fetch fills it in — never render this as 0. */
  runtime: number | null;
  updated_at?: string;
}

export type Status = "watchlist" | "watched" | "not_interested";

/** public.user_movies — one row per user per film. The signed-out localStorage
 *  store holds the same shape minus `user_id`, so syncing on sign-in is an
 *  upsert rather than a translation. */
export interface UserMovieRow {
  user_id: string;
  tmdb_id: number;
  status: Status;
  /** 1–10. The database rejects a rating on anything but a watched row. */
  rating: number | null;
  watched_at: string | null;
  tags: string[];
  notes: string | null;
  created_at: string;
  updated_at: string;
}

/** The client-side record: a user_movies row without the server-owned columns. */
export interface UserMovie {
  tmdb_id: number;
  status: Status;
  rating: number | null;
  watched_at: string | null;
  tags: string[];
  notes: string | null;
  created_at: string;
  updated_at: string;
}

/** A patch applied to one film's record. `null` status removes the record. */
export interface UserMoviePatch {
  status?: Status | null;
  rating?: number | null;
  watched_at?: string | null;
  tags?: string[];
  notes?: string | null;
}
