/** Settings — account, hidden films, data, recommender, theme, attribution.
 *
 *  The "not interested" list is here for a reason: a permanent hidden list with
 *  no way back is a trap, so every film the deck was told to forget is listed
 *  and restorable. */

import { For, Show, createResource, createSignal, type JSX } from "solid-js";
import { Badge, Button, Rule } from "../components/ds/core";
import { SegmentedControl, Switch } from "../components/ds/forms";
import { EmptyState } from "../components/ds/data";
import { AccountDialog } from "../components/AccountDialog";
import { notInterested } from "../lib/library";
import { clearDetails, countDetails, MAX_ENTRIES } from "../lib/detail-cache";
import {
  clearAll,
  exportLog,
  importLog,
  lastSyncedAt,
  removeRecord,
  syncError,
  syncNow,
  syncState,
} from "../lib/store";
import { settings, updateSettings, type Theme } from "../lib/settings";
import { isConfigured, user } from "../lib/supabase";
import { TMDB_URL } from "../lib/tmdb";
import { flash } from "../lib/toast";
import { age, metaLine } from "../lib/format";

export default function Settings(): JSX.Element {
  const [dialogOpen, setDialogOpen] = createSignal(false);
  const [confirmClear, setConfirmClear] = createSignal(false);
  // TMDB metadata rather than the user's own data, but someone clearing their
  // device means all of it.
  const [cachedFilms] = createResource(() => countDetails());

  const exportFile = () => {
    const blob = new Blob([JSON.stringify(exportLog(), null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `kinograf-${new Date().toISOString().slice(0, 10)}.json`;
    link.click();
    URL.revokeObjectURL(url);
    flash("Exported.");
  };

  const importFile = () => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = "application/json";
    input.onchange = async () => {
      const file = input.files?.[0];
      if (!file) return;
      try {
        const result = importLog(JSON.parse(await file.text()));
        flash(`Imported. ${result.added} added, ${result.updated} updated.`);
      } catch (error) {
        flash(error instanceof Error ? error.message : "Import failed.", { tone: "error" });
      }
    };
    input.click();
  };

  const syncLine = () => {
    if (!isConfigured()) return "Sync is not configured in this build.";
    if (!user())
      return "Everything is stored on this device. Signing in copies it to the cloud and keeps both in step.";
    if (syncState() === "error") return syncError() ?? "The last write failed.";
    return `Last synced ${lastSyncedAt() ? age(lastSyncedAt()) : "not yet this session"}.`;
  };

  return (
    <div class="kl-page">
      <section class="kl-panel">
        <Rule label="Sync" tick />
        <div
          style={{
            display: "flex",
            "align-items": "center",
            "justify-content": "space-between",
            gap: "var(--sp-6)",
            "flex-wrap": "wrap",
          }}
        >
          <div style={{ display: "grid", gap: "2px" }}>
            <span style={{ color: "var(--text-max)" }}>
              <Show when={user()} fallback="Not signed in">
                {(current) => <>Signed in as {current().email}</>}
              </Show>
            </span>
            <span class="kl-meta">{syncLine()}</span>
          </div>
          <div style={{ display: "flex", gap: "var(--sp-4)" }}>
            <Show when={user()}>
              <Button onClick={() => void syncNow()}>Sync now</Button>
            </Show>
            <Button
              variant={user() ? "secondary" : "primary"}
              onClick={() => setDialogOpen(true)}
              disabled={!isConfigured()}
            >
              {user() ? "Account" : "Sign in and sync"}
            </Button>
          </div>
        </div>
      </section>

      <section class="kl-panel">
        <Rule label="Not interested" tick />
        <Show
          when={notInterested().length > 0}
          fallback={<span class="kl-meta">Nothing hidden.</span>}
        >
          <span class="kl-meta">
            {notInterested().length} films are hidden from recommendations. Restoring puts one back
            in the deck.
          </span>
          <div style={{ display: "grid", gap: 0 }}>
            <For each={notInterested()}>
              {(entry) => (
                <div
                  style={{
                    display: "grid",
                    "grid-template-columns": "minmax(0,1fr) auto",
                    gap: "var(--sp-5)",
                    "align-items": "center",
                    padding: "var(--sp-4) 0",
                    "border-bottom": "1px solid var(--border-hairline)",
                  }}
                >
                  <span style={{ display: "grid", gap: "2px", "min-width": 0 }}>
                    <span style={{ "font-size": "var(--t-body-s-size)", color: "var(--text-primary)" }}>
                      {entry.film.title}
                    </span>
                    <span class="kl-meta">{metaLine(entry.film)}</span>
                  </span>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => {
                      removeRecord(entry.film.tmdb_id);
                      flash("Restored to the deck.");
                    }}
                  >
                    Restore
                  </Button>
                </div>
              )}
            </For>
          </div>
        </Show>
      </section>

      <section class="kl-panel">
        <Rule label="Data" tick />
        <div style={{ display: "flex", gap: "var(--sp-4)", "flex-wrap": "wrap" }}>
          <Button size="sm" onClick={exportFile}>
            Export JSON
          </Button>
          <Button size="sm" onClick={importFile}>
            Import file
          </Button>
          <Show
            when={confirmClear()}
            fallback={
              <Button size="sm" variant="danger" onClick={() => setConfirmClear(true)}>
                Clear local data
              </Button>
            }
          >
            <>
              <Button
                size="sm"
                variant="danger"
                onClick={() => {
                  clearAll();
                  void clearDetails();
                  setConfirmClear(false);
                  flash("Local log and cached film data cleared.");
                }}
              >
                Delete every record
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setConfirmClear(false)}>
                Cancel
              </Button>
            </>
          </Show>
        </div>
        <span class="kl-meta">
          Export writes every log, score, tag and note. Import merges by TMDB id and never
          deletes.
          <Show when={user()}> Clearing also deletes the rows in your account.</Show>
        </span>
        {/* Stale and cached are stated, never hidden — and a cache the user
            cannot see is one they cannot reason about. */}
        <span class="kl-meta">
          Film metadata cached on this device: {cachedFilms() ?? 0} of {MAX_ENTRIES} films.
          Dropped after six months, as TMDB's terms require. Posters are not stored — they
          come from TMDB's CDN and your browser caches them.
        </span>
      </section>

      <section class="kl-panel">
        <Rule label="Recommender" tick />
        <Switch
          checked={settings().weightRecent}
          onChange={(next) => updateSettings({ weightRecent: next })}
          label="Weight recent logs higher"
          description="The last 90 days count double."
        />
        <Switch
          checked={settings().includeObscure}
          onChange={(next) => updateSettings({ includeObscure: next })}
          label="Include films under 200 votes"
          description="More obscure, less reliable scores."
        />
        <Switch
          checked={settings().respectRuntimeBudget}
          onChange={(next) => updateSettings({ respectRuntimeBudget: next })}
          label="Respect runtime budget"
          description="Prefer films close to the length you usually finish."
        />
      </section>

      <section class="kl-panel">
        <Rule label="Appearance" tick />
        <SegmentedControl
          label="Theme"
          options={
            [
              { value: "dark", label: "Dark" },
              { value: "light", label: "Light" },
              { value: "system", label: "System" },
            ] as const
          }
          value={settings().theme}
          onChange={(value) => updateSettings({ theme: value as Theme })}
        />
      </section>

      <section
        style={{
          display: "grid",
          gap: "var(--sp-4)",
          "padding-top": "var(--sp-6)",
          "border-top": "1px solid var(--border-hairline)",
        }}
      >
        {/* The TMDB wording and logo are not repeated here: the shell renders
            them as a footer on every screen, this one included. */}
        <span class="kl-meta">
          Kinograf · local-first ·{" "}
          <a href={TMDB_URL} target="_blank" rel="noreferrer noopener">
            themoviedb.org
          </a>
        </span>
        <Show when={!isConfigured()}>
          <Badge tone="caution">
            No Supabase project configured — this build is local-only by design.
          </Badge>
        </Show>
      </section>

      <Show when={notInterested().length === 0 && !isConfigured()}>
        <EmptyState
          title="Nothing else to configure."
          body="Accounts, sync and the wider TMDB search appear here once a Supabase project is set."
        />
      </Show>

      <Show when={dialogOpen()}>
        <AccountDialog
          merge={null}
          onResolveMerge={() => setDialogOpen(false)}
          onClose={() => setDialogOpen(false)}
        />
      </Show>
    </div>
  );
}
