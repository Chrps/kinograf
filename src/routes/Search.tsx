/** Search — the local catalogue, then TMDB if you ask for it.
 *
 *  Searching the cached catalogue is instant, so it runs as you type. Searching
 *  all of TMDB goes through our edge function and is meaningfully slower, so it
 *  is a deliberate second step with its own button and its own loading state —
 *  never an automatic fallback that makes every search feel slow.
 *
 *  Results show what the user has already decided about each film, because the
 *  most common outcome of a search is finding something already logged. */

import { For, Show, createResource, createSignal, type JSX } from "solid-js";
import { A, useSearchParams } from "@solidjs/router";
import { Badge, Button, Chip, Rule } from "../components/ds/core";
import { Input } from "../components/ds/forms";
import { EmptyState } from "../components/ds/data";
import { Poster } from "../components/Poster";
import { cacheFilms, catalogueState, searchCatalogue } from "../lib/catalogue";
import { settled } from "../lib/resource";
import { isProxyConfigured, searchTmdb, type TmdbSearchResult } from "../lib/tmdb";
import { recordFor, records, setRecord } from "../lib/store";
import { flash, pushUndo } from "../lib/toast";
import { STATUS_TONE } from "../components/FilmCard";
import { metaLine, today, year } from "../lib/format";
import type { MovieRow } from "../types/db";

/** A TMDB search hit carries everything `movies` stores except runtime and
 *  popularity, so it can be cached locally and logged straight away — the
 *  catalogue catching up later just fills in the gaps. */
function toMovieRow(result: TmdbSearchResult): MovieRow {
  return {
    tmdb_id: result.id,
    title: result.title,
    release_date: result.release_date ?? null,
    poster_path: result.poster_path,
    genre_ids: result.genre_ids ?? [],
    vote_average: result.vote_average,
    vote_count: result.vote_count ?? 0,
    popularity: null,
    original_language: result.original_language,
    runtime: null,
  };
}

