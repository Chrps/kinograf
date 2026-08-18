/** Sign-in, sync status, and the merge moment.
 *
 *  The merge is the part worth designing: someone with 40 films logged on this
 *  device signing in to an account that already holds 15 must see what is about
 *  to happen and be able to change it. The result is a union — nothing is
 *  deleted — and each disagreement is resolved explicitly, defaulting to
 *  whichever side was edited more recently. */

import { For, Show, createSignal, type JSX } from "solid-js";
import { Badge, Button, Rule } from "./ds/core";
import { Input } from "./ds/forms";
import { EMPTY, age } from "../lib/format";
import { isConfigured, signIn, signOut, user } from "../lib/supabase";
import {
  applyMerge,
  lastSyncedAt,
  syncError,
  syncNow,
  syncState,
  type MergeConflict,
  type MergePlan,
} from "../lib/store";
import { cachedFilm } from "../lib/catalogue";
import { flash } from "../lib/toast";
import type { UserMovie } from "../types/db";

export interface PendingMerge {
  plan: MergePlan;
  local: Record<number, UserMovie>;
  cloud: Record<number, UserMovie>;
}

export interface AccountDialogProps {
  merge: PendingMerge | null;
  onResolveMerge: () => void;
  onClose: () => void;
}

function title(tmdb_id: number): string {
  return cachedFilm(tmdb_id)?.title ?? `Film ${tmdb_id}`;
}

function describe(record: UserMovie): string {
  if (record.status === "watched") {
    return record.rating != null ? `watched ${record.rating}/10` : "watched, unscored";
  }
  return record.status === "watchlist" ? "watchlist" : "not interested";
}

