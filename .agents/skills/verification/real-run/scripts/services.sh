#!/bin/bash
# Sandbox services for real runs without Docker. See ../SKILL.md.
#   services.sh start-db    PostgreSQL (password auth) + Redis
#   services.sh env         print the exports the integration tests need
#   services.sh start-app   migrate, mail sink (SMTP :1025, Mailpit-style HTTP :8025), built API on :4000, worker on :4001, built web on :3000
#   services.sh status      what is running
#   services.sh stop        stop only what this script started (by pid) and delete its data
set -euo pipefail

ROOT=$(git rev-parse --show-toplevel)
HERE=$(cd "$(dirname "$0")" && pwd)
PGBIN=/usr/lib/postgresql/16/bin
PGDIR=/var/tmp/pg-gate
REDISDIR=/var/tmp/redis-gate
PGPW=/var/tmp/pg-pw
RUN=/var/tmp/rg-run # pid files, logs, and the mail file (mail.jsonl)
OWNER_URL=postgresql://relaygrid:relaygrid@127.0.0.1:5432/relaygrid
APP_URL=postgresql://relaygrid_app:relaygrid_app@127.0.0.1:5432/relaygrid
RELAY_URL=postgresql://relaygrid_relay:relaygrid_relay@127.0.0.1:5432/relaygrid
REDIS_URL=redis://127.0.0.1:6379

die() { echo "services.sh: $*" >&2; exit 1; }
busy() { (exec 3<>"/dev/tcp/127.0.0.1/$1") 2>/dev/null; }
alive() { [ -f "$1" ] && kill -0 "$(cat "$1")" 2>/dev/null; }
wait_for() { # url, name
  for _ in $(seq 1 60); do curl -fsS -o /dev/null "$1" 2>/dev/null && return 0; sleep 1; done
  die "$2 did not answer at $1 within 60 s; see $RUN/*.log"
}
# Start a command in its own process group so stop can end it and its children.
spawn() { # name, command...
  local name=$1; shift
  setsid nohup "$@" >"$RUN/$name.log" 2>&1 &
  echo $! >"$RUN/$name.pid"
}

start_db() {
  for p in 5432 6379; do busy $p && die "port $p is already in use; run 'services.sh stop' if it is a leftover of this script"; done
  mkdir -p "$PGDIR" "$REDISDIR" "$RUN"
  chown postgres:postgres "$PGDIR"
  echo relaygrid >"$PGPW" && chmod 644 "$PGPW"
  su postgres -s /bin/bash -c "$PGBIN/initdb -D $PGDIR/data --username=relaygrid --pwfile=$PGPW \
    --auth-local=scram-sha-256 --auth-host=scram-sha-256 -E UTF8" >"$RUN/initdb.log" 2>&1
  su postgres -s /bin/bash -c "$PGBIN/pg_ctl -D $PGDIR/data -o '-p 5432 -c listen_addresses=127.0.0.1 \
    -c unix_socket_directories=$PGDIR' -l $PGDIR/log -w start" >/dev/null
  PGPASSWORD=relaygrid psql -h 127.0.0.1 -U relaygrid -d postgres -c "CREATE DATABASE relaygrid" >/dev/null
  redis-server --port 6379 --bind 127.0.0.1 --save "" --appendonly no --dir "$REDISDIR" \
    --pidfile "$REDISDIR/redis.pid" --daemonize yes >/dev/null
  echo "PostgreSQL and Redis are up. Next: eval \"\$($0 env)\" for the integration tests, or $0 start-app."
}

print_env() {
  echo "export DATABASE_URL=$OWNER_URL RUNTIME_ROLE_PASSWORD=relaygrid_app RELAY_ROLE_PASSWORD=relaygrid_relay REDIS_URL=$REDIS_URL"
}

