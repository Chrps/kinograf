# AGENTS.md

Instructions for AI coding agents working in this repository.

## What this project is

A movie **recommender + watchlist tracker + viewing dashboard**. Users can browse
and search films, keep a watchlist, mark things watched and rated, see stats
about their viewing, and get recommendations derived from what they've logged.
Accounts are optional — the app must stay usable (local-only) for a signed-out
visitor, and signing in syncs that data to the cloud.

It is a **pure static single-page app**. There is no server we write or run:
production is GitHub Pages (static files) plus Supabase (Postgres, auth, row
level security) talked to directly from the browser. Any change that assumes a
Node/Bun process running in production is wrong — see "The no-backend rule".

## Stack

| Piece | Choice |
|---|---|
| UI | Solid (`solid-js`) + `@solidjs/router`, built by Vite |
| Runtime / package manager | Bun (`bun install`, `bun run`, `bunx`) |
| Language | TypeScript, strict |
| Data + auth | Supabase (`@supabase/supabase-js`) — Postgres, GoTrue auth, RLS |
| Movie metadata | TMDB |
| Hosting | GitHub Pages, deployed by GitHub Actions |
| Dev database | PostgreSQL 15 running inside the dev container (`./scripts/db.sh`) |

Use SolidJS, not React. The idioms differ in ways that silently break things:
props are not destructured (that loses reactivity), state is
`createSignal`/`createStore`, effects are `createEffect`, lists are `<For>`, and
component bodies run **once** rather than on every render.

Do not add SolidStart, Next-style SSR, or anything requiring a server runtime.

## The no-backend rule

Everything shipped to Pages is public. Therefore:

- The only secrets that may appear in client code are the Supabase **project URL**
  and **anon key** — both are designed to be public. Security comes from row
  level security policies, not from hiding the key. Every table gets RLS enabled
  and a policy scoped to `auth.uid()`.
- The `service_role` key must never appear in this repo, in the bundle, in a
  GitHub Actions log, or in an example file. If a task seems to need it, the
  design is wrong.
- The TMDB key is *not* safe to embed. Route TMDB calls through a Supabase Edge
  Function that holds the key as a secret (`supabase/functions/tmdb/`). That is
  serverless and stays on the free tier; it is not "a backend" in the sense
  ruled out above. Never inline a TMDB token into `src/`.
- Anything that must run periodically or privileged belongs in a Supabase Edge
  Function or a GitHub Action, not in the client.
- A pre-commit hook scans staged changes for credentials, and CI repeats the
  check. Never commit past it with `--no-verify`, and never silence a finding
  with the `secret-scan:allow` pragma unless the string genuinely is not a
  secret — a real credential belongs in `.env` or an Actions secret. See
  [docs/secret-scanning.md](docs/secret-scanning.md).

## Layout

```
src/            Solid app
  routes/       one file per page (dashboard, recommend, explore, search,
                watchlist, film, settings)
  components/   presentational pieces, no data fetching
                ds/ — the design system's primitives, ported to Solid
  lib/          supabase client, catalogue reads, tmdb client, recommender,
                local-storage store, formatting
  styles/       design system tokens (vendored, unmodified) + component classes
  types/        shared TS types (DB row types mirror db/schema.sql)
db/             schema.sql — the single source of truth for the database
supabase/       edge functions (tmdb proxy)
scripts/        db.sh — local dev database lifecycle
                tmdb-sync.ts — catalogue backfill + periodic refresh
                secret-scan.sh — credential scanner (hook + CI share it)
docs/           design notes for things spanning several files
.github/        workflows: Pages deploy, TMDB backfill + refresh, secret scan
.githooks/      tracked git hooks; `bun run hooks:install` wires them up
.devcontainer/  the sandbox agents run in
```

Keep the recommender in `src/lib/` as pure functions over plain data, so it can
be reasoned about and tested without a browser or a network.

## Database conventions

- `db/schema.sql` is authoritative and idempotent — it is applied to the local
  dev database *and* pasted into the Supabase SQL editor for the hosted one.
  Changing the schema means changing that file, never only the remote.
- Every user-owned table has `user_id uuid references auth.users(id)`, RLS
  enabled, and policies for select/insert/update/delete keyed on `auth.uid()`.
- The local dev database has no `auth` schema and no real Supabase auth. The
  schema file creates a stand-in `auth.users` table when it is absent so the
  same file applies in both places. Auth flows themselves are tested against a
  free Supabase dev project, not locally.

## Working agreements

- **Small, focused commits** with a one-line subject describing the change.
- **Match the surrounding code** — its naming, structure, and comment density —
  rather than importing conventions from elsewhere.
- **Don't invent facts.** If something can't be verified, say so instead of
  filling the gap with a plausible guess. This applies to TMDB response shapes
  and Supabase API signatures: check, don't assume.
- Run `bun run typecheck` before declaring work done. Type errors are failures.
- Signed-out behaviour is a feature, not a fallback. When adding anything that
  writes user data, handle both the local (`localStorage`) and Supabase paths.
- `vite.config.ts` sets `base` for the GitHub Pages subpath. Don't hardcode
  absolute `/` asset paths; they break on Pages.
- **Style with tokens, never literals.** `src/styles/tokens/` is vendored from
  the design system and is the contract: no raw colour, radius, duration or
  spacing value belongs in a component. See [docs/design-system.md](docs/design-system.md).
- **Reading a Solid resource that errored re-throws.** A failed fetch is a
  designed view here, not a crash — read through `settled()` in
  `src/lib/resource.ts` and check `resource.error` separately.

## Environment

All agent work is expected to run inside the dev container in
`.devcontainer/` — an isolated sandbox with only this repository mounted, no
host filesystem access, and no elevated privileges. Because the blast radius is
limited to this repo, Claude Code is normally run there with permission prompts
disabled:

```bash
./.devcontainer/run.sh claude
```

Do not add mounts pointing outside this repository, and do not add credentials
to the container image or to tracked files. Secrets belong in a gitignored
`.env`.

The container has no `sudo`. New system packages go in
`.devcontainer/Dockerfile` and require a rebuild — they cannot be installed at
runtime. The dev database runs inside this same container (there is no
docker-in-docker); start it with `./scripts/db.sh start`.
