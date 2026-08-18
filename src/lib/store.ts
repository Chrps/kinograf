/** The film log: one record per film, local first.
 *
 *  Signed out this is localStorage and nothing else — that is a feature, not a
 *  fallback, so every write path here works with no network and no account.
 *  Signed in, the same records are mirrored to `public.user_movies`, which has
 *  deliberately the same shape so the sync is an upsert rather than a
 *  translation.
 *
 *  Writes are optimistic: the store changes first and the cloud catches up. A
 *  failed write leaves the record in place, marks sync state as failed and
 *  keeps the id queued, because losing a log to a dropped connection is worse
 *  than showing a stale sync badge.
 *
 *  The two database check constraints are enforced here as well, on the way in:
 *  a rating and a watched date may only exist on a watched row. Sending a
 *  9/10 on a `not_interested` row would be rejected by Postgres, so the client
 *  never builds one. */

import { createMemo, createRoot, createSignal } from "solid-js";
import { createStore, produce, reconcile } from "solid-js/store";
import { supabase, user } from "./supabase";
import { today } from "./format";
import type { Status, UserMovie, UserMoviePatch, UserMovieRow } from "../types/db";

const STORAGE_KEY = "kinolog.log.v1";

export type SyncState = "local" | "syncing" | "synced" | "error";

type Records = Record<number, UserMovie>;

function readLocal(): Records {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return {};
    return parsed as Records;
  } catch {
    // A corrupt blob must not take the app down with it.
    return {};
  }
}

const [records, setRecords] = createStore<Records>(readLocal());
const [syncState, setSyncState] = createSignal<SyncState>("local");
const [lastSyncedAt, setLastSyncedAt] = createSignal<string | null>(null);
const [syncError, setSyncError] = createSignal<string | null>(null);

export { records, syncState, lastSyncedAt, syncError };

/** Ids whose cloud write has not landed yet. `null` means "delete remotely". */
const pending = new Map<number, "upsert" | "delete">();

function persist() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(records));
  } catch {
    // Quota or private-mode failure. The in-memory log still works for this
    // session; saying so is the settings screen's job, not this function's.
  }
}

// ---------------------------------------------------------------------------
// Reads
// ---------------------------------------------------------------------------

export function recordFor(tmdb_id: number): UserMovie | undefined {
  return records[tmdb_id];
}

/** Recommendations need a base to be built from; below this the deck runs an
 *  onboarding pass instead of pretending to be personalised. */
export const COLD_START_THRESHOLD = 10;

