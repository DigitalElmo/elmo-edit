import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ELMO = join(dirname(fileURLToPath(import.meta.url)), '..', 'kit', 'tools', 'elmo.mjs');

test('unknown command exits 1 and prints usage', () => {
  const r = spawnSync(process.execPath, [ELMO, 'nope'], { encoding: 'utf8' });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /Usage: node elmo\.mjs/);
});

test('runs when started through a symlinked folder (reel under /var -> /private/var)', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'elmo-link-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const link = join(dir, 'kit link');
  symlinkSync(join(dirname(ELMO), '..'), link, process.platform === 'win32' ? 'junction' : 'dir');
  const r = spawnSync(process.execPath, [join(link, 'tools', 'elmo.mjs'), 'nope'], { encoding: 'utf8' });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /Usage: node elmo\.mjs/);
});
