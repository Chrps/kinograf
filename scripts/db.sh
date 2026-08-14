#!/usr/bin/env bash
# Local development database. Postgres runs inside the dev container as the
# unprivileged user (no docker-in-docker available), with its data directory in
# the gitignored /workspace/.pgdata and its socket in /tmp.
#
#   ./scripts/db.sh init     initdb + create the movie2 database
#   ./scripts/db.sh start    start the server
#   ./scripts/db.sh stop     stop the server
#   ./scripts/db.sh status   is it running?
#   ./scripts/db.sh psql     open a shell on it
#   ./scripts/db.sh reset    drop everything and re-init + re-apply schema
#   ./scripts/db.sh apply    (re-)apply db/schema.sql
set -euo pipefail

export PGDATA="${PGDATA:-/workspace/.pgdata}"
export PGHOST="${PGHOST:-/tmp}"
export PGDATABASE="${PGDATABASE:-movie2}"
REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
LOG="$PGDATA/server.log"

command -v initdb >/dev/null || {
  echo "postgres binaries not on PATH — are you inside the dev container?" >&2
  exit 1
}

running() { pg_ctl status >/dev/null 2>&1; }

init() {
  [ -d "$PGDATA/base" ] && { echo "already initialised at $PGDATA"; return; }
  initdb --username="$(id -un)" --auth=trust --encoding=UTF8 >/dev/null
  # Unix socket only: nothing outside the container should reach this.
  echo "unix_socket_directories = '$PGHOST'" >> "$PGDATA/postgresql.conf"
  echo "listen_addresses = ''" >> "$PGDATA/postgresql.conf"
  start
  createdb "$PGDATABASE"
  apply
}

start() {
  running && { echo "already running"; return; }
  pg_ctl start -l "$LOG" -w >/dev/null
  echo "postgres up (socket $PGHOST, database $PGDATABASE)"
}

apply() {
  if [ -f "$REPO/db/schema.sql" ]; then
    psql -v ON_ERROR_STOP=1 -q -f "$REPO/db/schema.sql"
    echo "applied db/schema.sql"
  else
    echo "no db/schema.sql yet — nothing to apply"
  fi
}

case "${1:-status}" in
  init)   init ;;
  start)  start ;;
  stop)   pg_ctl stop -m fast -w >/dev/null && echo "postgres down" ;;
  status) running && echo running || echo "not running" ;;
  psql)   shift; exec psql "$@" ;;
  apply)  apply ;;
  reset)
    running && pg_ctl stop -m immediate -w >/dev/null || true
    rm -rf "$PGDATA"
    init
    ;;
  *) echo "usage: $0 {init|start|stop|status|psql|apply|reset}" >&2; exit 1 ;;
esac
