#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
RUNTIME="$ROOT/.runtime"
if [[ -f "$RUNTIME/sitl-bridge-token" ]]; then export ASTRA_SITL_BRIDGE_TOKEN="$(< "$RUNTIME/sitl-bridge-token")"; fi
mkdir -p "$RUNTIME"
chmod 700 "$RUNTIME"
export npm_config_cache="$RUNTIME/npm-cache"
command -v node >/dev/null || { echo 'Node.js is required.' >&2; exit 1; }
INFRA_ONLY=0
BUILD_READY=0
for arg in "$@"; do
  case "$arg" in
    --infra-only) INFRA_ONLY=1 ;;
    --build-ready) BUILD_READY=1 ;;
    *) echo "Usage: $0 [--infra-only | --build-ready]" >&2; exit 2 ;;
  esac
done
if ! mkdir "$RUNTIME/start.lock" 2>/dev/null; then
  echo 'Another startup is in progress (.runtime/start.lock).' >&2; exit 1
fi
trap 'rmdir "$RUNTIME/start.lock"' EXIT
if [[ -f "$RUNTIME/environment.sh" ]]; then
  overrides=()
  for key in SPRING_DATASOURCE_URL SPRING_DATASOURCE_USERNAME SPRING_DATASOURCE_PASSWORD SPRING_REDIS_HOST SPRING_REDIS_PORT SERVER_PORT FRONTEND_PORT ASTRA_SIM_TICK_MS ASTRA_JWT_SECRET; do
    if declare -p "$key" >/dev/null 2>&1; then
      printf -v assignment 'export %s=%q' "$key" "${!key}"
      overrides+=("$assignment")
    fi
  done
  # Runtime values are generated locally with shell escaping.
  source "$RUNTIME/environment.sh"
  for assignment in ${overrides[@]+"${overrides[@]}"}; do eval "$assignment"; done
fi
pick_port() { node "$ROOT/scripts/runtime.mjs" port "$1"; }
PG_BIN="${PG_BIN:-/opt/homebrew/opt/postgresql@14/bin}"
if [[ ! -x "$PG_BIN/pg_ctl" ]] && command -v pg_ctl >/dev/null; then PG_BIN="$(dirname "$(command -v pg_ctl)")"; fi
if [[ -z "${SPRING_DATASOURCE_URL:-}" || "${ASTRA_MANAGED_DATABASE:-}" == postgres ]]; then
  if [[ -x "$PG_BIN/pg_ctl" ]]; then
    export SPRING_DATASOURCE_USERNAME="${SPRING_DATASOURCE_USERNAME:-astra}"
    export SPRING_DATASOURCE_PASSWORD="${SPRING_DATASOURCE_PASSWORD:-astra}"
    if [[ ! -f "$RUNTIME/postgres/PG_VERSION" ]]; then
      printf '%s\n' "$SPRING_DATASOURCE_PASSWORD" > "$RUNTIME/pg-password"
      chmod 600 "$RUNTIME/pg-password"
      "$PG_BIN/initdb" -D "$RUNTIME/postgres" -U "$SPRING_DATASOURCE_USERNAME" --pwfile="$RUNTIME/pg-password" --auth-local=trust --auth-host=scram-sha-256 > "$RUNTIME/postgres-init.log" 2>&1
      rm "$RUNTIME/pg-password"
    fi
    if ! "$PG_BIN/pg_ctl" -D "$RUNTIME/postgres" status >/dev/null 2>&1; then
      PG_PORT="$(pick_port "${PG_PORT:-5432}")"
      "$PG_BIN/pg_ctl" -D "$RUNTIME/postgres" -l "$RUNTIME/postgres.log" -o "-h 127.0.0.1 -p $PG_PORT -k $RUNTIME" -w start
    else
      PG_PORT="$(sed -n '4p' "$RUNTIME/postgres/postmaster.pid")"
    fi
    export PGPASSWORD="$SPRING_DATASOURCE_PASSWORD"
    if ! "$PG_BIN/psql" -h 127.0.0.1 -p "$PG_PORT" -U "$SPRING_DATASOURCE_USERNAME" -d postgres -Atc "SELECT 1 FROM pg_database WHERE datname='astra'" | rg -q '^1$'; then
      "$PG_BIN/createdb" -h 127.0.0.1 -p "$PG_PORT" -U "$SPRING_DATASOURCE_USERNAME" astra
    fi
    unset PGPASSWORD
    export SPRING_DATASOURCE_URL="jdbc:postgresql://127.0.0.1:$PG_PORT/astra"
    ASTRA_MANAGED_DATABASE=postgres
  elif [[ "${ASTRA_ALLOW_H2_FILE:-0}" == 1 ]]; then
    mkdir -p "$RUNTIME/h2"
    export SPRING_DATASOURCE_URL="jdbc:h2:file:$RUNTIME/h2/astra;DB_CLOSE_ON_EXIT=FALSE"
    export SPRING_DATASOURCE_USERNAME=sa SPRING_DATASOURCE_PASSWORD=''
    ASTRA_MANAGED_DATABASE=h2
    echo "WARNING: PostgreSQL unavailable. Explicit H2 FILE fallback: $SPRING_DATASOURCE_URL"
  else
    echo 'PostgreSQL unavailable. Install PostgreSQL or explicitly set ASTRA_ALLOW_H2_FILE=1 for persistent H2 FILE.' >&2; exit 1
  fi
