-- Source of truth for the database schema.
--
-- Idempotent by construction: applied to the local dev database with
-- `./scripts/db.sh apply` and pasted into the Supabase SQL editor for the
-- hosted one. Never change the remote without changing this file.

-- ---------------------------------------------------------------------------
-- Compatibility shims for the local dev database
-- ---------------------------------------------------------------------------
-- Supabase provides the `anon` / `authenticated` roles and the `auth` schema;
-- a plain Postgres does not. Create them when absent so the same file applies
-- in both places. On Supabase these blocks are all no-ops.

do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then
    create role anon nologin noinherit;
  end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then
    create role authenticated nologin noinherit;
  end if;
  if not exists (select 1 from pg_roles where rolname = 'service_role') then
    create role service_role nologin noinherit bypassrls;
  end if;
end
$$;

-- Guarded for the same reason as the table below: Supabase owns this schema and
-- creating it is neither needed nor permitted there.
do $$
begin
  if to_regnamespace('auth') is null then
    create schema auth;
  end if;
end
$$;

-- Stand-in for Supabase's auth.users, so user-owned tables can reference it
-- locally.
--
-- The existence check has to happen before the `create` is even attempted, which
-- is why this is a do-block and not `create table if not exists`: Postgres checks
-- CREATE on the schema *before* it checks whether the table exists, and Supabase
-- does not grant that on `auth`. The bare form therefore fails there with
-- "permission denied for schema auth" despite the table already being present.
--
-- Keeping the `create` out of top-level SQL also stops the Supabase SQL editor's
-- linter from flagging it as a table created without row level security — it is
-- Supabase's own auth table there, and enabling RLS on it would break sign-in.
do $$
begin
  if to_regclass('auth.users') is null then
    create table auth.users (
      id uuid primary key default gen_random_uuid()
    );
  end if;
end
$$;

-- Stand-in for auth.uid(). Supabase defines this already; `or replace` would
-- clobber theirs, so only create it when missing.
do $$
begin
  if to_regprocedure('auth.uid()') is null then
    create function auth.uid() returns uuid language sql stable
      as $fn$ select null::uuid $fn$;
  end if;
end
$$;

-- Trigram index support for local title search.
create extension if not exists pg_trgm;

-- ---------------------------------------------------------------------------
-- movies — cached TMDB catalogue
-- ---------------------------------------------------------------------------
-- Public reference data, not user-owned: this is the one table with no
-- `user_id`. It holds only what is needed to list, filter, sort and recommend
-- in bulk. Anything needed for a single film on screen (overview, cast,
-- backdrops, trailers) is fetched live through the TMDB edge function instead,
-- because storing it would multiply the table size for data that is only ever
-- read one row at a time.

create table if not exists public.movies (
  tmdb_id           integer primary key,
  title             text not null,
  release_date      date,
  poster_path       text,          -- path only; the image base URL is a client concern
  genre_ids         smallint[] not null default '{}',
  vote_average      real,
  vote_count        integer not null default 0,
  popularity        real,
  original_language text,          -- ISO 639-1; text, not char(2), to avoid blank padding
  runtime           smallint,      -- null until filled in on demand; see docs/tmdb-ingest.md
  updated_at        timestamptz not null default now()
);

comment on table public.movies is
  'TMDB movie catalogue cache. Written only by the sync job (service_role); world-readable.';
comment on column public.movies.runtime is
  'Minutes. Null until a detail fetch fills it in — discover results do not include runtime.';

create index if not exists movies_popularity_idx
  on public.movies (popularity desc nulls last);
create index if not exists movies_release_date_idx
  on public.movies (release_date desc nulls last);
create index if not exists movies_vote_count_idx
  on public.movies (vote_count desc);
create index if not exists movies_genre_ids_idx
  on public.movies using gin (genre_ids);
create index if not exists movies_title_trgm_idx
  on public.movies using gin (lower(title) gin_trgm_ops);

alter table public.movies enable row level security;

-- Read-only to the world. There are deliberately no insert/update/delete
-- policies: the client physically cannot write to the catalogue, so it cannot
-- be poisoned. The sync job connects as service_role, which bypasses RLS.
drop policy if exists movies_read_all on public.movies;
create policy movies_read_all on public.movies
  for select to anon, authenticated using (true);

