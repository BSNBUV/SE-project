#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
SOURCE="$ROOT/.runtime/ardupilot"
REVISION=b72075518ff1409438a817a1dd9eea4828d28642
PYTHON="${ASTRA_SITL_PYTHON:-python3}"
if [[ -x /Library/Frameworks/Python.framework/Versions/3.10/bin/python3 && -z "${ASTRA_SITL_PYTHON:-}" ]]; then
  PYTHON=/Library/Frameworks/Python.framework/Versions/3.10/bin/python3
fi
mkdir -p "$ROOT/.runtime"
if [[ ! -d "$SOURCE/.git" ]]; then
  git clone --depth 1 --branch Copter-4.5 --filter=blob:none https://github.com/ArduPilot/ardupilot.git "$SOURCE"
fi
if [[ "$(git -C "$SOURCE" rev-parse HEAD)" != "$REVISION" ]]; then
  git -C "$SOURCE" fetch --depth 1 origin "$REVISION"
  git -C "$SOURCE" checkout --detach "$REVISION"
fi
git -C "$SOURCE" submodule update --init --depth 1 modules/waf modules/mavlink modules/gtest modules/gbenchmark modules/DroneCAN/DSDL modules/DroneCAN/dronecan_dsdlc modules/DroneCAN/libcanard modules/DroneCAN/pydronecan
if [[ ! -x "$ROOT/.runtime/sitl-venv/bin/python" ]]; then "$PYTHON" -m venv "$ROOT/.runtime/sitl-venv"; fi
PYTHON="$ROOT/.runtime/sitl-venv/bin/python"
"$PYTHON" -m pip install --no-cache-dir -r "$ROOT/sitl/requirements.txt"
cd "$SOURCE"
"$PYTHON" ./waf configure --board sitl --disable-tests --disable-scripting --disable-Werror --no-submodule-update
"$PYTHON" ./waf copter -j "${ASTRA_SITL_BUILD_JOBS:-4}"
echo "ArduPilot native SITL ready: $SOURCE/build/sitl/bin/arducopter"
