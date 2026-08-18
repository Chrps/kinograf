# The design system in this repo

The frontend was built from a mockup and design system delivered as
`Form design decisions.zip` (Claude Design export: `Kinolog.dc.html`, a token
set, sixteen React primitives, and five Solid snippets). This note records what
came across, what was changed on the way, and what is still owed — so nobody has
to re-open the zip to answer those questions.

## What was vendored

| From the export | Where it lives now |
|---|---|
| `_ds/…/tokens/*.css` (8 files) | `src/styles/tokens/` — **unmodified** |
| `styles.css` (the `@import` entry) | `src/styles/app.css`, plus app-level chrome |
| The 16 React primitives | `src/components/ds/` as Solid components |
| The mockup's screens | `src/routes/` |
| `solid/*.jsx` snippets | `src/components/` (`Poster`, `FilmCard`, `ScoreInput`, `StatusControl`); the filter bar became `src/routes/Explore.tsx` |

The token files are the contract. Nothing in `src/` should introduce a literal
colour, radius, duration or spacing value — if a value is not in `tokens/`, it
does not belong in a component.

## What changed, and why

**Inline styles became classes.** The exported primitives carry their styling as
React inline style objects. Inline styles cannot express `:hover`,
`:focus-visible` or `:active`, and the system's own principles rule out
designing focus states after the fact. So the primitives were re-expressed as
`kl-*` classes in `src/styles/components.css`, over the same tokens, with the
interaction states the system specifies (accent-edge on tile hover rather than a
zoom; a 1px translate on button press; a 2px focus ring at 2px offset).

**React idioms became Solid ones.** Props are read through `props.x` rather than
destructured, lists are `<For>`, conditionals are `<Show>`. One snippet needed a
real fix rather than a translation: `ScoreInput.jsx` returned early for an
unwatched film, which works in React and silently breaks in Solid, where a
component body runs once. It is a `<Show>` now.

**Search became its own screen.** The mockup folded a title field into Explore's
filter panel. Explore filters *the user's own log*, so it cannot find a film they
have never logged — which is what the brief's Search page is for. Explore keeps
its title filter; `/search` searches the catalogue and offers the explicit TMDB
step.

**The release-date filter is a year range, not months.** The mockup carried a
Decade/Year/Month resolution control over a month-resolution slider. Month
resolution buys nothing over a catalogue whose dates are mostly known to the
year, so the control kept Decade/Year and drives the slider step.

**Mockup data became real queries.** Everything the prototype hard-coded — the
40-film array, the fixed "3 results" TMDB block, the invented merge counts — is
now read from `public.movies`, the local log, or the TMDB proxy. The merge
dialog's numbers are computed by `mergePlan()` in `src/lib/store.ts`.

## Constraints the code enforces

These are in the mockup's notes and in `db/schema.sql`, and they are checked in
more than one place on purpose:

- **A score requires a watched film.** `user_movies_rating_needs_watched` is a
  database check constraint; `normalise()` in `src/lib/store.ts` drops a rating
  and a watched date from any non-watched record before it is ever sent, and
  `ScoreInput` renders the locked line instead of a strip. The client never
  builds a row Postgres would reject.
- **Missing runtime is `––`, never `0m`.** Every runtime goes through
  `src/lib/format.ts`. Time-budget filters exclude unknown-runtime films and say
  so, with a separate opt-in.
- **Tags have no registry.** The vocabulary offered in Explore and in the film
  screen's autocomplete is derived from the user's own rows
  (`tagVocabulary` in `src/lib/store.ts`).
- **Missing is not zero in a chart.** `Sparkbar` hatches a `null` slot; months
  before the log began are `null`, not `0`.

## Still owed

Carried over from the design system's own caveats, plus what the port added:

1. **Fonts load from Google Fonts.** `tokens/fonts.css` still has the `@import`;
   the production `@font-face` block is written and commented out beneath it.
   Both faces are OFL and self-hostable — drop the `.woff2` files somewhere under
   `public/` and swap the two blocks. Until then the app makes a third-party
   request it does not need.
2. **No icons.** The system specifies Lucide as inline SVG, self-hosted. This
   port uses the typographic marks the system permits (`▣`, `✓`, `+`, `✕`, `·`,
   `→`) rather than shipping a half-integrated icon set. Adding `lucide-static`
   and generating per-screen components is a self-contained piece of work.
3. **No logo.** None was provided and none was invented; the wordmark is type
   (IBM Plex Mono, uppercase, tight negative tracking), per `.kl-wordmark`.
4. **The TMDB logo is missing.** Their terms require it alongside the
   attribution notice that [Settings.tsx](../src/routes/Settings.tsx) already
   carries, sized less prominently than our own branding. Unlike a product logo
   this one is supplied by TMDB, so it is an asset to add rather than a design
   decision — see [tmdb-cache.md](tmdb-cache.md).
5. **The command palette is not built.** `⌘K` navigates to `/search`. The system
   describes a palette with a blurred backdrop; the search screen is the honest
   subset of it.
