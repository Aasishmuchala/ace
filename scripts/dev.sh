#!/bin/sh
# Starts the local ACE server (memory store, stub assistant, dev token "dev") and loads the design seed.
set -eu
root="$(cd "$(dirname "$0")/.." && pwd)"
export PATH="$HOME/.local/bin:/opt/homebrew/bin:$PATH"
port="${ACE_PORT:-4127}"
export ACE_STORE=memory ACE_ASSISTANT=stub ACE_DEV_TOKEN=dev
export CRON_SECRET="${CRON_SECRET:-dev-cron-secret-0123456789abcdef0123}"
cd "$root/server"

# Load the design seed once the server answers.
(
  i=0
  until curl -sf "http://localhost:$port/api/health" >/dev/null 2>&1; do
    i=$((i + 1)); [ "$i" -gt 120 ] && exit 0; sleep 1
  done
  curl -sf -X POST -H "Authorization: Bearer dev" -H "content-type: application/json" \
    -d '{"seed":"design"}' "http://localhost:$port/api/dev/reset" >/dev/null || true
) &

exec pnpm exec next dev -p "$port"
