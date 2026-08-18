/** Explore — everything the user has logged, with filters that combine.
 *
 *  A combination being active at once is the normal case, not the exception, so
 *  the applied-filter row is the important half of this screen: every active
 *  filter is a removable token sitting beside the result count.
 *
 *  Two data facts drive the design. Films with no runtime are excluded by a
 *  time filter and say so, with their own opt-in — never folded into "0 min".
 *  And tags have no registry anywhere in the schema, so the vocabulary offered
 *  here is derived from the user's own rows. */

import { For, Show, createMemo, type JSX } from "solid-js";
import { createStore } from "solid-js/store";
import { A } from "@solidjs/router";
import { Button, Chip, type Tone } from "../components/ds/core";
import { Input, SegmentedControl, Select } from "../components/ds/forms";
import { EmptyState, RatingStrip } from "../components/ds/data";
import { Badge } from "../components/ds/core";
import { FilmCard } from "../components/FilmCard";
import { Poster } from "../components/Poster";
import { library, libraryLoading, libraryUnresolved } from "../lib/library";
import { countsByStatus, hasAnyLog, tagVocabulary } from "../lib/store";
import { GENRES, genreName } from "../lib/genres";
import { metaLine, runtime as fmtRuntime, year } from "../lib/format";
import type { Status } from "../types/db";
import type { LoggedFilm } from "../lib/library";

type StatusFilter = "all" | Status;
type Sort = "logged" | "score" | "release" | "title" | "runtime";
type Density = "Grid" | "List";
/** Genre chips are tri-state: neutral, included, excluded. */
type GenreMode = 1 | -1;

const YEAR_MIN = 1900;
const YEAR_MAX = new Date().getFullYear() + 1;
const RUNTIME_MIN = 60;
const RUNTIME_MAX = 240;

interface Filters {
  query: string;
  status: StatusFilter;
  minScore: number;
  maxScore: number;
  unscored: boolean;
  minRuntime: number;
  maxRuntime: number;
  unknownRuntime: boolean;
  yearFrom: number;
  yearTo: number;
  decades: boolean;
  genres: Record<number, GenreMode>;
  tags: string[];
  sort: Sort;
  density: Density;
}

const EMPTY_FILTERS: Filters = {
  query: "",
  status: "all",
  minScore: 1,
  maxScore: 10,
  unscored: false,
  minRuntime: RUNTIME_MIN,
  maxRuntime: RUNTIME_MAX,
  unknownRuntime: true,
  yearFrom: YEAR_MIN,
  yearTo: YEAR_MAX,
  decades: true,
  genres: {},
  tags: [],
  sort: "logged",
  density: "Grid",
};

const STATUS_OPTIONS: { value: StatusFilter; label: string; glyph: string }[] = [
  { value: "all", label: "All", glyph: "·" },
  { value: "watchlist", label: "Watchlist", glyph: "+" },
  { value: "watched", label: "Watched", glyph: "✓" },
  { value: "not_interested", label: "Not interested", glyph: "✕" },
];

const SORT_OPTIONS = [
  { value: "logged", label: "Recently logged" },
  { value: "score", label: "Score" },
  { value: "release", label: "Release date" },
  { value: "title", label: "Title" },
  { value: "runtime", label: "Runtime" },
];

const STATUS_TONE: Record<Status, Tone> = {
  watched: "positive",
  watchlist: "accent",
  not_interested: "neutral",
};

