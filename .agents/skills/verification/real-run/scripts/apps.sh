#!/usr/bin/env bash
# Starts and stops the built apps on the owner's machine. See ../SKILL.md.
#   apps.sh start [--own] [--scanner]   API, worker, web app
#       --own      throwaway containers of its own, not the development services
#       --scanner  a stand-in virus scanner
#   apps.sh env     after start --own: the exports that tests and helpers need
#   apps.sh stop    stops what start started
set -euo pipefail

cd "$(dirname "$0")/../../../../.."
run=/tmp/relaygrid-run
app_ports=':(3000|4000|4001)\b'
# The stand-in's port too; a real scanner there is not ours to stop.
with_scanner=':(3000|3310|4000|4001)\b'
db=127.0.0.1:55432/relaygrid
containers=(rg-run-pg rg-run-redis rg-run-mail rg-run-s3)

own_env() {
  cat <<END
export DATABASE_URL=postgresql://relaygrid:relaygrid@$db
export RUNTIME_ROLE_PASSWORD=relaygrid_app RELAY_ROLE_PASSWORD=relaygrid_relay
export REDIS_URL=redis://127.0.0.1:55379 RG_PG_CONTAINER=rg-run-pg
export SMTP_HOST=127.0.0.1 SMTP_PORT=55025 SMTP_USER= SMTP_PASSWORD=
export MAILPIT_URL=http://127.0.0.1:55825 SENTRY_DSN= OTEL_EXPORTER_OTLP_ENDPOINT=
export S3_ENDPOINT=http://localhost:55900 STORAGE_ORIGIN=http://localhost:55900
END
}

# No named volumes: stopping these containers removes them and their data.
own_up() {
  : >"$run/own"
  docker run -d --rm --name rg-run-pg -e POSTGRES_USER=relaygrid \
    -e POSTGRES_PASSWORD=relaygrid -e POSTGRES_DB=relaygrid \
    -p 127.0.0.1:55432:5432 postgres:18-alpine &&
    docker run -d --rm --name rg-run-redis -p 127.0.0.1:55379:6379 redis:8-alpine &&
    docker run -d --rm --name rg-run-mail -p 127.0.0.1:55025:1025 \
      -p 127.0.0.1:55825:8025 axllent/mailpit:v1.35.1 &&
    docker run -d --rm --name rg-run-s3 -e RUSTFS_ACCESS_KEY=relaygrid \
      -e RUSTFS_SECRET_KEY=relaygrid-local-password \
      -p 127.0.0.1:55900:9000 rustfs/rustfs:1.1.0 /data || return 1
  # The image restarts PostgreSQL once while it sets up, so wait for TCP.
  for _ in {1..60}; do
    docker exec rg-run-pg pg_isready -q -h 127.0.0.1 -U relaygrid && break
    sleep 1
  done
  pnpm db:migrate &&
    (cd apps/api && node --env-file=.env.example dist/attachments/setup-storage.js)
}

stop() {
  local file pid busy=$app_ports
  [[ -e $run/scanner.pid ]] && busy=$with_scanner
  for file in "$run"/*.pid; do
    [[ -e $file ]] || continue
    pid=$(<"$file")
    # A pid can be reused: end it only if it is still one of ours.
    if ps -o cmd= -p "$pid" | grep -qE 'dist/|next-server|next start'; then
      kill "$pid"
    fi
    rm "$file"
  done
  if [[ -e $run/own ]]; then
    docker stop "${containers[@]}" >/dev/null 2>&1 || true
    rm "$run/own"
  fi
  for _ in {1..40}; do
    ss -ltn | grep -qE "$busy" || return 0
    sleep 1
  done
  echo 'still in use:' && ss -ltnp | grep -E "$busy"
  return 1
}

# launch <name> <directory> <command...>, in a session of its own.
launch() {
  local name=$1 directory=$2
  shift 2
  (cd "$directory" && exec setsid "$@" >"$run/$name.log" 2>&1) &
  echo $! >"$run/$name.pid"
}

start() {
  local busy=$app_ports own= scanner= option
  for option in "$@"; do
    case $option in
    --own) own=1 ;;
    --scanner) scanner=1 ;;
    *) echo "unknown option $option" >&2 && exit 2 ;;
    esac
  done
  [[ $scanner ]] && busy=$with_scanner
  if ss -ltn | grep -qE "$busy"; then
    echo 'a port is already in use:' && ss -ltnp | grep -E "$busy"
    exit 1
  fi
  mkdir -p "$run"
  # The environment wins over .env, which wins over .env.example. With --own,
  # the API and the worker do not read .env at all.
  local files=(--env-file=.env.example --env-file=.env) app=() relay=()
  if [[ $own ]]; then
    # A failed start stops these names, so it must not begin if someone has them.
    if docker ps -a --format '{{.Names}}' | grep -q '^rg-run-'; then
      echo 'rg-run-* containers already exist; if they are yours, run apps.sh stop' >&2
      return 1
    fi
    eval "$(own_env)"
    own_up || { stop; return 1; }
    files=(--env-file=.env.example)
    # The apps connect as their restricted roles; the exports name the owner.
    app=(env "DATABASE_URL=postgresql://relaygrid_app:relaygrid_app@$db")
    relay=("RELAY_DATABASE_URL=postgresql://relaygrid_relay:relaygrid_relay@$db")
  fi
  if [[ $scanner ]]; then
    export CLAMAV_ADDRESS=localhost:3310
    launch scanner . node apps/worker/dist/testing/fake-clamd.js 3310
  fi
  launch api apps/api "${app[@]}" node "${files[@]}" dist/main.js
  launch worker apps/worker "${app[@]}" "${relay[@]}" node "${files[@]}" dist/main.js
  STORAGE_ORIGIN=${STORAGE_ORIGIN:-http://localhost:9000} \
    launch web apps/web node_modules/.bin/next start

  for _ in {1..60}; do
    if curl -sf localhost:3000/health/ready localhost:4000/health/ready \
      localhost:4001/health/ready >/dev/null; then
      echo "ready; logs in $run"
      return 0
    fi
    sleep 1
  done
  echo "not ready; see $run/*.log"
  stop
  return 1
}

case ${1:-} in
start) start "${@:2}" ;;
env)
  own_env
  if [[ -e $run/scanner.pid ]]; then
    echo 'export CLAMAV_ADDRESS=localhost:3310'
  fi
  ;;
stop) stop ;;
*)
  echo 'usage: apps.sh start [--own] [--scanner] | env | stop' >&2
  exit 2
  ;;
esac