export function AccountDialog(props: AccountDialogProps): JSX.Element {
  const [email, setEmail] = createSignal("");
  const [sending, setSending] = createSignal(false);
  const [sent, setSent] = createSignal(false);
  const [error, setError] = createSignal<string | null>(null);
  const [picks, setPicks] = createSignal<Record<number, "local" | "cloud">>({});

  const conflictPick = (conflict: MergeConflict) =>
    picks()[conflict.tmdb_id] ?? conflict.pick;

  const send = async (event: Event) => {
    event.preventDefault();
    setSending(true);
    setError(null);
    const result = await signIn(email().trim());
    setSending(false);
    if (result.error) setError(result.error);
    else setSent(true);
  };

  const confirmMerge = async () => {
    const pending = props.merge;
    if (!pending) return;
    const resolved: MergePlan = {
      ...pending.plan,
      conflicts: pending.plan.conflicts.map((c) => ({ ...c, pick: conflictPick(c) })),
    };
    await applyMerge(resolved, pending.local, pending.cloud);
    flash(`Merged. ${resolved.total} films synced.`);
    props.onResolveMerge();
  };

  return (
    <div class="kl-backdrop" onClick={props.onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Account and sync"
        class="kl-dialog"
        onClick={(event) => event.stopPropagation()}
      >
        <Show when={props.merge} fallback={<Account />}>
          {(pending) => (
            <>
              <div style={{ display: "grid", gap: "var(--sp-3)" }}>
                <h2 class="kl-h2">Merge this device with your account</h2>
                <p class="kl-empty__body" style={{ "text-align": "left", "max-width": "none" }}>
                  {pending().plan.localOnly.length} films logged only on this device,{" "}
                  {pending().plan.cloudOnly.length} only in the account. Nothing is overwritten
                  until you choose.
                </p>
              </div>

              <div style={{ display: "grid", gap: "var(--sp-4)" }}>
                <MergeCount
                  label="On this device"
                  note="logged here"
                  count={pending().plan.localOnly.length + pending().plan.conflicts.length}
                />
                <MergeCount
                  label="In the account"
                  note="from another device"
                  count={pending().plan.cloudOnly.length + pending().plan.conflicts.length}
                />
                <MergeCount
                  label="After merge"
                  note="union, no deletions"
                  count={pending().plan.total}
                  positive
                />
              </div>

              <Show when={pending().plan.conflicts.length > 0}>
                <div style={{ display: "grid", gap: "var(--sp-3)" }}>
                  <span class="kl-eyebrow">
                    {pending().plan.conflicts.length} films differ
                  </span>
                  <For each={pending().plan.conflicts}>
                    {(conflict) => (
                      <div
                        style={{
                          display: "grid",
                          "grid-template-columns": "minmax(0,1fr) auto",
                          gap: "var(--sp-5)",
                          "align-items": "center",
                          padding: "var(--sp-3) 0",
                          "border-bottom": "1px solid var(--border-hairline)",
                        }}
                      >
                        <span style={{ display: "grid", gap: "2px", "min-width": 0 }}>
                          <span class="kl-row__title">{title(conflict.tmdb_id)}</span>
                          <span class="kl-row__meta">
                            {describe(conflict.local)} here · {describe(conflict.cloud)} there
                          </span>
                        </span>
                        <div class="kl-seg" role="radiogroup" aria-label="Which version to keep">
                          <button
                            type="button"
                            role="radio"
                            class="kl-seg__item"
                            aria-checked={conflictPick(conflict) === "local"}
                            onClick={() =>
                              setPicks({ ...picks(), [conflict.tmdb_id]: "local" })
                            }
                          >
                            This device
                          </button>
                          <button
                            type="button"
                            role="radio"
                            class="kl-seg__item"
                            aria-checked={conflictPick(conflict) === "cloud"}
                            onClick={() =>
                              setPicks({ ...picks(), [conflict.tmdb_id]: "cloud" })
                            }
                          >
                            Account
                          </button>
                        </div>
                      </div>
                    )}
                  </For>
                </div>
              </Show>

              <div
                style={{
                  display: "flex",
                  "align-items": "center",
                  "justify-content": "space-between",
                  gap: "var(--sp-5)",
                  "flex-wrap": "wrap",
                  "padding-top": "var(--sp-4)",
                  "border-top": "1px solid var(--border-hairline)",
                }}
              >
                <span class="kl-meta">
                  Result: {pending().plan.total} films · nothing deleted
                </span>
                <span style={{ display: "flex", gap: "var(--sp-4)" }}>
                  <Button variant="ghost" onClick={props.onClose}>
                    Cancel
                  </Button>
                  <Button variant="primary" onClick={() => void confirmMerge()}>
                    Merge and sync
                  </Button>
                </span>
              </div>
            </>
          )}
        </Show>
      </div>
    </div>
  );

  function MergeCount(inner: {
    label: string;
    note: string;
    count: number;
    positive?: boolean;
  }): JSX.Element {
    return (
      <div
        style={{
          display: "grid",
          "grid-template-columns": "minmax(0,1fr) auto",
          gap: "var(--sp-5)",
          "align-items": "center",
          padding: "var(--sp-4) var(--sp-5)",
          border: "1px solid var(--border-hairline)",
          "border-radius": "var(--r-2)",
          background: "var(--fill-subtle)",
        }}
      >
        <span style={{ display: "grid", gap: "2px" }}>
          <span style={{ "font-size": "var(--t-body-s-size)", color: "var(--text-max)" }}>
            {inner.label}
          </span>
          <span class="kl-meta">{inner.note}</span>
        </span>
        <span
          style={{
            "font-family": "var(--font-mono)",
            "font-feature-settings": "var(--font-features-mono)",
            "font-size": "var(--t-figure-size)",
            "font-weight": 500,
            color: inner.positive ? "var(--positive)" : "var(--text-max)",
          }}
        >
          {inner.count}
        </span>
      </div>
    );
  }

  function Account(): JSX.Element {
    return (
      <>
        <div style={{ display: "grid", gap: "var(--sp-3)" }}>
          <h2 class="kl-h2">
            <Show when={user()} fallback="Sign in to sync">
              Account
            </Show>
          </h2>
          <p class="kl-empty__body" style={{ "text-align": "left", "max-width": "none" }}>
            <Show
              when={user()}
              fallback="Everything is stored on this device and works exactly as it does now. Signing in copies it to the cloud and keeps both in step."
            >
              {(u) => <>Signed in as {u().email}.</>}
            </Show>
          </p>
        </div>

        <Show when={!isConfigured()}>
          <p class="kl-empty__body" style={{ "text-align": "left", "max-width": "none" }}>
            Sync is not configured in this build. The log is local and complete —
            set VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY to enable accounts.
          </p>
        </Show>

        <Show when={isConfigured() && !user()}>
          <Show
            when={!sent()}
            fallback={
              <p class="kl-empty__body" style={{ "text-align": "left", "max-width": "none" }}>
                Link sent to {email()}. Open it on this device to finish signing in.
              </p>
            }
          >
            <form onSubmit={(event) => void send(event)} style={{ display: "grid", gap: "var(--sp-4)" }}>
              <Input
                label="Email"
                type="email"
                required
                autocomplete="email"
                value={email()}
                onInput={(event) => setEmail(event.currentTarget.value)}
                error={error() ?? undefined}
                hint="A one-time sign-in link, no password."
              />
              <Button type="submit" variant="primary" loading={sending()}>
                Send sign-in link
              </Button>
            </form>
          </Show>
        </Show>

        <Show when={user()}>
          <>
            <Rule label="Sync" tick />
            <div
              style={{
                display: "flex",
                "align-items": "center",
                "justify-content": "space-between",
                gap: "var(--sp-5)",
                "flex-wrap": "wrap",
              }}
            >
              <span style={{ display: "grid", gap: "2px" }}>
                <Badge
                  tone={
                    syncState() === "error"
                      ? "negative"
                      : syncState() === "synced"
                        ? "positive"
                        : "caution"
                  }
                >
                  {syncState() === "error"
                    ? "Sync failed"
                    : syncState() === "syncing"
                      ? "Syncing"
                      : syncState() === "synced"
                        ? "Synced"
                        : "Local"}
                </Badge>
                <span class="kl-meta">
                  {syncError() ?? `Last synced ${lastSyncedAt() ? age(lastSyncedAt()) : EMPTY}`}
                </span>
              </span>
              <span style={{ display: "flex", gap: "var(--sp-4)" }}>
                <Button onClick={() => void syncNow()}>Sync now</Button>
                <Button
                  variant="ghost"
                  onClick={() => {
                    void signOut();
                    flash("Signed out. The log stays on this device.");
                    props.onClose();
                  }}
                >
                  Sign out
                </Button>
              </span>
            </div>
          </>
        </Show>

        <div
          style={{
            display: "flex",
            "justify-content": "flex-end",
            "padding-top": "var(--sp-4)",
            "border-top": "1px solid var(--border-hairline)",
          }}
        >
          <Button variant="ghost" onClick={props.onClose}>
            Close
          </Button>
        </div>
      </>
    );
  }
}
