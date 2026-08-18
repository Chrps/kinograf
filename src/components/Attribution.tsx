/** TMDB attribution — the required wording plus their logo.
 *
 *  Both halves are required by TMDB's terms, and the logo must appear *less*
 *  prominently than our own branding: hence the fixed small height, well under
 *  the nav wordmark, and `--text-muted` rather than anything that competes with
 *  it. The wording is not paraphrased; it is theirs verbatim.
 *
 *  Rendered by the shell so it is on every screen. Attribution buried on a
 *  single settings page is the reading of their terms most likely to be judged
 *  insufficient, and a footer costs nothing. See docs/tmdb-cache.md.
 */

import type { JSX } from "solid-js";

import tmdbLogo from "../assets/tmdb.svg";
import { TMDB_ATTRIBUTION, TMDB_CREDIT, TMDB_URL } from "../lib/tmdb";

export function Attribution(): JSX.Element {
  return (
    <footer class="kl-attribution">
      <a class="kl-attribution__logo" href={TMDB_URL} target="_blank" rel="noreferrer noopener">
        <img
          src={tmdbLogo}
          // Their logo is a wordmark that already reads "TMDB", so the alt text
          // is the name alone — calling it a logo would be redundant to a screen
          // reader that has just been handed a link.
          alt="TMDB"
          // Intrinsic size, carrying the asset's own 273.42:35.52 ratio, so the
          // row does not reflow once the SVG loads.
          width="68"
          height="9"
        />
      </a>
      <span class="kl-meta" style={{ "max-width": "72ch", "text-wrap": "pretty" }}>
        {TMDB_ATTRIBUTION} {TMDB_CREDIT}
      </span>
    </footer>
  );
}
