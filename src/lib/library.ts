/** The user's log joined to catalogue rows.
 *
 *  `user_movies` deliberately has no foreign key to `movies`, so a logged film
 *  may not be in the catalogue at all — obscure enough that the backfill never
 *  reached it, or added straight from a TMDB search. The join is therefore a
 *  left join: records without a film row are counted separately rather than
 *  silently dropped, because "22 films logged, 21 shown" is honest and
 *  "21 films logged" is not. */

import { createMemo, createResource, createRoot } from "solid-js";
import { films, loadFilms } from "./catalogue";
import { allRecords } from "./store";
import type { MovieRow, UserMovie } from "../types/db";

export interface LoggedFilm {
  film: MovieRow;
  record: UserMovie;
}

const shared = createRoot(() => {
  const ids = createMemo(() => allRecords().map((r) => r.tmdb_id));

  // Films already cached resolve immediately; only ids this device has never
  // seen cost a request.
  const [fetched] = createResource(ids, (list) => loadFilms(list));

  const entries = createMemo<LoggedFilm[]>(() => {
    // Depend on the fetch so the list fills in as rows arrive.
    void fetched.state;
    const out: LoggedFilm[] = [];
    for (const record of allRecords()) {
      const film = films[record.tmdb_id];
      if (film) out.push({ film, record });
    }
    return out;
  });

  const unresolved = createMemo(() => allRecords().length - entries().length);

  return {
    entries,
    unresolved,
    loading: () => fetched.loading,
    error: () => fetched.error as Error | undefined,
  };
});

export const library = shared.entries;
/** How many logged films the catalogue could not supply metadata for. */
export const libraryUnresolved = shared.unresolved;
export const libraryLoading = shared.loading;
export const libraryError = shared.error;

export const watched = createRoot(() =>
  createMemo(() => library().filter((e) => e.record.status === "watched")),
);

export const watchlist = createRoot(() =>
  createMemo(() => library().filter((e) => e.record.status === "watchlist")),
);

export const notInterested = createRoot(() =>
  createMemo(() => library().filter((e) => e.record.status === "not_interested")),
);
