/** The app shell: nav rail, top bar, bottom tabs, toast, account dialog.
 *
 *  No screen inside it is gated behind an account. The sign-in affordance lives
 *  in the rail footer as a quiet status line — present, never nagging — and
 *  turns into the merge dialog at the one moment that needs a decision. */

import { For, Show, createEffect, createSignal, on, onCleanup, type JSX } from "solid-js";
import { A } from "@solidjs/router";
import { Keycap } from "./components/ds/core";
import { Attribution } from "./components/Attribution";
import { QuickSearch } from "./components/QuickSearch";
import { AccountDialog, type PendingMerge } from "./components/AccountDialog";
import { canUndo, dismissToast, toast, undoLast } from "./lib/toast";
import { countsByStatus, planSignInMerge, syncState } from "./lib/store";
import { user } from "./lib/supabase";

interface NavItem {
  href: string;
  label: string;
  /** Short form for the bottom tab bar, where 10px of width matters. */
  short: string;
  glyph: string;
  count?: () => string;
  /** Kept out of the bottom tab bar. Only Search uses this: on a phone the
   *  search field is already in the top bar, and a sixth tab would squeeze the
   *  other five below a comfortable target width for no gain. */
  railOnly?: boolean;
}

export function Shell(props: { children?: JSX.Element }): JSX.Element {
  const [dialogOpen, setDialogOpen] = createSignal(false);
  const [merge, setMerge] = createSignal<PendingMerge | null>(null);

  const counts = countsByStatus;

  const items: NavItem[] = [
    { href: "/recommend", label: "Recommend", short: "Deck", glyph: "◈" },
    {
      href: "/explore",
      label: "Explore",
      short: "Explore",
      glyph: "≡",
      count: () => String(counts().watched + counts().watchlist),
    },
    {
      href: "/watchlist",
      label: "Watchlist",
      short: "List",
      glyph: "+",
      count: () => String(counts().watchlist),
    },
    { href: "/search", label: "Search", short: "Find", glyph: "⌕", railOnly: true },
    { href: "/", label: "Dashboard", short: "Stats", glyph: "▦" },
    { href: "/settings", label: "Settings", short: "More", glyph: "⚙" },
  ];

  // ⌘Z undoes the last log. ⌘K belongs to the search field itself now — the
  // shortcut and the control it advertises should be the same thing — so
  // QuickSearch owns that one.
  const onKeyDown = (event: KeyboardEvent) => {
    const meta = event.metaKey || event.ctrlKey;
    if (meta && event.key.toLowerCase() === "z" && canUndo()) {
      const target = event.target as HTMLElement | null;
      // Do not steal undo from a field the user is typing in.
      if (target && /^(INPUT|TEXTAREA)$/.test(target.tagName)) return;
      event.preventDefault();
      undoLast();
    }
  };

  window.addEventListener("keydown", onKeyDown);
  onCleanup(() => window.removeEventListener("keydown", onKeyDown));

  // Signing in is the one moment where local and cloud data have to be
  // reconciled in front of the user rather than behind them.
  createEffect(
    on(user, (current, previous) => {
      if (!current || previous === current) return;
      void planSignInMerge().then((pending) => {
        if (!pending) return;
        setMerge(pending);
        setDialogOpen(true);
      });
    }),
  );

  const syncLabel = () => {
    if (!user()) return "Sign in to sync";
    return syncState() === "error"
      ? "Sync failed"
      : syncState() === "syncing"
        ? "Syncing…"
        : "Synced";
  };

  const syncDot = () => {
    if (!user()) return "var(--caution)";
    return syncState() === "error" ? "var(--negative)" : "var(--positive)";
  };

  return (
    <div class="kl-app">
      <nav class="kl-nav" aria-label="Main">
        <div class="kl-wordmark">Kinograf</div>
        <div class="kl-nav__list">
          <For each={items}>
            {(item) => (
              <A class="kl-nav__item" href={item.href} end={item.href === "/"}>
                <span style={{ display: "flex", "align-items": "center", gap: "var(--sp-4)" }}>
                  <span aria-hidden="true" class="kl-nav__glyph">
                    {item.glyph}
                  </span>
                  <span>{item.label}</span>
                </span>
                <span class="kl-nav__count">{item.count?.()}</span>
              </A>
            )}
          </For>
        </div>

        <div class="kl-nav__foot">
          <div class="kl-rule__line" />
          <button
            type="button"
            class="kl-nav__item"
            onClick={() => setDialogOpen(true)}
            aria-label={syncLabel()}
          >
            <span style={{ display: "flex", "align-items": "center", gap: "var(--sp-3)" }}>
              <span
                aria-hidden="true"
                style={{
                  width: "6px",
                  height: "6px",
                  "border-radius": "var(--r-full)",
                  background: syncDot(),
                }}
              />
              <span>{syncLabel()}</span>
            </span>
            <span class="kl-nav__count">{user() ? "cloud" : "local"}</span>
          </button>
        </div>
      </nav>

      <main class="kl-main">
        <div class="kl-topbar">
          {/* Phone-only. The nav rail — and with it the wordmark — is hidden
              below 768px, which would leave TMDB's logo in the footer as the
              only mark on screen. Their terms require their logo to be the less
              prominent of the two, so our own has to be present here. */}
          <div class="kl-wordmark kl-wordmark--bar">Kinograf</div>
          <QuickSearch />
        </div>

        {props.children}

        <Attribution />

        <nav class="kl-tabs" aria-label="Main">
          <For each={items.filter((item) => !item.railOnly)}>
            {(item) => (
              <A class="kl-tab" href={item.href} end={item.href === "/"}>
                <span aria-hidden="true" class="kl-tab__glyph">
                  {item.glyph}
                </span>
                <span class="kl-tab__label">{item.short}</span>
                <span class="kl-tab__mark" />
              </A>
            )}
          </For>
        </nav>
      </main>

      <Show when={toast()}>
        {(current) => (
          <div role="status" class="kl-toast" data-tone={current().tone}>
            <span class="kl-toast__text">{current().text}</span>
            <span class="kl-toast__actions">
              <Show when={current().retry}>
                {(retry) => (
                  <button type="button" class="kl-linkbtn" data-tone="error" onClick={retry()}>
                    Retry
                  </button>
                )}
              </Show>
              <Show when={canUndo()}>
                <button type="button" class="kl-linkbtn" onClick={undoLast}>
                  Undo
                  <Keycap>⌘Z</Keycap>
                </button>
              </Show>
              <Show when={!current().retry && !canUndo()}>
                <button type="button" class="kl-linkbtn" onClick={dismissToast}>
                  Dismiss
                </button>
              </Show>
            </span>
          </div>
        )}
      </Show>

      <Show when={dialogOpen()}>
        <AccountDialog
          merge={merge()}
          onResolveMerge={() => {
            setMerge(null);
            setDialogOpen(false);
          }}
          onClose={() => {
            setDialogOpen(false);
            setMerge(null);
          }}
        />
      </Show>
    </div>
  );
}
