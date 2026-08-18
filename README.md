# Kinograf

A movie recommender, watchlist tracker, and viewing dashboard. Browse and search
films, keep a watchlist, log what you've watched and how you rated it, see stats
about your viewing habits, and get recommendations built from your own history.

Accounts are optional. Signed out, everything is kept in the browser; sign in and
it syncs.

> Status: the app is built — seven screens, local-first, over the schema in
> `db/schema.sql` — as is the TMDB edge function and its cache. TMDB attribution
> and their logo are in place, on every screen. Still owed: self-hosted fonts and
> an icon set. See [docs/design-system.md](docs/design-system.md); the UI treats
> anything missing as a designed state rather than an error.

## Architecture

A static single-page app with no server of our own:

```
GitHub Pages  ──  Solid SPA  ──┬── Supabase   (Postgres + auth, RLS-enforced)
  (static)                     └── Supabase Edge Function ── TMDB
                                    (holds the TMDB key)
```

- **Frontend** — Solid + `@solidjs/router`, bundled by Vite, run on Bun.
- **Data & accounts** — Supabase free tier. The browser talks to Postgres
  directly using the public anon key; row level security is what keeps one
  user's rows out of another's reach.
- **Movie metadata** — TMDB, reached through a Supabase Edge Function so the
  TMDB key never ships in the bundle.
- **Hosting** — GitHub Pages via GitHub Actions.

Why Supabase over Neon: Neon gives you Postgres but no auth and no safe way to
query it from a browser, which would force a backend. Supabase bundles auth and
RLS, which is exactly what "let people make an account, without a backend" needs.

## Development

Everything runs in the dev container — an isolated sandbox with only this repo
mounted, no host filesystem access, and no root. Requires Docker.

```bash
./.devcontainer/run.sh
```

That builds the image and drops you into a shell at `/workspace`. To go straight
into Claude Code (which is safe to run unrestricted in there):

```bash
./.devcontainer/run.sh claude
```

VS Code users can instead "Reopen in Container" — `.devcontainer/devcontainer.json`
describes the same setup.

### The app

```bash
bun install
bun run dev          # Vite dev server on http://localhost:5173/
bun run typecheck    # type errors are failures, not warnings
bun run build        # dist/, with index.html copied to 404.html for Pages
```

**Reaching it from the host.** Development happens inside the container, so two
things have to line up or the browser just hangs — the container's loopback is
not the host's:

- Vite binds `0.0.0.0` (`server.host` in `vite.config.ts`). Its default is
  localhost, which nothing outside the container can reach and VS Code cannot
  auto-forward.
- The port is published. `devcontainer.json` forwards 5173 and 4173; `run.sh`
  publishes them to the host's loopback only, so the dev server does not land on
  the local network.

Both ports use `strictPort`, so a busy port fails loudly instead of silently
moving to 5174 and leaving the forwarded port pointing at nothing. If you change
either file, VS Code needs **Rebuild and Reopen in Container** (or re-run
`run.sh`) to pick it up — the image itself is unchanged, so it is quick.

Signed out and with no Supabase project configured, the app still runs: the log
lives in `localStorage` and every screen works. What needs a project is the film
catalogue (`public.movies`), accounts, and sync — without one, Explore and the
dashboard show only what this device has cached, and the deck says so.

**Films on screen without a cloud project.** The browser reads the catalogue over
Supabase's PostgREST API, and the dev database has none in front of it (nor can
`supabase start` run here — no docker-in-docker). So for local work, seed a slice
of the backfill to disk:

```bash
./scripts/db.sh start                       # if it is not already up
bun run dev:seed                            # 2,000 popular films, ~520 KiB
bun run dev:seed -- --count=500 --min-votes=2000
```

That writes `src/dev/catalogue.json`, which is gitignored and loaded **only** in
dev builds — it reaches the app through `import.meta.glob`, which resolves to
nothing when the file is absent, so production builds neither need it nor contain
it. The app reports this as a "dev seed" rather than as a live catalogue.

It gets you the deck, local search and the catalogue half of film pages. Synopsis,
cast, backdrops and TMDB search still need the edge function.

```
src/
  routes/       one file per screen — dashboard, recommend, explore, search,
                watchlist, film, settings
  components/   presentational pieces; components/ds/ is the design system's
                sixteen primitives, ported to Solid
  lib/          supabase client, catalogue reads, TMDB proxy client, the
                local-first log, the recommender, formatting
  styles/       design system tokens (vendored, unmodified) + component classes
  types/        row types mirroring db/schema.sql
```

The recommender in [src/lib/recommender.ts](src/lib/recommender.ts) is pure
functions over plain arrays — no signals, no DOM, no network — so it can be
reasoned about on its own. Every recommendation carries the sentence explaining
why it is on screen.

