#!/bin/sh
# Testate Core from a freshly built binary: setup --core, a start in the background, a token, and
# an agent's tools/list over /mcp; the full product's routes answer 404. A throwaway HOME keeps it
# apart from smoke-cli.sh. Decisions: docs/decisions/2026-12-09-testate-core.md.
#
#   sh scripts/binary/smoke-core.sh <path-to-testate-binary>
set -eu

testate="$(cd "$(dirname "$1")" && pwd)/$(basename "$1")"
port=7391
origin="http://127.0.0.1:$port"
HOME="$(mktemp -d)"
export HOME
unset XDG_CONFIG_HOME XDG_DATA_HOME
log="$HOME/core.log"

status() { curl -s -o /dev/null -w '%{http_code}' "$origin$1" || true; }

TESTATE_ADMIN_PASSWORD=core-smoke-password-1 "$testate" setup --yes --core --port "$port"
env_file="$("$testate" whereis env)"
"$testate" start --env-file "$env_file" > "$log" 2>&1 &
pid=$!
trap 'kill "$pid" 2>/dev/null || true' EXIT

for _ in $(seq 1 30); do
  [ "$(status /api/v1/health/live)" = 204 ] && break
  sleep 1
done
if [ "$(status /api/v1/health/live)" != 204 ]; then
  cat "$log"
  exit 1
fi

token=$("$testate" token new --env-file "$env_file" | head -n 1)
case "$token" in
  tst_*) ;;
  *) echo "testate token new printed no token" >&2; exit 1 ;;
esac

tools=$(curl -s -H "Authorization: Bearer $token" -H "content-type: application/json" \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}' "$origin/api/v1/mcp")
echo "$tools" | grep -q '"get_reading_series"' || {
  echo "tools/list did not list Core's read tools: $tools" >&2
  exit 1
}
if echo "$tools" | grep -q '"take_snapshot"'; then
  echo "Testate Core listed a write tool" >&2
  exit 1
fi

for path in / /api/v1/projects /api/v1/auth/login /api/v1/docs; do
  code=$(status "$path")
  [ "$code" = 404 ] || { echo "$path answered $code instead of 404" >&2; exit 1; }
done
echo "Testate Core started from setup --core, minted a token, and listed its read tools over /mcp"
