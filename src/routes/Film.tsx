/** Film detail — the one screen that fetches on demand.
 *
 *  The catalogue stores only what a list view needs, so this page is honest
 *  about arriving in two parts: the core fields render immediately from the
 *  cached row, and overview, cast and backdrop fill in when the TMDB proxy
 *  answers. A failure there costs the synopsis and nothing else — the record
 *  panel keeps working, because it is local.
 *
 *  The record panel is where the rating constraint is most visible: the score
 *  strip does not exist until the film is marked watched. */

import { For, Show, createMemo, createResource, createSignal, type JSX } from "solid-js";
import { A, useParams } from "@solidjs/router";
import { Badge, Button, Chip, Rule } from "../components/ds/core";
import { Input, Textarea } from "../components/ds/forms";
import { EmptyState, RatingStrip } from "../components/ds/data";
import { Poster } from "../components/Poster";
import { ScoreInput } from "../components/ScoreInput";
import { StatusControl } from "../components/StatusControl";
import { loadFilm, similarFilms } from "../lib/catalogue";
import { settled } from "../lib/resource";
import { backdropUrl, castList, isProxyConfigured, movieDetail } from "../lib/tmdb";
import { recordFor, records, setRecord, tagVocabulary } from "../lib/store";
import { flash, pushUndo } from "../lib/toast";
import { genreNames } from "../lib/genres";
import { EMPTY, count, dateLog, language, rating, runtime, today, year } from "../lib/format";
import type { UserMoviePatch } from "../types/db";

