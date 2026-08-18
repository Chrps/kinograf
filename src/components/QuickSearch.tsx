/** The top-bar search: it searches where it stands.
 *
 *  Searching the cached catalogue is cheap enough to run on a keystroke, so
 *  making the field a button that navigated somewhere else to do the same thing
 *  was a step for nothing. Hits land directly under the bar.
 *
 *  The dedicated /search screen still exists and is still in the nav — it is
 *  where the deliberate, slower "search all of TMDB" step lives, and where a
 *  long result list belongs. This panel hands off to it rather than duplicating
 *  it.
 *
 *  Keyboard-first, as the system requires: ⌘K focuses, arrows move, Enter opens,
 *  Escape closes. Nothing here is reachable by pointer only. */

import { For, Show, createResource, createSignal, onCleanup, type JSX } from "solid-js";
import { useNavigate } from "@solidjs/router";
import { Badge, Keycap } from "./ds/core";
import { Poster } from "./Poster";
import { searchCatalogue } from "../lib/catalogue";
import { settled } from "../lib/resource";
import { records } from "../lib/store";
import { STATUS_TONE } from "./FilmCard";
import { STATUS_LABEL, metaLine, year } from "../lib/format";
import type { MovieRow } from "../types/db";

/** Enough to answer "is the film I mean in here", not enough to become a page.
 *  The rest is what /search is for. */
const LIMIT = 7;

/** Long enough that typing a title does not fire a query per letter, short
 *  enough to feel like it is keeping up. */
const DEBOUNCE_MS = 160;

export function QuickSearch(): JSX.Element {
  const navigate = useNavigate();
  const [raw, setRaw] = createSignal("");
  const [query, setQuery] = createSignal("");
  const [open, setOpen] = createSignal(false);
  const [cursor, setCursor] = createSignal(-1);

  let input: HTMLInputElement | undefined;
  let debounce: ReturnType<typeof setTimeout> | undefined;

  const [resource] = createResource(
    () => query(),
    (q) => (q.length >= 2 ? searchCatalogue(q, LIMIT) : Promise.resolve([] as MovieRow[])),
  );

  // Reading an errored resource re-throws; an unreachable catalogue must not
  // take the whole shell down with it.
  const hits = () => settled(resource) ?? [];
  const active = () => open() && raw().trim().length >= 2;

  const onInput = (value: string) => {
    setRaw(value);
    setOpen(true);
    setCursor(-1);
    clearTimeout(debounce);
    debounce = setTimeout(() => setQuery(value.trim()), DEBOUNCE_MS);
  };

  const close = () => {
    setOpen(false);
    setCursor(-1);
  };

  const go = (film: MovieRow) => {
    close();
    setRaw("");
    setQuery("");
    input?.blur();
    navigate(`/film/${film.tmdb_id}`);
  };

  /** Hand off to the dedicated screen, carrying the query so it is not retyped. */
  const seeAll = () => {
    const q = raw().trim();
    close();
    navigate(`/search?q=${encodeURIComponent(q)}`);
  };

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === "Escape") {
      event.preventDefault();
      if (active()) close();
      else input?.blur();
      return;
    }
    if (!active()) return;

    const list = hits();
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setCursor(list.length ? (cursor() + 1) % list.length : -1);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setCursor(list.length ? (cursor() <= 0 ? list.length - 1 : cursor() - 1) : -1);
    } else if (event.key === "Enter") {
      event.preventDefault();
      const picked = list[cursor()];
      if (picked) go(picked);
      else if (raw().trim()) seeAll();
    }
  };

  // ⌘K focuses this field rather than navigating — the shortcut and the control
  // it advertises should be the same thing.
  const onGlobalKey = (event: KeyboardEvent) => {
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
      event.preventDefault();
      input?.focus();
      input?.select();
      setOpen(true);
    }
  };

  const onPointerDown = (event: PointerEvent) => {
    if (!(event.target instanceof Node)) return;
    if (!wrapper?.contains(event.target)) close();
  };

  let wrapper: HTMLDivElement | undefined;

  window.addEventListener("keydown", onGlobalKey);
  window.addEventListener("pointerdown", onPointerDown);
  onCleanup(() => {
    window.removeEventListener("keydown", onGlobalKey);
    window.removeEventListener("pointerdown", onPointerDown);
    clearTimeout(debounce);
  });

  return (
    <div class="kl-quick" ref={wrapper}>
      <div class="kl-quick__field">
        <span aria-hidden="true" class="kl-quick__glyph">
          ⌕
        </span>
        <input
          ref={input}
          class="kl-quick__input"
          type="search"
          autocomplete="off"
          spellcheck={false}
          placeholder="Search films"
          aria-label="Search films"
          role="combobox"
          aria-expanded={active()}
          aria-controls="kl-quick-results"
          aria-autocomplete="list"
          value={raw()}
          onInput={(event) => onInput(event.currentTarget.value)}
          onFocus={() => setOpen(true)}
          onKeyDown={onKeyDown}
        />
        <Show when={!raw()} fallback={<span class="kl-quick__meta">↵</span>}>
          <Keycap>⌘K</Keycap>
        </Show>
      </div>

      <Show when={active()}>
        <div class="kl-quick__panel" id="kl-quick-results" role="listbox" aria-label="Results">
          <Show
            when={!resource.loading}
            fallback={
              <For each={[0, 1, 2]}>
                {() => (
                  <span
                    class="kl-skel"
                    style={{ height: "34px", margin: "2px", "border-radius": "var(--r-2)" }}
                  />
                )}
              </For>
            }
          >
            <Show
              when={hits().length > 0}
              fallback={
                <div class="kl-quick__note">
                  <span class="kl-quick__meta">
                    {resource.error
                      ? "Couldn't reach the catalogue."
                      : `No local match for "${raw().trim()}".`}
                  </span>
                  <button type="button" class="kl-linkbtn" onClick={seeAll}>
                    Try all of TMDB
                  </button>
                </div>
              }
            >
              <For each={hits()}>
                {(film, index) => {
                  const record = () => records[film.tmdb_id];
                  return (
                    <button
                      type="button"
                      role="option"
                      class="kl-quick__row"
                      aria-selected={cursor() === index()}
                      data-active={cursor() === index() ? "true" : "false"}
                      onClick={() => go(film)}
                      onPointerEnter={() => setCursor(index())}
                    >
                      <Poster
                        title={film.title}
                        year={year(film.release_date)}
                        posterPath={film.poster_path}
                        size="w92"
                      />
                      <span style={{ display: "grid", gap: "1px", "min-width": 0 }}>
                        <span class="kl-quick__title">{film.title}</span>
                        <span class="kl-quick__meta">{metaLine(film, record())}</span>
                      </span>
                      <Show when={record()}>
                        {(current) => (
                          <Badge tone={STATUS_TONE[current().status]}>
                            {STATUS_LABEL[current().status]}
                          </Badge>
                        )}
                      </Show>
                    </button>
                  );
                }}
              </For>
              <div class="kl-quick__note">
                <span class="kl-quick__meta">
                  {hits().length === LIMIT ? `First ${LIMIT} matches` : `${hits().length} matches`}
                </span>
                <button type="button" class="kl-linkbtn" onClick={seeAll}>
                  All results, and TMDB
                </button>
              </div>
            </Show>
          </Show>
        </div>
      </Show>
    </div>
  );
}
