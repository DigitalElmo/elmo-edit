import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { tmpdir } from './helpers/fixtures.mjs';
import { missingKitPackages, FIX } from '../scripts/check-kit.mjs';

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), '..', 'scripts', 'check-kit.mjs');

test('check-kit names the missing packages and the fix, installs nothing', () => {
  const root = tmpdir();
  mkdirSync(join(root, 'kit', 'node_modules', 'gsap'), { recursive: true });
  assert.deepEqual(missingKitPackages(root), ['@fontsource']);
  mkdirSync(join(root, 'kit', 'node_modules', '@fontsource'));
  assert.deepEqual(missingKitPackages(root), []);
  assert.equal(FIX, 'run: cd kit && npm ci');
});

test('check-kit passes in this repo (the kit is installed for the tests)', () => {
  const r = spawnSync(process.execPath, [SCRIPT], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
});
