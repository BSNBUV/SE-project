#!/usr/bin/env node
import assert from 'node:assert/strict';
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const runtime = path.join(root, '.runtime');
mkdirSync(runtime, { recursive: true });
let saved = '';
try { saved = readFileSync(path.join(runtime, 'environment.sh'), 'utf8'); } catch {}
const savedNumber = key => saved.match(new RegExp(`^export ${key}=(\\d+)$`, 'm'))?.[1];
const base = (process.env.API_BASE_URL || `http://127.0.0.1:${process.env.SERVER_PORT || savedNumber('SERVER_PORT') || 8080}/api`).replace(/\/$/, '');
const tick = Number(process.env.ASTRA_SIM_TICK_MS || savedNumber('ASTRA_SIM_TICK_MS') || 750);
assert(Number.isFinite(tick) && tick > 0, 'ASTRA_SIM_TICK_MS must be positive');
const waitMs = Number(process.env.SMOKE_TIMEOUT_MS || Math.max(60000, tick * 80));
const run = new Date().toISOString().replace(/[^0-9A-Za-z]/g, '');
const created = new Set();
const results = [];
let token;
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

async function request(method, route, body, options = {}) {
  const response = await fetch(`${base}${route}`, {
    method,
    headers: { ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      ...(options.token === null ? {} : { Authorization: `Bearer ${options.token || token}` }) },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(options.timeout || 25000),
  });
  const bytes = Buffer.from(await response.arrayBuffer());
  assert((options.status || [200, 201, 202, 204]).includes(response.status),
    `${method} ${route}: HTTP ${response.status}: ${bytes.toString('utf8').slice(0, 400)}`);
  if (options.raw) return { response, bytes };
  return bytes.length ? JSON.parse(bytes.toString('utf8')) : null;
}
async function test(name, action) {
  const start = performance.now();
  try {
    await action();
    results.push({ name, passed: true, durationMs: Math.round(performance.now() - start) });
    console.log(`PASS ${name}`);
  } catch (error) {
    results.push({ name, passed: false, durationMs: Math.round(performance.now() - start), error: error.message });
    console.error(`FAIL ${name}: ${error.message}`);
  }
}
async function until(description, action, timeout = waitMs) {
  const deadline = Date.now() + timeout;
  do {
    const result = await action();
    if (result) return result;
    await sleep(Math.min(tick, 250));
  } while (Date.now() < deadline);
  throw new Error(`Timed out: ${description} (${timeout}ms)`);
}
const route = id => `/missions/${id}`;
const get = id => request('GET', route(id));
const post = (id, action) => request('POST', `${route(id)}/${action}`);
const telemetry = id => request('GET', `${route(id)}/telemetry`);
const alerts = id => request('GET', `${route(id)}/alerts`);
const plan = suffix => ({ name: `SMOKE_${run}_${suffix}`, description: 'API smoke verification', vehicleId: `SMOKE-${run}`,
  waypoints: [[12.9716, 77.5946, 40], [12.973, 77.5961, 45], [12.9742, 77.5938, 42], [12.9721, 77.5927, 38]]
    .map(([latitude, longitude, altitude], i) => ({ sequence: i + 1, latitude, longitude, altitude })) });
async function create(suffix, body = plan(suffix)) {
  const mission = await request('POST', '/missions', body);
  assert(Number.isInteger(mission.id), 'Created mission has an integer ID');
  created.add(mission.id);
  return mission;
}
async function validate(id, expected = 'PASS') {
  await post(id, 'validate');
  const mission = await until(`mission ${id} validation`, async () => {
    const m = await request('GET', `${route(id)}/validation`);
    return m.validationResult && m.status !== 'VALIDATING' ? m : null;
  });
  assert.equal(mission.validationResult, expected);
  assert(Number.isFinite(mission.validationLatencyMs) && mission.validationLatencyMs >= 0);
  return mission;
}
async function flying(suffix) {
  const mission = await create(suffix);
  await validate(mission.id);
  assert.equal((await post(mission.id, 'execute')).status, 'EXECUTING');
  await until('initial telemetry', async () => (await telemetry(mission.id)).length > 0);
  return mission.id;
}
async function alertOf(id, type) {
  return until(`${type} alert`, async () => (await alerts(id)).find(a => a.type === type));
}

