# Astra Command Architecture

## System Boundaries

```mermaid
flowchart LR
  User[Operator / Admin] --> UI[React + TypeScript + Leaflet]
  UI -->|HTTP polling and commands| API[Spring Boot REST + Security]
  API --> DB[(PostgreSQL)]
  API --> Jobs[ValidationJobService]
  Jobs -->|commit VALIDATING first| DB
  Jobs -->|post-commit RPUSH| Redis[(Redis validation list)]
  Redis -->|LPOP| Worker[Scheduled Spring worker]
  DB -->|VALIDATING recovery scan| Worker
  Worker --> Rules[Deterministic ValidationEngine]
  Rules -->|result and timestamps| DB
  API --> Common[CommonMission / MissionAdapter]
  Common --> Adapter[SimulatedSITLAdapter]
  Adapter --> Sim[Embedded Java SimulatorService]
  Sim --> Parser[SimulatedTelemetryParser]
  Parser --> Store[Telemetry persistence and safety checks]
  Store --> DB
  API --> PDF[OpenPDF report generation]
  PDF --> DB
```

The frontend talks only to Spring Boot, with an operational map, mission registry and evidence views. It has no direct database, Redis or simulator connection. The simulator is deterministic waypoint interpolation and battery progression inside Java, not external PX4/ArduPilot SITL, MAVLink or a physics engine. Adapter/parser interfaces allow future implementations but do not establish support for those systems. Live views poll HTTP; there is no WebSocket transport.

## Validation And Commit Ordering

```mermaid
sequenceDiagram
  participant UI as React
  participant API as ValidationJobService
  participant DB as PostgreSQL
  participant R as Redis
  participant W as Scheduled worker
  UI->>API: POST mission validate
  API->>DB: Transaction: VALIDATING, requestedAt, queue log
  DB-->>API: Commit
  API->>R: RPUSH astra:validation:jobs missionId
  API-->>UI: Mission response; poll for completion
  W->>R: LPOP one ID
  W->>DB: Read committed VALIDATING mission
  W->>DB: Transaction: start, rules, result, completion, log
  W->>DB: Scan VALIDATING; recover up to five IDs
  UI->>API: GET validation
  API->>DB: Read persisted result
  API-->>UI: PASS / WARNING / REJECT and latency
```

Publishing after commit prevents a fast worker from reading the previous mission state. Failed Redis submission records `QUEUE_FALLBACK`; durable `VALIDATING` state allows recovery after queue loss/restart. The scheduled worker uses a 100 ms fixed delay (500 ms initial delay), consumes one Redis entry and scans persisted jobs. Completed/deleted IDs are ignored. Synchronization is within one JVM. There is no Bull/Node worker, Redis acknowledgement/dead-letter protocol, distributed lock or exactly-once guarantee across replicas. This design targets one backend instance.

## Execution And Telemetry

```mermaid
flowchart TD
  Start[Validated plan] --> Guard[State and vehicle-session guards]
  Guard --> Session[In-memory scheduled session]
  Session --> Frame[SITL comma-delimited frame]
  Frame --> Parse[Parse into CommonTelemetry]
  Parse --> Persist[Persist Telemetry row]
  Persist --> Safety[Battery check and waypoint events]
  Safety --> Normal[Continue or complete at final waypoint]
  Safety --> Low[Below threshold: alert + PAUSED]
  Loss[Injected connection loss] --> NoFrames[Stop frames; DEGRADED]
  NoFrames --> Timeout[Watchdog: FAILURE + alert]
  Persist --> Read[REST telemetry: latest execution]
  Read --> Live[Live view / timestamp-based Replay]
```

Total steps are `max(10, (waypointCount - 1) * 20)`, sampled from zero through the final step. Tick defaults to 750 ms; timestamps are real UTC instants. Timing is not a model of aircraft speed/dynamics. Receive, parse and persist counters increment at their respective processing stages.

