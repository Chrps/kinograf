/** Preferences that belong to the device, not to the log: theme and the
 *  recommender knobs. Kept out of `user_movies` on purpose — they are not film
 *  data and syncing them would make two devices fight over a theme. */

import { createEffect, createRoot, createSignal } from "solid-js";
import { DEFAULT_OPTIONS, type RecommenderOptions } from "./recommender";

const KEY = "kinolog.settings.v1";

export type Theme = "dark" | "light" | "system";

export interface Settings extends RecommenderOptions {
  theme: Theme;
}

const DEFAULTS: Settings = { theme: "dark", ...DEFAULT_OPTIONS };

function read(): Settings {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return DEFAULTS;
    return { ...DEFAULTS, ...(JSON.parse(raw) as Partial<Settings>) };
  } catch {
    return DEFAULTS;
  }
}

const [settings, setSettings] = createSignal<Settings>(read());
export { settings };

export function updateSettings(patch: Partial<Settings>): void {
  const next = { ...settings(), ...patch };
  setSettings(next);
  try {
    localStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    // Preference loss is survivable; the app carries on with the defaults.
  }
}

/** The system's colour tokens key off `data-theme` on the root element, and
 *  "system" means letting the OS decide rather than stamping either value. */
export function applyTheme(): void {
  const media = window.matchMedia("(prefers-color-scheme: light)");

  const paint = () => {
    const choice = settings().theme;
    const resolved = choice === "system" ? (media.matches ? "light" : "dark") : choice;
    document.documentElement.setAttribute("data-theme", resolved);
  };

  // The theme outlives every component, so its effect gets its own root rather
  // than being created without an owner.
  createRoot(() => createEffect(paint));
  media.addEventListener("change", paint);
}

export function recommenderOptions(): RecommenderOptions {
  const s = settings();
  return {
    weightRecent: s.weightRecent,
    includeObscure: s.includeObscure,
    respectRuntimeBudget: s.respectRuntimeBudget,
  };
}
