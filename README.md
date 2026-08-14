# movie2

A movie recommender, watchlist tracker, and viewing dashboard. Browse and search
films, keep a watchlist, log what you've watched and how you rated it, see stats
about your viewing habits, and get recommendations built from your own history.

Accounts are optional. Signed out, everything is kept in the browser; sign in and
it syncs.

> Status: scaffold. The dev container, dev database, and project conventions are
> in place; the app itself is not written yet.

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
locally and pasted into the Supabase SQL editor for the hosted database.

Auth is the one thing that can't be exercised locally — there is no GoTrue in
the container. Point a second, free Supabase project at your dev environment and
use it for sign-in work.

### Environment variables

Copy `.env.example` to `.env` (gitignored) and fill in your Supabase project
values. Only `VITE_`-prefixed variables reach the browser bundle, and only the
public anon key belongs there — never the `service_role` key.

## Deploying

GitHub Actions builds the SPA and publishes it to GitHub Pages. `vite.config.ts`
sets `base` to the repository subpath, and the build copies `index.html` to
`404.html` so client-side routes survive a hard refresh. Supabase project URL and
anon key are injected at build time from repository variables — both are public
values, so this is fine.

## Sandbox scope

The container isolates the filesystem: only this repo is mounted, the user is
unprivileged, capabilities are dropped, and there is no `sudo`. **Network egress
is not filtered** — a process in the container can still reach the internet.
That is the remaining path out, and worth knowing before running an agent
unattended.
