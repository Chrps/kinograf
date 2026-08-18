/** Watchlist — everything marked "want to see".
 *
 *  This is a separate screen rather than a saved Explore preset because it does
 *  two things Explore does not: it orders by what to watch *next* (the
 *  recommender's own profile, applied to films already chosen) and it answers
 *  "I have 90 minutes". Without those it would not earn the tab.
 *
 *  Films with no runtime cannot honour a time budget, so they are excluded from
 *  one and get their own option rather than being quietly dropped. */

import { For, Show, createMemo, type JSX } from "solid-js";
import { A } from "@solidjs/router";
import { Badge, Button, Rule } from "../components/ds/core";
import { SegmentedControl } from "../components/ds/forms";
import { EmptyState } from "../components/ds/data";
import { Poster } from "../components/Poster";
import { createSignal } from "solid-js";
import { films } from "../lib/catalogue";
import { library, watchlist } from "../lib/library";
import { allRecords, recordFor, setRecord } from "../lib/store";
import { buildProfile, scoreFilm } from "../lib/recommender";
import { recommenderOptions } from "../lib/settings";
import { flash, pushUndo } from "../lib/toast";
import { metaLine, runtimeShort, today, year } from "../lib/format";

const BUDGETS = ["Any", "≤ 90m", "≤ 120m", "Unknown"] as const;
type Budget = (typeof BUDGETS)[number];

export default function Watchlist(): JSX.Element {
  const [budget, setBudget] = createSignal<Budget>("Any");
  const [density, setDensity] = createSignal<"List" | "Grid">("List");

  const profile = createMemo(() => buildProfile(allRecords(), films, recommenderOptions()));

  const ordered = createMemo(() => {
    const options = recommenderOptions();
    const scored = watchlist().map((entry) => ({
      ...entry,
      fit: scoreFilm(entry.film, profile(), options).score,
    }));
    return scored.sort((a, b) => b.fit - a.fit);
  });

  const shown = createMemo(() => {
    const list = ordered();
    switch (budget()) {
      case "≤ 90m":
        return list.filter((e) => e.film.runtime != null && e.film.runtime <= 90);
      case "≤ 120m":
        return list.filter((e) => e.film.runtime != null && e.film.runtime <= 120);
      case "Unknown":
        return list.filter((e) => e.film.runtime == null);
      default:
        return list;
    }
  });

  const markWatched = (tmdb_id: number) => {
    const previous = recordFor(tmdb_id);
    setRecord(tmdb_id, { status: "watched", watched_at: today() });
    pushUndo(tmdb_id, previous);
    flash("Marked watched. Score it on the film page.");
  };

  const budgetNote = () => {
    switch (budget()) {
      case "Any":
        return "Ordered by what to watch next: closest to your recent scores first.";
      case "Unknown":
        return "TMDB has no runtime for these. They are listed here rather than hidden by a time filter.";
      default:
        return "Films with no runtime are excluded from a time budget. Choose “Unknown” to see them.";
    }
  };

  return (
    <div class="kl-page">
      <div class="kl-toolbar">
        <div style={{ display: "flex", "align-items": "center", gap: "var(--sp-4)" }}>
          <span class="kl-meta">
            {shown().length} of {watchlist().length} shown
          </span>
          <SegmentedControl
            label="Density"
            options={["List", "Grid"] as const}
            value={density()}
            onChange={setDensity}
          />
        </div>
      </div>

      <section class="kl-panel">
        <div
          style={{
            display: "flex",
            "align-items": "center",
            "justify-content": "space-between",
            gap: "var(--sp-5)",
            "flex-wrap": "wrap",
          }}
        >
          <span style={{ color: "var(--text-max)" }}>I have</span>
          <SegmentedControl
            label="Time budget"
            options={BUDGETS}
            value={budget()}
            onChange={setBudget}
          />
        </div>
        <span class="kl-meta">{budgetNote()}</span>
      </section>

      <Show
        when={shown().length > 0}
        fallback={
          <div class="kl-panel">
            <EmptyState
              title={
                watchlist().length === 0 ? "Watchlist is empty." : "Nothing fits that budget."
              }
              body={
                watchlist().length === 0
                  ? "Films you add from the deck or a search land here."
                  : "Widen the budget, or check the films with no runtime."
              }
            >
              <Show
                when={watchlist().length === 0}
                fallback={
                  <Button variant="primary" onClick={() => setBudget("Any")}>
                    Clear the budget
                  </Button>
                }
              >
                <A class="kl-btn kl-btn--primary" href="/recommend">
                  Open the deck
                </A>
              </Show>
            </EmptyState>
          </div>
        }
      >
        <Show
          when={density() === "List"}
          fallback={
            <div class="kl-grid">
              <For each={shown()}>
                {(entry, index) => (
                  <A class="kl-tile" href={`/film/${entry.film.tmdb_id}`}>
                    <Poster
                      title={entry.film.title}
                      year={year(entry.film.release_date)}
                      posterPath={entry.film.poster_path}
                      size="w342"
                      status="watchlist"
                    />
                    <span class="kl-tile__caption">
                      <span class="kl-tile__title">{entry.film.title}</span>
                      <span class="kl-tile__meta">
                        <span
                          style={{
                            color:
                              entry.film.runtime == null
                                ? "var(--caution)"
                                : entry.film.runtime <= 90
                                  ? "var(--positive)"
                                  : "var(--text-muted)",
                          }}
                        >
                          {runtimeShort(entry.film.runtime)}
                        </span>
                        <span>#{String(index() + 1).padStart(2, "0")}</span>
                      </span>
                    </span>
                  </A>
                )}
              </For>
            </div>
          }
        >
          <div class="kl-rows">
            <For each={shown()}>
              {(entry, index) => (
                <div
                  class="kl-row"
                  style={{ "grid-template-columns": "28px 36px minmax(0,1fr) auto", cursor: "default" }}
                >
                  <span class="kl-row__meta">{String(index() + 1).padStart(2, "0")}</span>
                  <span class="kl-row__poster">
                    <Poster
                      title={entry.film.title}
                      year={year(entry.film.release_date)}
                      posterPath={entry.film.poster_path}
                      size="w154"
                    />
                  </span>
                  <A
                    class="kl-row__text"
                    href={`/film/${entry.film.tmdb_id}`}
                    style={{ "text-decoration": "none", color: "inherit" }}
                  >
                    <span class="kl-row__title">{entry.film.title}</span>
                    <span class="kl-row__meta">{metaLine(entry.film, entry.record)}</span>
                  </A>
                  <span class="kl-row__end">
                    <Badge
                      mono
                      tone={
                        entry.film.runtime == null
                          ? "caution"
                          : entry.film.runtime <= 90
                            ? "positive"
                            : "neutral"
                      }
                    >
                      {runtimeShort(entry.film.runtime)}
                    </Badge>
                    <Button size="sm" onClick={() => markWatched(entry.film.tmdb_id)}>
                      Watched
                    </Button>
                  </span>
                </div>
              )}
            </For>
          </div>
        </Show>
      </Show>

      <Show when={library().length > 0 && watchlist().length > 0}>
        <>
          <Rule label="Why this order" tick />
          <span class="kl-meta">
            Ranked by the same profile the deck uses — genre bias from what you have scored,
            adjusted for the runtimes you actually finish.
          </span>
        </>
      </Show>
    </div>
  );
}