Low-battery injection forces at most 14% on a subsequent executing tick. Crossing the default 15% threshold creates one critical alert per session and pauses it. Pause stops new frames. Acknowledgement only marks an alert; Resume does not recharge the battery or clear the injected condition, and the same session does not repeatedly alert. Reset/Start creates a new session. A crossing on the final tick can be followed by completion in that tick; inject early in demonstrations.

Connection-loss injection suppresses frames and starts a timeout even when paused. Watchdog handling precedes the pause check. Default timeout is 3,500 ms, observed on scheduler ticks; this is not a measured physical-link detector. Failure removes the session. Connection is CONNECTED, PAUSED, DEGRADED, LOST or IDLE; an inactive failed mission maps to LOST regardless of its failure cause.

## Mission Lifecycle

```mermaid
stateDiagram-v2
  [*] --> CREATED
  CREATED --> VALIDATING: validate
  VALIDATED --> VALIDATING: revalidate
  VALIDATING --> VALIDATED: PASS or WARNING
  VALIDATING --> CREATED: REJECT
  VALIDATING --> FAILURE: worker error
  VALIDATED --> CREATED: edit unexecuted plan
  VALIDATED --> EXECUTING: execute
  EXECUTING --> PAUSED: pause or low battery
  PAUSED --> EXECUTING: connected resume
  EXECUTING --> COMPLETED: final sample at 100 percent
  EXECUTING --> STOPPED: emergency stop
  PAUSED --> STOPPED: emergency stop
  EXECUTING --> FAILURE: watchdog, simulator error or restart
  PAUSED --> FAILURE: watchdog, simulator error or restart
  COMPLETED --> VALIDATED: reset accepted plan
  STOPPED --> VALIDATED: reset accepted plan
  FAILURE --> VALIDATED: reset accepted plan
```

Principal paths are shown. Reset is allowed except during VALIDATING, cancels an active session, clears execution completion time and returns VALIDATED for stored PASS/WARNING or CREATED otherwise. It retains execution start/history until a new Start replaces start time. Terminal missions can be revalidated. Editing requires unexecuted CREATED/VALIDATED; reset does not make an executed mission editable. Deletion is blocked in VALIDATING/EXECUTING/PAUSED and removes stored mission telemetry, alerts and logs.

## Persistence, Recovery And Limits

- PostgreSQL stores users, missions, waypoints, validation results/timestamps, telemetry, alerts and logs. Redis stores queued IDs; PostgreSQL mission state is the recovery record. Local scripts retain both services' data in protected, gitignored `.runtime/`. Explicit H2 file fallback is a separate database mode.
- Replay loads timestamp-sorted mission rows filtered from latest `executionStartedAt` truncated to milliseconds. Earlier executions remain in the database. There is no execution entity/ID, older-run selection, pagination or retention policy. Logs/alerts span mission history. Dashboard's latest-sample lookup is not filtered by execution start and can briefly show an older sample before fresh telemetry arrives.
- PDF reports read all retained mission telemetry/alerts/logs, while execution timestamps describe the latest execution. A report can span multiple executions and is not isolated to one flight.
- Sessions and process counters are in memory. On startup interrupted EXECUTING/PAUSED missions become FAILURE with SERVER_RESTART evidence, requiring Reset. Persisted validation jobs recover separately. Data survives managed stop/start; active flights do not resume from saved progress.
- Hibernate `ddl-auto=update` has no versioned migrations, automated backups, restore verification or database migration tooling. Preserve runtime data separately before changing database versions/configuration.
- Edit/delete and validation use transactions. Simulator telemetry/state/alert/log writes span separate repository operations; database failure can leave partial evidence and failure logging itself needs the database. In-process vehicle guards do not provide distributed concurrency control.
- Passwords use BCrypt. Custom Base64/HMAC bearer tokens expire after eight hours; they are not standard JWT despite the secret setting's name. Authenticated users share mission access; admin audit is the latest 20 mission logs, not an immutable security trail. Health probes database validity and Redis PING; status can remain UP with Redis DATABASE_FALLBACK. Dashboard OPERATIONAL is not a full readiness assessment.
