# API Reference

Base URL defaults to `http://127.0.0.1:8080/api`; use the URL printed by startup. JSON requests use `Content-Type: application/json`. All routes except health/login require `Authorization: Bearer <token>`. Both roles share mission access; only audit requires ADMIN. Tokens are custom HMAC bearer records, not standard JWT.

## Authentication And Overview

| Method | Path (relative to `/api`) | Behavior |
| --- | --- | --- |
| GET | `/health` | Public; database validity and Redis PING; UP can coexist with Redis DATABASE_FALLBACK |
| POST | `/auth/login` | Body: username/password; returns token, username, role |
| GET | `/dashboard` | Active/recent mission, latest sample and recent alerts/logs |
| GET | `/metrics` | Persisted totals, measured validation latency, process counters/rates |
| GET | `/admin/audit` | ADMIN only; latest 20 mission logs across missions |

## Mission Plans

| Method | Path | Behavior |
| --- | --- | --- |
| GET | `/missions` | List newest created first |
| POST | `/missions` | Create plan |
| GET | `/missions/{id}` | Mission, validation, execution timestamps, waypoints |
| PUT | `/missions/{id}` | Replace unexecuted CREATED/VALIDATED plan; invalidates validation |
| DELETE | `/missions/{id}` | Delete mission and evidence; blocked in VALIDATING/EXECUTING/PAUSED |

POST/PUT body example:

```json
{
  "name": "Evaluation route",
  "description": "Embedded simulation",
  "vehicleId": "Astra-SITL-01",
  "waypoints": [
    { "sequence": 1, "latitude": 12.9716, "longitude": 77.5946, "altitude": 40 },
    { "sequence": 2, "latitude": 12.9730, "longitude": 77.5961, "altitude": 45 }
  ]
}
```

Request bounds: nonblank name up to 160 characters, description up to 2,000, vehicle ID up to 120, 1-500 waypoints; sequence at least 1, latitude -90 to 90, longitude -180 to 180, altitude 0-10,000 m. Validation imposes tighter bounds (default two or more waypoints, 5-120 m altitude). An accepted HTTP plan is not necessarily feasible. Responses include ID, status, validation result/summary, estimated distance/battery use/reserve, nullable `validationLatencyMs`, timestamps and waypoint IDs.

## Validation And Commands

All command suffixes below use `POST /missions/{id}/...`, no required body, and return a mission response. Invalid state commands generally return 409.

| Suffix | Guard and effect |
| --- | --- |
| `validate` | Blocked EXECUTING/PAUSED; persist VALIDATING then publish after commit; duplicate requests can enqueue duplicate IDs |
| `execute` | Requires VALIDATED, at least two waypoints and no active session for vehicle ID; becomes EXECUTING |
| `pause` | Active connected unpaused session; becomes PAUSED |
| `resume` | Active connected paused session; becomes EXECUTING |
| `emergency-stop` | Active session, including paused/degraded; removes session, records STOPPED and critical EMERGENCY_STOP |
| `simulate-low-battery` | Active session without injected loss; next executing tick triggers safety pause at default thresholds |
| `simulate-connection-loss` | Active session; cannot inject twice; DEGRADED then watchdog FAILURE |
| `reset` | Except VALIDATING; cancels session, retains history; VALIDATED for stored PASS/WARNING, CREATED otherwise |

`GET /missions/{id}/validation` returns the mission representation. Poll until status leaves VALIDATING; PASS/WARNING yields VALIDATED, REJECT yields CREATED, worker exceptions can yield FAILURE. Submission is asynchronous even though it returns a normal mission response rather than a separate job resource. Injection effects happen on scheduled ticks after acceptance.

`GET /missions/{id}/connection` returns status and adapter name (`SimulatedSITLAdapter`). Status is CONNECTED, PAUSED, DEGRADED, LOST or IDLE. An inactive failed mission maps to LOST regardless of cause. After watchdog failure, emergency-stop/resume conflict because the session is gone; Reset before Start. Acknowledgement does not reset simulation or restore battery.

## Evidence

| Method | Path | Behavior |
| --- | --- | --- |
| GET | `/missions/{id}/telemetry` | Timestamp-ascending latest-execution samples; older rows retained in DB |
| GET | `/missions/{id}/logs` | Timestamp-ascending mission history |
| GET | `/missions/{id}/alerts` | Timestamp-ascending alerts, including acknowledged |
| POST | `/alerts/{id}/acknowledge` | Persist acknowledgement, append ALERT_ACKNOWLEDGED log, return alert |
| GET | `/missions/{id}/report` | PDF attachment: `astra-mission-{id}-report.pdf` |

Telemetry fields include mission ID, timestamp, latitude, longitude, altitude, battery, mission status and progress. The frame status precedes safety handling; a frame triggering PAUSED can still say EXECUTING. Mission status governs commands. Reset retains the prior execution start; a subsequent Start establishes the latest-execution filter. No API selects older executions. Reports include all retained telemetry, alerts and logs for the mission.

## Benchmark And Metrics

`POST /benchmarks/validation` creates up to five persisted 20-waypoint missions, submits each through the queue and reads committed completion timestamps under a shared 15-second deadline. Response fields: `sampleLatencyMs`, nullable `medianLatencyMs`, `waypointCount`, `samples`, `requestedSamples`, `targetMs`, `targetMet`, `missionIds`, `status` (COMPLETED/TIMED_OUT/INTERRUPTED). `targetMet` requires all five samples and median at or below the default 2,500 ms target; it is not a separate validation-accuracy result. Configure Spring property `astra.benchmark.validation-target-ms` through standard environment form `ASTRA_BENCHMARK_VALIDATION_TARGET_MS`. Normal calls leave benchmark missions stored; the verifier cleans up its own fixtures.

MVL measures request to completion including queue wait, not only rule CPU time. Metrics aggregate each mission's currently retained validation timestamps, not all historical validations. `telemetryFramesReceivedThisProcess`, `telemetryFramesParsedThisProcess`, `telemetryPacketsPersistedThisProcess` and rates reset on backend restart. Database `telemetryPacketsPersisted`, mission/alert/log totals span retained history. Compatibility fields `telemetryPacketsReceived`, `telemetryPacketsParsed`, `parsingSuccessRate`, `telemetryCaptureRate` alias process values. Rates are ratios 0-1 or `"not measured"` before frames exist. They do not measure empirical recall, external transport reliability or detection accuracy.

## Errors And Scope

Expect 400 for invalid fields, 401 for missing/invalid authentication or credentials, 403 for non-admin audit, 404 where resource existence is checked, and 409 for lifecycle conflicts. Error bodies can use `message`, `detail` or framework error fields; frontend normalizes them. Some history endpoints return empty arrays for nonexistent missions. Collections are unpaginated. There is no versioned API, user-management route, immutable audit archive or per-owner isolation.
