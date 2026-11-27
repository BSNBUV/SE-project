#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
RUNTIME="$ROOT/.runtime"
for name in frontend backend sitl-bridge redis; do
  node "$ROOT/scripts/runtime.mjs" stop "$RUNTIME/$name.pid"
done
if [[ -f "$RUNTIME/environment.sh" ]]; then
  source "$RUNTIME/environment.sh"
  if [[ "${ASTRA_MANAGED_DATABASE:-}" == postgres && -f "$RUNTIME/postgres/PG_VERSION" ]]; then
    if "$PG_BIN/pg_ctl" -D "$RUNTIME/postgres" status >/dev/null 2>&1; then
      "$PG_BIN/pg_ctl" -D "$RUNTIME/postgres" -m fast -w stop
    fi
  fi
fi
echo 'Managed processes stopped. Persistent database, Redis data, and logs retained in .runtime.'
