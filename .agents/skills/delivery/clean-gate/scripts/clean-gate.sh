#!/bin/bash
# Runs the gate from docs/agent-context/WORKFLOW.md ("The gate") on a clean checkout
# of origin/main with your patch(es) applied, then stops what it started. See ../SKILL.md.
#   .agents/skills/delivery/clean-gate/scripts/clean-gate.sh path/to/0001-x.patch [more.patch ...]
set -uo pipefail

die() { echo "clean-gate.sh: $*" >&2; exit 2; }
[ $# -ge 1 ] || die "usage: clean-gate.sh <patch>..."

ROOT=$(git rev-parse --show-toplevel) || die "run it inside the repository"
WT=/var/tmp/rg-gate-wt
LOGS=$(mktemp -d /var/tmp/rg-gate-logs.XXXXXX)
SERVICES=.agents/skills/verification/real-run/scripts/services.sh
DB_STARTED=0
PATCHES=()
for p in "$@"; do PATCHES+=("$(realpath -e "$p")") || die "no such patch: $p"; done

cleanup() {
  [ "$DB_STARTED" = 1 ] && (cd "$WT" && "$SERVICES" stop >/dev/null 2>&1)
  cd "$ROOT" && git worktree remove --force "$WT" 2>/dev/null
  git worktree prune
  busy=""
  for port in 3000 4000 5432 6379 1025 8025; do
    (exec 3<>"/dev/tcp/127.0.0.1/$port") 2>/dev/null && busy="$busy $port"
  done
  echo "worktree removed; ports still open:${busy:- none}"
}
trap cleanup EXIT

# The gate is the fenced block under "## The gate": one command line each, "# comments" allowed after it.
git fetch -q origin main || echo "fetch failed; using the origin/main you already have"
rm -rf "$WT"; git worktree prune
git worktree add -q --detach "$WT" origin/main || die "could not create the worktree"
cd "$WT" || exit 2
for p in "${PATCHES[@]}"; do
  # The committer name only matters in this throwaway worktree.
  git -c user.name=clean-gate -c user.email=clean-gate@localhost am -q "$p" || die "patch does not apply to origin/main: $p"
done
mapfile -t GATE < <(sed -n '/^## The gate/,/^## /p' docs/agent-context/WORKFLOW.md \
  | sed -n '/^```bash/,/^```/p' | sed '1d;$d' | sed -E 's/[[:space:]]+#.*$//' | grep -v '^$')
[ ${#GATE[@]} -gt 0 ] || die "found no commands in the gate block of docs/agent-context/WORKFLOW.md"

echo "base origin/main $(git rev-parse --short origin/main) + ${#PATCHES[@]} patch(es); logs in $LOGS"
export API_INTERNAL_URL=${API_INTERNAL_URL:-http://127.0.0.1:4000} # `pnpm build` needs it in the sandbox

n=0
run() { # description, command
  n=$((n + 1)); local log="$LOGS/$n.log" start=$SECONDS
  if bash -c "$2" >"$log" 2>&1; then
    echo "[ok]   $((SECONDS - start))s  $1"
    grep -hE "Test Files|^\s+Tests " "$log" | tail -2 | sed 's/^/         /'
  else
    echo "[FAIL] $((SECONDS - start))s  $1"; tail -40 "$log"
    echo "GATE FAILED at: $1"; exit 1
  fi
}

run "pnpm install --frozen-lockfile" "pnpm install --frozen-lockfile"
for line in "${GATE[@]}"; do
  if [[ "$line" == *test:integration* ]]; then
    "$SERVICES" stop >/dev/null 2>&1; DB_STARTED=1
    "$SERVICES" start-db >"$LOGS/db.log" 2>&1 || { cat "$LOGS/db.log"; echo "GATE FAILED: could not start PostgreSQL and Redis"; exit 1; }
    run "$line" "eval \"\$($SERVICES env)\" && $line"
    PGPASSWORD=relaygrid_app psql -h 127.0.0.1 -U relaygrid_app -d relaygrid -t -c 'select 1' >/dev/null 2>&1 \
      && echo "[ok]   runtime role still logs in" || { echo "[FAIL] runtime role cannot log in"; exit 1; }
  else
    run "$line" "$line"
  fi
done
echo "GATE PASSED on origin/main $(git rev-parse --short origin/main) + ${#PATCHES[@]} patch(es)"
