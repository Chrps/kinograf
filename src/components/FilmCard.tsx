/** Grid tile and list row for one film.
 *
 *  Both are limited to what `public.movies` actually stores: title,
 *  release_date, poster_path, genre_ids, vote_average, vote_count, popularity,
 *  original_language, runtime. There is deliberately no synopsis line —
 *  `overview` is not in the catalogue and is not worth the row size for
 *  something only ever read one film at a time. */

import { Show, type JSX } from "solid-js";
import { A } from "@solidjs/router";
import { Poster } from "./Poster";
import { RatingStrip } from "./ds/data";
import { Badge, type Tone } from "./ds/core";
import { EMPTY, metaLine, rating as fmtRating, runtimeShort, year } from "../lib/format";
import type { PosterSize } from "../lib/tmdb";
import type { MovieRow, UserMovie } from "../types/db";

export const STATUS_TONE: Record<string, Tone> = {
  watched: "positive",
  watchlist: "accent",
  not_interested: "neutral",
};

export interface FilmCardProps {
  film: MovieRow;
  record?: UserMovie | undefined;
  size?: PosterSize;
}

export function FilmCard(props: FilmCardProps): JSX.Element {
  return (
    <A class="kl-tile" href={`/film/${props.film.tmdb_id}`}>
      <Poster
        title={props.film.title}
        year={year(props.film.release_date)}
        posterPath={props.film.poster_path}
        size={props.size ?? "w342"}
        status={props.record?.status ?? null}
      />
      <span class="kl-tile__caption">
        <span class="kl-tile__title" title={props.film.title}>
          {props.film.title}
        </span>
        <span class="kl-tile__meta">
          <span>{year(props.film.release_date) ?? EMPTY}</span>
          <span>{runtimeShort(props.film.runtime)}</span>
          <Show when={props.record?.rating != null}>
            <span class="kl-tile__score">{fmtRating(props.record!.rating)}</span>
          </Show>
        </span>
      </span>
    </A>
  );
}

export interface FilmRowProps {
  film: MovieRow;
  record?: UserMovie | undefined;
  /** Replaces the status badge and rating strip at the end of the row. */
  children?: JSX.Element;
  /** A leading column — the watchlist uses it for the rank. */
  lead?: JSX.Element;
}

export function FilmRow(props: FilmRowProps): JSX.Element {
  return (
    <A class="kl-row" href={`/film/${props.film.tmdb_id}`}>
      <Show when={props.lead}>{props.lead}</Show>
      <span class="kl-row__poster">
        <Poster
          title={props.film.title}
          year={year(props.film.release_date)}
          posterPath={props.film.poster_path}
          size="w92"
        />
      </span>
      <span class="kl-row__text">
        <span class="kl-row__title">{props.film.title}</span>
        <span class="kl-row__meta">{metaLine(props.film, props.record)}</span>
      </span>
      <span class="kl-row__end">
        <Show
          when={props.children}
          fallback={
            <>
              <Show when={props.record}>
                {(record) => (
                  <Badge tone={STATUS_TONE[record().status]}>
                    {record().status === "watched"
                      ? "Watched"
                      : record().status === "watchlist"
                        ? "Watchlist"
                        : "Not interested"}
                  </Badge>
                )}
              </Show>
              <RatingStrip value={props.record?.rating ?? null} size="sm" />
            </>
          }
        >
          {props.children}
        </Show>
      </span>
    </A>
  );
}
