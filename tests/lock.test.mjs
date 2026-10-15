import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { acquireLock, withLock } from '../kit/tools/lib/lock.mjs';
import { tmpdir } from './helpers/fixtures.mjs';

test('acquire writes the pid, a second acquire fails fast, release removes it', () => {
  const dir = tmpdir();
  const release = acquireLock(dir);
  const file = join(dir, '.render.lock');
  assert.equal(readFileSync(file, 'utf8').trim(), String(process.pid));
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
  assert.equal(readFileSync(join(dir, '.render.lock'), 'utf8').trim(), String(process.pid));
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