export default function Search(): JSX.Element {
  // The top-bar field hands off here with ?q=, so a query typed there is not
  // retyped. This screen is where the slower, deliberate TMDB step lives.
  const [params] = useSearchParams<{ q?: string }>();
  const [query, setQuery] = createSignal(params.q ?? "");
  const [tmdbQuery, setTmdbQuery] = createSignal<string | null>(null);

  const [localResource, { refetch: retryLocal }] = createResource(
    () => query().trim(),
    (q) => (q.length >= 2 ? searchCatalogue(q) : Promise.resolve([] as MovieRow[])),
  );

  const [remoteResource, { refetch: retryTmdb }] = createResource(tmdbQuery, async (q) => {
    const results = await searchTmdb(q);
    // Cache them so a film logged from here still renders in Explore.
    cacheFilms(results.map(toMovieRow));
    return results;
  });

  // A failed search is a designed view, and reading an errored resource throws.
  const local = () => settled(localResource) ?? [];
  const remote = () => settled(remoteResource) ?? [];

  const addToWatchlist = (film: MovieRow) => {
    cacheFilms([film]);
    const previous = recordFor(film.tmdb_id);
    setRecord(film.tmdb_id, { status: "watchlist" });
    pushUndo(film.tmdb_id, previous);
    flash("Added to watchlist.");
  };

  const markWatched = (film: MovieRow) => {
    cacheFilms([film]);
    const previous = recordFor(film.tmdb_id);
    setRecord(film.tmdb_id, { status: "watched", watched_at: today() });
    pushUndo(film.tmdb_id, previous);
    flash("Marked watched. Score it on the film page.");
  };

  return (
    <div class="kl-page">
      <div style={{ display: "grid", gap: "var(--sp-4)", "max-width": "560px" }}>
        <Input
          placeholder="Title"
          autofocus
          aria-label="Search the catalogue"
          value={query()}
          onInput={(event) => {
            setQuery(event.currentTarget.value);
            // A new query invalidates the previous TMDB step; asking again is
            // an explicit act.
            setTmdbQuery(null);
          }}
        />
        <span class="kl-meta">
          {catalogueState() === "unconfigured"
            ? "No catalogue is configured in this build, so only films this device has already seen are searchable."
            : catalogueState() === "dev-seed"
              ? "Searching a local dev seed, not a live catalogue — a fixed slice of the most popular films."
              : "The local catalogue is instant. TMDB is a deliberate second step — it is slower."}
        </span>
      </div>

      <Show when={query().trim().length >= 2}>
        <section style={{ display: "grid", gap: "var(--sp-5)" }}>
          <Rule label="Local catalogue" tick />

          <Show
            when={!localResource.loading}
            fallback={
              <div class="kl-rows">
                <For each={Array.from({ length: 4 })}>
                  {() => <span class="kl-skel" style={{ display: "block", height: "60px" }} />}
                </For>
              </div>
            }
          >
            <Show
              when={!localResource.error}
              fallback={
                <div class="kl-panel">
                  <EmptyState
                    title="Couldn't reach the catalogue."
                    body="Your log is local and unaffected. Retry, or search TMDB directly below."
                  >
                    <Button onClick={() => void retryLocal()}>Retry</Button>
                  </EmptyState>
                </div>
              }
            >
              <Show
                when={local().length > 0}
                fallback={
                  <div class="kl-panel">
                    <EmptyState
                      title={`No results for "${query().trim()}".`}
                      body="The catalogue holds the popular tail of TMDB. Anything older or more obscure needs the second step."
                    />
                  </div>
                }
              >
                <div class="kl-rows">
                  <For each={local()}>
                    {(film) => (
                      <ResultRow
                        film={film}
                        onAdd={() => addToWatchlist(film)}
                        onWatched={() => markWatched(film)}
                      />
                    )}
                  </For>
                </div>
              </Show>
            </Show>
          </Show>
        </section>

        <section class="kl-panel">
          <Rule label="From TMDB · not in the local catalogue" tick />

          <Show
            when={isProxyConfigured()}
            fallback={
              <span class="kl-meta">
                The TMDB proxy is not configured in this build, so the wider search is
                unavailable. Everything above still works.
              </span>
            }
          >
            <Show
              when={tmdbQuery()}
              fallback={
                <div style={{ display: "flex", "align-items": "center", gap: "var(--sp-4)", "flex-wrap": "wrap" }}>
                  <Button onClick={() => setTmdbQuery(query().trim())}>Search all of TMDB</Button>
                  <span class="kl-meta">Slower — one request, on demand.</span>
                </div>
              }
            >
              <Show
                when={!remoteResource.loading}
                fallback={
                  <div style={{ display: "grid", gap: "var(--sp-4)" }}>
                    <span class="kl-meta">Querying TMDB…</span>
                    <For each={Array.from({ length: 3 })}>
                      {() => (
                        <span
                          class="kl-skel"
                          style={{ display: "block", height: "44px", "border-radius": "var(--r-2)" }}
                        />
                      )}
                    </For>
                  </div>
                }
              >
                <Show
                  when={!remoteResource.error}
                  fallback={
                    <EmptyState
                      title="Couldn't reach TMDB."
                      body={`${
                        remoteResource.error instanceof Error ? remoteResource.error.message : "The proxy did not respond."
                      } Your log is local and unaffected.`}
                    >
                      <Button onClick={() => void retryTmdb()}>Retry</Button>
                    </EmptyState>
                  }
                >
                  <Show
                    when={remote().length > 0}
                    fallback={<span class="kl-meta">TMDB has nothing for that either.</span>}
                  >
                    <div style={{ display: "grid", gap: 0 }}>
                      <For each={remote()}>
                        {(result) => {
                          const film = toMovieRow(result);
                          return (
                            <ResultRow
                              film={film}
                              onAdd={() => addToWatchlist(film)}
                              onWatched={() => markWatched(film)}
                            />
                          );
                        }}
                      </For>
                    </div>
                    <span class="kl-meta">
                      {remote().length} results · added films are cached on this device
                    </span>
                  </Show>
                </Show>
              </Show>
            </Show>
          </Show>
        </section>
      </Show>

      <Show when={query().trim().length < 2}>
        <div class="kl-panel">
          <EmptyState
            title="Search the catalogue."
            body="Two letters is enough to start. Films you have already logged show their status here."
          >
            <A class="kl-btn" href="/recommend">
              Or open the deck
            </A>
          </EmptyState>
        </div>
      </Show>
    </div>
  );
}

function ResultRow(props: {
  film: MovieRow;
  onAdd: () => void;
  onWatched: () => void;
}): JSX.Element {
  const record = () => records[props.film.tmdb_id];

  return (
    <div class="kl-row" style={{ cursor: "default" }}>
      <span class="kl-row__poster">
        <Poster
          title={props.film.title}
          year={year(props.film.release_date)}
          posterPath={props.film.poster_path}
          size="w92"
        />
      </span>
      <A
        class="kl-row__text"
        href={`/film/${props.film.tmdb_id}`}
        style={{ "text-decoration": "none", color: "inherit" }}
      >
        <span class="kl-row__title">{props.film.title}</span>
        <span class="kl-row__meta">{metaLine(props.film, record())}</span>
      </A>
      <span class="kl-row__end">
        <Show
          when={record()}
          fallback={
            <>
              <Button size="sm" onClick={props.onAdd}>
                Add to watchlist
              </Button>
              <Button size="sm" variant="ghost" onClick={props.onWatched}>
                Seen it
              </Button>
            </>
          }
        >
          {(current) => (
            <>
              <Badge tone={STATUS_TONE[current().status]}>
                {current().status === "watched"
                  ? "Watched"
                  : current().status === "watchlist"
                    ? "Watchlist"
                    : "Not interested"}
              </Badge>
              <Show when={current().rating != null}>
                <Chip size="xs">{current().rating}/10</Chip>
              </Show>
            </>
          )}
        </Show>
      </span>
    </div>
  );
}
