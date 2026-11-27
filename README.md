# Astra Command

Astra Command is a local ground-control project for
`PLAN -> VALIDATE -> EXECUTE -> MONITOR -> REPLAY`, with both an embedded lab
simulator and native ArduPilot Copter SITL.

The application uses React, TypeScript, Vite and Leaflet with a Java / Spring Boot backend, PostgreSQL persistence and Redis validation queue. The **Simulated Fleet** page can launch up to five native ArduPilot virtual copters. The autopilots run real ArduPilot firmware and built-in SITL physics, receive uploaded missions over MAVLink, navigate routes, and report live autopilot telemetry. An authenticated loopback-only Python bridge controls those child processes. The original `SimulatedSITLAdapter` remains available for deterministic, fast lab demonstrations. Neither path controls physical aircraft or provides AI flight planning; validation uses transparent configurable lab rules.

## ArduPilot Fleet Demonstration

On first use, build native ArduPilot and start the app with its bridge key:

```bash
./scripts/start-autopilot.sh
```

This needs internet, Git, Xcode command-line tools / C++ compiler, Python 3.10,
and several GB of free disk space. See [ArduPilot SITL instructions](docs/sitl.md)
for prerequisites, mission planning, waypoint upload, pause/resume limits,
multi-vehicle operation, the real-flight verification command and troubleshooting.
Open the printed URL, sign in as `operator`, then use **Simulated Fleet** to
launch a copter and click **Plan Mission** after its GPS reports `3D FIX`. The
completed local demonstration uses two autopilots, each with unique system IDs.

## Start Locally

Prerequisites: Java 21, Node.js compatible with the frontend dependencies (see `frontend/package.json`), npm, PostgreSQL binaries, Redis, Bash, curl and ripgrep (`rg`). The Maven wrapper downloads dependencies on first use. On macOS the launcher detects Java 21 and defaults to Homebrew's `/opt/homebrew/opt/postgresql@14/bin`; set `PG_BIN` for another installation or put `pg_ctl` on `PATH`. Put `redis-server` on `PATH` or set `REDIS_SERVER`.

From the repository root:

```bash
./scripts/start.sh
```