console.log(`Smoke API: ${base}; expected tick: ${tick}ms; run: ${run}`);
await test('Health, protected routes, invalid credentials, and admin login', async () => {
  const health = await request('GET', '/health', undefined, { token: null });
  assert.equal(health.status, 'UP');
  assert.equal(health.database, process.env.SMOKE_EXPECT_DATABASE || 'PostgreSQL');
  assert.equal(health.redis, 'CONNECTED');
  await request('GET', '/missions', undefined, { token: null, status: [401, 403], raw: true });
  await request('GET', '/missions', undefined, { token: 'invalid-token', status: [401, 403], raw: true });
  await request('POST', '/auth/login', { username: 'admin', password: 'incorrect' }, { token: null, status: [401], raw: true });
  const login = await request('POST', '/auth/login', { username: process.env.SMOKE_ADMIN_USERNAME || 'admin', password: process.env.SMOKE_ADMIN_PASSWORD || 'AstraAdmin!2026' }, { token: null });
  assert.equal(login.role, 'ADMIN');
  assert(login.token);
  token = login.token;
});
if (token) {
  try {
    await test('Operator authentication and admin authorization', async () => {
      const operator = await request('POST', '/auth/login', { username: process.env.SMOKE_OPERATOR_USERNAME || 'operator', password: process.env.SMOKE_OPERATOR_PASSWORD || 'AstraOperator!2026' }, { token: null });
      assert.equal(operator.role, 'OPERATOR');
      assert(Array.isArray(await request('GET', '/missions', undefined, { token: operator.token })));
      await request('GET', '/admin/audit', undefined, { token: operator.token, status: [403], raw: true });
      assert(Array.isArray(await request('GET', '/admin/audit')));
    });
    await test('Mission create, read, update, validation invalidation, delete, and 404', async () => {
      const mission = await create('CRUD');
      assert.equal((await get(mission.id)).name, mission.name);
      assert((await request('GET', '/missions')).some(m => m.id === mission.id));
      await validate(mission.id);
      const update = plan('UPDATED');
      update.waypoints[0].altitude = 35;
      const updated = await request('PUT', route(mission.id), update);
      assert.equal(updated.name, update.name);
      assert.equal(updated.status, 'CREATED');
      assert.equal(updated.validationResult, null);
      assert.equal((await get(mission.id)).waypoints[0].altitude, 35);
      await request('DELETE', route(mission.id)); created.delete(mission.id);
      await request('GET', route(mission.id), undefined, { status: [404], raw: true });
      await request('POST', '/missions', { ...plan('BAD'), name: '' }, { status: [400], raw: true });
    });
    await test('Validation rejection and execution guard', async () => {
      const body = plan('REJECT'); body.waypoints[1] = { ...body.waypoints[0], sequence: 2, altitude: 250 };
      const mission = await create('REJECT', body);
      await request('POST', `${route(mission.id)}/execute`, undefined, { status: [409], raw: true });
      assert.equal((await validate(mission.id, 'REJECT')).status, 'CREATED');
      await request('POST', `${route(mission.id)}/execute`, undefined, { status: [409], raw: true });
    });
    await test('Actual persisted validation benchmark, five samples and target', async () => {
      const benchmark = await request('POST', '/benchmarks/validation');
      for (const id of benchmark.missionIds || []) created.add(id);
      writeFileSync(path.join(runtime, `benchmark-${run}.json`), JSON.stringify(benchmark, null, 2));
      assert.equal(benchmark.status, 'COMPLETED');
      assert.equal(benchmark.samples, 5);
      assert.equal(benchmark.waypointCount, 20);
      assert.equal(benchmark.sampleLatencyMs.length, 5);
      assert(benchmark.sampleLatencyMs.every(ms => Number.isFinite(ms) && ms >= 0));
      assert(Number.isFinite(benchmark.medianLatencyMs));
      assert.equal(benchmark.targetMs, Number(process.env.SMOKE_BENCHMARK_TARGET_MS || 2500));
      assert.equal(benchmark.targetMet, true);
      assert(benchmark.medianLatencyMs <= benchmark.targetMs);
      for (const id of benchmark.missionIds) assert.equal((await get(id)).status, 'VALIDATED');
    });
    await test('Execute, pause freezes telemetry, resume, complete, logs, and PDF report', async () => {
      const id = await flying('COMPLETE');
      assert.equal((await post(id, 'pause')).status, 'PAUSED');
      await sleep(tick * 2 + 100);
      const paused = (await telemetry(id)).length;
      await sleep(tick * 2 + 100);
      assert.equal((await telemetry(id)).length, paused, 'Telemetry should be stable while paused');
      assert.equal((await post(id, 'resume')).status, 'EXECUTING');
      await until('completed simulation', async () => (await get(id)).status === 'COMPLETED');
      const packets = await telemetry(id);
      assert(packets.length >= 20, 'Completed simulation must have actual telemetry');
      assert(packets.every(p => ['latitude', 'longitude', 'altitude', 'battery', 'progress'].every(k => Number.isFinite(p[k]))));
      const final = packets.at(-1);
      assert.equal(final.progress, 100);
      assert.equal(final.missionStatus, 'COMPLETED');
      const waypoint = (await get(id)).waypoints.at(-1);
      for (const field of ['latitude', 'longitude', 'altitude']) {
        assert(Math.abs(final[field] - waypoint[field]) < 1e-8, `Final ${field} must match final waypoint`);
      }
      await alertOf(id, 'MISSION_COMPLETED');
      const logs = await request('GET', `${route(id)}/logs`);
      for (const event of ['MISSION_CREATED', 'VALIDATION_COMPLETED', 'MISSION_PAUSED', 'MISSION_RESUMED', 'MISSION_COMPLETED']) {
        assert(logs.some(log => log.eventType === event), `Missing log ${event}`);
      }
      const { response, bytes } = await request('GET', `${route(id)}/report`, undefined, { raw: true });
      assert.match(response.headers.get('content-type'), /application\/pdf/);
      assert.match(response.headers.get('content-disposition'), /attachment/);
      assert.equal(bytes.subarray(0, 5).toString(), '%PDF-');
      assert(bytes.length > 500);
      writeFileSync(path.join(runtime, `smoke-report-${run}.pdf`), bytes);
    });
    await test('Low battery telemetry, critical alert, and persisted acknowledgement', async () => {
      const id = await flying('LOW_BATTERY');
      await post(id, 'simulate-low-battery');
      const alert = await alertOf(id, 'LOW_BATTERY');
      assert.equal(alert.severity, 'CRITICAL');
      assert((await telemetry(id)).some(p => p.battery < 15));
      assert.equal((await request('POST', `/alerts/${alert.id}/acknowledge`)).acknowledged, true);
      assert.equal((await alerts(id)).find(a => a.id === alert.id).acknowledged, true);
      await post(id, 'emergency-stop');
      assert.equal((await get(id)).status, 'STOPPED');
    });
    await test('Connection watchdog failure, stopped telemetry, reset, fresh execution, and stop', async () => {
      const id = await flying('LOSS_RESET');
      await post(id, 'simulate-connection-loss');
      await alertOf(id, 'CONNECTION_LOSS');
      await until('connection watchdog FAILURE', async () => (await get(id)).status === 'FAILURE');
      assert.equal((await request('GET', `${route(id)}/connection`)).status, 'LOST');
      await sleep(tick * 2 + 100);
      const count = (await telemetry(id)).length;
      await sleep(tick * 2 + 100);
      assert.equal((await telemetry(id)).length, count);
      await request('POST', `${route(id)}/emergency-stop`, undefined, { status: [409], raw: true });
      assert.equal((await post(id, 'reset')).status, 'VALIDATED');
      assert.equal((await request('GET', `${route(id)}/connection`)).status, 'IDLE');
      assert.equal((await post(id, 'execute')).status, 'EXECUTING');
      await until('new telemetry after reset', async () => (await telemetry(id)).length > 0);
      assert.equal((await post(id, 'emergency-stop')).status, 'STOPPED');
      await alertOf(id, 'EMERGENCY_STOP');
    });
    await test('Dashboard and measured telemetry metrics', async () => {
      assert.equal((await request('GET', '/dashboard')).systemStatus, 'OPERATIONAL');
      const metrics = await request('GET', '/metrics');
      assert(metrics.telemetryPacketsReceived > 0);
      assert.equal(metrics.telemetryPacketsParsed, metrics.telemetryPacketsReceived);
      assert.equal(metrics.parsingSuccessRate, 1);
      assert(metrics.alertCount > 0);
    });
  } finally {
    await test('Cleanup only missions created by this smoke run', async () => {
      const failures = [];
      for (const id of created) {
        try {
          const mission = await get(id);
          if (['EXECUTING', 'PAUSED'].includes(mission.status)) await post(id, 'emergency-stop');
          await request('DELETE', route(id));
          await request('GET', route(id), undefined, { status: [404], raw: true });
        } catch (error) { failures.push(`${id}: ${error.message}`); }
      }
      assert.equal(failures.length, 0, failures.join('\n'));
    });
  }
}
mkdirSync(runtime, { recursive: true });
const report = { run, base, tickMs: tick, passed: results.every(r => r.passed), results };
const destination = path.join(runtime, 'verify-results.json');
writeFileSync(destination, JSON.stringify(report, null, 2));
console.log(`${results.filter(r => r.passed).length}/${results.length} checks passed; ${destination}`);
process.exitCode = report.passed ? 0 : 1;
