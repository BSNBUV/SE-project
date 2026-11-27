# ArduPilot SITL Evaluation

Astra can launch and operate up to five independent virtual quadcopters running
native ArduPilot Copter, not just its embedded Java simulator. ArduPilot runs its
own flight controller and built-in aircraft physics. The app exchanges MAVLink
messages with those processes through `pymavlink`.

## Start

From the repository root:

```bash
./scripts/start-autopilot.sh
```

First use builds the pinned ArduPilot revision and installs the isolated Python
environment. This requires internet, Git, a C++ compiler (Xcode command-line tools
on macOS), Python 3.10, and several GB of disk space. Set `ASTRA_SITL_PYTHON` to
another compatible Python interpreter when necessary. Subsequent starts reuse
the binary. All files remain under `.runtime/`; no global Python installation
or shell-profile changes are required. The combined launcher refreshes the app
and refuses to restart it while a managed virtual aircraft is armed.

Open the printed frontend URL, normally http://localhost:5173. Sign in as
`operator` / `AstraOperator!2026`.

## Fly From The Interface

1. Open **Simulated Fleet**. Enter a name and launch latitude/longitude, then
   **Launch Virtual Copter**. Wait for `READY`, `DISARMED`, and `3D FIX`.
   GPS/EKF initialization takes several seconds; an early pre-arm rejection is
   shown as an error, not hidden or bypassed. Retry after initialization.
2. Click **Plan Mission** for that vehicle. The planner selects its ID and
   generates a short four-waypoint route near its launch location at 15 m.
   Edit/drag coordinates, reorder, or add waypoints. Save the mission.
3. Open **Validation** and validate. Geometry, altitude, distance and heuristic
   battery checks run through the same persisted queue as other missions.
4. Select the mission in **Live Mission**, then **Start Mission**. A successful
   response requires actual MAVLink upload and command acknowledgements.
   ArduPilot arms normally, takes off, navigates the uploaded route, lands at the
   last waypoint, and disarms. The simulation runs at 4x speed.
5. **Pause/Resume** work during AUTO waypoint navigation. ArduPilot 4.5 rejects
   pause during takeoff/landing or after reaching a waypoint; the rejection is
   surfaced without pretending that the flight paused. Live telemetry continues
   while a paused vehicle holds position.
6. **Land and Stop** requests LAND, not immediate motor termination. Wait for
   disarm before reset or removal. `STOPPED` means landing was requested;
   `executionCompletedAt` is populated after actual disarm. `COMPLETED` requires
   route waypoint acknowledgements followed by disarm.
7. Replay the persisted flight and export its PDF in **Reports**.

For multiple vehicles, launch additional copters with different home locations
(for example, offset latitude and longitude by 0.002 degrees). Plan and validate
a mission for each vehicle ID, then start them individually. Already-started
missions continue while you switch screens. The fleet table displays each
independent mode, position, altitude, battery, armed state and assigned mission.
This is multi-vehicle operation, **not** coordinated swarm formation or collision
avoidance. Do not present it as either.

## Automated Real-Autopilot Check

```bash
node scripts/verify-sitl.mjs
```

This uses two available disarmed virtual vehicles (launching them if needed),
validates and flies two routes, tests pause/resume isolation, checks real takeoff,
waypoint messages, landing/disarm, persisted packets, and PDF export, then flies
a third mission to test Land and Stop. It retains all mission evidence. Results
are written to `.runtime/sitl-verification.json`; reports are
`.runtime/sitl-mission-<id>.pdf`. It does not merely check API health.

## Boundaries And Troubleshooting

- The bridge binds to `127.0.0.1:8091`, authenticates a generated local key, and
  connects only to fixed TCP ports of its own native child processes. Vehicle
  IDs are `ArduPilot-01` through `ArduPilot-05`, with distinct MAVLink system IDs.
  No arbitrary serial, UDP, IP, or physical-drone endpoint can be selected.
- Embedded missions retain artificial battery/link fault injection. ArduPilot
  missions use actual autopilot telemetry and heartbeat loss detection; the
  artificial injection buttons are hidden. Unknown battery is not invented.
- Upload adds home, takeoff and land items around the route's waypoints. The
  native autopilot validates commands and normal arming checks remain enabled.
- This integration has no Gazebo/3D scene, camera feed, physical-aircraft support,
  certified safety validation, production tenancy, or swarm coordination.
- Bridge restarts do not restore native sessions. Flight records remain in
  PostgreSQL; launch new vehicles to fly again. A backend-only restart can
  reconnect to a still-running bridge, but cannot recover telemetry samples
  missed while the backend was down.
- If the bridge is offline, run the combined launcher. Inspect
  `.runtime/sitl-bridge.log` and
  `.runtime/sitl-vehicles/ArduPilot-01/autopilot.log`. A port conflict or missing
  binary is reported rather than silently falling back to embedded simulation.
- Use `./scripts/stop.sh` after landing to stop managed services, including SITL
  children. Do not delete `.runtime/`, which contains the database and evidence.

Official references: [macOS setup](https://ardupilot.org/dev/docs/building-setup-mac.html),
[SITL and multiple vehicles](https://ardupilot.org/dev/docs/using-sitl-for-ardupilot-testing.html),
[MAVLink mission protocol](https://ardupilot.org/dev/docs/mavlink-mission-upload-download.html).
