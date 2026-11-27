#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
RUNTIME="$ROOT/.runtime"
mkdir -p "$RUNTIME"
if [[ ! -x "$RUNTIME/ardupilot/build/sitl/bin/arducopter" ]]; then
  "$ROOT/scripts/setup-sitl.sh"
fi
if [[ ! -f "$RUNTIME/sitl-bridge-token" ]]; then
  node -e 'require("fs").writeFileSync(process.argv[1],require("crypto").randomBytes(32).toString("hex"),{mode:0o600})' "$RUNTIME/sitl-bridge-token"
fi
export ASTRA_SITL_BRIDGE_TOKEN="$(< "$RUNTIME/sitl-bridge-token")"
if ! node "$ROOT/scripts/runtime.mjs" alive "$RUNTIME/sitl-bridge.pid"; then
  node "$ROOT/scripts/runtime.mjs" start "$RUNTIME/sitl-bridge.pid" "$ROOT" "$RUNTIME/sitl-bridge.log" "$RUNTIME/sitl-venv/bin/python" "$ROOT/sitl/bridge.py"
fi
node --input-type=module - "$RUNTIME/sitl-bridge-token" <<'JS'
import fs from 'node:fs';
const key = fs.readFileSync(process.argv[2], 'utf8').trim();
let ready = false;
for (let i = 0; i < 30; i++) {
  try {
    const response = await fetch('http://127.0.0.1:8091/health', { headers: { 'X-Astra-Bridge-Key': key }, signal: AbortSignal.timeout(1000) });
    if (response.ok && (await response.json()).binaryReady) { ready = true; break; }
  } catch {}
  await new Promise(resolve => setTimeout(resolve, 500));
}
if (!ready) throw new Error('SITL bridge did not become ready. Inspect .runtime/sitl-bridge.log');
JS
echo 'SITL bridge running on loopback port 8091. Open Simulated Fleet to launch virtual drones.'