export default function Film(): JSX.Element {
  const params = useParams<{ id: string }>();
  const id = () => Number(params.id);

  const [filmResource] = createResource(id, (value) => loadFilm(value));

  // Fetched on demand and deliberately separate from the row above, so the page
  // can render fully before this resolves — or without it, if it never does.
  // One resource, one upstream request: the proxy appends credits to the detail
  // call, so the cast no longer costs a second round trip.
  const [detailResource] = createResource(id, (value) => movieDetail(value));
  const [similarResource] = createResource(filmResource, (value) => similarFilms(value));

  // A failed detail fetch is a designed state here, so every read goes through
  // settled() rather than throwing out of the render pass.
  const film = () => settled(filmResource);
  const detail = () => settled(detailResource);
  const cast = () => castList(detail());
  const similar = () => settled(similarResource) ?? [];

  // Space is reserved for the hero only while a backdrop could still arrive, or
  // once one has. With no proxy configured none ever can, so it is never
  // reserved at all rather than reserved and then collapsed.
  const hasHero = () =>
    isProxyConfigured() && (detailResource.loading || Boolean(detail()?.backdrop_path));

  const record = () => records[id()];
  const [tagDraft, setTagDraft] = createSignal<string | null>(null);

  const patch = (next: UserMoviePatch, message: string) => {
    const previous = recordFor(id());
    setRecord(id(), next);
    pushUndo(id(), previous);
    flash(message);
  };

  const genres = createMemo(() => {
    const row = film();
    if (row?.genre_ids.length) return genreNames(row.genre_ids);
    return genreNames(detail()?.genre_ids ?? []);
  });

  const tagsText = () => tagDraft() ?? (record()?.tags ?? []).join(", ");

  const commitTags = () => {
    const draft = tagDraft();
    if (draft == null) return;
    const tags = draft
      .split(",")
      .map((t) => t.trim().toLowerCase())
      .filter(Boolean);
    setTagDraft(null);
    if (!record()) return;
    patch({ tags }, tags.length ? "Tags saved." : "Tags cleared.");
  };

  return (
    <Show
      when={film() ?? !filmResource.loading}
      fallback={
        <div class="kl-page">
          <span class="kl-skel" style={{ height: "220px", "border-radius": "var(--r-3)" }} />
        </div>
      }
    >
      <Show
        when={film()}
        fallback={
          <div class="kl-page">
            <div class="kl-panel">
              <EmptyState
                title="Film not found."
                body="The catalogue has no row for this id, and TMDB was not reachable to fill it in."
              >
                <A class="kl-btn" href="/search">
                  Search instead
                </A>
              </EmptyState>
            </div>
          </div>
        }
      >
        {(row) => (
          <>
            {/* The hero band only exists when there is artwork to put in it.
                Rendering an empty 16:9 slab up to 320px tall — which is what
                happened for every film without a backdrop, and for every film at
                all when the TMDB proxy is not deployed — pushed the whole page
                down behind nothing. The caption that described it went too: a
                label naming an image the reader can see is chrome, not
                information. */}
            <Show when={hasHero()}>
              <div class="kl-hero">
                <Show when={detail()?.backdrop_path}>
                  {(path) => <img src={backdropUrl(path())!} alt="" />}
                </Show>
                <Show when={detailResource.loading}>
                  <span class="kl-skel" style={{ position: "absolute", inset: 0 }} />
                </Show>
                <span class="kl-hero__scrim" />
              </div>
            </Show>

            {/* The negative margin lifts the page over the scrim, so it only
                applies when there is a scrim to lift it over. */}
            <div class="kl-page" classList={{ "kl-detail__page": hasHero() }}>
              <div class="kl-detail">
                <div style={{ display: "grid", gap: "var(--sp-5)", "align-content": "start" }}>
                  <Poster
                    title={row().title}
                    year={year(row().release_date)}
                    posterPath={row().poster_path}
                    size="w500"
                    status={record()?.status ?? null}
                  />
                  <Button
                    variant="primary"
                    fullWidth
                    onClick={() =>
                      patch(
                        record()
                          ? { status: "watched", watched_at: record()?.watched_at ?? today() }
                          : { status: "watchlist" },
                        record() ? "Marked watched." : "Added to watchlist.",
                      )
                    }
                  >
                    {record()?.status === "watched"
                      ? "Log again"
                      : record()?.status === "watchlist"
                        ? "Mark watched"
                        : "Add to watchlist"}
                  </Button>
                </div>

                <div style={{ display: "grid", gap: "var(--sp-8)", "min-width": 0, "align-content": "start" }}>
                  <div style={{ display: "grid", gap: "var(--sp-4)" }}>
                    <h1 class="kl-h1">{row().title}</h1>
                    <div
                      style={{
                        "font-family": "var(--font-mono)",
                        "font-feature-settings": "var(--font-features-mono)",
                        "font-size": "var(--t-data-size)",
                        color: "var(--text-secondary)",
                      }}
                    >
                      {[
                        year(row().release_date) ?? EMPTY,
                        // Runtime often arrives with the detail fetch rather
                        // than from the catalogue row.
                        runtime(row().runtime ?? detail()?.runtime ?? null),
                        language(row().original_language),
                      ].join(" · ")}
                    </div>
                    <div style={{ display: "flex", "flex-wrap": "wrap", gap: "var(--sp-2)" }}>
                      <For each={genres()}>{(name) => <Chip size="xs">{name}</Chip>}</For>
                    </div>
                    <div class="kl-meta">
                      TMDB {rating(row().vote_average)} · {count(row().vote_count)} votes ·{" "}
                      {language(row().original_language)}
                    </div>
                  </div>

                  <div style={{ display: "grid", gap: "var(--sp-4)" }}>
                    <Rule label="Synopsis" tick />
                    <Show
                      when={!detailResource.loading}
                      fallback={
                        <div style={{ display: "grid", gap: "var(--sp-3)" }}>
                          <span class="kl-skel" style={{ height: "12px" }} />
                          <span class="kl-skel" style={{ height: "12px" }} />
                          <span class="kl-skel" style={{ height: "12px", width: "60%" }} />
                          <span class="kl-meta">
                            Fetching {year(row().release_date) ?? ""} credits…
                          </span>
                        </div>
                      }
                    >
                      <Show
                        when={detail()}
                        fallback={
                          <span class="kl-meta">
                            {isProxyConfigured()
                              ? "Couldn't reach TMDB. Your log is local and unaffected — the synopsis and cast are all that is missing."
                              : "The TMDB proxy is not configured in this build, so the synopsis and cast are unavailable."}
                          </span>
                        }
                      >
                        {(loaded) => (
                          <div style={{ display: "grid", gap: "var(--sp-5)" }}>
                            <Show when={loaded().tagline}>
                              {(tagline) => (
                                <p
                                  class="kl-prose"
                                  style={{ color: "var(--text-max)", "font-style": "italic" }}
                                >
                                  {tagline()}
                                </p>
                              )}
                            </Show>
                            <p class="kl-prose">{loaded().overview ?? "No synopsis on TMDB."}</p>
                            <Show when={loaded().directors.length > 0}>
                              <div style={{ display: "grid", gap: "var(--sp-2)" }}>
                                <span class="kl-eyebrow">
                                  {loaded().directors.length > 1 ? "Directors" : "Director"}
                                </span>
                                <span style={{ "font-size": "var(--t-body-s-size)", color: "var(--text-secondary)" }}>
                                  {loaded().directors.join(" · ")}
                                </span>
                              </div>
                            </Show>
                            <Show when={cast().length > 0}>
                              <div style={{ display: "grid", gap: "var(--sp-2)" }}>
                                <span class="kl-eyebrow">Cast</span>
                                <span style={{ "font-size": "var(--t-body-s-size)", color: "var(--text-secondary)" }}>
                                  {cast()
                                    .map((c) => (c.character ? `${c.name} (${c.character})` : c.name))
                                    .join(" · ")}
                                </span>
                              </div>
                            </Show>
                          </div>
                        )}
                      </Show>
                    </Show>
                  </div>

                  <div
                    class="kl-panel"
                    style={{ border: "1px solid var(--border)", gap: "var(--sp-5)" }}
                  >
                    <Rule label="My record" tick />

                    <div style={{ display: "grid", gap: "var(--sp-3)" }}>
                      <span class="kl-eyebrow">Status</span>
                      <StatusControl
                        status={record()?.status ?? null}
                        rating={record()?.rating ?? null}
                        watchedAt={record()?.watched_at ?? null}
                        onChange={(next) =>
                          patch(
                            next,
                            next.status === null
                              ? "Removed from the log."
                              : next.status === "watched"
                                ? "Marked watched."
                                : next.status === "watchlist"
                                  ? "Added to watchlist."
                                  : "Not interested. Never recommended again.",
                          )
                        }
                      />
                    </div>

                    <div style={{ display: "grid", gap: "var(--sp-3)" }}>
                      <div
                        style={{
                          display: "flex",
                          "align-items": "baseline",
                          "justify-content": "space-between",
                          gap: "var(--sp-4)",
                        }}
                      >
                        <span class="kl-eyebrow">Score</span>
                        <RatingStrip value={record()?.rating ?? null} size="sm" />
                      </div>
                      <ScoreInput
                        value={record()?.rating ?? null}
                        watched={record()?.status === "watched"}
                        onScore={(score) => patch({ rating: score }, `Scored ${score}/10.`)}
                      />
                    </div>

                    <div style={{ display: "grid", gap: "var(--sp-3)", "grid-template-columns": "1fr 1fr" }}>
                      <Input
                        label="Watched"
                        type="date"
                        mono
                        size="sm"
                        disabled={record()?.status !== "watched"}
                        value={record()?.watched_at ?? ""}
                        onChange={(event) =>
                          patch({ watched_at: event.currentTarget.value || null }, "Date saved.")
                        }
                      />
                      <Input
                        label="Tags"
                        size="sm"
                        list="kl-tags"
                        placeholder="rewatch, comfort"
                        disabled={!record()}
                        value={tagsText()}
                        onInput={(event) => setTagDraft(event.currentTarget.value)}
                        onBlur={commitTags}
                        hint="Comma separated. Yours alone — there is no shared list."
                      />
                      {/* Autocomplete over the user's own tags: the schema has
                          no registry, so the vocabulary is derived client-side. */}
                      <datalist id="kl-tags">
                        <For each={tagVocabulary()}>{([tag]) => <option value={tag} />}</For>
                      </datalist>
                    </div>

                    <div style={{ display: "grid", gap: "var(--sp-3)" }}>
                      <span class="kl-eyebrow">Notes</span>
                      <Textarea
                        rows={3}
                        disabled={!record()}
                        placeholder={record() ? "" : "Log the film first."}
                        value={record()?.notes ?? ""}
                        onChange={(event) =>
                          patch({ notes: event.currentTarget.value || null }, "Note saved.")
                        }
                      />
                    </div>

                    <Show when={record()}>
                      {(current) => (
                        <span class="kl-meta">
                          Saved on this device
                          <Show when={current().watched_at}>
                            {" "}
                            · watched {dateLog(current().watched_at)}
                          </Show>
                        </span>
                      )}
                    </Show>
                  </div>

                  <Show when={similar().length > 0}>
                    <div style={{ display: "grid", gap: "var(--sp-5)" }}>
                      <Rule label="More like this" tick />
                      <div class="kl-strip-scroll">
                        <For each={similar()}>
                          {(other) => (
                            <A class="kl-tile" href={`/film/${other.tmdb_id}`}>
                              <Poster
                                title={other.title}
                                year={year(other.release_date)}
                                posterPath={other.poster_path}
                                size="w185"
                                status={records[other.tmdb_id]?.status ?? null}
                              />
                              <span class="kl-tile__caption">
                                <span class="kl-tile__title">{other.title}</span>
                                <span class="kl-tile__meta">
                                  <span>{year(other.release_date) ?? EMPTY}</span>
                                </span>
                              </span>
                            </A>
                          )}
                        </For>
                      </div>
                    </div>
                  </Show>

                  <Show when={record()?.status === "not_interested"}>
                    <Badge tone="caution">
                      Hidden from recommendations. Restore it from settings or by choosing another
                      status above.
                    </Badge>
                  </Show>
                </div>
              </div>
            </div>
          </>
        )}
      </Show>
    </Show>
  );
}
