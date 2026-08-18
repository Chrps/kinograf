/* Entry point. A pure static SPA: everything below runs in the browser, there
   is no server of ours, and no code here may assume one. */

import { render } from "solid-js/web";
import { Route, Router } from "@solidjs/router";

import "./styles/app.css";
import "./styles/components.css";

import { Shell } from "./Shell";
import { applyTheme } from "./lib/settings";
import { sweep as sweepDetailCache } from "./lib/detail-cache";
import { loadDevSeed } from "./lib/catalogue";
import Dashboard from "./routes/Dashboard";
import Recommend from "./routes/Recommend";
import Explore from "./routes/Explore";
import Search from "./routes/Search";
import Watchlist from "./routes/Watchlist";
import Film from "./routes/Film";
import Settings from "./routes/Settings";
import NotFound from "./routes/NotFound";

const root = document.getElementById("root");
if (!root) throw new Error("#root is missing from index.html");

// Awaited before the first render rather than alongside it: the deck reads its
// candidate pool once when it mounts, so films arriving afterwards would leave
// it showing an exhausted deck. Dev-only, loaded from disk, and a no-op when
// there is no seed or a real Supabase project is configured.
const seeded = await loadDevSeed();
if (seeded) {
  console.info(
    `Kinograf: ${seeded} films loaded from the dev seed (src/dev/catalogue.json). ` +
      `Not a live catalogue — regenerate with \`bun run dev:seed\`.`,
  );
}

// GitHub Pages serves a project site from a repository subpath, so the router
// has to know about it too — vite.config.ts bakes the same value in as `base`.
//
// If the two ever disagree, the router matches nothing and renders the shell
// with an empty content area: a page that looks broken and says nothing about
// why. Falling back keeps the app usable, and the message names the mismatch
// rather than leaving it to be guessed from a blank screen.
const configured = import.meta.env.BASE_URL.replace(/\/$/, "");
const base =
  !configured || window.location.pathname.startsWith(configured) ? configured : "";

if (base !== configured) {
  console.error(
    `Kinograf is built for "${configured}/" but is being served from ` +
      `"${window.location.pathname}". Routing falls back to the site root; ` +
      `rebuild with BASE_PATH=<the path it is actually served from> to fix it.`,
  );
}

render(
  () => (
    <Router root={Shell} base={base}>
      <Route path="/" component={Dashboard} />
      <Route path="/recommend" component={Recommend} />
      <Route path="/explore" component={Explore} />
      <Route path="/search" component={Search} />
      <Route path="/watchlist" component={Watchlist} />
      <Route path="/film/:id" component={Film} />
      <Route path="/settings" component={Settings} />
      <Route path="*" component={NotFound} />
    </Router>
  ),
  root,
);

applyTheme();

// Once per session, off the critical path: drop anything past the six-month TTL
// TMDB's terms impose, then trim the store back to its cap. Deferred so it can
// never delay first paint.
if ("requestIdleCallback" in window) {
  window.requestIdleCallback(() => void sweepDetailCache());
} else {
  setTimeout(() => void sweepDetailCache(), 3000);
}