fi
if [[ "$SPRING_DATASOURCE_URL" == jdbc:h2:mem:* ]]; then echo 'In-memory databases are not allowed by this launcher.' >&2; exit 1; fi
if [[ -z "${SPRING_REDIS_HOST:-}" || "${ASTRA_MANAGED_REDIS:-0}" == 1 ]]; then
  REDIS_SERVER="${REDIS_SERVER:-$(command -v redis-server || true)}"
  [[ -n "$REDIS_SERVER" ]] || REDIS_SERVER=/opt/homebrew/opt/redis/bin/redis-server
  [[ -x "$REDIS_SERVER" ]] || { echo 'Redis missing. Install with brew install redis, or configure SPRING_REDIS_HOST/PORT.' >&2; exit 1; }
  if ! node "$ROOT/scripts/runtime.mjs" alive "$RUNTIME/redis.pid"; then
    export SPRING_REDIS_PORT="$(pick_port "${SPRING_REDIS_PORT:-6379}")"
    mkdir -p "$RUNTIME/redis"
    node "$ROOT/scripts/runtime.mjs" start "$RUNTIME/redis.pid" "$ROOT" "$RUNTIME/redis.log" "$REDIS_SERVER" --bind 127.0.0.1 --port "$SPRING_REDIS_PORT" --dir "$RUNTIME/redis" --appendonly yes --daemonize no
  fi
  export SPRING_REDIS_HOST=127.0.0.1
  ASTRA_MANAGED_REDIS=1
  redis_ready=0
  for ((i=0; i<30; i++)); do
    if node "$ROOT/scripts/runtime.mjs" redis-ping "$SPRING_REDIS_HOST" "$SPRING_REDIS_PORT" >/dev/null 2>&1; then redis_ready=1; break; fi
    sleep 1
  done
  [[ "$redis_ready" == 1 ]] || { echo "Redis not ready; inspect $RUNTIME/redis.log" >&2; exit 1; }
fi
export SERVER_PORT="${SERVER_PORT:-8080}" FRONTEND_PORT="${FRONTEND_PORT:-5173}"
export ASTRA_SIM_TICK_MS="${ASTRA_SIM_TICK_MS:-750}"
if [[ -z "${ASTRA_JWT_SECRET:-}" ]]; then ASTRA_JWT_SECRET="$(node -e 'console.log(require("crypto").randomBytes(48).toString("hex"))')"; fi
export ASTRA_JWT_SECRET
save_environment() {
  local key
  : > "$RUNTIME/environment.sh"
  chmod 600 "$RUNTIME/environment.sh"
  for key in PG_PORT PG_BIN SPRING_DATASOURCE_URL SPRING_DATASOURCE_USERNAME SPRING_DATASOURCE_PASSWORD ASTRA_MANAGED_DATABASE SPRING_REDIS_HOST SPRING_REDIS_PORT ASTRA_MANAGED_REDIS SERVER_PORT FRONTEND_PORT ASTRA_SIM_TICK_MS ASTRA_JWT_SECRET; do
    if declare -p "$key" >/dev/null 2>&1; then printf 'export %s=%q\n' "$key" "${!key}" >> "$RUNTIME/environment.sh"; fi
  done
}
save_environment
echo "Database: $SPRING_DATASOURCE_URL"
echo "Redis: $SPRING_REDIS_HOST:${SPRING_REDIS_PORT:-6379}"
if [[ "$INFRA_ONLY" == 1 ]]; then
  echo 'Infrastructure ready. Application startup skipped (--infra-only).'
  exit 0
