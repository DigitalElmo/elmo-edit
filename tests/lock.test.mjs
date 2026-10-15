import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { hostname } from 'node:os';
import { spawnSync } from 'node:child_process';
import { acquireLock, withLock } from '../kit/tools/lib/lock.mjs';
import { tmpdir } from './helpers/fixtures.mjs';

test('acquire writes the pid, a second acquire fails fast, release removes it', () => {
  const dir = tmpdir();
  const release = acquireLock(dir);
  const file = join(dir, '.render.lock');
  const info = JSON.parse(readFileSync(file, 'utf8'));
  assert.equal(info.pid, process.pid);
  assert.equal(info.host, hostname());
  assert.ok(Math.abs(Date.parse(info.started) - Date.now()) < 5000);
  assert.throws(() => acquireLock(dir), new RegExp(`already running.*${process.pid}`));
  release();
  assert.equal(existsSync(file), false);
  acquireLock(dir)();
});

test('a lock left by a dead process is stale and is taken over', () => {
  const dir = tmpdir();
  const dead = spawnSync(process.execPath, ['-e', 'console.log(process.pid)'], { encoding: 'utf8' }).stdout.trim();
  writeFileSync(join(dir, '.render.lock'), dead);
  const release = acquireLock(dir);
  assert.equal(JSON.parse(readFileSync(join(dir, '.render.lock'), 'utf8')).pid, process.pid);
  release();
});

test('a lock file with garbage in it is stale', () => {
  const dir = tmpdir();
  writeFileSync(join(dir, '.render.lock'), 'not a pid');
  acquireLock(dir)();
});

test('withLock always releases, even when the work throws', async () => {
  const dir = tmpdir();
  await assert.rejects(withLock(dir, async () => { throw new Error('boom'); }), /boom/);
  assert.equal(existsSync(join(dir, '.render.lock')), false);
  assert.equal(await withLock(dir, async () => 7), 7);
});

const lockAt = (dir, o) => writeFileSync(join(dir, '.render.lock'), JSON.stringify(o));

test('a lock older than 12 h is stale even if its pid is alive', () => {
  const dir = tmpdir();
  lockAt(dir, { pid: process.ppid, host: hostname(), started: new Date(Date.now() - 13 * 3600e3).toISOString() });
  acquireLock(dir)();
});

test('a recent lock from another machine is respected; an old one is stale', () => {
  const dir = tmpdir();
  lockAt(dir, { pid: 999999, host: 'some-other-host', started: new Date().toISOString() });
  assert.throws(() => acquireLock(dir), /already running/);
  lockAt(dir, { pid: 999999, host: 'some-other-host', started: new Date(Date.now() - 13 * 3600e3).toISOString() });
  acquireLock(dir)();
});

test('a live lock from this machine (another pid) is respected', () => {
  const dir = tmpdir();
  lockAt(dir, { pid: process.ppid, host: hostname(), started: new Date().toISOString() });
  assert.throws(() => acquireLock(dir), new RegExp(`already running.*${process.ppid}`));
});
