/** Status: none / watchlist / watched / not interested.
 *
 *  Status never reads by colour alone — every option carries a word and a
 *  glyph. Choosing anything other than "watched" clears the score and the
 *  watched date, which is the same rule the database's check constraints
 *  enforce; doing it here means the client never builds a row Postgres would
 *  reject. */

import { For, type JSX } from "solid-js";
import type { Status, UserMoviePatch } from "../types/db";
import { today } from "../lib/format";

type Value = Status | "none";

const OPTIONS: { value: Value; label: string; glyph: string }[] = [
  { value: "none", label: "None", glyph: "·" },
  { value: "watchlist", label: "Watchlist", glyph: "+" },
  { value: "watched", label: "Watched", glyph: "✓" },
  { value: "not_interested", label: "Not interested", glyph: "✕" },
];

export interface StatusControlProps {
  status: Status | null | undefined;
  rating?: number | null;
  watchedAt?: string | null;
  onChange: (patch: UserMoviePatch) => void;
  /** Trim the option list — the film screen shows all four, the deck does not. */
  only?: Value[];
}

export function StatusControl(props: StatusControlProps): JSX.Element {
  const options = () =>
    props.only ? OPTIONS.filter((o) => props.only!.includes(o.value)) : OPTIONS;

  const current = (): Value => props.status ?? "none";

  const set = (value: Value) => {
    if (value === "none") {
      props.onChange({ status: null });
      return;
    }
    props.onChange({
      status: value,
      rating: value === "watched" ? (props.rating ?? null) : null,
      watched_at: value === "watched" ? (props.watchedAt ?? today()) : null,
    });
  };

  return (
    <div class="kl-seg kl-seg--block" role="radiogroup" aria-label="Status">
      <For each={options()}>
        {(option) => (
          <button
            type="button"
            role="radio"
            class="kl-seg__item"
            aria-checked={current() === option.value}
            onClick={() => set(option.value)}
          >
            <span aria-hidden="true">{option.glyph}</span>
            <span>{option.label}</span>
          </button>
        )}
      </For>
    </div>
  );
}