fi
if [[ -z "${JAVA_HOME:-}" ]] && [[ -x /usr/libexec/java_home ]]; then JAVA_HOME="$(/usr/libexec/java_home -v 21 2>/dev/null || true)"; fi
if [[ -n "${JAVA_HOME:-}" ]]; then export JAVA_HOME; fi
JAVA="${JAVA_HOME:+$JAVA_HOME/bin/}java"
if ! node "$ROOT/scripts/runtime.mjs" alive "$RUNTIME/backend.pid"; then
  JAR="${ASTRA_BACKEND_JAR:-$ROOT/backend/target/astra-command-0.0.1-SNAPSHOT.jar}"
  if [[ "$BUILD_READY" != 1 ]] && node "$ROOT/scripts/runtime.mjs" stale "$JAR" "$ROOT/backend/src" "$ROOT/backend/pom.xml" "$ROOT/backend/.mvn" "$ROOT/backend/mvnw"; then
    echo "Building backend; log: $RUNTIME/backend-build.log"
    if ! (cd "$ROOT/backend" && ./mvnw -q -DskipTests package) > "$RUNTIME/backend-build.log" 2>&1; then
      tail -n 60 "$RUNTIME/backend-build.log"; exit 1
    fi
  fi
  [[ -f "$JAR" ]] || { echo "Build artifact missing: $JAR" >&2; exit 1; }
  export SERVER_PORT="$(pick_port "$SERVER_PORT")"
  node "$ROOT/scripts/runtime.mjs" start "$RUNTIME/backend.pid" "$ROOT/backend" "$RUNTIME/backend.log" "$JAVA" -jar "$JAR"
fi
save_environment
ready=0
for ((i=0; i<120; i++)); do
  if curl --fail --silent --max-time 2 "http://127.0.0.1:$SERVER_PORT/api/health" > /dev/null; then ready=1; break; fi
  node "$ROOT/scripts/runtime.mjs" alive "$RUNTIME/backend.pid" || { tail -n 50 "$RUNTIME/backend.log"; exit 1; }
  sleep 1
done
[[ "$ready" == 1 ]] || { echo "Backend not ready; inspect $RUNTIME/backend.log" >&2; exit 1; }
if ! node "$ROOT/scripts/runtime.mjs" alive "$RUNTIME/frontend.pid"; then
  export FRONTEND_PORT="$(pick_port "$FRONTEND_PORT")"
  export VITE_API_BASE="http://127.0.0.1:$SERVER_PORT/api"
  if ! node "$ROOT/scripts/runtime.mjs" dependencies-ready "$ROOT/frontend"; then
    echo "Installing frontend dependencies; log: $RUNTIME/frontend-install.log"
    if ! (cd "$ROOT/frontend" && npm install --no-audit --no-fund) > "$RUNTIME/frontend-install.log" 2>&1; then
      tail -n 60 "$RUNTIME/frontend-install.log"; exit 1
    fi
  fi
  previous_api=''
  if [[ -f "$RUNTIME/frontend-api.txt" ]]; then previous_api="$(< "$RUNTIME/frontend-api.txt")"; fi
  if [[ "$previous_api" != "$VITE_API_BASE" ]] || node "$ROOT/scripts/runtime.mjs" stale "$ROOT/frontend/dist/index.html" "$ROOT/frontend/src" "$ROOT/frontend/public" "$ROOT/frontend/index.html" "$ROOT/frontend/package.json" "$ROOT/frontend/package-lock.json" "$ROOT"/frontend/tsconfig*.json "$ROOT"/frontend/vite.config.*; then
    echo "Building frontend; log: $RUNTIME/frontend-build.log"
    if ! (cd "$ROOT/frontend" && npm run build) > "$RUNTIME/frontend-build.log" 2>&1; then
      tail -n 60 "$RUNTIME/frontend-build.log"; exit 1
    fi
    printf '%s\n' "$VITE_API_BASE" > "$RUNTIME/frontend-api.txt"
  fi
  node "$ROOT/scripts/runtime.mjs" start "$RUNTIME/frontend.pid" "$ROOT/frontend" "$RUNTIME/frontend.log" "$(command -v node)" "$ROOT/frontend/node_modules/vite/bin/vite.js" preview --host 127.0.0.1 --port "$FRONTEND_PORT" --strictPort
fi
save_environment
curl --fail --silent --retry 10 --retry-connrefused --retry-delay 1 "http://127.0.0.1:$FRONTEND_PORT/" > /dev/null
echo "Backend: http://127.0.0.1:$SERVER_PORT/api"
echo "Frontend: http://localhost:$FRONTEND_PORT"
echo "Logs and PID files: $RUNTIME"
