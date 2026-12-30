#!/usr/bin/env bash
# Starts and stops the built apps on the owner's machine. See ../SKILL.md.
#   apps.sh start [--scanner]   API, worker, web app; --scanner adds a stand-in
#   apps.sh stop                stops what start started
set -euo pipefail

cd "$(dirname "$0")/../../../../.."
run=/tmp/relaygrid-run
app_ports=':(3000|4000|4001)\b'
# The stand-in's port too; a real scanner there is not ours to stop.
with_scanner=':(3000|3310|4000|4001)\b'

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
  local busy=$app_ports
  [[ ${1:-} == --scanner ]] && busy=$with_scanner
  if ss -ltn | grep -qE "$busy"; then
    echo 'a port is already in use:' && ss -ltnp | grep -E "$busy"
    exit 1
  fi
  mkdir -p "$run"
  if [[ ${1:-} == --scanner ]]; then
    export CLAMAV_ADDRESS=localhost:3310
    launch scanner . node apps/worker/dist/testing/fake-clamd.js 3310
  fi
  # The environment wins over .env, which wins over .env.example.
  local files=(--env-file=.env.example --env-file=.env)
  launch api apps/api node "${files[@]}" dist/main.js
  launch worker apps/worker node "${files[@]}" dist/main.js
  STORAGE_ORIGIN=http://localhost:9000 launch web apps/web node_modules/.bin/next start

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
start) start "${2:-}" ;;
stop) stop ;;
*)
  echo 'usage: apps.sh start [--scanner] | stop' >&2
  exit 2
  ;;
esac
