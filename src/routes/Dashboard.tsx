/** Dashboard — the viewing stats, and the entry points into everything else.
 *
 *  Two honesty rules govern this screen. Runtime is missing for a lot of the
 *  catalogue, so the hours figure says what it was computed from rather than
 *  quietly treating unknown as zero. And months before the log began are drawn
 *  as hatched slots, not empty bars, because a gap in a chart reads as zero. */

import { For, Show, createMemo, type JSX } from "solid-js";
import { A } from "@solidjs/router";
import { Rule } from "../components/ds/core";
import { EmptyState, RatingStrip, Sparkbar, StatCard } from "../components/ds/data";
import { COLD_START_THRESHOLD, hasAnyLog, scoredCount } from "../lib/store";
import { library, libraryLoading, watched } from "../lib/library";
import { genreName } from "../lib/genres";
import { EMPTY, count, dateLog, metaLine, ratingAverage } from "../lib/format";

const MONTH_LABELS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export default function Dashboard(): JSX.Element {
  const withRuntime = createMemo(() => watched().filter((e) => e.film.runtime != null));
  const missingRuntime = createMemo(() => watched().length - withRuntime().length);

  const minutes = createMemo(() =>
    withRuntime().reduce((total, e) => total + (e.film.runtime ?? 0), 0),
  );

  const scored = createMemo(() => watched().filter((e) => e.record.rating != null));

  const meanScore = createMemo(() => {
    const list = scored();
    if (!list.length) return null;
    return list.reduce((total, e) => total + (e.record.rating ?? 0), 0) / list.length;
  });

  const thisYear = createMemo(() => {
    const year = String(new Date().getFullYear());
    return watched().filter((e) => e.record.watched_at?.startsWith(year)).length;
  });

  const lastYear = createMemo(() => {
    const year = String(new Date().getFullYear() - 1);
    return watched().filter((e) => e.record.watched_at?.startsWith(year)).length;
  });

  const genreBars = createMemo(() => {
    const counts = new Map<number, number>();
    for (const entry of watched()) {
      for (const id of entry.film.genre_ids) counts.set(id, (counts.get(id) ?? 0) + 1);
    }
    const rows = [...counts.entries()]
      .map(([id, n]) => ({ name: genreName(id) ?? EMPTY, count: n }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 7);
    const max = Math.max(1, ...rows.map((r) => r.count));
    return rows.map((r) => ({ ...r, width: Math.round((r.count / max) * 100) }));
  });

  const distribution = createMemo(() => {
    const buckets = Array.from({ length: 10 }, () => 0);
    for (const entry of scored()) {
      const value = entry.record.rating!;
      buckets[value - 1] = (buckets[value - 1] ?? 0) + 1;
    }
    const max = Math.max(1, ...buckets);
    return buckets.map((n, i) => ({
      score: i + 1,
      count: n,
      height: Math.max(2, Math.round((n / max) * 84)),
    }));
  });

  const median = createMemo(() => {
    const values = scored()
      .map((e) => e.record.rating!)
      .sort((a, b) => a - b);
    if (!values.length) return null;
    const mid = Math.floor(values.length / 2);
    return values.length % 2 ? values[mid]! : (values[mid - 1]! + values[mid]!) / 2;
  });

  /** Twelve months back. A month before the first logged film is `null` —
   *  no data — which the sparkbar hatches rather than drawing as zero. */
  const activity = createMemo(() => {
    const now = new Date();
    const dates = watched()
      .map((e) => e.record.watched_at)
      .filter((d): d is string => Boolean(d))
      .sort();
    const first = dates[0] ?? null;

    const values: (number | null)[] = [];
    const labels: string[] = [];
    for (let back = 11; back >= 0; back -= 1) {
      const date = new Date(now.getFullYear(), now.getMonth() - back, 1);
      const key = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
      labels.push(`${MONTH_LABELS[date.getMonth()]} ${date.getFullYear()}`);
      if (!first || key < first.slice(0, 7)) {
        values.push(null);
      } else {
        values.push(watched().filter((e) => e.record.watched_at?.startsWith(key)).length);
      }
    }
    return { values, labels };
  });

  const recent = createMemo(() =>
    [...watched()]
      .sort((a, b) => (b.record.watched_at ?? "").localeCompare(a.record.watched_at ?? ""))
      .slice(0, 5),
  );

  return (
    <div class="kl-page">
      {/* No page title: the nav rail already marks which screen this is, with an
          accent edge, a fill and a weight step. A heading repeating it is the
          same fact stated twice. */}
      <div class="kl-toolbar">
        <A class="kl-btn kl-btn--primary kl-btn--sm" href="/recommend">
          Recommend
        </A>
        <A class="kl-btn kl-btn--sm" href="/explore">
          Explore
        </A>
      </div>

      <Show
        when={hasAnyLog()}
        fallback={
          <div class="kl-panel">
            <EmptyState
              title="Nothing logged yet."
              body="Score a few films you have already seen and the dashboard fills in. Ten is enough for recommendations."
            >
              <A class="kl-btn kl-btn--primary" href="/recommend">
                Start scoring
              </A>
            </EmptyState>
            <div style={{ "max-width": "520px", margin: "0 auto", display: "grid", gap: "var(--sp-3)" }}>
              <div
                style={{
                  display: "flex",
                  "justify-content": "space-between",
                  "font-family": "var(--font-mono)",
                  "font-size": "var(--t-data-s-size)",
                  color: "var(--text-muted)",
                }}
              >
                <span>
                  {scoredCount()} / {COLD_START_THRESHOLD} scored
                </span>
                <span>Recommender locked</span>
              </div>
              {/* The strip as a progress bar: the same object as a rating. */}
              <div style={{ display: "flex", gap: "1px", height: "4px" }}>
                <For each={Array.from({ length: COLD_START_THRESHOLD })}>
                  {(_, index) => (
                    <span
                      style={{
                        flex: "1 1 0",
                        height: "4px",
                        background: index() < scoredCount() ? "var(--accent)" : "transparent",
                        "background-image":
                          index() < scoredCount() ? "none" : "var(--chart-missing)",
                        border: "1px solid var(--border-hairline)",
                      }}
                    />
                  )}
                </For>
              </div>
            </div>
          </div>
        }
      >
        <div class="kl-stats">
          <StatCard
            label="Films watched"
            value={String(watched().length)}
            note="all time"
            loading={libraryLoading() && watched().length === 0}
            size="lg"
          />
          <StatCard
            label="Hours watched"
            value={String(Math.round(minutes() / 60))}
            unit="h"
            note={
              missingRuntime()
                ? `from ${withRuntime().length} films · ${missingRuntime()} have no runtime`
                : "every film has a runtime"
            }
            loading={libraryLoading() && watched().length === 0}
            size="lg"
          />
          <StatCard
            label="Mean score"
            value={meanScore() == null ? null : ratingAverage(meanScore())}
            note={`${scored().length} scored · ${watched().length - scored().length} unscored`}
            loading={libraryLoading() && watched().length === 0}
            size="lg"
          />
          <StatCard
            label="This year"
            value={String(thisYear())}
            note={
              lastYear()
                ? `${thisYear() - lastYear() >= 0 ? "+" : ""}${thisYear() - lastYear()} on last year`
                : "first year logged"
            }
            loading={libraryLoading() && watched().length === 0}
            size="lg"
          />
        </div>

        <div class="kl-two">
          <section class="kl-panel">
            <Rule label="Genres" tick />
            <Show
              when={genreBars().length}
              fallback={<span class="kl-meta">Not enough data yet — log a few more films.</span>}
            >
              <div class="kl-bars">
                <For each={genreBars()}>
                  {(bar) => (
                    <div class="kl-bars__row">
                      <span class="kl-bars__name" title={bar.name}>
                        {bar.name}
                      </span>
                      <span class="kl-bars__track">
                        <span class="kl-bars__fill" style={{ width: `${bar.width}%` }} />
                      </span>
                      <span class="kl-bars__count">{bar.count}</span>
                    </div>
                  )}
                </For>
              </div>
            </Show>
          </section>

          <section class="kl-panel">
            <Rule label="Score distribution" tick />
            <div class="kl-hist">
              <For each={distribution()}>
                {(bucket) => (
                  <span class="kl-hist__col" title={`${bucket.score} · ${bucket.count} films`}>
                    <span
                      class="kl-hist__bar"
                      data-high={bucket.score >= 8 ? "true" : "false"}
                      style={{ height: `${bucket.height}px` }}
                    />
                    <span class="kl-hist__tick">{bucket.score}</span>
                  </span>
                )}
              </For>
            </div>
            <div style={{ display: "flex", "justify-content": "space-between" }}>
              <span class="kl-meta">{watched().length - scored().length} unscored</span>
              <span class="kl-meta">
                median {median() == null ? EMPTY : ratingAverage(median()).replace(/\.00$/, "")}
              </span>
            </div>
          </section>
        </div>

        <section class="kl-panel">
          <Rule label="Activity · 12 months" tick />
          <Sparkbar
            values={activity().values}
            labels={activity().labels}
            height={56}
            highlightIndex={11}
          />
          <span class="kl-meta">Hatched months are before the log began — not zero.</span>
        </section>

        <section style={{ display: "grid", gap: "var(--sp-5)" }}>
          <Rule label="Recent logs" tick />
          <Show
            when={recent().length}
            fallback={
              <div class="kl-panel">
                <EmptyState
                  title="Nothing watched yet."
                  body="Films you mark watched appear here, most recent first."
                />
              </div>
            }
          >
            <div class="kl-rows">
              <For each={recent()}>
                {(entry) => (
                  <A
                    class="kl-row"
                    href={`/film/${entry.film.tmdb_id}`}
                    style={{ "grid-template-columns": "minmax(0,1fr) auto" }}
                  >
                    <span class="kl-row__text">
                      <span class="kl-row__title">{entry.film.title}</span>
                      <span class="kl-row__meta">{metaLine(entry.film, entry.record)}</span>
                    </span>
                    <span class="kl-row__end">
                      <RatingStrip value={entry.record.rating} size="sm" />
                    </span>
                  </A>
                )}
              </For>
            </div>
          </Show>
        </section>

        <Show when={library().length === 0 && !libraryLoading()}>
          <span class="kl-meta">
            The log has {count(watched().length)} films but the catalogue could not be reached,
            so metadata is missing. Everything you logged is safe on this device.
          </span>
        </Show>
      </Show>

      <Show when={recent().length > 0}>
        <span class="kl-meta">Last logged {dateLog(recent()[0]?.record.watched_at ?? null)}.</span>
      </Show>

      {/* Kept mounted so the primary action is reachable at the bottom of a
          long dashboard on a phone. */}
      <Show when={hasAnyLog()}>
        <div style={{ display: "flex", "justify-content": "center" }}>
          <A class="kl-btn kl-btn--primary" href="/recommend">
            Open the deck
          </A>
        </div>
      </Show>
    </div>
  );
}
