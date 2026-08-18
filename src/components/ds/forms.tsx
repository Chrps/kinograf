/** Design system — form primitives. Every one of these is reachable by
 *  keyboard, because the system treats that as a constraint rather than a
 *  feature: no hover-only affordances, no `outline:none`. */

import { For, Show, createUniqueId, splitProps, type JSX } from "solid-js";

export interface InputProps extends JSX.InputHTMLAttributes<HTMLInputElement> {
  label?: string;
  hint?: string;
  error?: string;
  mono?: boolean;
  size?: "sm" | "md";
  leading?: JSX.Element;
  trailing?: JSX.Element;
}

export function Input(props: InputProps): JSX.Element {
  const [local, rest] = splitProps(props, [
    "label",
    "hint",
    "error",
    "mono",
    "size",
    "leading",
    "trailing",
    "class",
    "id",
  ]);
  const uid = createUniqueId();
  const id = () => local.id ?? uid;

  return (
    <div class={`kl-field ${local.size === "sm" ? "kl-field--sm" : ""} ${local.class ?? ""}`}>
      <Show when={local.label}>
        <label class="kl-field__label" for={id()}>
          {local.label}
        </label>
      </Show>
      <span class="kl-field__box" data-error={local.error ? "true" : undefined}>
        {local.leading}
        <input
          id={id()}
          class={`kl-input ${local.mono ? "kl-input--mono" : ""}`}
          aria-invalid={local.error ? true : undefined}
          {...rest}
        />
        {local.trailing}
      </span>
      <Show when={local.error ?? local.hint}>
        <span class="kl-field__hint" data-error={local.error ? "true" : undefined}>
          {local.error ?? local.hint}
        </span>
      </Show>
    </div>
  );
}

export interface TextareaProps extends JSX.TextareaHTMLAttributes<HTMLTextAreaElement> {
  label?: string;
}

export function Textarea(props: TextareaProps): JSX.Element {
  const [local, rest] = splitProps(props, ["label", "class", "id"]);
  const uid = createUniqueId();
  const id = () => local.id ?? uid;

  return (
    <div class={`kl-field ${local.class ?? ""}`}>
      <Show when={local.label}>
        <label class="kl-field__label" for={id()}>
          {local.label}
        </label>
      </Show>
      <textarea id={id()} class="kl-textarea" {...rest} />
    </div>
  );
}

export interface SelectProps extends JSX.SelectHTMLAttributes<HTMLSelectElement> {
  label?: string;
  options: readonly string[] | readonly { value: string; label: string }[];
  size?: "sm" | "md";
}

export function Select(props: SelectProps): JSX.Element {
  const [local, rest] = splitProps(props, ["label", "options", "size", "class", "id"]);
  const uid = createUniqueId();
  const id = () => local.id ?? uid;

  const options = () =>
    local.options.map((o) => (typeof o === "string" ? { value: o, label: o } : o));

  return (
    <div class={`kl-field ${local.class ?? ""}`}>
      <Show when={local.label}>
        <label class="kl-field__label" for={id()}>
          {local.label}
        </label>
      </Show>
      <span class="kl-selectwrap">
        <select
          id={id()}
          class={`kl-select ${local.size === "sm" ? "kl-select--sm" : ""}`}
          {...rest}
        >
          <For each={options()}>{(o) => <option value={o.value}>{o.label}</option>}</For>
        </select>
        <span aria-hidden="true" class="kl-selectwrap__chevron" />
      </span>
    </div>
  );
}

export interface SegmentedControlProps<T extends string> {
  options: readonly T[] | readonly { value: T; label: string; count?: number }[];
  value: T;
  onChange: (value: T) => void;
  label: string;
  size?: "sm" | "md";
  fullWidth?: boolean;
}

export function SegmentedControl<T extends string>(props: SegmentedControlProps<T>): JSX.Element {
  const options = () =>
    props.options.map((o) =>
      typeof o === "string"
        ? { value: o, label: o, count: undefined as number | undefined }
        : o,
    );

  return (
    <div
      role="tablist"
      aria-label={props.label}
      class={`kl-seg ${props.size === "md" ? "kl-seg--md" : ""} ${
        props.fullWidth ? "kl-seg--block" : ""
      }`}
    >
      <For each={options()}>
        {(o) => (
          <button
            type="button"
            role="tab"
            class="kl-seg__item"
            aria-selected={o.value === props.value}
            onClick={() => props.onChange(o.value)}
          >
            {o.label}
            <Show when={o.count != null}>
              <span class="kl-seg__count">{o.count}</span>
            </Show>
          </button>
        )}
      </For>
    </div>
  );
}

export interface SwitchProps {
  checked: boolean;
  onChange: (next: boolean) => void;
  label: string;
  description?: string;
}

export function Switch(props: SwitchProps): JSX.Element {
  return (
    <label class="kl-switch">
      <button
        type="button"
        role="switch"
        class="kl-switch__track"
        aria-checked={props.checked}
        onClick={() => props.onChange(!props.checked)}
      >
        <span aria-hidden="true" class="kl-switch__knob" />
      </button>
      <span class="kl-switch__text">
        <span class="kl-switch__label">{props.label}</span>
        <Show when={props.description}>
          <span class="kl-switch__desc">{props.description}</span>
        </Show>
      </span>
    </label>
  );
}
