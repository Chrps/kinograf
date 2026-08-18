# TMDB ingest

How `public.movies` gets filled and kept current.

## What we store, and what we deliberately don't

`movies` holds only what is needed to **list, filter, sort and recommend in
bulk** — the things a query touches thousands of rows for. Anything needed only
when a single film is on screen (overview, cast, backdrops, trailers) is fetched
live through the TMDB edge function instead. Storing overview alone would have
roughly doubled the table for data that is never read more than one row at a
time.

The threshold is `vote_count >= 20` (`TMDB_MIN_VOTE_COUNT`), pinned identically
in `.env` and both workflows — they must match, or the daily refresh would
maintain a different corpus than the one that was swept.

Measured on the first full sweep (2026-08-15):

| | |
|---|---|
| Films | 65,569 (range 1900 → present) |
| Requests | 3,336 in 850s at 4 req/s |
| 429s / failures / bisections | 0 / 0 / 0 |
| On disk | 23 MB — 9.6 MB heap, 13 MB indexes |

Comfortably inside Supabase's 500 MB free tier. For reference at other
thresholds: `>= 25` ≈ 57k films, `>= 100` ≈ 23k, `>= 500` ≈ 8k. The `estimate`
job reports any of these for one request.

One known gap: slices are bounded by `primary_release_date`, so a film with no
release date cannot appear in any year slice. The refresh job's trending pass
has no date filter and picks those up.

`runtime` is the one exception to "discover gives it to us": discover results do
not include it. It stays null until a detail fetch fills it in, and the sync job
**never overwrites it** — see the `on conflict` clause in `upsertMovies`, which
deliberately omits `runtime` from the update list. It is stored rather than
fetched live because "hours watched" is an aggregate, and you cannot aggregate
over data you fetch one row at a time.

## Not getting the API key flagged

This is the constraint the design bends around. TMDB documents its limit as
"somewhere in the 40 requests per second range" and asks callers not to bulk
scrape needlessly. The job:

- Issues requests **serially through one rate limiter, default 4 req/s** — an
  order of magnitude under the ceiling. The full backfill is only ~3.5k requests,
  so patience costs about fifteen minutes.
- **Slows down permanently on a 429** (halves the rate, honours `Retry-After`)
  and never speeds back up within a run.
- **Aborts immediately on 401/403.** Retrying with bad credentials is what makes
  a client look like an attack.
- **Records completed slices** in `tmdb_sync`, so a re-run after a failure
  resumes instead of refetching. A crash-loop that restarts from zero is the
  most likely way to accidentally hammer the API.
- **Caps requests per run** (`--max-requests`), so a logic bug cannot become a
  scrape.
- Stops a slice after 5 consecutive failures rather than grinding on.
- Sends an identifying `User-Agent`.
- Both workflows share a `concurrency: tmdb-sync` group, because the limiter
  only governs one process.

If you ever need to go faster, raise `TMDB_RPS` — but the backfill is a one-off
and the refresh is ~200 requests, so there is very little to gain.

## Running it

```bash
# Local, against the dev database
export TMDB_READ_TOKEN=...            # v4 "API Read Access Token"
export DATABASE_URL='postgresql:///movie2?host=/tmp'

bun run tmdb:backfill -- --dry-run    # hit TMDB, write nothing
bun run tmdb:backfill                 # the real sweep, resumable
bun run tmdb:refresh
```

In production both run from GitHub Actions:

| Workflow | Trigger | Cost |
|---|---|---|
| `tmdb-backfill.yml` | manual (`workflow_dispatch`) | ~3.5k requests, ~15 min |
| `tmdb-refresh.yml` | daily cron, 04:17 UTC | ~200 requests |

Run the backfill once, then let the daily refresh maintain it. Roughly monthly,
run the backfill again with `fresh=true` for a full re-sweep — that picks up the
drift neither refresh pass sees (old films slowly crossing the vote threshold,
retitles).

## Where the key lives

The key is never in the repository, never in the browser bundle, and never on a
command line. It has exactly two homes, and they are separate copies of the same
credential:

| Home | Set with | Used by |
|---|---|---|
| Local `.env` (gitignored) | edit the file | your shell; Bun loads `.env` automatically |
| GitHub repository secret `TMDB_READ_TOKEN` | repo → Settings → Secrets | the two workflows |
| Supabase function secret | `supabase secrets set` | the runtime proxy (separate concern) |

Notes on keeping it that way:

- **Put it in `.env`, do not export it inline.** `TMDB_READ_TOKEN=... bun run ...`
  puts the key in your shell history; Bun reads `.env` on its own, so there is no
  reason to type it.
- **Prefer the v4 read token over the v3 key.** The token goes in an
  `Authorization` header, so it cannot end up in a URL, a proxy log, or an error
  message. A v3 key is a query parameter; the script redacts it from anything it
  logs, but the token avoids the problem entirely.
- GitHub masks registered secrets in workflow logs, and secrets are not exposed
  to workflows triggered by forked pull requests.
- For extra control, attach the backfill workflow to a GitHub **Environment**
  with required reviewers — it then cannot be dispatched without an approval.

The other secret, `SUPABASE_DB_URL`, must be the **session pooler** connection
string — `aws-<region>.pooler.supabase.com` on port **5432**. Two separate
reasons rule out the alternatives:

- The **direct** host (`db.<ref>.supabase.co`) is IPv6-only, and GitHub runners
  are IPv4-only, so it simply fails to connect.
- The **transaction** pooler (port 6543) is for serverless callers holding a
  connection for one statement. It keeps no session state, which breaks both
  users of this string: `catalogue-transfer.sh` stages through `create temp
  table`, and Bun's `SQL` driver uses prepared statements. Session mode is a
  real persistent session and supports both.

## Seeding production from a local backfill

You do not have to spend the backfill twice. Run it once against the dev
database, then move the result:

```bash
./scripts/db.sh start
bun run tmdb:backfill                                   # ~15 min, local

./scripts/catalogue-transfer.sh export                  # -> catalogue-export/
# apply db/schema.sql to the hosted database first, then:
./scripts/catalogue-transfer.sh import "$SUPABASE_DB_URL"
./scripts/catalogue-transfer.sh verify "$SUPABASE_DB_URL"
```

`tmdb_sync` travels with the movies, which is the point: once those rows land,
a backfill run against the hosted database sees every slice already complete and
makes zero TMDB requests. From then on the daily refresh keeps it current.

The transfer is catalogue-only — `movies` and `tmdb_sync`. It never reads or
writes `user_movies`: local user rows are test data, and production user data
must not be overwritable from a laptop. Import stages into a temp table and
upserts, so it is safe to re-run against a database that already has rows, and
it preserves a `runtime` the target has already filled in.

It works against anything Postgres, so the same path seeds Neon if you go that
way instead.

## Design notes

**Why year slices.** `/discover/movie` will not paginate indefinitely, so the
catalogue has to be requested in chunks. The job walks one calendar year at a
time and, if a range reports more pages than it is willing to walk, **bisects the
date range** and crawls each half. That is deliberately not built on a specific
page ceiling — whatever the real limit is, the bisection handles it.

A year is also the unit of resumption: it is recorded complete only once its
whole (possibly bisected) tree is done, so an interrupted run repeats at most one
year, and the bookkeeping cannot be confused by TMDB's result counts shifting
between runs.

**Why `primary_release_date.asc` within a slice.** Popularity changes constantly,
so `popularity.desc` reshuffles rows between pages while you are walking them,
silently dropping some. Release date is stable. The refresh's trending pass uses
`popularity.desc` on purpose, since there it is the point.

**Only ever upsert, never delete.** A film dropping out of a discover response is
not evidence it should be removed; deleting on absence would make rows flap.

**Writes are service_role only.** `movies` has a select policy and no write
policies at all, so the client cannot poison the catalogue even in principle. The
sync job connects as the database owner / `service_role`, which bypasses RLS. No
service key is involved in this path — it is a plain Postgres connection whose
string lives in Actions secrets.

## Still to do

Both of the items that were here are done: the proxy now writes `runtime` back
opportunistically on a detail fetch (`writeCache` in
`supabase/functions/tmdb/index.ts`, only ever filling a null), and the required
TMDB credit plus their logo ships in `src/components/Attribution.tsx`, rendered
by the shell on every screen rather than on the settings page alone.
