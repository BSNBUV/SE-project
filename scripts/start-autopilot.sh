#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
"$ROOT/scripts/start-sitl.sh"
node --input-type=module - "$ROOT/.runtime/sitl-bridge-token" <<'JS'
import fs from 'node:fs';
const response = await fetch('http://127.0.0.1:8091/vehicles', { headers: { 'X-Astra-Bridge-Key': fs.readFileSync(process.argv[2], 'utf8').trim() } });
if (!response.ok) throw new Error('Cannot inspect simulator before application restart');
if ((await response.json()).vehicles.some(vehicle => vehicle.armed)) {
  throw new Error('A virtual aircraft is armed. Finish or land its mission before restarting the application.');
}
JS
# Refresh packaged applications and load the shared local bridge key.
node "$ROOT/scripts/runtime.mjs" stop "$ROOT/.runtime/backend.pid"
node "$ROOT/scripts/runtime.mjs" stop "$ROOT/.runtime/frontend.pid"
"$ROOT/scripts/start.sh"
