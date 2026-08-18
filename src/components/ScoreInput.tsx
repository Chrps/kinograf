/** The 1–10 score strip.
 *
 *  A score can only exist on a watched film — `user_movies_rating_needs_watched`
 *  enforces it in Postgres — so this is not a rating widget that happens to be
 *  disabled sometimes. Unwatched, it renders the locked line instead, and there
 *  is no code path from here that produces a rating without a watched status.
 *
 *  Reachable without a pointer: 1–9 and 0 (=10) set a score directly, arrows
 *  move the cursor, Enter or Space commits. Swipe and click are shortcuts to
 *  this, never the mechanism. */

import { For, Show, createSignal, type JSX } from "solid-js";
import { EMPTY } from "../lib/format";

export interface ScoreInputProps {
  value: number | null;
  watched: boolean;
  onScore: (score: number) => void;
  /** Shown in place of the strip when the film is not marked watched. */
  lockedNote?: string;
}

const CELLS = Array.from({ length: 10 }, (_, i) => i + 1);

export function ScoreInput(props: ScoreInputProps): JSX.Element {
  // The keyboard cursor, which is separate from the committed value: moving
  // across the strip should not log ten different scores on the way.
  const [cursor, setCursor] = createSignal(props.value ?? 0);

  const onKeyDown = (event: KeyboardEvent) => {
    if (/^[0-9]$/.test(event.key)) {
      event.preventDefault();
      props.onScore(event.key === "0" ? 10 : Number(event.key));
      return;
    }
    if (event.key === "ArrowRight" || event.key === "ArrowUp") {
      event.preventDefault();
      setCursor(Math.min(10, cursor() + 1));
    } else if (event.key === "ArrowLeft" || event.key === "ArrowDown") {
      event.preventDefault();
      setCursor(Math.max(1, cursor() - 1));
    } else if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      if (cursor() >= 1) props.onScore(cursor());
    }
  };

  return (
    <Show
      when={props.watched}
      fallback={
        <p class="kl-score__locked">
          {props.lockedNote ?? "Score unlocks once the film is marked watched."}
        </p>
      }
    >
      <div
        class="kl-score"
        role="radiogroup"
        aria-label="Score 1 to 10"
        tabindex="0"
        onKeyDown={onKeyDown}
      >
        <For each={CELLS}>
          {(n) => (
            <button
              type="button"
              role="radio"
              class="kl-score__cell"
              aria-checked={props.value === n}
              aria-label={`${n} out of 10`}
              data-filled={props.value != null && n <= props.value ? "true" : "false"}
              onClick={() => props.onScore(n)}
            >
              <span>{n}</span>
            </button>
          )}
        </For>
      </div>
    </Show>
  );
}

export function ScoreReadout(props: { value: number | null }): JSX.Element {
  return (
    <output class="kl-score__readout">
      {props.value != null ? `${props.value}/10` : EMPTY}
    </output>
  );
}
