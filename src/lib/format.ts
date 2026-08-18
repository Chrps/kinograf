/** Numeric and text formatting. These are the design system's conventions from
 *  tokens/data.css, in one place so no screen re-invents them.
 *
 *  The rule that matters most: absent data is `––`, never `0` and never blank.
 *  `runtime` is missing for a large share of the catalogue, so every runtime
 *  goes through here. */

import { genreShort } from "./genres";
import type { MovieRow, UserMovie } from "../types/db";

/** Two en-dashes, matching --num-empty. */
export const EMPTY = "––";

export function year(release_date: string | null): string | null {
  return release_date ? release_date.slice(0, 4) : null;
}

/** `1h 52m` — never `112 min`, never `01:52` (that reads as a clock). */
export function runtime(minutes: number | null): string {
  if (minutes == null || minutes <= 0) return EMPTY;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (!h) return `${m}m`;
  return m ? `${h}h ${m}m` : `${h}h`;
}

/** Compact form for a column that is already scoped to runtimes. */
export function runtimeShort(minutes: number | null): string {
  return minutes == null || minutes <= 0 ? EMPTY : `${minutes}m`;
}

/** Aggregates keep hours — `214h 30m`, never converted to days. */
export function runtimeTotal(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return m ? `${count(h)}h ${m}m` : `${count(h)}h`;
}

/** Thin comma grouping from four digits up. */
export function count(n: number): string {
  return n.toLocaleString("en-GB");
}

/** One decimal from 10,000 up: `12.4k`. */
export function countLarge(n: number): string {
  if (n < 10_000) return count(n);
  return `${(n / 1000).toFixed(1)}k`;
}

/** Always one decimal; the `/10` is implied by the strip. */
export function rating(value: number | null): string {
  return value == null ? EMPTY : Number(value).toFixed(1);
}

/** Two decimals, and only for a computed average. */
export function ratingAverage(value: number | null): string {
  return value == null ? EMPTY : Number(value).toFixed(2);
}

/** ISO, sortable, no locale guessing. */
export function today(): string {
  return new Date().toISOString().slice(0, 10);
}

/** `08 Nov 2024` — for a human reading a log row, not for a column. */
const MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];

export function dateLog(iso: string | null): string {
  if (!iso) return EMPTY;
  const [y, m, d] = iso.slice(0, 10).split("-");
  const month = MONTHS[Number(m) - 1];
  if (!y || !month || !d) return EMPTY;
  return `${d} ${month} ${y}`;
}

/** ISO 639-1 upper-cased. TMDB uses `cn`/`zh` for Chinese; both are shown as ZH
 *  so the two do not read as different languages. */
export function language(code: string | null): string {
  if (!code) return EMPTY;
  if (code === "cn") return "ZH";
  return code.toUpperCase();
}

/** Relative age, for "Cached · 3d old" style notes. Stated, never hidden. */
export function age(iso: string | null): string {
  if (!iso) return EMPTY;
  const then = Date.parse(iso);
  if (Number.isNaN(then)) return EMPTY;
  const seconds = Math.max(0, Math.round((Date.now() - then) / 1000));
  if (seconds < 60) return "just now";
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  return `${Math.round(hours / 24)}d ago`;
}

/** The metadata line under a title: year · runtime · first genre · language,
 *  and the logged date when there is one. Separator is `·` per the system. */
export function metaLine(film: MovieRow, record?: UserMovie | null): string {
  const parts = [
    year(film.release_date) ?? EMPTY,
    runtimeShort(film.runtime),
    (film.genre_ids.length ? genreShort(film.genre_ids[0]!) : null) ?? EMPTY,
    language(film.original_language),
  ];
  if (record?.status === "watched" && record.watched_at) {
    parts.push(`logged ${record.watched_at}`);
  }
  return parts.join(" · ");
}

/** Title initials for the missing-poster fallback: a Kinograf object, not an
 *  error glyph. Words of three letters or more, up to three of them. */
export function initials(title: string): string {
  const words = title.split(/\s+/).filter((w) => w.length > 2);
  const picked = (words.length ? words : title.split(/\s+/))
    .slice(0, 3)
    .map((w) => w[0] ?? "")
    .join("")
    .toUpperCase();
  return picked || (title[0] ?? "?").toUpperCase();
}

export const STATUS_LABEL: Record<string, string> = {
  watchlist: "Watchlist",
  watched: "Watched",
  not_interested: "Not interested",
};

export const STATUS_GLYPH: Record<string, string> = {
  watchlist: "+",
  watched: "✓",
  not_interested: "✕",
};
