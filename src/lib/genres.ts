/** TMDB's fixed genre list. The catalogue stores numeric ids only (there is no
 *  genres table and no sub-genres), so the mapping lives client-side. */
export const GENRES: Record<number, string> = {
  28: "Action",
  12: "Adventure",
  16: "Animation",
  35: "Comedy",
  80: "Crime",
  99: "Documentary",
  18: "Drama",
  10751: "Family",
  14: "Fantasy",
  36: "History",
  27: "Horror",
  10402: "Music",
  9648: "Mystery",
  10749: "Romance",
  878: "Science Fiction",
  10770: "TV Movie",
  53: "Thriller",
  10752: "War",
  37: "Western",
};

/** Short forms for the places a genre sits in a dense metadata line. */
const SHORT: Record<number, string> = {
  878: "Sci-Fi",
  10751: "Family",
  10770: "TV Movie",
};

export function genreName(id: number): string | null {
  return GENRES[id] ?? null;
}

export function genreShort(id: number): string | null {
  return SHORT[id] ?? GENRES[id] ?? null;
}

export function genreNames(ids: number[]): string[] {
  const out: string[] = [];
  for (const id of ids) {
    const name = GENRES[id];
    if (name) out.push(name);
  }
  return out;
}

export const GENRE_IDS: number[] = Object.keys(GENRES).map(Number);
