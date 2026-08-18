# Frontend design brief

A prompt for mocking up the app in Claude Design. Paste it together with the
design system. Everything here is derived from `db/schema.sql` and
[AGENTS.md](../AGENTS.md) — the data constraints in particular are real, not
aspirational, and a mockup that ignores them will design screens we cannot fill.

---

## The prompt

Design a mockup for **a movie recommender, watchlist tracker and viewing
dashboard**. Users browse and search films, keep a watchlist, log what they've
watched and score it, see stats about their viewing habits, and get
recommendations built from their own history.

Use the design system I've provided. Work within its existing tokens,
components and spacing scale — extend it only where a genuinely new pattern is
needed, and call out any addition explicitly rather than quietly inventing one.

### Implementation target

This will be built in **SolidJS** (`solid-js` + `@solidjs/router`), bundled by
Vite. **Not React.** If you produce component code, use Solid idioms:

- Props are **never destructured** — that loses reactivity. Access `props.x`.
- State is `createSignal` / `createStore`, not `useState`. Signals are called:
  `count()`, not `count`.
- Side effects are `createEffect`, not `useEffect`. Derived values are plain
  functions or `createMemo`.
- Lists are `<For each={items()}`, conditionals are `<Show` / `<Switch` —
  not `.map()` and `&&`.
- **Component bodies run once**, not on every render. Don't write code that
  assumes re-execution.
- Use `class`, not `className`.

It is a **pure static single-page app** — GitHub Pages plus Supabase talked to
directly from the browser. There is no server we control. Nothing may assume
SSR, server components, API routes, or a Node process.

### The data you actually have

This matters more than usual, because the database deliberately stores only a
minimum. **For any list, grid, deck or filter view, the only fields available
are:**

`title`, `release_date`, `poster_path`, `genre_ids`, `vote_average` (0–10, one
decimal), `vote_count`, `popularity`, `original_language`, `runtime`.

Consequences to design around:

- **No synopsis, cast, backdrop or trailer in any list view.** Those exist only
  on the film detail screen, where they're fetched on demand. Do not design
  cards with a description line.
- **`runtime` starts null for every film** and fills in only as films get
  viewed — it isn't part of the bulk data. Assume it is missing far more often
  than present, especially early on. Design the absent state, never "0 min", and
  make sure "total hours watched" degrades honestly rather than under-reporting
  silently.
- **`poster_path` is null for ~0.1% of the catalogue** (70 of 65,569). A
  placeholder is still required — it must hold the 2:3 ratio — but it is a rare
  fallback, not a common state, so don't over-invest in it. It shows up more
  often for films found via the "search all of TMDB" path than in the catalogue.
- **`vote_average` carries three decimals** (e.g. `7.888`). Round for display;
  pick the precision and apply it consistently.
- **`genre_ids` is empty for ~0.2%** of films. Cards must survive having no
  genre chip.
- **Genres arrive as numeric ids** mapped to ~19 fixed names. There are no
  sub-genres or keywords.
- Posters come from the TMDB CDN at fixed widths (w92 / w154 / w185 / w342 /
  w500 / original). Specify which size each context uses.

### Accounts are optional — this is a feature, not a fallback

**Every screen must work fully signed out**, with data in localStorage. Signing
in syncs it to the cloud. So:

- No screen may be gated behind auth, and no dead-end "sign in to continue".
- There is a persistent, quiet affordance to sign in and sync — present but not
  nagging. Design it.
- Design the **sign-in merge moment**: a user with 40 locally-logged films signs
  in to an account that already has 15. What do they see? This needs a real
  screen or dialog, not a silent overwrite.

### Pages

**1. Dashboard (home).** The viewing stats: films watched, total hours (from
`runtime` — show how you handle the films missing it), genre breakdown, score
distribution, activity over time, recent logs. Plus entry points into the other
sections. Needs a genuine **cold-start state** — a brand new user has zero data
and the dashboard is otherwise an empty grid of zeroes.

**2. Recommend — a swipeable deck.** The centrepiece. One film at a time, large
poster, with four actions:

