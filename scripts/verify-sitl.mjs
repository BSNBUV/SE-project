#!/usr/bin/env node
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';

const base = process.env.API_BASE_URL || 'http://127.0.0.1:8080/api';
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
let token;
async function api(method, route, body, raw = false) {
  const response = await fetch(base + route, { method, headers: {
    'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}),
  }, body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(90000) });
  const bytes = Buffer.from(await response.arrayBuffer());
  assert(response.ok, `${method} ${route}: ${response.status} ${bytes.toString().slice(0, 500)}`);
  return raw ? bytes : bytes.length ? JSON.parse(bytes.toString()) : undefined;
}
async function until(label, check, timeout = 120000) {
  const deadline = Date.now() + timeout;
  do {
    const value = await check();
    if (value) return value;
    await sleep(700);
  } while (Date.now() < deadline);
  throw new Error(`Timed out waiting for ${label}`);
}
const route = id => `/missions/${id}`;
const action = (id, command) => api('POST', `${route(id)}/${command}`);
const run = Date.now();
const evidence = { run, simulator: 'ArduPilot native SITL', flights: [], passed: false };
try {
  token = (await api('POST', '/auth/login', { username: process.env.SITL_USERNAME || 'operator', password: process.env.SITL_PASSWORD || 'AstraOperator!2026' })).token;
  let fleet = await api('GET', '/vehicles');
  assert(fleet.bridgeAvailable, 'Start scripts/start-sitl.sh and restart the application to load its bridge key');
  let vehicles = fleet.vehicles.filter(v => !v.armed && v.status !== 'ERROR');
  while (vehicles.length < 2) {
    vehicles.push(await api('POST', '/vehicles', { name: `Evaluation ${vehicles.length + 1}`, latitude: 12.9716 + vehicles.length * 0.002, longitude: 77.5946 + vehicles.length * 0.002 }));
  }
  vehicles = vehicles.slice(0, 2);
  await until('two independent GPS-ready autopilots', async () => {
    fleet = await api('GET', '/vehicles');
    return vehicles.every(v => fleet.vehicles.some(row => row.id === v.id && row.status === 'READY' && row.gpsFix >= 3));
  });
  // Allow the EKF pre-arm checks to settle after first GPS acquisition.
  await sleep(4000);
  assert.notEqual(vehicles[0].systemId, vehicles[1].systemId);
  async function plan(vehicle, suffix) {
    const points = [[0, 0], [0.00035, 0], [0.00035, 0.00035], [0, 0.00035]];
    const mission = await api('POST', '/missions', { name: `ARDUPILOT_${run}_${suffix}`, description: 'Real MAVLink upload and autonomous flight verification', vehicleId: vehicle.id,
      waypoints: points.map(([lat, lon], i) => ({ sequence: i + 1, latitude: vehicle.homeLatitude + lat, longitude: vehicle.homeLongitude + lon, altitude: 15 })) });
    await action(mission.id, 'validate');
    await until('validation', async () => (await api('GET', route(mission.id))).status === 'VALIDATED');
    return mission;
  }
  const missions = [];
  for (const [i, vehicle] of vehicles.entries()) missions.push(await plan(vehicle, `COMPLETE_${i + 1}`));
  for (const mission of missions) {
    assert.equal((await action(mission.id, 'execute')).status, 'EXECUTING');
    console.log(`ArduPilot accepted mission ${mission.id} on ${mission.vehicleId}`);
  }
  await until('AUTO waypoint navigation after takeoff', async () => (await api('GET', `${route(missions[0].id)}/telemetry`)).some(p => p.altitude > 14 && p.progress >= 23));
  assert.equal((await action(missions[0].id, 'pause')).status, 'PAUSED');
  await sleep(1800);
  assert.equal((await api('GET', route(missions[1].id))).status, 'EXECUTING', 'Pausing vehicle one must not pause vehicle two');
  assert.equal((await action(missions[0].id, 'resume')).status, 'EXECUTING');
  for (const mission of missions) {
    await until(`mission ${mission.id} landing and disarm`, async () => {
      const current = await api('GET', route(mission.id));
      assert.notEqual(current.status, 'FAILURE', `Flight ${mission.id} failed; inspect autopilot log`);
      return current.status === 'COMPLETED' && current.executionCompletedAt;
    }, 180000);
    const packets = await api('GET', `${route(mission.id)}/telemetry`);
    const logs = await api('GET', `${route(mission.id)}/logs`);
    assert(packets.length >= 15, 'Flight must persist real telemetry');
    assert(Math.max(...packets.map(p => p.altitude)) > 10, 'Autopilot must actually take off');
    assert(packets.some(p => Math.abs(p.latitude - packets[0].latitude) > 0.00015), 'Autopilot must navigate its route');
    assert.equal(packets.at(-1).progress, 100);
    assert(packets.at(-1).altitude < 1, 'Completion requires touchdown, not arrival at cruising altitude');
    assert(logs.some(l => l.eventType === 'MISSION_UPLOAD_ACK'));
    assert(logs.filter(l => l.eventType === 'WAYPOINT_REACHED').length >= 4);
    const pdf = await api('GET', `${route(mission.id)}/report`, undefined, true);
    assert.equal(pdf.subarray(0, 5).toString(), '%PDF-');
    mkdirSync('.runtime', { recursive: true });
    writeFileSync(`.runtime/sitl-mission-${mission.id}.pdf`, pdf);
    const finalVehicle = (await api('GET', '/vehicles')).vehicles.find(v => v.id === mission.vehicleId);
    assert.equal(finalVehicle.armed, false);
    evidence.flights.push({ missionId: mission.id, vehicleId: mission.vehicleId, packets: packets.length, maxAltitude: Math.max(...packets.map(p => p.altitude)), finalAltitude: packets.at(-1).altitude, finalStatus: 'COMPLETED', uploadAcknowledged: true, landedAndDisarmed: true });
    console.log(`PASS mission ${mission.id}: ${packets.length} MAVLink samples, waypoints reached, landed, disarmed, PDF exported`);
  }
  const stopped = await plan(vehicles[0], 'LAND_AND_STOP');
  await action(stopped.id, 'execute');
  await until('stop-test takeoff', async () => (await api('GET', `${route(stopped.id)}/telemetry`)).some(p => p.altitude > 8));
  assert.equal((await action(stopped.id, 'emergency-stop')).status, 'STOPPED');
  await until('requested landing disarm', async () => (await api('GET', route(stopped.id))).executionCompletedAt);
  assert.equal((await api('GET', '/vehicles')).vehicles.find(v => v.id === stopped.vehicleId).armed, false);
  evidence.landAndStopMissionId = stopped.id;
  evidence.passed = true;
  console.log('PASS pause/resume isolation and land-and-stop with actual disarm');
} catch (error) {
  evidence.error = error.message;
  console.error(error);
  process.exitCode = 1;
} finally {
  mkdirSync('.runtime', { recursive: true });
  writeFileSync('.runtime/sitl-verification.json', JSON.stringify(evidence, null, 2));
  console.log('Evidence: .runtime/sitl-verification.json');
}
