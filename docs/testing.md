# Testing

Backend (JUnit and actual HTTP integration tests against isolated H2 storage):

```bash
cd backend
./mvnw package
```

Frontend (component workflows, API errors and polling isolation):

```bash
cd frontend
npm run build
npm test
```

Live PostgreSQL / Redis acceptance tests, from the repository root:

```bash
./scripts/start.sh
node scripts/verify.mjs
```

The smoke runner creates uniquely named test missions, verifies their behavior, and deletes only its own missions. It takes about one minute at the default 750 ms simulation tick. It saves machine-readable results, the validation benchmark samples and a generated report under `.runtime/`.

## Verified Results

November 27, 2026:

- Backend: 59 tests passed (17 HTTP integration, 21 telemetry parser, 20 validation, 1 distance test).
- Backend SITL coverage: 4 additional tests passed (3 external-adapter safety guards, 1 bridge JSON/authentication/framing check); 63 backend tests total.
- Frontend: 12 tests passed; TypeScript and production build passed.
- Live API: 10/10 checks passed against PostgreSQL and Redis, recorded in `.runtime/verify-results.json`.
- Benchmark: five persisted 20-waypoint validations, samples 25/88/84/74/80 ms; median 80 ms; configured target 2,500 ms. These measurements describe this machine and run only.
- Browser: operator login, mission save, asynchronous validation, execution to 100%, 61 persisted telemetry packets, replay controls, and PDF download verified.
- Persistence: all four managed services stopped/restarted; `FINAL_EVALUATION_FLIGHT` and its 61 packets remained.
- Native ArduPilot: `.runtime/sitl-verification.json` records two autopilots with distinct MAVLink system IDs flying separate uploaded four-waypoint routes, 40/37 persisted telemetry samples, touchdown/disarm, pause/resume isolation, land-and-stop and exported mission PDFs. This is separate from the embedded API smoke result.
- Desktop and mobile UI inspected. PDF report pages rendered and checked for readable tables and pagination.

The API smoke covers protected routes, invalid credentials, role checks, create/read/update/delete, invalid plan rejection, validation invalidation, five-run benchmark, pause/resume, final GPS/progress, low-battery safety pause and acknowledgement, connection timeout, reset, emergency stop, logs, PDF signature and metrics.

## Boundaries

Docker was not installed; Compose was not executed. Local database tests do not establish Docker deployment success. The project now supports both embedded deterministic Java simulation and the separately tested native ArduPilot SITL integration; see [sitl.md](sitl.md) for its boundaries. Process telemetry counters reset on restart; database totals persist. Report history is mission-wide; replay selects the latest execution. There is no independently labeled dataset for battery-risk recall, and no empirical external-link reliability measurement.

Use `operator` / `AstraOperator!2026` for the operator workflow and `admin` / `AstraAdmin!2026` for audit access. See [evaluation.md](evaluation.md) for the presentation sequence.
