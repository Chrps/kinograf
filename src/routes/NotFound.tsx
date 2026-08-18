/** Not found. Reachable in normal use because GitHub Pages serves 404.html for
 *  any unknown path, and the router then resolves what it can. */

import type { JSX } from "solid-js";
import { A } from "@solidjs/router";
import { EmptyState } from "../components/ds/data";

export default function NotFound(): JSX.Element {
  return (
    <div class="kl-page">
      <div class="kl-panel">
        <EmptyState title="No such page." body="The link is wrong or the route has moved.">
          <A class="kl-btn kl-btn--primary" href="/">
            Dashboard
          </A>
          <A class="kl-btn" href="/search">
            Search films
          </A>
        </EmptyState>
      </div>
    </div>
  );
}