grant select on public.movies to anon, authenticated;

-- ---------------------------------------------------------------------------
-- tmdb_sync — ingest bookkeeping
-- ---------------------------------------------------------------------------
-- One row per (job, slice) completed. Lets a killed backfill resume exactly
-- where it stopped instead of re-requesting slices it already has, which is
-- the main way a retry loop turns into abuse of the TMDB API.

create table if not exists public.tmdb_sync (
  job          text not null,      -- 'backfill' | 'refresh'
  slice        text not null,      -- e.g. '1987', '1987-03', 'recent'
  completed_at timestamptz not null default now(),
  pages        integer not null default 0,
  movies       integer not null default 0,
  primary key (job, slice)
);

comment on table public.tmdb_sync is
  'Completed sync slices. Presence of a row means "already fetched, do not refetch".';

create index if not exists tmdb_sync_completed_at_idx
  on public.tmdb_sync (completed_at desc);

alter table public.tmdb_sync enable row level security;

-- No policies at all: this is operational state, not something the app reads.
-- service_role bypasses RLS; everyone else sees nothing.

-- ---------------------------------------------------------------------------
-- Shared helpers
-- ---------------------------------------------------------------------------

create or replace function public.touch_updated_at() returns trigger
language plpgsql as $$
begin
  new.updated_at := now();
  return new;
end
$$;

-- ---------------------------------------------------------------------------
-- user_movies — everything one user records about one film
-- ---------------------------------------------------------------------------
-- One row per (user, film): its status, a score, free-form labels and a note.
-- Collapsing watchlist / watched / not-interested into a single row rather than
-- separate tables keeps the common reads to one query and makes the states
-- mutually exclusive by construction, which is what they are in the UI.
--
-- Deliberately NO foreign key to public.movies. The catalogue is a cache of the
-- popular tail of TMDB, and a user must be able to log something obscure that
-- was never backfilled; the film row is then fetched on demand. An FK here would
-- turn "the catalogue hasn't got it yet" into a write failure.
--
-- This mirrors the shape of the signed-out localStorage store, so syncing on
-- sign-in is a row-by-row upsert rather than a translation.

create table if not exists public.user_movies (
  user_id     uuid not null references auth.users(id) on delete cascade,
  tmdb_id     integer not null,

  -- 'watchlist'      — wants to see it
  -- 'watched'        — has seen it
  -- 'not_interested' — never recommend this again
  status      text not null default 'watchlist'
                check (status in ('watchlist', 'watched', 'not_interested')),

  rating      smallint check (rating between 1 and 10),
  watched_at  date,

  -- Free-form user labels ("rewatch", "comfort", "with the kids"). An array
  -- rather than a join table: they are per-user scratch data, always read with
  -- the row, and never need referential integrity of their own.
  tags        text[] not null default '{}',
  notes       text,

  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),

  primary key (user_id, tmdb_id),

  -- A score only means something for something watched. Prevents a
  -- 'not_interested' row carrying a stale 9/10 from an earlier state.
  constraint user_movies_rating_needs_watched
    check (rating is null or status = 'watched'),
  constraint user_movies_watched_at_needs_watched
    check (watched_at is null or status = 'watched')
);

comment on table public.user_movies is
  'One row per user per film: status, score, labels. No FK to movies on purpose — users can log films the catalogue has not cached.';

-- Watchlist and history reads are always "this user, this status".
create index if not exists user_movies_user_status_idx
  on public.user_movies (user_id, status);
-- Dashboard: "what did I watch, most recent first".
create index if not exists user_movies_watched_at_idx
  on public.user_movies (user_id, watched_at desc nulls last)
  where status = 'watched';
create index if not exists user_movies_tags_idx
  on public.user_movies using gin (tags);

drop trigger if exists user_movies_touch_updated_at on public.user_movies;
create trigger user_movies_touch_updated_at
  before update on public.user_movies
  for each row execute function public.touch_updated_at();

alter table public.user_movies enable row level security;