| Action | Meaning |
|---|---|
| Not interested | never recommend this again |
| Add to watchlist | wants to see it |
| Seen it → score 1–10 | logs it as watched *with* a score |
| Skip | no opinion, may reappear |

Two constraints that shape this screen:

- **A score can only exist on a film marked watched.** The database enforces
  this. So "seen it" and "score it" are one gesture, not two independent
  controls — design the score input as the second beat of the "seen it" action
  (a 1–10 scale appearing in place, say), never as a rating widget that works
  on an unwatched film.
- **Swipe cannot be the only input.** Design equal-status desktop affordances —
  buttons and keyboard shortcuts — and make the touch gestures a shortcut, not
  the mechanism. Show the direction/affordance mapping.

Also design: an **undo** for the last action (misfires are inevitable in a swipe
UI), the deck's loading and exhausted states, and the **cold start** — a new
user has no history for recommendations to be built from, so the first session
needs a "score a few films you've seen" onboarding pass.

**3. Explore — the user's own library.** Browse everything they've logged, with
filters that combine:

- status: watchlist / watched / not interested
- score: range, and "unscored"
- genre, release-year range, runtime
- their own free-form **tags** (arbitrary user labels like "rewatch",
  "comfort", "with the kids")
- sort: recently logged, score, release date, title, runtime

Design the filter UI for a *combination* being active at once — show the
applied-filter state and how a filter gets cleared. Include the result count and
a real empty state ("no films match these filters" reads differently from "you
haven't logged anything yet"). Grid and list density options are worth showing.

**4. Search.** Searching the local catalogue is instant. There is also an
explicit **"search all of TMDB"** fallback for obscure films that aren't cached
— design that as a deliberate second step with its own loading state, not an
automatic fallback, since it's slower. Results show each film's existing status
if the user has already logged it.

**5. Film detail.** Full metadata — poster, backdrop, synopsis, cast, runtime,
genres, TMDB score and vote count, original language. Plus the user's own record
as an editable panel: status, score, watched date, tags, notes. And a "more like
this" strip. This is the one screen where the extra fields are loaded on demand,
so design its loading state honestly — the core fields appear immediately and
the fetched ones fill in after.

**6. Watchlist.** Everything marked "want to see". Consider whether this is its
own screen or a saved preset of Explore, and make a recommendation — if it's
distinct, it should earn that with something Explore doesn't do (ordering by
what to watch next, runtime-based "I have 90 minutes" filtering).

**7. Settings / profile.** Account and sign-in/out; sync status and last-synced;
export and import personal data; **review and restore "not interested" films**
(a permanent hidden list with no way back is a trap); recommender tuning if any;
theme; and the required TMDB attribution.

### Cross-cutting

- **States for everything**: loading (skeletons that hold layout, no spinners on
  posters), empty, error, offline. Empty states should differ by *cause*.
- **Optimistic writes.** Logging a film must feel instant and reconcile after;
  design the failure case too.
- **Mobile-first.** The swipe deck is a phone interaction, but every screen must
  work at desktop widths without just being a stretched phone layout.
- **Light and dark**, both from the design system's tokens.
- **Accessibility**: keyboard paths for every gesture, visible focus, the 1–10
  score reachable without a pointer, and never colour alone to distinguish
  status.
- **TMDB attribution** appears where their terms require it.

### Out of scope

No admin screens, no social or sharing features, no comments or user-to-user
anything, no payment, no server-rendered or email views.

Deliver: the seven screens above at mobile and desktop widths, the shared
components they imply (film card, poster placeholder, score input, status
control, filter bar), and the key states for each.

---

## Notes for when the mockup comes back

Things to check before building it:

- Any card design showing a synopsis needs either a redesign or a decision to
  store `overview` — see the size trade-off in [tmdb-ingest.md](tmdb-ingest.md).
- Any rating control that works on an unwatched film will fail the
  `user_movies_rating_needs_watched` check constraint in `db/schema.sql`.
- Free-form tags are a `text[]` per row with no global tag registry, so a design
  offering autocomplete over "all tags you've used" needs that list derived
  client-side from the user's own rows.
