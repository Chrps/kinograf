/** The browser's half of the TMDB cache.
 *
 *  IndexedDB rather than localStorage, for a measured reason: localStorage is
 *  about 5 MB per origin and most engines store it as UTF-16, so the usable
 *  budget is ~2.5 MB of JSON — and the catalogue cache in catalogue.ts already
 *  spends most of that. Putting detail records there would risk evicting the
 *  log itself, which is the one thing in this app that is not re-fetchable.
 *
 *  IndexedDB's quota is a share of free disk instead of a fixed ceiling, and a
 *  trimmed detail record is ~850 bytes, so the 5,000-entry cap below is roughly
 *  4 MB — far more films than anyone opens, and imperceptible on disk.
 *
 *  Two rules it shares with the server cache:
 *    - Nothing is held longer than six months. TMDB's terms forbid it, so the
 *      TTL is checked on every read as well as swept, and an expired entry is
 *      deleted rather than merely ignored.
 *    - New data replaces old: a put overwrites the film's entry outright.
 *
 *  Images are not in here and must never be. They are served from
 *  image.tmdb.org, which needs no key and already sends a year-long
 *  `cache-control`; the browser's HTTP cache does that job better than we can. */

import type { CachedDetail } from "../types/tmdb";

const DB_NAME = "kinolog";
const DB_VERSION = 1;
const STORE = "tmdb_detail";
const LAST_ACCESSED = "last_accessed_at";

/** Six months, the contractual ceiling. */
export const MAX_AGE_MS = 180 * 24 * 60 * 60 * 1000;

/** ~4 MB at the measured ~850 bytes per record. */
export const MAX_ENTRIES = 5000;

/** Re-reading an entry only bumps its access time once a day, so browsing does
 *  not turn every read into a write. */
const BUMP_AFTER_MS = 24 * 60 * 60 * 1000;

interface Entry {
  tmdb_id: number;
  payload: CachedDetail;
  fetched_at: number;
  last_accessed_at: number;
}

let connection: Promise<IDBDatabase | null> | null = null;

function open(): Promise<IDBDatabase | null> {
  if (connection) return connection;

  connection = new Promise((resolve) => {
    // Private-browsing modes and blocked storage make this throw or never
    // resolve. The cache is an optimisation, so failure means "no cache", never
    // a broken screen.
    let settled = false;
    const done = (value: IDBDatabase | null) => {
      if (!settled) {
        settled = true;
        resolve(value);
      }
    };

    try {
      if (typeof indexedDB === "undefined") return done(null);
      const request = indexedDB.open(DB_NAME, DB_VERSION);

      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(STORE)) {
          const store = db.createObjectStore(STORE, { keyPath: "tmdb_id" });
          store.createIndex(LAST_ACCESSED, LAST_ACCESSED);
        }
      };
      request.onsuccess = () => done(request.result);
      request.onerror = () => done(null);
      request.onblocked = () => done(null);
      setTimeout(() => done(null), 3000);
    } catch {
      done(null);
    }
  });

  return connection;
}

function tx(db: IDBDatabase, mode: IDBTransactionMode): IDBObjectStore {
  return db.transaction(STORE, mode).objectStore(STORE);
}

function promisify<T>(request: IDBRequest<T>): Promise<T | null> {
  return new Promise((resolve) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => resolve(null);
  });
}

/** Returns the cached detail, or null for a miss, an expired entry or no cache
 *  at all. An expired entry is deleted on the way out. */
export async function readDetail(tmdb_id: number): Promise<CachedDetail | null> {
  const db = await open();
  if (!db) return null;

  const entry = await promisify<Entry>(tx(db, "readonly").get(tmdb_id) as IDBRequest<Entry>);
  if (!entry) return null;

  const age = Date.now() - entry.fetched_at;
  if (age > MAX_AGE_MS) {
    void promisify(tx(db, "readwrite").delete(tmdb_id));
    return null;
  }

  if (Date.now() - entry.last_accessed_at > BUMP_AFTER_MS) {
    void promisify(
      tx(db, "readwrite").put({ ...entry, last_accessed_at: Date.now() } satisfies Entry),
    );
  }

  return entry.payload;
}

export async function writeDetail(tmdb_id: number, payload: CachedDetail): Promise<void> {
  const db = await open();
  if (!db) return;

  const now = Date.now();
  await promisify(
    tx(db, "readwrite").put({
      tmdb_id,
      payload,
      fetched_at: now,
      last_accessed_at: now,
    } satisfies Entry),
  );
}

/** Deletes anything past the six-month limit, then evicts least-recently-used
 *  entries until the store is back inside its cap. Cheap enough to run once per
 *  session; it walks the access-time index rather than the whole store. */
export async function sweep(): Promise<{ expired: number; evicted: number }> {
  const db = await open();
  if (!db) return { expired: 0, evicted: 0 };

  const cutoff = Date.now() - MAX_AGE_MS;
  let expired = 0;
  let evicted = 0;

  const total = (await promisify(tx(db, "readonly").count())) ?? 0;
  let overBy = Math.max(0, total - MAX_ENTRIES);

  await new Promise<void>((resolve) => {
    // Oldest access first: the expired pass and the LRU pass want the same
    // order, so one cursor does both.
    const cursorRequest = tx(db, "readwrite").index(LAST_ACCESSED).openCursor();

    cursorRequest.onerror = () => resolve();
    cursorRequest.onsuccess = () => {
      const cursor = cursorRequest.result;
      if (!cursor) return resolve();

      const entry = cursor.value as Entry;
      if (entry.fetched_at < cutoff) {
        cursor.delete();
        expired += 1;
      } else if (overBy > 0) {
        cursor.delete();
        evicted += 1;
        overBy -= 1;
      }
      // No early exit: the cursor is ordered by access time, but expiry is by
      // fetch time, so a recently-read entry can still be over six months old.
      // The store is capped at MAX_ENTRIES, which makes a full walk cheap.
      cursor.continue();
    };
  });

  return { expired, evicted };
}

/** Used by "Clear local data" in settings: the cache is TMDB's data, not the
 *  user's, but someone clearing their device means all of it. */
export async function clearDetails(): Promise<void> {
  const db = await open();
  if (!db) return;
  await promisify(tx(db, "readwrite").clear());
}

export async function countDetails(): Promise<number> {
  const db = await open();
  if (!db) return 0;
  return (await promisify(tx(db, "readonly").count())) ?? 0;
}
