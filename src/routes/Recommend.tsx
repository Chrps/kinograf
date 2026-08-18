/** Recommend — the swipeable deck. One film, four decisions.
 *
 *  Two constraints shape this screen:
 *
 *  1. A score can only exist on a watched film, so "seen it" and "score it" are
 *     one gesture in two beats — the strip appears in place of the actions —
 *     never a rating control that works on something unwatched.
 *  2. Swipe is a shortcut, not the mechanism. The buttons and the arrow keys
 *     are the real input and are shown as such; the gesture is an accelerator
 *     for a thumb.
 *
 *  Every action is undoable, because a misfire in a swipe UI is inevitable. */

import {
  For,
  Show,
  createEffect,
  createMemo,
  createResource,
  createSignal,
  on,
  onCleanup,
  type JSX,
} from "solid-js";
import { A } from "@solidjs/router";
import { Button, Chip, Keycap } from "../components/ds/core";
import { EmptyState } from "../components/ds/data";
import { Poster } from "../components/Poster";
import { candidatePool, catalogueState, films } from "../lib/catalogue";
import { settled } from "../lib/resource";
import { buildDeck, buildProfile, type Recommendation } from "../lib/recommender";
import { recommenderOptions } from "../lib/settings";
import {
  COLD_START_THRESHOLD,
  allRecords,
  isColdStart,
  recordFor,
  records,
  scoredCount,
  setRecord,
} from "../lib/store";
import { flash, pushUndo } from "../lib/toast";
import { EMPTY, count, language, rating, runtime, today, year } from "../lib/format";
import { genreNames } from "../lib/genres";

type Action = "not_interested" | "watchlist" | "skip";

