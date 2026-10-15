import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ELMO = join(dirname(fileURLToPath(import.meta.url)), '..', 'kit', 'tools', 'elmo.mjs');

test('unknown command exits 1 and prints usage', () => {
  const r = spawnSync(process.execPath, [ELMO, 'nope'], { encoding: 'utf8' });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /Usage: node elmo\.mjs/);
});
