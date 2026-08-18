/** The recommender: pure functions over plain data.
 *
 *  Nothing here touches the network, the DOM or a Solid signal, so the whole
 *  thing can be reasoned about — and tested — with two plain arrays. The screen
 *  fetches a candidate pool and hands it in; this module only ranks.
 *
 *  The model is deliberately simple and explainable, because a deck that cannot
 *  say *why* a film is in front of you is a worse product than one that ranks
 *  slightly better. Every recommendation carries its reason. */

import type { MovieRow, UserMovie } from "../types/db";
import { genreName } from "./genres";

export interface RecommenderOptions {
  /** The last 90 days count double. */
  weightRecent: boolean;
  /** Include films under 200 votes — more obscure, less reliable scores. */
  includeObscure: boolean;
  /** Prefer films that fit the runtime the user usually manages. */
  respectRuntimeBudget: boolean;
}

export const DEFAULT_OPTIONS: RecommenderOptions = {
  weightRecent: true,
  includeObscure: false,
  respectRuntimeBudget: true,
};

export interface TasteProfile {
  /** Mean score of the films the user rated in each genre, minus their overall
   *  mean. Positive means "you like this more than you like films generally". */
  genreBias: Map<number, number>;
  /** How many rated films back each genre — a bias from one film is noise. */
  genreSupport: Map<number, number>;
  /** The best-rated film the user has logged in each genre, for the reason line. */
  genreExemplar: Map<number, { title: string; rating: number }>;
  meanRating: number;
  sampleSize: number;
  /** Median runtime of what they actually watch, when known. */
  typicalRuntime: number | null;
}

const RECENT_DAYS = 90;

function recencyWeight(record: UserMovie, weightRecent: boolean): number {
  if (!weightRecent || !record.watched_at) return 1;
  const days = (Date.now() - Date.parse(record.watched_at)) / 86_400_000;
  return Number.isNaN(days) || days > RECENT_DAYS ? 1 : 2;
}

function median(values: number[]): number | null {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2) return sorted[mid]!;
  return ((sorted[mid - 1]! + sorted[mid]!) / 2);
}

/** Build a taste profile from the user's own scored films. Unscored watched
 *  films say nothing about preference, so they are not used here. */
export function buildProfile(
  records: UserMovie[],
  films: Record<number, MovieRow>,
  options: RecommenderOptions = DEFAULT_OPTIONS,
): TasteProfile {
  const rated = records.filter(
    (r) => r.status === "watched" && r.rating != null && films[r.tmdb_id],
  );

  let weightSum = 0;
  let ratingSum = 0;
  for (const r of rated) {
    const w = recencyWeight(r, options.weightRecent);
    weightSum += w;
    ratingSum += r.rating! * w;
  }
  const meanRating = weightSum ? ratingSum / weightSum : 0;

  const genreSum = new Map<number, number>();
  const genreWeight = new Map<number, number>();
  const genreSupport = new Map<number, number>();
  const genreExemplar = new Map<number, { title: string; rating: number }>();

  for (const r of rated) {
    const film = films[r.tmdb_id]!;
    const w = recencyWeight(r, options.weightRecent);
    for (const g of film.genre_ids) {
      genreSum.set(g, (genreSum.get(g) ?? 0) + r.rating! * w);
      genreWeight.set(g, (genreWeight.get(g) ?? 0) + w);
      genreSupport.set(g, (genreSupport.get(g) ?? 0) + 1);
      const best = genreExemplar.get(g);
      if (!best || r.rating! > best.rating) {
        genreExemplar.set(g, { title: film.title, rating: r.rating! });
      }
    }
  }

  const genreBias = new Map<number, number>();
  for (const [g, sum] of genreSum) {
    const w = genreWeight.get(g)!;
    genreBias.set(g, sum / w - meanRating);
  }

  const runtimes = records
    .filter((r) => r.status === "watched")
    .map((r) => films[r.tmdb_id]?.runtime)
    .filter((v): v is number => typeof v === "number" && v > 0);

  return {
    genreBias,
    genreSupport,
    genreExemplar,
    meanRating,
    sampleSize: rated.length,
    typicalRuntime: median(runtimes),
  };
}

export interface Recommendation {
  film: MovieRow;
  score: number;
  /** Shown under the poster. Never a bare number — it has to read as a sentence. */
  reason: string;
}

/** A genre needs this many rated films behind it before its bias is trusted. */
const MIN_SUPPORT = 2;

/** Score one candidate. Returns the ranking score and the sentence explaining
 *  it, so a screen never has to reconstruct the reasoning. */
