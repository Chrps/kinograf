#!/usr/bin/env bash
# Move the TMDB catalogue between databases, so the hosted one can be seeded
# from a local backfill instead of re-running the whole sweep against TMDB.
#
#   ./scripts/catalogue-transfer.sh export [dir]         dump local catalogue
#   ./scripts/catalogue-transfer.sh import <url> [dir]   load it into a target
#   ./scripts/catalogue-transfer.sh verify <url> [dir]   compare without writing
#
# Catalogue tables only — public.movies and public.tmdb_sync. User data is never
# touched: local user_movies rows are test data and have no business in
# production, and production user data must never be overwritten from a laptop.
#
# tmdb_sync travels with the movies on purpose. It is the record of which slices
# have already been fetched, so once it lands in the target a backfill run there
# skips everything rather than re-requesting ~3.5k pages from TMDB.
set -euo pipefail

REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
export PGHOST="${PGHOST:-/tmp}"
export PGDATABASE="${PGDATABASE:-movie2}"

MOVIE_COLS="tmdb_id, title, release_date, poster_path, genre_ids, vote_average, vote_count, popularity, original_language, runtime, updated_at"
SYNC_COLS="job, slice, completed_at, pages, movies"

usage() {
  sed -n '2,12p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//' >&2
  exit 1
}

# psql against the target. Everything else defaults to the local dev database.
target() { psql "$1" -v ON_ERROR_STOP=1 -q -t -A; }

do_export() {
  local dir="${1:-$REPO/catalogue-export}"
  mkdir -p "$dir"

  psql -v ON_ERROR_STOP=1 -q -c \
    "\copy (select $MOVIE_COLS from public.movies order by tmdb_id) to stdout with (format csv, header)" \
    | gzip > "$dir/movies.csv.gz"

  psql -v ON_ERROR_STOP=1 -q -c \
    "\copy (select $SYNC_COLS from public.tmdb_sync order by job, slice) to stdout with (format csv, header)" \
    | gzip > "$dir/tmdb_sync.csv.gz"

  local movies sync
  movies=$(psql -q -t -A -c "select count(*) from public.movies")
  sync=$(psql -q -t -A -c "select count(*) from public.tmdb_sync")
  echo "exported $movies movies, $sync sync slices to $dir"
  du -h "$dir"/*.csv.gz | sed 's/^/  /'
}

do_import() {
  local url="${1:?target connection string required}"
  local dir="${2:-$REPO/catalogue-export}"
  [ -f "$dir/movies.csv.gz" ] || { echo "no export found in $dir — run export first" >&2; exit 1; }

  # Fail early and clearly if the target has not had db/schema.sql applied.
  local exists
  exists=$(target "$url" <<<"select count(*) from pg_tables where schemaname='public' and tablename in ('movies','tmdb_sync')")
  [ "$exists" = "2" ] || {
    echo "target is missing public.movies / public.tmdb_sync — apply db/schema.sql there first" >&2
    exit 1
  }

  local before
  before=$(target "$url" <<<"select count(*) from public.movies")

  local movies_csv sync_csv
  movies_csv=$(mktemp); sync_csv=$(mktemp)
  trap 'rm -f "$movies_csv" "$sync_csv"' RETURN
  gzip -dc "$dir/movies.csv.gz" > "$movies_csv"
  gzip -dc "$dir/tmdb_sync.csv.gz" > "$sync_csv"

  # Staged rather than copied straight in, so the target may already hold rows:
  # COPY cannot express "on conflict", but an insert from a staging table can.
  psql "$url" -v ON_ERROR_STOP=1 -q <<SQL
begin;

create temp table movies_in (like public.movies) on commit drop;
\copy movies_in ($MOVIE_COLS) from '$movies_csv' with (format csv, header)

insert into public.movies ($MOVIE_COLS)
select $MOVIE_COLS from movies_in
on conflict (tmdb_id) do update set
  title             = excluded.title,
  release_date      = excluded.release_date,
  poster_path       = excluded.poster_path,
  genre_ids         = excluded.genre_ids,
  vote_average      = excluded.vote_average,
  vote_count        = excluded.vote_count,
  popularity        = excluded.popularity,
  original_language = excluded.original_language,
  -- Keep a runtime the target already has if this export lacks one; the two
  -- databases fill this column independently as films get viewed.
  runtime           = coalesce(excluded.runtime, public.movies.runtime),
  updated_at        = excluded.updated_at;

create temp table sync_in (like public.tmdb_sync) on commit drop;
\copy sync_in ($SYNC_COLS) from '$sync_csv' with (format csv, header)

insert into public.tmdb_sync ($SYNC_COLS)
select $SYNC_COLS from sync_in
on conflict (job, slice) do update set
  completed_at = excluded.completed_at,
  pages        = excluded.pages,
  movies       = excluded.movies;

commit;
SQL

  local after
  after=$(target "$url" <<<"select count(*) from public.movies")
  echo "imported: $before -> $after movies in target"
}

do_verify() {
  local url="${1:?target connection string required}"
  local dir="${2:-$REPO/catalogue-export}"
  local local_n target_n export_n
  local_n=$(psql -q -t -A -c "select count(*) from public.movies")
  target_n=$(target "$url" <<<"select count(*) from public.movies")
  export_n=$([ -f "$dir/movies.csv.gz" ] && echo $(( $(gzip -dc "$dir/movies.csv.gz" | wc -l) - 1 )) || echo "-")
  echo "local: $local_n   export: $export_n   target: $target_n"
}

case "${1:-}" in
  export) shift; do_export "$@" ;;
  import) shift; do_import "$@" ;;
  verify) shift; do_verify "$@" ;;
  *) usage ;;
esac