-- Four policies keyed on auth.uid(), per the convention in AGENTS.md. The
-- with-check clauses matter as much as the using clauses: without them a user
-- could insert or re-assign a row to somebody else's user_id.
drop policy if exists user_movies_select_own on public.user_movies;
create policy user_movies_select_own on public.user_movies
  for select to authenticated using (auth.uid() = user_id);

drop policy if exists user_movies_insert_own on public.user_movies;
create policy user_movies_insert_own on public.user_movies
  for insert to authenticated with check (auth.uid() = user_id);

drop policy if exists user_movies_update_own on public.user_movies;
create policy user_movies_update_own on public.user_movies
  for update to authenticated
  using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists user_movies_delete_own on public.user_movies;
create policy user_movies_delete_own on public.user_movies
  for delete to authenticated using (auth.uid() = user_id);

grant select, insert, update, delete on public.user_movies to authenticated;
-- Not granted to anon: signed-out users keep their data in localStorage.

-- ---------------------------------------------------------------------------
-- tmdb_cache — on-demand detail cache
-- ---------------------------------------------------------------------------
-- The fields `movies` deliberately does not store — overview, backdrop, cast —
-- fetched one film at a time through the TMDB edge function and kept here so
-- the second person to open a film costs nothing upstream.
--
-- What is stored is the TRIMMED payload, not TMDB's response. Measured over ten
-- films: the raw detail-plus-credits response averages 49 KB, because TMDB
-- returns the entire cast and crew (one film came back with 138 cast members).
-- Trimmed to what the film screen actually renders it averages 832 bytes — 59x
-- smaller. At ~1.2 KB per row on disk that is roughly 43,000 films inside a
-- 50 MB budget, against a catalogue of 65,569.
--
-- Images are NOT cached here and must never be. image.tmdb.org needs no API key
-- and already serves `cache-control: public, max-age=31919000`, so the browser
-- HTTP cache does that job better and for free. One w342 poster is 45 KB — the
-- whole 50 MB budget would hold about 1,100 of them.
--
-- Like `movies` this is public reference data with no `user_id`, and like
-- `movies` the client physically cannot write to it. That matters more here:
-- a shared cache one user can write is a shared cache one user can poison for
-- everybody. Only the edge function writes, as service_role.

create table if not exists public.tmdb_cache (
  tmdb_id          integer primary key,
  payload          jsonb not null,
  fetched_at       timestamptz not null default now(),
  -- Separate from fetched_at because they answer different questions: one is
  -- "may we still hold this" (a hard limit), the other "is it worth holding".
  last_accessed_at timestamptz not null default now()
);

comment on table public.tmdb_cache is
  'Trimmed TMDB detail payloads, written only by the tmdb edge function. Never store images here.';
comment on column public.tmdb_cache.fetched_at is
  'TMDB terms forbid caching their data for longer than 6 months. This column is what enforces it.';

create index if not exists tmdb_cache_last_accessed_idx
  on public.tmdb_cache (last_accessed_at);
create index if not exists tmdb_cache_fetched_at_idx
  on public.tmdb_cache (fetched_at);

alter table public.tmdb_cache enable row level security;

-- Readable by everyone, but only while it is inside the six-month window. The
-- sweep does the deleting; this makes an expired row invisible in the meantime,
-- so a missed sweep can never turn into serving data we are not allowed to hold.
drop policy if exists tmdb_cache_read_fresh on public.tmdb_cache;
create policy tmdb_cache_read_fresh on public.tmdb_cache
  for select to anon, authenticated
  using (fetched_at > now() - interval '6 months');

-- Deliberately no insert/update/delete policies, as with public.movies.
grant select on public.tmdb_cache to anon, authenticated;

-- ---------------------------------------------------------------------------
-- tmdb_cache_sweep — the TTL and the size cap
-- ---------------------------------------------------------------------------
-- Runs daily from the TMDB refresh workflow. Two jobs, in order of authority:
--
--   1. Delete anything older than six months. This is not a tuning knob — TMDB's
--      API terms forbid caching their data for longer than that, so it is a hard
--      delete on a schedule rather than a staleness flag.
--   2. Evict least-recently-used rows until the payloads fit the budget. A
--      single pass: a running total over rows ordered most-recent-first, then
--      delete everything past the line.
--
-- The budget is measured on live payload bytes rather than pg_total_relation_size
-- so that table bloat awaiting a vacuum cannot make the sweep evict rows it did
-- not need to.

