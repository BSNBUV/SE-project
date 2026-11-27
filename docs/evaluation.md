# Final Evaluation Guide

## Open The Application

From `/Users/bhuvansundernayyar/Documents/SE_P1`, start the real-autopilot evaluation system with:

```bash
./scripts/start-autopilot.sh
```

First startup builds ArduPilot Copter 4.5 (pinned revision) and may take several minutes. Later starts reuse the build. Open the printed frontend URL, normally http://localhost:5173. Login as `operator` / `AstraOperator!2026`. Admin audit uses `admin` / `AstraAdmin!2026`. The database retains `FINAL_EVALUATION_FLIGHT` and the verified native autopilot flights. Two virtual copters are left ready in the fleet.

## Five-Minute Presentation

### Native ArduPilot Flight

1. Open **Simulated Fleet**. Show the two `READY`, `DISARMED`, `3D FIX` vehicles and their separate MAVLink system IDs.
2. Click **Plan Mission** for `Evaluation One`. Show the selected vehicle ID, launch-relative short route and 15 m waypoints. Save.
3. Validate through the normal queued validator, then select the plan in Live Mission and Start Mission.
4. Show actual flight state, GPS trail, altitude and battery. Pause/resume works while traversing waypoints. On this tested 4.5 build, a pause during takeoff/landing is rejected by ArduPilot and reported; retry during AUTO waypoint navigation.
5. Allow automatic landing and disarm. Replay its stored packets and download its PDF. A separate two-vehicle flight, pause isolation, landing, and Land and Stop were already verified.

The full description and automated repeat check are in [sitl.md](sitl.md).

### Embedded Simulation

1. Dashboard: show PostgreSQL / Redis online, mission registry and completed evaluation flight.
2. Mission Planner: Generate Demo Route, name it, show numbered waypoints and route. Drag a waypoint, edit altitude, reorder points, then Save Mission. Click Validate Mission to open validation.
3. Validation: click Validate Mission. Explain waypoint/order, duplicate-route, altitude and battery rules. Show the persisted result and measured latency. `INVALID_ROUTE_DEMO` rejects; `LOW_BATTERY_DEMO` warns at default thresholds.
4. Live Mission: select the safe validated plan and Start Mission. Watch position, battery, altitude, progress, elapsed time and packet count. Pause, then Resume. Default safe flight duration is about 46 seconds.
5. Inject Low Battery during execution. Parsed battery falls below 15%, a critical alert/log appears, and safety logic pauses execution. Acknowledge the alert, then Emergency Stop.
6. Reset and Start. Inject Connection Loss. Show degraded connection followed by watchdog failure after about 3.5 seconds. Reset permits recovery; stop any new test execution when finished.
7. Replay: choose the completed `FINAL_EVALUATION_FLIGHT`, Play, Pause, select 4x, scrub and use alert markers. The route trail and values come from database telemetry.
8. Reports: download the mission PDF. Show waypoints, validation calculations, timing, telemetry statistics, alerts and logs. Validation also has a five-run 20-waypoint benchmark button.

To repeat a completed mission, Reset Simulation then Start Mission. To change an already executed route, duplicate it in Mission Planner; the original route is retained with its evidence.

## Explain The Architecture

| Question | Answer |
| --- | --- |
| What is simulated? | Two execution adapters: the embedded Java simulator generates deterministic lab telemetry; native ArduPilot SITL runs ArduCopter firmware and physics with MAVLink mission upload and real autopilot telemetry. |
| Why an adapter? | `MissionAdapter` translates the common mission model into execution; `TelemetryParser` translates frames into common telemetry. New integrations can implement those boundaries. |
| Where is the data? | PostgreSQL stores users, missions, waypoints, telemetry, alerts and logs. Browser storage retains only the login session. |
| What does Redis do? | Validation submission commits the queued mission, then publishes its ID. A scheduled Spring worker consumes the Redis list. Persisted VALIDATING missions provide recovery if Redis or the app restarts. |
| Is validation AI? | No. It uses coordinate/order/separation/altitude rules and a transparent Haversine-distance battery formula. Thresholds are configurable lab heuristics. |
| How are failures detected? | Embedded battery frames use its deterministic safety rules. Native ArduPilot uses heartbeat, mission-item and disarm state from the autopilot; low battery is shown only when the autopilot reports it. |
| How does authentication work? | BCrypt password hashes and expiring HMAC-signed bearer tokens. Admin audit is server-enforced. Tokens are a custom format, not standard JWT/OIDC. |
| Does replay animate fake data? | No. It reads persisted packets and follows their timestamps. Latest-execution replay is supported; older packets remain in the database. |
| What was measured? | Local benchmark median 80 ms across five 20-waypoint missions. 63 backend tests, 12 frontend tests and 10 embedded API smoke checks passed; two separate native ArduPilot vehicles also completed their uploaded missions. |

## Evidence And Limits

The browser-created embedded evaluation mission completed at the final waypoint with 100% progress and 61 stored packets. Native test missions 30 and 31 each completed four uploaded route waypoints and LAND with 40 and 37 persisted MAVLink samples, then disarmed. Native mission 32 verified Land and Stop. Results and PDFs are retained under `.runtime/`. The report downloaded through the frontend; desktop/mobile layouts and PDF pages were inspected.

Evidence: `.runtime/verify-results.json`, `.runtime/benchmark-20261127T062200391Z.json`, `.runtime/evaluation-desktop.png`, backend `target/surefire-reports/`, and the downloaded `astra-mission-22-report.pdf` in Downloads. See [testing.md](testing.md) for commands and measurement scope.

The project includes native ArduPilot flight-stack integration and its SITL physics. Physical aircraft control, Gazebo rendering, coordinated swarm behavior, production hardening, and independently measured battery-risk recall are outside the implemented system. Docker configuration is supplied but was not executed because Docker was unavailable. Do not claim certified flight safety or external-link reliability from local process counters.

Stop managed services without deleting data with `./scripts/stop.sh`; restart with `./scripts/start.sh`. Do not delete `.runtime/`, which contains the local database and execution evidence.
