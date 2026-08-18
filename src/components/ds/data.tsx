/** Design system — data display. The strip is the system's one motif: a rating,
 *  a histogram column and a progress bar are all the same object, so they share
 *  an implementation rather than being redrawn per screen.
 *
 *  The rule that governs all three: missing is not zero. A null in a series
 *  renders as a hatched slot, never as a gap and never as a bar of height 0. */

import { For, Show, type JSX } from "solid-js";
import { EMPTY } from "../../lib/format";

export interface RatingStripProps {
  /** 1–10, or null for unrated. Half steps render as a part-filled segment. */
  value: number | null;
  max?: number;
  size?: "sm" | "md" | "lg";
  tone?: "accent" | "muted";
  showValue?: boolean;
  label?: string;
}

export function RatingStrip(props: RatingStripProps): JSX.Element {
  const max = () => props.max ?? 10;
  const empty = () => props.value == null;
  const cells = () => Array.from({ length: max() }, (_, i) => i);

  return (
    <span
      role="img"
      aria-label={props.label ?? (empty() ? "Unrated" : `${props.value} out of ${max()}`)}
      class={`kl-strip ${props.size && props.size !== "md" ? `kl-strip--${props.size}` : ""} ${
        props.tone === "muted" ? "kl-strip--muted" : ""
      }`}
      data-empty={empty() ? "true" : "false"}
    >
      <span aria-hidden="true" class="kl-strip__track">
        <For each={cells()}>
          {(i) => {
            const fill = () =>
              empty() ? 0 : Math.max(0, Math.min(1, (props.value ?? 0) - i));
            return (
              <span class="kl-strip__seg">
                <Show when={fill() > 0}>
                  <span class="kl-strip__fill" style={{ width: `${fill() * 100}%` }} />
                </Show>
              </span>
            );
          }}
        </For>
      </span>
      <Show when={props.showValue !== false}>
        <span class="kl-strip__value">
          {empty() ? EMPTY : Number(props.value).toFixed(1)}
        </span>
      </Show>
    </span>
  );
}

export interface SparkbarProps {
  /** `null` means no data for that slot — hatched, not zero. */
  values: (number | null)[];
  labels?: string[];
  height?: number;
  highlightIndex?: number;
}

export function Sparkbar(props: SparkbarProps): JSX.Element {
  const max = () => {
    const nums = props.values.filter((v): v is number => typeof v === "number");
    return nums.length ? Math.max(...nums, 1) : 1;
  };

  return (
    <div
      role="img"
      aria-label={`Series of ${props.values.length} values, maximum ${max()}`}
      class="kl-spark"
      style={{ height: `${props.height ?? 32}px` }}
    >
      <For each={props.values}>
        {(v, i) => {
          const missing = () => v == null;
          // A missing slot is drawn at 40% height so it is visible as an
          // absence rather than disappearing into the baseline.
          const height = () => (missing() ? 0.4 : Math.max(0.06, (v ?? 0) / max()));
          return (
            <span
              class="kl-spark__bar"
              title={props.labels?.[i()]}
              data-missing={missing() ? "true" : "false"}
              data-on={props.highlightIndex === i() ? "true" : "false"}
              style={{ height: `${height() * 100}%` }}
            />
          );
        }}
      </For>
    </div>
  );
}

export interface StatCardProps {
  label: string;
  /** null renders as `––`. A statistic nobody has yet is not zero. */
  value: string | null;
  unit?: string;
  note?: string;
  loading?: boolean;
  size?: "md" | "lg";
}

export function StatCard(props: StatCardProps): JSX.Element {
  return (
    <div class={`kl-stat ${props.size === "lg" ? "kl-stat--lg" : ""}`}>
      <span class="kl-stat__label kl-eyebrow">{props.label}</span>
      <Show
        when={!props.loading}
        fallback={<span aria-hidden="true" class="kl-stat__skel kl-skel" />}
      >
        <span class="kl-stat__figure">
          <span class="kl-stat__value" data-empty={props.value == null ? "true" : "false"}>
            {props.value ?? EMPTY}
          </span>
          <Show when={props.unit && props.value != null}>
            <span class="kl-stat__unit">{props.unit}</span>
          </Show>
        </span>
      </Show>
      <Show when={props.note}>
        <span class="kl-stat__note">{props.note}</span>
      </Show>
    </div>
  );
}

export interface EmptyStateProps {
  /** What is empty. */
  title: string;
  /** Why, in one line. */
  body?: string;
  /** One action, at most. */
  children?: JSX.Element;
}

/** Empty states are three lines at most and differ by cause — "no films match
 *  these filters" is a different view from "nothing logged yet". */
export function EmptyState(props: EmptyStateProps): JSX.Element {
  return (
    <div class="kl-empty">
      <span class="kl-empty__title">{props.title}</span>
      <Show when={props.body}>
        <span class="kl-empty__body">{props.body}</span>
      </Show>
      <Show when={props.children}>
        <span class="kl-empty__actions">{props.children}</span>
      </Show>
    </div>
  );
}