export function scoreFilm(
  film: MovieRow,
  profile: TasteProfile,
  options: RecommenderOptions = DEFAULT_OPTIONS,
): Recommendation {
  // The crowd's opinion, normalised to roughly -1…+1 around a 6.5 baseline.
  const crowd = ((film.vote_average ?? 6.5) - 6.5) / 3.5;

  // Confidence in that opinion. A 7.9 off 90 votes is a weaker signal than a
  // 7.4 off 9,000, so a thin vote count pulls the crowd term toward neutral.
  const confidence = Math.min(1, Math.log10(Math.max(film.vote_count, 1) + 1) / 3.5);

  let taste = 0;
  let matched = 0;
  let bestGenre: number | null = null;
  let bestBias = 0;
  for (const g of film.genre_ids) {
    const support = profile.genreSupport.get(g) ?? 0;
    if (support < MIN_SUPPORT) continue;
    const bias = profile.genreBias.get(g) ?? 0;
    taste += bias;
    matched += 1;
    if (Math.abs(bias) > Math.abs(bestBias)) {
      bestBias = bias;
      bestGenre = g;
    }
  }
  // Mean rather than sum: a film tagged with five genres should not outrank a
  // sharply-defined one just for being vague.
  taste = matched ? taste / matched : 0;

  let runtimeFit = 0;
  if (options.respectRuntimeBudget && profile.typicalRuntime != null && film.runtime != null) {
    // Half an hour either side of what they usually watch is free; beyond that
    // it costs a little. A missing runtime costs nothing — it is not evidence.
    const drift = Math.abs(film.runtime - profile.typicalRuntime);
    runtimeFit = -Math.max(0, drift - 30) / 120;
  }

  const popularity = Math.min(1, Math.log10(Math.max(film.popularity ?? 1, 1) + 1) / 3);

  const score =
    taste * 1.0 + crowd * confidence * 0.6 + runtimeFit * 0.3 + popularity * 0.1;

  return { film, score, reason: reasonFor(film, profile, bestGenre, bestBias) };
}

function reasonFor(
  film: MovieRow,
  profile: TasteProfile,
  bestGenre: number | null,
  bestBias: number,
): string {
  if (profile.sampleSize === 0) {
    return "Widely seen — score it if you have.";
  }
  if (bestGenre != null && bestBias > 0.3) {
    const exemplar = profile.genreExemplar.get(bestGenre);
    const name = genreName(bestGenre)?.toLowerCase() ?? "this kind of film";
    return exemplar
      ? `Because you scored ${exemplar.title} ${exemplar.rating} in ${name}.`
      : `Because you rate ${name} above your average.`;
  }
  if (bestGenre != null && bestBias < -0.3) {
    const name = genreName(bestGenre)?.toLowerCase() ?? "this kind of film";
    return `Outside your usual ${name} — offered as a change.`;
  }
  if ((film.vote_count ?? 0) > 3000) {
    return "Widely seen and highly rated, and not in your log.";
  }
  return "New to your log.";
}

export interface DeckOptions extends RecommenderOptions {
  /** Films skipped this session. No opinion was expressed, so they may come
   *  back — just not immediately. */
  skipped?: number[];
  limit?: number;
}

/** Rank a candidate pool into a deck.
 *
 *  Anything already in the log is out: `not_interested` permanently (that is
 *  what the action means), `watchlist` and `watched` because recommending a
 *  film the user has already decided about wastes the one card on screen. */
export function buildDeck(
  candidates: MovieRow[],
  records: Record<number, UserMovie>,
  profile: TasteProfile,
  options: DeckOptions = DEFAULT_OPTIONS,
): Recommendation[] {
  const skipped = new Set(options.skipped ?? []);
  const limit = options.limit ?? 60;

  const eligible = candidates.filter((film) => {
    if (records[film.tmdb_id]) return false;
    if (skipped.has(film.tmdb_id)) return false;
    if (!options.includeObscure && film.vote_count < 200) return false;
    return true;
  });

  // Cold start: no profile to rank against, so lead with films a lot of people
  // have seen. The point of the first session is to collect scores, not to be
  // clever about a preference that does not exist yet.
  if (profile.sampleSize === 0) {
    return eligible
      .sort((a, b) => b.vote_count - a.vote_count)
      .slice(0, limit)
      .map((film) => ({
        film,
        score: film.vote_count,
        reason: "Widely seen — score it if you have.",
      }));
  }

  return eligible
    .map((film) => scoreFilm(film, profile, options))
    .sort((a, b) => b.score - a.score)
    .slice(0, limit);
}
