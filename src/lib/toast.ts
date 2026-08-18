/** Toasts and undo.
 *
 *  Every write in this app is optimistic, and a swipe deck makes misfires
 *  inevitable, so "it happened" and "put it back" are the same affordance. The
 *  undo stack holds the previous record — including the absence of one — so an
 *  undo can restore a film to genuinely unlogged rather than to some default. */

import { createSignal } from "solid-js";
import { restoreRecord } from "./store";
import type { UserMovie } from "../types/db";

export interface Toast {
  text: string;
  tone: "neutral" | "error";
  /** Whether the failed cloud write can be retried from the toast. */
  retry?: (() => void) | undefined;
}

const [toast, setToast] = createSignal<Toast | null>(null);
export { toast };

let timer: ReturnType<typeof setTimeout> | undefined;

export function flash(text: string, options?: { tone?: "neutral" | "error"; retry?: () => void }) {
  setToast({ text, tone: options?.tone ?? "neutral", retry: options?.retry });
  clearTimeout(timer);
  // Long enough to read and reach for undo, short enough not to sit over the
  // deck's action row.
  timer = setTimeout(() => setToast(null), 4200);
}

export function dismissToast() {
  clearTimeout(timer);
  setToast(null);
}

interface UndoEntry {
  tmdb_id: number;
  previous: UserMovie | undefined;
  /** Run after the record is restored — the deck uses it to step back a card. */
  after?: (() => void) | undefined;
}

const stack: UndoEntry[] = [];
const [canUndo, setCanUndo] = createSignal(false);
export { canUndo };

export function pushUndo(
  tmdb_id: number,
  previous: UserMovie | undefined,
  after?: () => void,
): void {
  stack.push({ tmdb_id, previous, after });
  // A deep history invites undoing something from ten minutes ago by accident.
  if (stack.length > 20) stack.shift();
  setCanUndo(true);
}

export function undoLast(): void {
  const entry = stack.pop();
  setCanUndo(stack.length > 0);
  if (!entry) return;
  restoreRecord(entry.tmdb_id, entry.previous);
  entry.after?.();
  dismissToast();
  flash("Undone.");
}
