/** The poster, and the designed absence of one.
 *
 *  `poster_path` is null for a large share of the catalogue — older and more
 *  obscure films especially — so the fallback is a first-class component, not
 *  an afterthought. It holds the 2:3 ratio either way, so a grid never reflows
 *  as images arrive.
 *
 *  Width is bound to context rather than chosen freely: a phone grid must not
 *  pull a 500px asset, and `original` is never used anywhere in the app. */

import { Show, type JSX } from "solid-js";
import { posterUrl, type PosterSize } from "../lib/tmdb";
import { EMPTY, initials } from "../lib/format";

export interface PosterProps {
  title: string;
  year?: string | null;
  posterPath: string | null;
  size: PosterSize;
  /** Draws the 2px accent edge for a selected tile. */
  selected?: boolean;
  /** Corner flag showing the film's status, when it has one. */
  status?: "watchlist" | "watched" | "not_interested" | null;
}

const FLAG: Record<string, string> = {
  watched: "✓",
  watchlist: "+",
  not_interested: "✕",
};

export function Poster(props: PosterProps): JSX.Element {
  const src = () => posterUrl(props.posterPath, props.size);

  return (
    <span class="kl-poster kl-tile__art" data-selected={props.selected ? "true" : undefined}>
      <Show
        when={src()}
        fallback={
          <span class="kl-poster__fallback" aria-label="Poster missing">
            <span aria-hidden="true" class="kl-poster__mark">
              ▣
            </span>
            <span class="kl-poster__rule" />
            <span class="kl-poster__meta">
              <span>{initials(props.title)}</span>
              <span>{props.year ?? EMPTY}</span>
            </span>
          </span>
        }
      >
        {(url) => <img src={url()} alt={`${props.title} poster`} loading="lazy" />}
      </Show>
      <Show when={props.status}>
        {(status) => (
          <span class="kl-poster__flag" data-status={status()} title={status()}>
            {FLAG[status()]}
          </span>
        )}
      </Show>
    </span>
  );
}
