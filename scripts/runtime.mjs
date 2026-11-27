#!/usr/bin/env node
import { spawn, execFileSync } from 'node:child_process';
import { openSync, closeSync, writeFileSync, readFileSync, existsSync, unlinkSync, statSync, readdirSync } from 'node:fs';
import path from 'node:path';
import net from 'node:net';

const [action, file, ...args] = process.argv.slice(2);
const command = pid => execFileSync('ps', ['-p', String(pid), '-o', 'command='], { encoding: 'utf8' }).trim();
const started = pid => execFileSync('ps', ['-p', String(pid), '-o', 'lstart='], { encoding: 'utf8' }).trim();
const group = pid => Number(execFileSync('ps', ['-p', String(pid), '-o', 'pgid='], { encoding: 'utf8' }).trim());
const matchesRecord = record => record.started
  ? started(record.pid) === record.started && group(record.pid) === record.pid
  : command(record.pid) === record.command;
if (action === 'dependencies-ready') {
  try {
    const manifest = JSON.parse(readFileSync(path.join(file, 'package.json'), 'utf8'));
    const lock = JSON.parse(readFileSync(path.join(file, 'package-lock.json'), 'utf8'));
    for (const [name, range] of Object.entries({ ...manifest.dependencies, ...manifest.devDependencies })) {
      const declared = lock.packages[''].dependencies?.[name] || lock.packages[''].devDependencies?.[name];
      const installed = JSON.parse(readFileSync(path.join(file, 'node_modules', name, 'package.json'), 'utf8'));
      if (declared !== range || installed.version !== lock.packages[`node_modules/${name}`]?.version) process.exit(1);
    }
    for (const tool of ['tsc', 'vite']) if (!existsSync(path.join(file, 'node_modules', '.bin', tool))) process.exit(1);
  } catch { process.exit(1); }
} else if (action === 'stale') {
  if (!existsSync(file)) process.exit(0);
  const builtAt = statSync(file).mtimeMs;
  const newer = source => {
    if (!existsSync(source)) return false;
    const stat = statSync(source);
    return stat.isDirectory()
      ? readdirSync(source).some(name => newer(path.join(source, name)))
      : stat.mtimeMs > builtAt;
  };
  process.exit(args.some(newer) ? 0 : 1);
} else if (action === 'redis-ping') {
  await new Promise((resolve, reject) => {
    const socket = net.createConnection({ host: file, port: Number(args[0]) });
    let reply = '';
    socket.setTimeout(2000, () => socket.destroy(new Error('Redis PING timeout')));
    socket.once('error', reject);
    socket.once('connect', () => socket.write('*1\r\n$4\r\nPING\r\n'));
    socket.on('data', chunk => {
      reply += chunk.toString();
      if (reply.includes('\r\n')) {
        socket.end();
        if (reply.startsWith('+PONG')) resolve();
        else reject(new Error(`Redis PING failed: ${reply.trim()}`));
      }
    });
  });
} else if (action === 'port') {
  let port = Number(file);
  while (port < 65536) {
    const available = await new Promise(resolve => {
      const server = net.createServer();
      server.once('error', () => resolve(false));
      server.listen(port, '127.0.0.1', () => server.close(() => resolve(true)));
    });
    if (available) { console.log(port); break; }
    port++;
  }
  if (port > 65535) throw new Error('No free port');
} else if (action === 'start') {
  const [cwd, log, executable, ...argv] = args;
  const fd = openSync(log, 'a', 0o600);
  const child = spawn(executable, argv, { cwd, env: process.env, detached: true, stdio: ['ignore', fd, fd] });
  await new Promise((resolve, reject) => { child.once('spawn', resolve); child.once('error', reject); });
  child.unref(); closeSync(fd);
  await new Promise(resolve => setTimeout(resolve, 200));
  const identity = command(child.pid);
  writeFileSync(file, `${child.pid}\n`, { mode: 0o600 });
  writeFileSync(`${file}.json`, JSON.stringify({ pid: child.pid, command: identity, started: started(child.pid) }), { mode: 0o600 });
  console.log(child.pid);
} else if (action === 'alive' || action === 'stop') {
  if (!existsSync(`${file}.json`)) process.exit(action === 'alive' ? 1 : 0);
  const record = JSON.parse(readFileSync(`${file}.json`, 'utf8'));
  let matches = false;
  try { matches = matchesRecord(record); } catch {}
  if (action === 'alive') process.exit(matches ? 0 : 1);
  if (matches) {
    process.kill(-record.pid, 'SIGTERM');
    for (let i = 0; i < 100; i++) {
      try { process.kill(record.pid, 0); } catch { break; }
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    try { if (matchesRecord(record)) process.kill(-record.pid, 'SIGKILL'); } catch {}
  }
  for (const path of [file, `${file}.json`]) if (existsSync(path)) unlinkSync(path);
} else throw new Error(`Unknown runtime action: ${action}`);