export default function Explore(): JSX.Element {
  const [filters, setFilters] = createStore<Filters>({ ...EMPTY_FILTERS });

  const counts = countsByStatus;

  const results = createMemo<LoggedFilm[]>(() => {
    const query = filters.query.trim().toLowerCase();
    const included = Object.entries(filters.genres)
      .filter(([, mode]) => mode === 1)
      .map(([id]) => Number(id));
    const excluded = Object.entries(filters.genres)
      .filter(([, mode]) => mode === -1)
      .map(([id]) => Number(id));

    const out = library().filter(({ film, record }) => {
      // "All" means everything the user has an opinion about except the films
      // they explicitly hid — those have their own filter and their own list.
      if (filters.status === "all") {
        if (record.status === "not_interested") return false;
      } else if (record.status !== filters.status) {
        return false;
      }

      if (query && !film.title.toLowerCase().includes(query)) return false;

      if (filters.unscored) {
        if (record.rating != null) return false;
      } else if (record.rating != null) {
        if (record.rating < filters.minScore || record.rating > filters.maxScore) return false;
      } else if (filters.minScore > 1 || filters.maxScore < 10) {
        return false;
      }

      if (film.runtime == null) {
        if (!filters.unknownRuntime) return false;
      } else if (film.runtime < filters.minRuntime || film.runtime > filters.maxRuntime) {
        return false;
      }

      const released = Number(year(film.release_date) ?? 0);
      if (released && (released < filters.yearFrom || released > filters.yearTo)) return false;

      if (included.length && !film.genre_ids.some((g) => included.includes(g))) return false;
      if (excluded.length && film.genre_ids.some((g) => excluded.includes(g))) return false;

      if (filters.tags.length && !record.tags.some((t) => filters.tags.includes(t))) return false;

      return true;
    });

    return out.sort((a, b) => {
      switch (filters.sort) {
        case "score":
          return (b.record.rating ?? -1) - (a.record.rating ?? -1);
        case "release":
          return (b.film.release_date ?? "").localeCompare(a.film.release_date ?? "");
        case "title":
          return a.film.title.localeCompare(b.film.title);
        case "runtime":
          // Unknown runtime sorts last rather than as zero.
          return (a.film.runtime ?? Number.MAX_SAFE_INTEGER) - (b.film.runtime ?? Number.MAX_SAFE_INTEGER);
        default:
          return (b.record.updated_at ?? "").localeCompare(a.record.updated_at ?? "");
      }
    });
  });

  /** Genres actually present in the log, with their counts. Offering the full
   *  TMDB list would mean nineteen chips, most of them dead. */
  const genreChips = createMemo(() => {
    const counted = new Map<number, number>();
    for (const { film } of library()) {
      for (const id of film.genre_ids) counted.set(id, (counted.get(id) ?? 0) + 1);
    }
    return [...counted.entries()]
      .filter(([id]) => GENRES[id])
      .sort((a, b) => b[1] - a[1])
      .map(([id, n]) => ({ id, name: genreName(id)!, count: n }));
  });

  interface Token {
    key: string;
    label: string;
    negative?: boolean;
    clear: () => void;
  }

  const applied = createMemo<Token[]>(() => {
    const tokens: Token[] = [];
    if (filters.query.trim()) {
      tokens.push({
        key: "query",
        label: `"${filters.query.trim()}"`,
        clear: () => setFilters("query", ""),
      });
    }
    if (filters.status !== "all") {
      const option = STATUS_OPTIONS.find((o) => o.value === filters.status);
      tokens.push({
        key: "status",
        label: option?.label ?? filters.status,
        clear: () => setFilters("status", "all"),
      });
    }
    if (filters.unscored) {
      tokens.push({ key: "unscored", label: "unscored", clear: () => setFilters("unscored", false) });
    } else if (filters.minScore > 1 || filters.maxScore < 10) {
      tokens.push({
        key: "score",
        label: `score ${filters.minScore}–${filters.maxScore}`,
        clear: () => setFilters({ minScore: 1, maxScore: 10 }),
      });
    }
    if (filters.minRuntime > RUNTIME_MIN || filters.maxRuntime < RUNTIME_MAX) {
      tokens.push({
        key: "runtime",
        label: `${fmtRuntime(filters.minRuntime)}–${fmtRuntime(filters.maxRuntime)}`,
        clear: () => setFilters({ minRuntime: RUNTIME_MIN, maxRuntime: RUNTIME_MAX }),
      });
    }
    if (!filters.unknownRuntime) {
      tokens.push({
        key: "unknown-runtime",
        label: "no unknown runtime",
        negative: true,
        clear: () => setFilters("unknownRuntime", true),
      });
    }
    if (filters.yearFrom > YEAR_MIN || filters.yearTo < YEAR_MAX) {
      tokens.push({
        key: "years",
        label: `${filters.yearFrom}–${filters.yearTo}`,
        clear: () => setFilters({ yearFrom: YEAR_MIN, yearTo: YEAR_MAX }),
      });
    }
    for (const [id, mode] of Object.entries(filters.genres)) {
      const name = genreName(Number(id)) ?? id;
      tokens.push({
        key: `genre-${id}`,
        label: `${mode === -1 ? "−" : "+"} ${name}`,
        negative: mode === -1,
        clear: () => setFilters("genres", Number(id), undefined!),
      });
    }
    for (const tag of filters.tags) {
      tokens.push({
        key: `tag-${tag}`,
        label: `#${tag}`,
        clear: () => setFilters("tags", (list) => list.filter((t) => t !== tag)),
      });
    }
    return tokens;
  });

  const clearAll = () => setFilters({ ...EMPTY_FILTERS, density: filters.density, sort: filters.sort });

  const toggleGenre = (id: number) => {
    const mode = filters.genres[id];
    if (mode === undefined) setFilters("genres", id, 1);
    else if (mode === 1) setFilters("genres", id, -1);
    else setFilters("genres", id, undefined!);
  };

  const toggleTag = (tag: string) =>
    setFilters("tags", (list) =>
      list.includes(tag) ? list.filter((t) => t !== tag) : [...list, tag],
    );

  const yearStep = () => (filters.decades ? 10 : 1);

  return (
    <div class="kl-page">
      <div class="kl-toolbar">
        <div style={{ display: "flex", "align-items": "center", gap: "var(--sp-4)", "flex-wrap": "wrap" }}>
          <Select
            options={SORT_OPTIONS}
            value={filters.sort}
            size="sm"
            aria-label="Sort"
            onChange={(event) => setFilters("sort", event.currentTarget.value as Sort)}
          />
          <SegmentedControl
            label="Density"
            options={["Grid", "List"] as const}
            value={filters.density}
            onChange={(value) => setFilters("density", value)}
          />
        </div>
      </div>

      <div class="kl-explore">
        <div class="kl-explore__results">
          <div class="kl-filters__applied">
            <div class="kl-filters__tokens">
              <span class="kl-filters__count">
                {results().length} film{results().length === 1 ? "" : "s"}
              </span>
              <For each={applied()}>
                {(token) => (
                  <Chip
                    state={token.negative ? "off" : "on"}
                    aria-label={`Clear ${token.label}`}
                    onPress={token.clear}
                  >
                    {token.label}
                    <span aria-hidden="true" class="kl-chip__remove">
                      ✕
                    </span>
                  </Chip>
                )}
              </For>
            </div>
            <Show when={applied().length > 0}>
              <Button size="sm" variant="ghost" onClick={clearAll}>
                Clear filters
              </Button>
            </Show>
          </div>

          <Show when={libraryUnresolved() > 0}>
            <span class="kl-meta">
              {libraryUnresolved()} logged films are not in the catalogue yet, so they are not
              listed here. Their records are safe.
            </span>
          </Show>

          <Show
            when={results().length > 0}
            fallback={
              <Show
                when={!libraryLoading()}
                fallback={
                  <div class="kl-grid">
                    <For each={Array.from({ length: 12 })}>
                      {() => (
                        <span
                          class="kl-skel"
                          style={{ "aspect-ratio": "var(--poster-ratio)", "border-radius": "var(--r-2)" }}
                        />
                      )}
                    </For>
                  </div>
                }
              >
                <div class="kl-panel">
                  <EmptyState
                    title={
                      !hasAnyLog()
                        ? "Nothing logged yet."
                        : applied().length
                          ? "No films match these filters."
                          : "Nothing in this view."
                    }
                    body={
                      !hasAnyLog()
                        ? "Films you log from the deck or from a search land here."
                        : applied().length
                          ? "Loosen one of them, or clear them all and start again."
                          : "Try another status."
                    }
                  >
                    <Show
                      when={applied().length && hasAnyLog()}
                      fallback={
                        <A class="kl-btn kl-btn--primary" href="/recommend">
                          Open the deck
                        </A>
                      }
                    >
                      <Button variant="primary" onClick={clearAll}>
                        Clear filters
                      </Button>
                    </Show>
                  </EmptyState>
                </div>
              </Show>
            }
          >
            <Show
              when={filters.density === "Grid"}
              fallback={
                <div class="kl-rows">
                  <For each={results()}>
                    {(entry) => (
                      <A class="kl-row" href={`/film/${entry.film.tmdb_id}`}>
                        <span class="kl-row__poster">
                          <Poster
                            title={entry.film.title}
                            year={year(entry.film.release_date)}
                            posterPath={entry.film.poster_path}
                            size="w92"
                          />
                        </span>
                        <span class="kl-row__text">
                          <span class="kl-row__title">{entry.film.title}</span>
                          <span class="kl-row__meta">{metaLine(entry.film, entry.record)}</span>
                        </span>
                        <span class="kl-row__end">
                          <Badge tone={STATUS_TONE[entry.record.status]}>
                            {entry.record.status === "watched"
                              ? "Watched"
                              : entry.record.status === "watchlist"
                                ? "Watchlist"
                                : "Not interested"}
                          </Badge>
                          <RatingStrip value={entry.record.rating} size="sm" />
                        </span>
                      </A>
                    )}
                  </For>
                </div>
              }
            >
              <div class="kl-grid">
                <For each={results()}>
                  {(entry) => <FilmCard film={entry.film} record={entry.record} />}
                </For>
              </div>
            </Show>
          </Show>
        </div>

        <aside class="kl-filters" aria-label="Filters">
          <div class="kl-filters__group">
            <Input
              placeholder="Title"
              size="sm"
              aria-label="Filter by title"
              value={filters.query}
              onInput={(event) => setFilters("query", event.currentTarget.value)}
            />
            <span class="kl-meta">
              This filters what you have logged. To find something new, use{" "}
              <A href="/search">search</A>.
            </span>
          </div>

          <div class="kl-filters__group">
            <span class="kl-eyebrow">Status</span>
            <div style={{ display: "grid", gap: "var(--sp-2)" }}>
              <For each={STATUS_OPTIONS}>
                {(option) => (
                  <button
                    type="button"
                    class="kl-statusrow"
                    aria-pressed={filters.status === option.value}
                    onClick={() => setFilters("status", option.value)}
                  >
                    <span aria-hidden="true" style={{ "font-family": "var(--font-mono)", "font-size": "11px", width: "12px", "text-align": "center" }}>
                      {option.glyph}
                    </span>
                    <span class="kl-statusrow__label">{option.label}</span>
                    <span class="kl-chip__count">
                      {option.value === "all"
                        ? counts().watched + counts().watchlist
                        : counts()[option.value]}
                    </span>
                  </button>
                )}
              </For>
            </div>
          </div>

          <div class="kl-filters__group">
            <div class="kl-filters__head">
              <span class="kl-eyebrow">My score</span>
              <span class="kl-filters__value">
                {filters.unscored ? "unscored" : `${filters.minScore} – ${filters.maxScore}`}
              </span>
            </div>
            <label class="kl-slider">
              <span class="kl-slider__edge">from</span>
              <input
                type="range"
                min={1}
                max={10}
                step={1}
                aria-label="Lowest score"
                value={filters.minScore}
                onInput={(event) => {
                  const value = Number(event.currentTarget.value);
                  setFilters({
                    minScore: value,
                    maxScore: Math.max(value, filters.maxScore),
                    unscored: false,
                  });
                }}
              />
            </label>
            <label class="kl-slider">
              <span class="kl-slider__edge">to</span>
              <input
                type="range"
                min={1}
                max={10}
                step={1}
                aria-label="Highest score"
                value={filters.maxScore}
                onInput={(event) => {
                  const value = Number(event.currentTarget.value);
                  setFilters({
                    maxScore: value,
                    minScore: Math.min(value, filters.minScore),
                    unscored: false,
                  });
                }}
              />
            </label>
            <Chip
              state={filters.unscored ? "on" : undefined}
              onPress={() => setFilters("unscored", !filters.unscored)}
            >
              Unscored only
            </Chip>
          </div>

          <div class="kl-filters__group">
            <div class="kl-filters__head">
              <span class="kl-eyebrow">Runtime</span>
              <span class="kl-filters__value">
                {fmtRuntime(filters.minRuntime)} – {fmtRuntime(filters.maxRuntime)}
              </span>
            </div>
            <label class="kl-slider">
              <span class="kl-slider__edge">from</span>
              <input
                type="range"
                min={RUNTIME_MIN}
                max={RUNTIME_MAX}
                step={5}
                aria-label="Shortest runtime"
                value={filters.minRuntime}
                onInput={(event) => {
                  const value = Number(event.currentTarget.value);
                  setFilters({
                    minRuntime: value,
                    maxRuntime: Math.max(value, filters.maxRuntime),
                  });
                }}
              />
            </label>
            <label class="kl-slider">
              <span class="kl-slider__edge">to</span>
              <input
                type="range"
                min={RUNTIME_MIN}
                max={RUNTIME_MAX}
                step={5}
                aria-label="Longest runtime"
                value={filters.maxRuntime}
                onInput={(event) => {
                  const value = Number(event.currentTarget.value);
                  setFilters({
                    maxRuntime: value,
                    minRuntime: Math.min(value, filters.minRuntime),
                  });
                }}
              />
            </label>
            {/* TMDB has no runtime for a lot of films. They get their own
                opt-in rather than being silently dropped by a time filter. */}
            <Chip
              state={filters.unknownRuntime ? "on" : "off"}
              onPress={() => setFilters("unknownRuntime", !filters.unknownRuntime)}
            >
              Include unknown runtime
            </Chip>
          </div>

          <div class="kl-filters__group">
            <div class="kl-filters__head">
              <span class="kl-eyebrow">Released</span>
              <span class="kl-filters__value">
                {filters.yearFrom} – {filters.yearTo}
              </span>
            </div>
            <SegmentedControl
              label="Release resolution"
              fullWidth
              options={["Decade", "Year"] as const}
              value={filters.decades ? "Decade" : "Year"}
              onChange={(value) => setFilters("decades", value === "Decade")}
            />
            <label class="kl-slider">
              <span class="kl-slider__edge">from</span>
              <input
                type="range"
                min={YEAR_MIN}
                max={YEAR_MAX}
                step={yearStep()}
                aria-label="Released from"
                value={filters.yearFrom}
                onInput={(event) => {
                  const value = Number(event.currentTarget.value);
                  setFilters({ yearFrom: value, yearTo: Math.max(value, filters.yearTo) });
                }}
              />
            </label>
            <label class="kl-slider">
              <span class="kl-slider__edge">to</span>
              <input
                type="range"
                min={YEAR_MIN}
                max={YEAR_MAX}
                step={yearStep()}
                aria-label="Released to"
                value={filters.yearTo}
                onInput={(event) => {
                  const value = Number(event.currentTarget.value);
                  setFilters({ yearTo: value, yearFrom: Math.min(value, filters.yearFrom) });
                }}
              />
            </label>
          </div>

          <div class="kl-filters__group">
            <div class="kl-filters__head">
              <span class="kl-eyebrow">Genre</span>
              <span class="kl-meta">tap: + then −</span>
            </div>
            <Show
              when={genreChips().length}
              fallback={<span class="kl-meta">No genres in the log yet.</span>}
            >
              <div style={{ display: "flex", "flex-wrap": "wrap", gap: "var(--sp-2)" }}>
                <For each={genreChips()}>
                  {(genre) => {
                    const mode = () => filters.genres[genre.id];
                    return (
                      <Chip
                        state={mode() === 1 ? "on" : mode() === -1 ? "off" : undefined}
                        mark={mode() === 1 ? "+" : mode() === -1 ? "−" : ""}
                        count={genre.count}
                        aria-label={
                          mode() === 1
                            ? `${genre.name} included`
                            : mode() === -1
                              ? `${genre.name} excluded`
                              : `${genre.name} — tap to include`
                        }
                        onPress={() => toggleGenre(genre.id)}
                      >
                        {genre.name}
                      </Chip>
                    );
                  }}
                </For>
              </div>
            </Show>
          </div>

          <div class="kl-filters__group">
            <span class="kl-eyebrow">My tags</span>
            <Show
              when={tagVocabulary().length}
              fallback={
                <span class="kl-meta">
                  No tags yet. Add them on a film page — they are yours, not a fixed list.
                </span>
              }
            >
              <div style={{ display: "flex", "flex-wrap": "wrap", gap: "var(--sp-2)" }}>
                <For each={tagVocabulary()}>
                  {([tag, n]) => (
                    <Chip
                      state={filters.tags.includes(tag) ? "on" : undefined}
                      count={n}
                      onPress={() => toggleTag(tag)}
                    >
                      {tag}
                    </Chip>
                  )}
                </For>
              </div>
            </Show>
          </div>
        </aside>
      </div>
    </div>
  );
}