export default function Recommend(): JSX.Element {
  const [poolResource] = createResource(() => candidatePool());

  // Reading an errored resource throws; an unreachable catalogue is a designed
  // state here, not a crash.
  const pool = () => settled(poolResource);
  const [queue, setQueue] = createSignal<Recommendation[]>([]);
  const [position, setPosition] = createSignal(0);
  const [skipped, setSkipped] = createSignal<number[]>([]);
  const [scoring, setScoring] = createSignal(false);

  const profile = createMemo(() => buildProfile(allRecords(), films, recommenderOptions()));

  // The deck is built once and then advanced through. Rebuilding it on every
  // write would reshuffle the cards under the user's hand.
  const rebuild = () => {
    const candidates = pool();
    if (!candidates) return;
    setQueue(
      buildDeck(candidates, records, profile(), {
        ...recommenderOptions(),
        skipped: skipped(),
      }),
    );
    setPosition(0);
  };

  // `on` is doing real work here: rebuild() reads the whole record store, and a
  // plainly tracked effect would re-run on every log — reshuffling the deck
  // under the user's hand, and looping forever whenever it came back empty.
  // The deck is built when the pool arrives, and otherwise only on request.
  createEffect(
    on(pool, (candidates) => {
      if (candidates) rebuild();
    }),
  );

  const current = createMemo(() => queue()[position()]);

  const advance = () => {
    setScoring(false);
    setPosition(position() + 1);
  };

  const stepBack = (to: number) => {
    setScoring(false);
    setPosition(to);
  };

  const act = (action: Action) => {
    const card = current();
    if (!card) return;
    const id = card.film.tmdb_id;
    const previous = recordFor(id);
    const from = position();

    if (action === "skip") {
      // No opinion expressed, so nothing is written — it may come back in a
      // later deck, just not this one.
      setSkipped([...skipped(), id]);
      pushUndo(id, previous, () => stepBack(from));
      advance();
      flash("Skipped.");
      return;
    }

    setRecord(id, { status: action });
    pushUndo(id, previous, () => stepBack(from));
    advance();
    flash(
      action === "not_interested"
        ? "Not interested. Never recommended again."
        : "Added to watchlist.",
    );
  };

  const logWatched = (score: number | null) => {
    const card = current();
    if (!card) return;
    const id = card.film.tmdb_id;
    const previous = recordFor(id);
    const from = position();

    setRecord(id, { status: "watched", rating: score, watched_at: today() });
    pushUndo(id, previous, () => stepBack(from));
    advance();
    flash(score == null ? "Logged as watched · unscored" : `Logged as watched · ${score}/10`);
  };

  // Arrows map to the four actions; the mapping is printed on the buttons so it
  // does not have to be discovered.
  const onKeyDown = (event: KeyboardEvent) => {
    const target = event.target as HTMLElement | null;
    if (target && /^(INPUT|TEXTAREA)$/.test(target.tagName)) return;
    if (!current()) return;

    if (scoring()) {
      if (/^[0-9]$/.test(event.key)) {
        event.preventDefault();
        logWatched(event.key === "0" ? 10 : Number(event.key));
      } else if (event.key === "Escape") {
        event.preventDefault();
        setScoring(false);
      }
      return;
    }

    if (event.key === "ArrowLeft") {
      event.preventDefault();
      act("not_interested");
    } else if (event.key === "ArrowRight") {
      event.preventDefault();
      act("watchlist");
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setScoring(true);
    } else if (event.key === "ArrowDown") {
      event.preventDefault();
      act("skip");
    }
  };

  window.addEventListener("keydown", onKeyDown);
  onCleanup(() => window.removeEventListener("keydown", onKeyDown));

  // Touch swipe: the same four actions, as an accelerator. Deliberately blunt —
  // a large threshold, no animation to chase, and no action it cannot undo.
  let startX = 0;
  let startY = 0;
  const onPointerDown = (event: PointerEvent) => {
    startX = event.clientX;
    startY = event.clientY;
  };
  const onPointerUp = (event: PointerEvent) => {
    if (scoring()) return;
    const dx = event.clientX - startX;
    const dy = event.clientY - startY;
    if (Math.max(Math.abs(dx), Math.abs(dy)) < 64) return;
    if (Math.abs(dx) > Math.abs(dy)) act(dx > 0 ? "watchlist" : "not_interested");
    else if (dy < 0) setScoring(true);
    else act("skip");
  };

  return (
    <div class="kl-page kl-page--fit">
      <Show when={isColdStart()}>
        <div class="kl-panel">
          <span class="kl-eyebrow">First pass</span>
          <span class="kl-empty__body" style={{ "text-align": "left", "max-width": "none" }}>
            Score {COLD_START_THRESHOLD - scoredCount()} more films you have already seen and the
            deck starts using your own history. Until then it leads with widely seen films.
          </span>
        </div>
      </Show>

      <Show
        when={!poolResource.loading}
        fallback={
          <div style={{ display: "grid", gap: "var(--sp-6)", "justify-items": "center" }}>
            <span
              class="kl-skel"
              style={{
                width: "100%",
                "max-width": "300px",
                "aspect-ratio": "var(--poster-ratio)",
                "border-radius": "var(--r-2)",
              }}
            />
            <span class="kl-skel" style={{ width: "220px", height: "14px" }} />
            <span class="kl-meta">
              Building the deck from {count(allRecords().length)} logged films…
            </span>
          </div>
        }
      >
        <Show
          when={current()}
          fallback={
            <div class="kl-panel">
              <EmptyState
                title={poolResource.error ? "Couldn’t reach the catalogue." : "Deck exhausted."}
                body={
                  poolResource.error
                    ? "Your log is local and unaffected. Retry, or keep browsing what you have logged."
                    : catalogueState() === "unconfigured"
                      ? "No catalogue is configured in this build, so there is nothing to recommend from. The log itself works. Run `bun run dev:seed` for a local slice, or set a Supabase project."
                      : "Everything the recommender has for now has been seen. Log a few more films and it rebuilds."
                }
              >
                <Button variant="primary" onClick={rebuild}>
                  Rebuild deck
                </Button>
                <A class="kl-btn" href="/explore">
                  Explore the log
                </A>
              </EmptyState>
            </div>
          }
        >
          {(card) => (
            <div class="kl-deck">
              <h2 class="kl-h2">{card().film.title}</h2>

              <div class="kl-deck__art" onPointerDown={onPointerDown} onPointerUp={onPointerUp}>
                <Poster
                  title={card().film.title}
                  year={year(card().film.release_date)}
                  posterPath={card().film.poster_path}
                  size="w500"
                />
              </div>

              <Show
                when={scoring()}
                fallback={
                  <div class="kl-deck__actions">
                    <DeckAction
                      label="Not interested"
                      shortcut="←"
                      icon="✕"
                      onPress={() => act("not_interested")}
                    />
                    <DeckAction
                      label="Add to watchlist"
                      shortcut="→"
                      icon="+"
                      onPress={() => act("watchlist")}
                    />
                    <DeckAction
                      label="Seen it"
                      shortcut="↑"
                      icon="✓"
                      accent
                      onPress={() => setScoring(true)}
                    />
                    <DeckAction label="Skip" shortcut="↓" icon="»" onPress={() => act("skip")} />
                  </div>
                }
              >
                <div class="kl-scorepanel">
                  <div
                    style={{
                      display: "flex",
                      "align-items": "baseline",
                      "justify-content": "space-between",
                      gap: "var(--sp-4)",
                    }}
                  >
                    <span style={{ color: "var(--text-max)" }}>Seen it. Score it.</span>
                    <span class="kl-meta">1–10</span>
                  </div>

                  <div class="kl-score" role="radiogroup" aria-label="Score 1 to 10">
                    <For each={Array.from({ length: 10 }, (_, i) => i + 1)}>
                      {(n) => (
                        <button
                          type="button"
                          role="radio"
                          class="kl-score__cell"
                          aria-checked={false}
                          aria-label={`${n} out of 10`}
                          onClick={() => logWatched(n)}
                        >
                          <span>{n}</span>
                        </button>
                      )}
                    </For>
                  </div>

                  <div
                    style={{
                      display: "flex",
                      "align-items": "center",
                      "justify-content": "space-between",
                      gap: "var(--sp-4)",
                      "flex-wrap": "wrap",
                    }}
                  >
                    <span
                      class="kl-meta"
                      style={{ display: "flex", "align-items": "center", gap: "var(--sp-2)" }}
                    >
                      <Keycap>1</Keycap>
                      <span>–</span>
                      <Keycap>0</Keycap>
                      <span>to score</span>
                    </span>
                    <span style={{ display: "flex", gap: "var(--sp-4)" }}>
                      <Button size="sm" variant="ghost" onClick={() => setScoring(false)}>
                        Cancel
                      </Button>
                      <Button size="sm" onClick={() => logWatched(null)}>
                        Log without a score
                      </Button>
                    </span>
                  </div>
                </div>
              </Show>

              <div style={{ display: "grid", gap: "var(--sp-3)", "padding-top": "var(--sp-6)" }}>
                <div
                  style={{
                    "font-family": "var(--font-mono)",
                    "font-feature-settings": "var(--font-features-mono)",
                    "font-size": "var(--t-data-size)",
                    color: "var(--text-secondary)",
                  }}
                >
                  {[
                    year(card().film.release_date) ?? EMPTY,
                    runtime(card().film.runtime),
                    language(card().film.original_language),
                  ].join(" · ")}
                </div>

                <div style={{ display: "flex", "flex-wrap": "wrap", gap: "var(--sp-2)" }}>
                  <For each={genreNames(card().film.genre_ids)}>
                    {(name) => <Chip size="xs">{name}</Chip>}
                  </For>
                </div>

                <div class="kl-meta">
                  TMDB {rating(card().film.vote_average)} · {count(card().film.vote_count)} votes ·{" "}
                  {language(card().film.original_language)}
                </div>

                <div style={{ "font-family": "var(--font-mono)", "font-size": "var(--t-data-s-size)", color: "var(--accent)" }}>
                  {card().reason}
                </div>

                {/* A real button, but left-aligned at its natural width rather
                    than stretched: the four deck actions above are the primary
                    ones and a full-bleed bar here would compete with them. */}
                <A
                  class="kl-btn kl-btn--sm"
                  href={`/film/${card().film.tmdb_id}`}
                  style={{ "justify-self": "start" }}
                >
                  Full details
                </A>
              </div>
            </div>
          )}
        </Show>
      </Show>
    </div>
  );
}

function DeckAction(props: {
  label: string;
  shortcut: string;
  icon: string;
  accent?: boolean;
  onPress: () => void;
}): JSX.Element {
  return (
    <button
      type="button"
      class={`kl-deckbtn ${props.accent ? "kl-deckbtn--accent" : ""}`}
      aria-label={`${props.label}  ${props.shortcut}`}
      title={`${props.label}  ${props.shortcut}`}
      onClick={props.onPress}
    >
      <span aria-hidden="true" class="kl-deckbtn__icon">
        {props.icon}
      </span>
      <span style={{ display: "grid", "place-items": "center", height: "16px" }}>
        <Keycap>{props.shortcut}</Keycap>
      </span>
    </button>
  );
}

