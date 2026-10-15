// Runs the real doctor (npx hyperframes, ffmpeg) on this machine; render suite only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { REQUIRED } from '../kit/tools/doctor.mjs';

const ELMO = join(dirname(fileURLToPath(import.meta.url)), '..', 'kit', 'tools', 'elmo.mjs');
test('doctor --json prints the required keys (real machine)', { timeout: 120_000 }, () => {
  const r = spawnSync(process.execPath, [ELMO, 'doctor', '--json'], { encoding: 'utf8' });
  const j = JSON.parse(r.stdout);
  for (const k of ['node', 'ffmpeg', 'ffprobe', 'hyperframes', 'browser', 'transcribe', 'hdr', 'telemetry']) {
    assert.ok(j[k] && typeof j[k].ok === 'boolean', k);
  }
  assert.equal(r.status, REQUIRED.every((k) => j[k].ok) ? 0 : 1);
});
