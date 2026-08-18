/** Design system — core primitives (Button, IconButton, Chip, Badge, Keycap,
 *  Rule), as Solid components over the tokens in src/styles.
 *
 *  Presentational only: nothing here fetches, and nothing here knows what a
 *  film is. Props are read through `props.x` rather than destructured, which is
 *  what keeps them reactive. */

import { Show, splitProps, type JSX } from "solid-js";
import { Dynamic } from "solid-js/web";

type ButtonVariant = "primary" | "secondary" | "ghost" | "danger";
type Size = "sm" | "md" | "lg";

export interface ButtonProps extends JSX.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: Size;
  loading?: boolean;
  fullWidth?: boolean;
  /** Shown inside the button, because a shortcut nobody can see does not exist. */
  shortcut?: string;
}

export function Button(props: ButtonProps): JSX.Element {
  const [local, rest] = splitProps(props, [
    "variant",
    "size",
    "loading",
    "fullWidth",
    "shortcut",
    "children",
    "class",
    "disabled",
  ]);

  const classes = () =>
    [
      "kl-btn",
      `kl-btn--${local.variant ?? "secondary"}`,
      local.size && local.size !== "md" ? `kl-btn--${local.size}` : "",
      local.fullWidth ? "kl-btn--block" : "",
      local.class ?? "",
    ]
      .filter(Boolean)
      .join(" ");

  return (
    <button
      type="button"
      class={classes()}
      disabled={local.disabled || local.loading}
      aria-busy={local.loading || undefined}
      {...rest}
    >
      <Show when={local.loading}>
        <span aria-hidden="true" class="kl-btn__spinner" />
      </Show>
      {local.children}
      <Show when={local.shortcut}>
        <span class="kl-btn__shortcut">{local.shortcut}</span>
      </Show>
    </button>
  );
}

export interface IconButtonProps extends JSX.ButtonHTMLAttributes<HTMLButtonElement> {
  /** Required: an icon-only control without a name is unusable by keyboard. */
  label: string;
  size?: "sm" | "md";
  active?: boolean;
}

export function IconButton(props: IconButtonProps): JSX.Element {
  const [local, rest] = splitProps(props, ["label", "size", "active", "children", "class"]);
  return (
    <button
      type="button"
      class={`kl-iconbtn ${local.size === "sm" ? "kl-iconbtn--sm" : ""} ${local.class ?? ""}`}
      aria-label={local.label}
      title={local.label}
      aria-pressed={local.active || undefined}
      {...rest}
    >
      {local.children}
    </button>
  );
}

export interface ChipProps extends JSX.HTMLAttributes<HTMLElement> {
  /** `on` includes, `off` excludes (struck through), undefined is neutral. */
  state?: "on" | "off";
  count?: number | string;
  mark?: string;
  size?: "xs" | "sm";
  /** Renders as a button when set; a static chip stays a span. */
  onPress?: () => void;
}

export function Chip(props: ChipProps): JSX.Element {
  const [local, rest] = splitProps(props, [
    "state",
    "count",
    "mark",
    "size",
    "onPress",
    "children",
    "class",
  ]);

  const classes = () =>
    ["kl-chip", local.size === "xs" ? "kl-chip--xs" : "", local.class ?? ""]
      .filter(Boolean)
      .join(" ");

  return (
    <Dynamic
      component={local.onPress ? "button" : "span"}
      type={local.onPress ? "button" : undefined}
      class={classes()}
      data-state={local.state}
      onClick={local.onPress}
      {...rest}
    >
      <Show when={local.mark}>
        <span aria-hidden="true" class="kl-chip__mark">
          {local.mark}
        </span>
      </Show>
      <span>{local.children}</span>
      <Show when={local.count != null}>
        <span class="kl-chip__count">{local.count}</span>
      </Show>
    </Dynamic>
  );
}

export type Tone = "neutral" | "accent" | "positive" | "caution" | "negative";

export interface BadgeProps extends JSX.HTMLAttributes<HTMLSpanElement> {
  tone?: Tone;
  mono?: boolean;
}

export function Badge(props: BadgeProps): JSX.Element {
  const [local, rest] = splitProps(props, ["tone", "mono", "children", "class"]);
  return (
    <span
      class={`kl-badge ${local.mono ? "kl-badge--mono" : ""} ${local.class ?? ""}`}
      data-tone={local.tone ?? "neutral"}
      {...rest}
    >
      {local.children}
    </span>
  );
}

export function Keycap(props: { children: JSX.Element }): JSX.Element {
  return <kbd class="kl-key">{props.children}</kbd>;
}

export interface RuleProps {
  label?: string;
  /** The small vertical tick between label and line — the timetable heading. */
  tick?: boolean;
  class?: string;
}

export function Rule(props: RuleProps): JSX.Element {
  return (
    <Show
      when={props.label}
      fallback={<div role="separator" class={`kl-rule__line ${props.class ?? ""}`} />}
    >
      <div role="separator" aria-label={props.label} class={`kl-rule ${props.class ?? ""}`}>
        <span class="kl-eyebrow">{props.label}</span>
        <Show when={props.tick}>
          <span aria-hidden="true" class="kl-rule__tick" />
        </Show>
        <span class="kl-rule__line" />
      </div>
    </Show>
  );
}