// The log outlives every screen that reads it, so its derived values are owned
// by an explicit root rather than by whichever component happened to mount
// first — otherwise they would be created outside any owner and never disposed.
const derived = createRoot(() => {
  const allRecords = createMemo(() => Object.values(records));

  const countsByStatus = createMemo(() => {
    const out = { watchlist: 0, watched: 0, not_interested: 0 };
    for (const r of allRecords()) out[r.status] += 1;
    return out;
  });

  /** Tags have no global registry — the vocabulary is derived from the user's
   *  own rows, most used first. */
  const tagVocabulary = createMemo<[string, number][]>(() => {
    const counts = new Map<string, number>();
    for (const r of allRecords()) {
      for (const t of r.tags) counts.set(t, (counts.get(t) ?? 0) + 1);
    }
    return [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  });

  const scoredCount = createMemo(
    () => allRecords().filter((r) => r.status === "watched" && r.rating != null).length,
  );

  return {
    allRecords,
    countsByStatus,
    tagVocabulary,
    scoredCount,
    hasAnyLog: createMemo(() => allRecords().length > 0),
    isColdStart: createMemo(() => scoredCount() < COLD_START_THRESHOLD),
  };
});

export const allRecords = derived.allRecords;
export const countsByStatus = derived.countsByStatus;
export const tagVocabulary = derived.tagVocabulary;
export const scoredCount = derived.scoredCount;
export const hasAnyLog = derived.hasAnyLog;
export const isColdStart = derived.isColdStart;

// ---------------------------------------------------------------------------
// Writes
// ---------------------------------------------------------------------------

/** Applies the schema's two check constraints to a candidate record. A score or
 *  a watched date on anything but a watched row is dropped, not sent. */
function normalise(next: UserMovie): UserMovie {
  if (next.status !== "watched") {
    return { ...next, rating: null, watched_at: null };
  }
  return next;
}

function nowIso(): string {
  return new Date().toISOString();
}

/** Apply a patch to one film's record. A `status: null` patch removes it —
 *  which is what "None" on the film screen and "Restore" in settings both do. */
export function setRecord(tmdb_id: number, patch: UserMoviePatch): void {
  if (patch.status === null) {
    removeRecord(tmdb_id);
    return;
  }

  const existing = records[tmdb_id];
  const status: Status = patch.status ?? existing?.status ?? "watchlist";

  const merged: UserMovie = normalise({
    tmdb_id,
    status,
    rating: patch.rating !== undefined ? patch.rating : (existing?.rating ?? null),
    watched_at:
      patch.watched_at !== undefined
        ? patch.watched_at
        : status === "watched"
          ? (existing?.watched_at ?? today())
          : null,
    tags: patch.tags !== undefined ? patch.tags : (existing?.tags ?? []),
    notes: patch.notes !== undefined ? patch.notes : (existing?.notes ?? null),
    created_at: existing?.created_at ?? nowIso(),
    updated_at: nowIso(),
  });

  setRecords(tmdb_id, merged);
  persist();
  queue(tmdb_id, "upsert");
}

export function removeRecord(tmdb_id: number): void {
  setRecords(produce((draft: Records) => void delete draft[tmdb_id]));
  persist();
  queue(tmdb_id, "delete");
}

/** Restores a previous state exactly — used by undo, which has to be able to
 *  put back "there was no record here" as well as a former one. */
export function restoreRecord(tmdb_id: number, previous: UserMovie | undefined): void {
  if (previous) {
    setRecords(tmdb_id, { ...previous });
    persist();
    queue(tmdb_id, "upsert");
  } else {
    removeRecord(tmdb_id);
  }
}

/** Replace the whole log. Import and merge use this; it is the only path that
 *  is allowed to drop records the user did not touch one by one. */
export function replaceAll(next: Records): void {
  setRecords(reconcile(next, { merge: true }));
  persist();
  for (const id of Object.keys(next)) queue(Number(id), "upsert");
}

export function clearAll(): void {
  const ids = Object.keys(records).map(Number);
  setRecords(reconcile({}));
  persist();
  for (const id of ids) queue(id, "delete");
}

// ---------------------------------------------------------------------------
// Cloud sync
// ---------------------------------------------------------------------------

let flushTimer: ReturnType<typeof setTimeout> | undefined;

function queue(tmdb_id: number, op: "upsert" | "delete") {
  pending.set(tmdb_id, op);
  if (!supabase || !user()) {
    // Signed out is a normal, complete state — not a pending sync.
    pending.clear();
    setSyncState("local");
    return;
  }
  clearTimeout(flushTimer);
  flushTimer = setTimeout(() => void flush(), 400);
}

function toRow(uid: string, record: UserMovie): Omit<UserMovieRow, "created_at" | "updated_at"> {
  return {
    user_id: uid,
    tmdb_id: record.tmdb_id,
    status: record.status,
    rating: record.rating,
    watched_at: record.watched_at,
    tags: record.tags,
    notes: record.notes,
  };
}

async function flush(): Promise<void> {
  const uid = user()?.id;
  if (!supabase || !uid || pending.size === 0) return;

  const batch = [...pending.entries()];
  setSyncState("syncing");
  setSyncError(null);

  const upserts = batch
    .filter(([, op]) => op === "upsert")
    .map(([id]) => records[id])
    .filter((r): r is UserMovie => r !== undefined)
    .map((r) => toRow(uid, r));
  const deletes = batch.filter(([, op]) => op === "delete").map(([id]) => id);

  try {
    if (upserts.length) {
      const { error } = await supabase
        .from("user_movies")
        .upsert(upserts, { onConflict: "user_id,tmdb_id" });
      if (error) throw new Error(error.message);
    }
    if (deletes.length) {
      const { error } = await supabase
        .from("user_movies")
        .delete()
        .eq("user_id", uid)
        .in("tmdb_id", deletes);
      if (error) throw new Error(error.message);
    }
    for (const [id] of batch) pending.delete(id);
    setSyncState(pending.size ? "syncing" : "synced");
    setLastSyncedAt(nowIso());
  } catch (err) {
    // The records stay exactly where they are; only the badge changes.
    setSyncState("error");
    setSyncError(err instanceof Error ? err.message : String(err));
  }
}

/** Force a flush — the "Sync now" button and the retry affordance on a failed
 *  write both land here. */
export async function syncNow(): Promise<void> {
  if (!supabase || !user()) return;
  if (pending.size === 0) {
    // Nothing outstanding: a manual sync is then a pull, which is what the user
    // means by it on a second device.
    await pullCloud();
    return;
  }
  await flush();
}

function fromRow(row: UserMovieRow): UserMovie {
  return {
    tmdb_id: row.tmdb_id,
    status: row.status,
    rating: row.rating,
    watched_at: row.watched_at,
    tags: row.tags ?? [],
    notes: row.notes,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

export async function fetchCloud(): Promise<Records | null> {
  if (!supabase || !user()) return null;
  const { data, error } = await supabase.from("user_movies").select("*");
  if (error) {
    setSyncState("error");
    setSyncError(error.message);
    return null;
  }
  const out: Records = {};
  for (const row of (data ?? []) as UserMovieRow[]) out[row.tmdb_id] = fromRow(row);
  return out;
}

/** Pull the account's rows and fold them in. Deliberately not destructive: a
 *  record this device has and the account does not is pushed up rather than
 *  wiped, because the alternative loses a log whose write failed earlier. The
 *  cost is that a row deleted on another device reappears here — the same
 *  "nothing is deleted" stance the merge dialog takes. */
export async function pullCloud(): Promise<void> {
  const cloud = await fetchCloud();
  if (!cloud) return;

  const merged: Records = { ...cloud };
  let toPush = 0;
  for (const [key, local] of Object.entries(records)) {
    const id = Number(key);
    const remote = cloud[id];
    if (!remote || Date.parse(local.updated_at) > Date.parse(remote.updated_at)) {
      merged[id] = local;
      pending.set(id, "upsert");
      toPush += 1;
    }
  }

  setRecords(reconcile(merged, { merge: true }));
  persist();

  if (toPush) {
    await flush();
  } else {
    setSyncState("synced");
    setLastSyncedAt(nowIso());
  }
}

// ---------------------------------------------------------------------------
// The sign-in merge
// ---------------------------------------------------------------------------
// A user with 40 locally-logged films signing in to an account holding 15 must
// never silently lose either set. The plan is computed, shown, and only then
// applied: the result is a union, and nothing is deleted.

export interface MergeConflict {
  tmdb_id: number;
  local: UserMovie;
  cloud: UserMovie;
  /** Which side wins. Defaults to the more recently updated one. */
  pick: "local" | "cloud";
}

export interface MergePlan {
  localOnly: UserMovie[];
  cloudOnly: UserMovie[];
  conflicts: MergeConflict[];
  /** Rows identical on both sides — counted, never shown. */
  agreed: number;
  total: number;
}

function differs(a: UserMovie, b: UserMovie): boolean {
  return (
    a.status !== b.status ||
    a.rating !== b.rating ||
    a.watched_at !== b.watched_at ||
    (a.notes ?? "") !== (b.notes ?? "") ||
    a.tags.slice().sort().join(" ") !== b.tags.slice().sort().join(" ")
  );
}

export function mergePlan(local: Records, cloud: Records): MergePlan {
  const localOnly: UserMovie[] = [];
  const cloudOnly: UserMovie[] = [];
  const conflicts: MergeConflict[] = [];
  let agreed = 0;

  for (const [key, l] of Object.entries(local)) {
    const c = cloud[Number(key)];
    if (!c) {
      localOnly.push(l);
    } else if (differs(l, c)) {
      conflicts.push({
        tmdb_id: Number(key),
        local: l,
        cloud: c,
        pick: Date.parse(l.updated_at) >= Date.parse(c.updated_at) ? "local" : "cloud",
      });
    } else {
      agreed += 1;
    }
  }
  for (const [key, c] of Object.entries(cloud)) {
    if (!local[Number(key)]) cloudOnly.push(c);
  }

  return {
    localOnly,
    cloudOnly,
    conflicts,
    agreed,
    total: localOnly.length + cloudOnly.length + conflicts.length + agreed,
  };
}

/** Apply a reviewed plan: union of both sides, conflicts resolved by `pick`,
 *  then everything pushed up so the account and the device agree. */
export async function applyMerge(plan: MergePlan, local: Records, cloud: Records): Promise<void> {
  const merged: Records = { ...cloud, ...local };
  for (const c of plan.conflicts) {
    merged[c.tmdb_id] = c.pick === "local" ? c.local : c.cloud;
  }
  replaceAll(merged);
  await flush();
}

// ---------------------------------------------------------------------------
// Export / import
// ---------------------------------------------------------------------------

export interface ExportFile {
  format: "kinolog.log";
  version: 1;
  exported_at: string;
  records: UserMovie[];
}

export function exportLog(): ExportFile {
  return {
    format: "kinolog.log",
    version: 1,
    exported_at: nowIso(),
    records: allRecords().map((r) => ({ ...r })),
  };
}

/** Import merges by TMDB id, keeping whichever side was updated more recently.
 *  It never deletes: a film present locally but absent from the file stays. */
export function importLog(raw: unknown): { added: number; updated: number } {
  const file = raw as Partial<ExportFile> | null;
  if (!file || file.format !== "kinolog.log" || !Array.isArray(file.records)) {
    throw new Error("Not a Kinolog export.");
  }
  let added = 0;
  let updated = 0;
  const next: Records = { ...records };
  for (const incoming of file.records) {
    if (!incoming || typeof incoming.tmdb_id !== "number") continue;
    const existing = next[incoming.tmdb_id];
    if (!existing) {
      next[incoming.tmdb_id] = normalise({ ...incoming, tags: incoming.tags ?? [] });
      added += 1;
    } else if (Date.parse(incoming.updated_at) > Date.parse(existing.updated_at)) {
      next[incoming.tmdb_id] = normalise({ ...incoming, tags: incoming.tags ?? [] });
      updated += 1;
    }
  }
  replaceAll(next);
  return { added, updated };
}

/** A snapshot of the device's log, for computing a merge against the cloud. */
export function snapshot(): Records {
  return { ...records };
}

/** Work out what signing in would do. Returns null when there is nothing to
 *  decide — no account, or nothing on either side that the other lacks — so the
 *  dialog only appears at the moment it is actually needed. */
export async function planSignInMerge(): Promise<{
  plan: MergePlan;
  local: Records;
  cloud: Records;
} | null> {
  const cloud = await fetchCloud();
  if (!cloud) return null;
  const local = snapshot();
  const plan = mergePlan(local, cloud);
  if (plan.localOnly.length === 0 && plan.conflicts.length === 0) {
    // The ordinary returning-session case: the account is a superset of this
    // device, so folding it in silently is right — there is nothing to choose.
    await pullCloud();
    return null;
  }
  return { plan, local, cloud };
}