See [docs/design-system.md](docs/design-system.md) for what came from the mockup,
what was changed, and what is still owed.

### Dev database

PostgreSQL 15 lives in the dev container itself and runs as the unprivileged
container user. Data goes in `.pgdata/` (gitignored), reachable only over a Unix
socket inside the container.

```bash
./scripts/db.sh init     # first time: initdb, create the database, apply db/schema.sql
./scripts/db.sh start    # each session
./scripts/db.sh psql     # a shell on it
./scripts/db.sh apply    # re-apply db/schema.sql after editing it
./scripts/db.sh reset    # wipe and start over
```

`db/schema.sql` is the source of truth for the schema; the same file is applied
locally and pasted into the Supabase SQL editor for the hosted database. It
defines the cached TMDB catalogue (`movies`), the ingest bookkeeping
(`tmdb_sync`), and per-user film records (`user_movies` — status, 1–10 score,
free-form tags, notes).

### Movie catalogue

The catalogue is filled by a rate-limited sync job rather than fetched live.
Backfill once, then a daily GitHub Action tops it up:

```bash
bun run tmdb:backfill            # one-off full sweep, resumable
bun run tmdb:refresh             # daily top-up (new + trending)

./scripts/catalogue-transfer.sh export                   # seed the hosted DB from
./scripts/catalogue-transfer.sh import "$SUPABASE_DB_URL" # a local backfill
```

See [docs/tmdb-ingest.md](docs/tmdb-ingest.md) for the design, the rate-limiting
guarantees, and where the TMDB key lives.

### Caching TMDB

Film detail — synopsis, cast, backdrop, runtime — is fetched one film at a time
through the edge function and cached in three layers: the browser HTTP cache for
posters, IndexedDB for detail records on the device, and `public.tmdb_cache`
shared by everyone. Everything is dropped after six months, which TMDB's terms
require rather than merely suggest.

```bash
bun run cache:sweep                 # enforce the TTL and the 50 MB budget
```

The sizing — what fits in 50 MB, why images are not cached by us, and why the
trimmed payload is 59x smaller than TMDB's response — is in
[docs/tmdb-cache.md](docs/tmdb-cache.md).

Auth is the one thing that can't be exercised locally — there is no GoTrue in
the container. Point a second, free Supabase project at your dev environment and
use it for sign-in work.

### Environment variables

Copy `.env.example` to `.env` (gitignored) and fill in your Supabase project
values. Only `VITE_`-prefixed variables reach the browser bundle, and only the
public anon key belongs there — never the `service_role` key.

### Secret scanning

`.env` holds a real TMDB token, and GitHub's own secret scanning does not
recognise that format, so the repo checks itself:

```bash
bun run hooks:install   # one-time; the dev container does this for you
bun run secrets:scan    # staged changes, whole tree, and every commit
```

Once the hook is installed a commit that would introduce a credential is
blocked, and [`.github/workflows/secret-scan.yml`](.github/workflows/secret-scan.yml)
repeats the check in CI where `--no-verify` cannot reach. A line that must
legitimately contain a secret-shaped string can carry a `secret-scan:allow`
pragma. See [docs/secret-scanning.md](docs/secret-scanning.md).

## Deploying

[`.github/workflows/pages.yml`](.github/workflows/pages.yml) builds the SPA on
every push to `main` and publishes it to GitHub Pages. The build copies
`index.html` to `404.html`, which is what makes a hard refresh on `/explore`
work — Pages has no rewrite rule of its own.

**About `base`.** It is baked into every asset URL at build time, so serving the
app from a different path than it was built for means the HTML loads and the
JavaScript 404s: a blank page with nothing on screen to explain it. The default
is `/`, which is right for `bun run dev`, `bun run preview`, any static host, and
a user/organisation Pages site. A **project** Pages site is served from
`/<repo>/`, and the workflow passes exactly that as `BASE_PATH`, derived from the
repository so it cannot drift. Building by hand for a subpath:

```bash
BASE_PATH=/my-repo/ bun run build
```

Supabase project URL and anon key are injected at build time from repository
**variables**, not secrets — both are public values by design, so this is fine.
Set them once under Settings → Secrets and variables → Actions → Variables:

| Variable | Value |
|---|---|
| `VITE_SUPABASE_URL` | `https://<project>.supabase.co` |
| `VITE_SUPABASE_ANON_KEY` | the project's public key — `sb_publishable_…`, or a legacy `anon` JWT on older projects |

Also set Pages to deploy from GitHub Actions (Settings → Pages → Source). With
the variables unset the build still succeeds and deploys a local-only app.

## Sandbox scope

The container isolates the filesystem: only this repo is mounted, the user is
unprivileged, capabilities are dropped, and there is no `sudo`. **Network egress
is not filtered** — a process in the container can still reach the internet.
That is the remaining path out, and worth knowing before running an agent
unattended.