Startup manages a real local PostgreSQL cluster/database and Redis service, automatically builds application artifacts as needed, and starts the backend and frontend. Backend startup packaging skips tests; startup is not a test pass. Use stop/start to pick up changes to a running application. The script checks HTTP availability, selects available ports, and prints the actual URLs. Defaults are [frontend](http://localhost:5173) and [backend health JSON](http://127.0.0.1:8080/api/health); use the printed URLs when default ports are occupied.

After startup, API verification and shutdown are separate commands:

```bash
node scripts/verify.mjs
./scripts/stop.sh
```

`./scripts/start.sh --infra-only` starts infrastructure without applications. `--build-ready` skips backend packaging and requires an existing JAR. Export settings in the shell; the launcher does not automatically load `.env` or `.env.example`. See [.env.example](.env.example). Explicit `SPRING_DATASOURCE_URL` and `SPRING_REDIS_HOST` can select external services on a fresh runtime; saved managed-service settings affect subsequent starts too.

The gitignored `.runtime/` directory retains PostgreSQL data, Redis append-only data, runtime settings, PID identity records, logs and verification artifacts. Startup sets directory permissions to `700` and generated environment settings to `600`; the saved environment contains credentials and the signing secret. `stop.sh` stops recorded managed applications/Redis and managed PostgreSQL without deleting data. It does not stop externally managed services. Do not delete `.runtime/` for routine startup troubleshooting: that destroys local persisted evidence. Inspect build/service logs first. Configuration changes do not migrate an existing database or change its initialized credentials.

PostgreSQL is required by default. `ASTRA_ALLOW_H2_FILE=1` explicitly permits a persistent H2 **file** fallback when PostgreSQL binaries are unavailable; identify this different database in evaluation evidence. The launcher rejects H2 in-memory URLs. Automated backend tests use separate H2 in-memory storage, not the local evaluation database.

## Demo Credentials

| Role | Username | Password |
| --- | --- | --- |
| Operator | `operator` | `AstraOperator!2026` |
| Admin | `admin` | `AstraAdmin!2026` |

Accounts are seeded only when the user table is empty. Both roles can operate missions; admin additionally reads audit. These are local demonstration credentials.

## Evaluation Sequence (5-10 Minutes)

Allow dependency installation/build time before the sequence. At default settings the four-waypoint route takes about 46 seconds without pauses.

1. Sign in as `operator`. Open Mission Planner and inspect `SAFE_DEMO_MISSION`, or Generate Demo Route, name it and Save Mission. Add, drag, reorder or edit waypoints. Only unexecuted plans can be edited; saving changes invalidates validation. Duplicate an executed plan for route changes.
2. Open Validation, select the safe plan and Validate Mission. Observe `VALIDATING`, then `VALIDATED` / `PASS`; review rule reasons, distance, battery use/reserve and measured mission validation latency (MVL).
3. Validate `LOW_BATTERY_DEMO` for `WARNING` at defaults (about 18.7% estimated reserve), and `INVALID_ROUTE_DEMO` for `REJECT` (duplicate points and 250 m altitude). Rejection returns `CREATED` and blocks Start; warning is accepted. Seeds appear only when the mission table is empty; [testing guidance](docs/testing.md) provides replacement fixtures.
4. Select the safe validated mission in Live Mission. Start Mission and observe connection, position, battery, altitude and progress from persisted telemetry. Pause, confirm samples stop advancing, then Resume. Allow completion: progress reaches 100%, status `COMPLETED`, and completion alert/log are recorded.
5. Reset Simulation and Start again. Inject Simulate Low Battery while executing. The next frame has at most 14% battery; the default threshold is below 15%, creating a critical alert/log and automatically setting `PAUSED`. Acknowledge the alert; this does not change state. Resume is allowed but does not recharge the battery. Use Emergency Stop and observe `STOPPED` / `EMERGENCY_STOP`.
6. Reset, Start, then Simulate Connection Loss. Connection becomes `DEGRADED`, telemetry stops, and the watchdog produces `FAILURE` / `LOST` with a critical `CONNECTION_LOSS` alert after the timeout (3.5 s plus scheduler timing by default). Pause/Resume are blocked during loss; after failure there is no active session to emergency-stop. Reset returns an accepted plan to `VALIDATED` / `IDLE`; Start creates a fresh execution. Stop it or let it complete.
7. Open Replay: Play, Pause, scrub, Restart and change speed. Playback uses stored timestamps. Telemetry exposes the latest execution after a new Start; older rows remain in the database. Reset alone retains the previous execution's samples until the next Start. There is no older-execution selector.
8. Open Logs / Alerts to inspect events and acknowledgement. In Reports, download the PDF with route, timings, validation, telemetry statistics, alerts and logs. The PDF aggregates retained mission history, unlike latest-execution replay. Sign in as `admin` for Admin audit (latest 20 mission logs).
9. In Validation, Run Validation Benchmark: five persisted missions of 20 waypoints, measured against a 2,500 ms median latency target. Inspect returned samples, completion status and `targetMet`; the target alone is not a pass. Reports displays actual metrics. See [testing](docs/testing.md) for checks and evidence interpretation.

## Validation And Architecture

Validation checks waypoint count/order/ranges, consecutive separation (at least 5 m), route geometry, altitude (default 5-120 m), and estimated battery reserve:

```text
battery_used = 4 + distance_km * 7.5 + max_altitude_m * 0.025
reserve = max(0, 100 - battery_used)
reserve < 10 -> REJECT; reserve < 25 -> WARNING; otherwise PASS
```

Any rejecting rule overrides warnings. The independent simulator low-battery threshold defaults to 15%. These are lab heuristics, not certified feasibility or real battery predictions.

Redis submissions are published after the database transaction commits. A scheduled Spring worker consumes the Redis list and also recovers persisted `VALIDATING` missions if Redis is unavailable or the application restarts. There is no Bull/Node worker. `MissionAdapter` and `TelemetryParser` isolate simulation details. [Architecture diagrams](docs/architecture.md) cover queue, commands, telemetry and lifecycle; the [API reference](docs/api.md) covers all routes and guards.

## Evaluation Status And Limits

Verified on November 27, 2026: backend Maven tests **63 passed**, frontend tests **12 passed** with TypeScript/production build clean, and the application passed **10/10 embedded API smoke checks** against PostgreSQL and Redis. Native ArduPilot SITL passed the two-aircraft flight check and separate Land and Stop check recorded in `.runtime/sitl-verification.json`. The five-sample, 20-waypoint benchmark measured a median validation latency of **80 ms** on this machine (samples: 25, 88, 84, 74, 80 ms). This is a local measurement, not a general performance guarantee.

The browser-created `FINAL_EVALUATION_FLIGHT` completed at 100% with 61 persisted telemetry packets. The native ArduPilot check also passed two independent four-waypoint flights (40 and 37 actual MAVLink telemetry samples), including takeoff, mission upload acknowledgement, landing/disarm, pause/resume isolation, land-and-stop, and PDF export. Evidence is retained in `.runtime/sitl-verification.json` and `.runtime/sitl-mission-30.pdf` / `31.pdf`. Frontend report download, replay, desktop/mobile rendering and generated PDF pagination were checked. See [the evaluation guide](docs/evaluation.md) and [SITL guide](docs/sitl.md).

Embedded simulator sessions are in memory; interrupted `EXECUTING`/`PAUSED` embedded missions become `FAILURE` after backend restart and require Reset. One active mission per vehicle ID is guarded within a single process, not across replicas. Process receive/parse/persist counters reset on restart; database totals retain history. Rates measure the embedded processing path, not empirical recall, detection accuracy or external network reliability. The external adapter is still a local single-machine lab setup: it has no Gazebo scene, physical-drone interface, coordinated swarm behavior, certified flight-safety claims or production hardening. Read the [SITL limits](docs/sitl.md#boundaries-and-troubleshooting) before describing its scope.

Schema management uses Hibernate `ddl-auto=update`, without versioned migrations or managed backups. Simulator telemetry/state/alert writes are not one atomic transaction. Authentication uses a custom HMAC bearer token (despite the `ASTRA_JWT_SECRET` name), not standard JWT/OIDC. Mission ownership isolation and production security hardening are not implemented. See [architecture limitations](docs/architecture.md) and [testing boundaries](docs/testing.md).

## Docker Alternative

```bash
docker compose up --build
docker compose down
```

Compose defines PostgreSQL 16, Redis 7, backend and frontend with named data volumes. `down` retains volumes; `down -v` deletes them. Docker was absent from the evaluation environment, so this alternative is **not tested**. Defaults expose frontend 5173 and API 8080; Compose supports `POSTGRES_PORT`, `REDIS_PORT`, `BACKEND_PORT`, `FRONTEND_PORT` overrides. Compose serves the frontend with Vite's development server; local startup serves its build with preview. Local results do not establish Compose execution success.