create or replace function public.tmdb_cache_sweep(
  budget_bytes bigint default 50 * 1024 * 1024
)
returns table (expired integer, evicted integer, bytes_after bigint)
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  -- Row header, the primary key entry and two index entries. Measured at
  -- ~1.2 KB total per row against ~0.9 KB of payload; this is the difference.
  overhead constant integer := 280;
begin
  with gone as (
    delete from public.tmdb_cache
     where fetched_at < now() - interval '6 months'
    returning 1
  )
  select count(*)::integer into expired from gone;

  with ranked as (
    select tmdb_id,
           sum(pg_column_size(payload) + overhead)
             over (order by last_accessed_at desc, tmdb_id) as running
      from public.tmdb_cache
  ), gone as (
    delete from public.tmdb_cache t
     using ranked r
     where t.tmdb_id = r.tmdb_id
       and r.running > budget_bytes
    returning 1
  )
  select count(*)::integer into evicted from gone;

  select coalesce(sum(pg_column_size(payload) + overhead), 0)
    into bytes_after
    from public.tmdb_cache;

  return next;
end
$$;

comment on function public.tmdb_cache_sweep(bigint) is
  'Enforces the 6-month TMDB retention limit, then evicts LRU rows to fit the byte budget.';

-- security definer means this runs as its owner, so it must not be callable by
-- the browser: execute is granted to PUBLIC by default and has to be taken back.
revoke all on function public.tmdb_cache_sweep(bigint) from public;

-- ---------------------------------------------------------------------------
-- tmdb_rate_limit — a token bucket for the proxy
-- ---------------------------------------------------------------------------
-- The edge function's URL is public and unauthenticated; the TMDB key does not
-- leak through it, but our quota does, and sustained abuse gets the key flagged
-- exactly as if we had scraped TMDB ourselves. This is what makes the proxy
-- useless as a general-purpose TMDB relay.
--
-- In the database rather than in the function's memory because edge isolates are
-- recycled and run in parallel — a per-isolate counter resets itself for free,
-- which is no limit at all.

create table if not exists public.tmdb_rate_limit (
  caller     text primary key,
  tokens     real not null,
  updated_at timestamptz not null default now()
);

comment on table public.tmdb_rate_limit is
  'Token buckets for the tmdb edge function, keyed by user id and client IP. Operational state; the app never reads it.';

alter table public.tmdb_rate_limit enable row level security;
-- No policies at all: service_role bypasses RLS, everyone else sees nothing.

-- Takes one token, refilling by elapsed time first. Returns true when the call
-- may proceed. Burst is the bucket size, so a user who has been idle can spend
-- `burst` requests at once and then settles to `per_minute`.
create or replace function public.tmdb_rate_take(
  p_caller     text,
  p_per_minute real default 30,
  p_burst      real default 10
)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  now_ts   timestamptz := clock_timestamp();
  refilled real;
begin
  insert into public.tmdb_rate_limit (caller, tokens, updated_at)
  values (p_caller, p_burst, now_ts)
  on conflict (caller) do update
    set tokens = least(
          p_burst,
          public.tmdb_rate_limit.tokens
            + extract(epoch from now_ts - public.tmdb_rate_limit.updated_at)
              * p_per_minute / 60.0
        ),
        updated_at = now_ts
  returning tokens into refilled;

  if refilled < 1 then
    return false;
  end if;

  update public.tmdb_rate_limit
     set tokens = tokens - 1
   where caller = p_caller;

  return true;
end
$$;

comment on function public.tmdb_rate_take(text, real, real) is
  'Token bucket for the tmdb proxy. True when the caller may proceed.';

revoke all on function public.tmdb_rate_take(text, real, real) from public;

-- Buckets go stale the moment a caller stops calling; the daily sweep clears
-- anything untouched for a day so this table cannot grow without bound.
create index if not exists tmdb_rate_limit_updated_at_idx
  on public.tmdb_rate_limit (updated_at);