start_app() {
  [ -d "$PGDIR/data" ] || die "run 'services.sh start-db' first"
  [ -f "$ROOT/apps/api/dist/main.js" ] && [ -f "$ROOT/apps/worker/dist/main.js" ] &&
    [ -f "$ROOT/apps/web/.next/BUILD_ID" ] ||
    die "build first: API_INTERNAL_URL=http://127.0.0.1:4000 pnpm build"
  # A build older than the source would silently test the wrong code. tsc leaves
  # apps/api/dist/main.js alone when its output did not change, so the build time
  # is the newest of the two build outputs, not either one.
  local built stale
  built=$(ls -t "$ROOT/apps/api/dist/main.js" "$ROOT/apps/web/.next/BUILD_ID" | head -1)
  stale=$(find "$ROOT/apps/api/src" "$ROOT/apps/worker/src" "$ROOT/apps/web/src" "$ROOT"/packages/*/src -type f ! -name '*.test.*' \
    -newer "$built" -print -quit)
  [ -z "$stale" ] || die "the build is older than $stale; rebuild: API_INTERNAL_URL=http://127.0.0.1:4000 pnpm build"
  for p in 1025 8025 4001 4000 3000; do busy $p && die "port $p is already in use"; done
  mkdir -p "$RUN" && : >"$RUN/mail.jsonl"
  (cd "$ROOT" && DATABASE_URL=$OWNER_URL RUNTIME_ROLE_PASSWORD=relaygrid_app \
    RELAY_ROLE_PASSWORD=relaygrid_relay pnpm db:migrate >"$RUN/migrate.log" 2>&1) ||
    die "migration failed; see $RUN/migrate.log"
  spawn sink node "$HERE/smtp-sink.mjs" "$RUN/mail.jsonl"
  (
    cd "$ROOT/apps/api"
    set -a
    . ./.env.example
    set +a
    export DATABASE_URL=$APP_URL REDIS_URL SMTP_HOST=127.0.0.1 \
      AUTH_SECRET=local-run-secret-0123456789-0123456789-abcd
    spawn api node dist/main.js
  )
  wait_for http://127.0.0.1:4000/health/ready "the API"
  # The worker sends notifications and email, and scans uploads.
  (
    cd "$ROOT/apps/worker"
    set -a
    . ./.env.example
    set +a
    export DATABASE_URL=$APP_URL RELAY_DATABASE_URL=$RELAY_URL REDIS_URL SMTP_HOST=127.0.0.1
    spawn worker node dist/main.js
  )
  wait_for http://127.0.0.1:4001/health/ready "the worker"
  (
    cd "$ROOT/apps/web"
    # The API example env sets PORT, HOST and NODE_ENV; the web app must not inherit them.
    # STORAGE_ORIGIN lets the browser upload to object storage, which this
    # script does not start.
    spawn web env -u PORT -u HOST -u NODE_ENV API_INTERNAL_URL=http://127.0.0.1:4000 \
      STORAGE_ORIGIN=http://localhost:9000 pnpm start
  )
  wait_for http://localhost:3000/health/live "the web app"
  echo "App is up: web http://localhost:3000, API :4000, worker :4001, mail file $RUN/mail.jsonl"
}

stop_pid() { # name
  local file="$RUN/$1.pid"
  if alive "$file"; then kill -TERM -- "-$(cat "$file")" 2>/dev/null || kill -TERM "$(cat "$file")" 2>/dev/null || true; fi
  rm -f "$file"
}

stop_all() {
  for name in web worker api sink; do stop_pid $name; done
  if alive "$REDISDIR/redis.pid"; then kill -TERM "$(cat "$REDISDIR/redis.pid")" 2>/dev/null || true; sleep 1; fi
  if [ -f "$PGDIR/data/postmaster.pid" ]; then
    su postgres -s /bin/bash -c "$PGBIN/pg_ctl -D $PGDIR/data -m fast -w stop" >/dev/null 2>&1 || true
  fi
  rm -rf "$PGDIR" "$REDISDIR" "$PGPW" "$RUN"
  echo "Stopped what this script started and deleted $PGDIR, $REDISDIR and $RUN."
}

status() {
  for name in sink api worker web; do alive "$RUN/$name.pid" && echo "$name: running (pid $(cat "$RUN/$name.pid"))" || echo "$name: not running"; done
  alive "$REDISDIR/redis.pid" && echo "redis: running (pid $(cat "$REDISDIR/redis.pid"))" || echo "redis: not running"
  [ -f "$PGDIR/data/postmaster.pid" ] && echo "postgres: running (pid $(head -1 "$PGDIR/data/postmaster.pid"))" || echo "postgres: not running"
}

case "${1:-}" in
  start-db) start_db ;;
  env) print_env ;;
  start-app) start_app ;;
  status) status ;;
  stop) stop_all ;;
  *) sed -n '2,8p' "$0" | sed 's/^# \{0,1\}//'; exit 2 ;;
esac
