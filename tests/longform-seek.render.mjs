// Input-seek audio bug (found on the real OBS webcam): `-ss` before `-i` reads the sound ~1 s off from a camera file whose
// audio has an edit list. Every place that reads a camera's SOUND must read from the start or seek after `-i` (Task 23).
import test from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { tmpdir } from './helpers/fixtures.mjs';
import { makePrerollMov, lagBetween, readAudio } from './helpers/preroll.mjs';
import { gapAt } from '../kit/tools/lib/join.mjs';
import { reframe } from '../kit/tools/reframe.mjs';

test('the fixture reproduces the bug: input-side and output-side seek disagree by about a second', { skip: process.platform === 'win32' && 'long-form is Mac-only for now; this check fails on Windows (CI, 2 Dec 2026)' }, () => {
  const dir = tmpdir();
  const f = makePrerollMov(dir, { seconds: 30 });
  const lag = lagBetween(readAudio(f, { from: 10, to: 15, mode: 'output' }), readAudio(f, { from: 10, to: 15, mode: 'input' }));
  assert.ok(Math.abs(lag) > 0.5, `lag ${lag}`);
});

test('gapAt finds a silence where it really is on a file with an edit list', async () => {
  const dir = tmpdir();
  // 0.3 s of silence from 9 s on the viewer's timeline. The file's pre-roll hides its first ~1 s, so it sits at 10 s in the stream.
  const f = makePrerollMov(dir, { seconds: 30, audioFilter: "volume=enable='between(t,10.0,10.3)':volume=0" });
  const ms = await gapAt(f, 9.15);
  assert.ok(ms >= 250 && ms <= 330, `gap ${ms} ms`);
});

test('standalone reframe writes the sound the viewer hears, not a second off', async () => {
  const dir = tmpdir();
  const f = makePrerollMov(dir, { seconds: 30, video: true });
  const out = join(dir, 'v.mkv');
  await reframe(f, { start: 20, end: 24, mode: 'center', out });
  const ref = readAudio(f, { from: 20, to: 24, mode: 'output' });
  const got = join(dir, 'got.wav');
  spawnSync('ffmpeg', ['-y', '-v', 'error', '-i', out, '-vn', '-ac', '1', '-ar', '16000', got]);
  assert.ok(Math.abs(lagBetween(ref, got)) < 0.003, `lag ${lagBetween(ref, got)}`);
});

import { writeFileSync } from 'node:fs';
import { renderAsmr } from '../kit/tools/asmr.mjs';
test('the ASMR sound is the sound the viewer hears on a mic file with an edit list', { timeout: 300_000 }, async () => {
  const dir = tmpdir();
  const mic = makePrerollMov(dir, { name: 'mic.mov', seconds: 30 });
  spawnSync('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=640x360:r=25:d=30', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', join(dir, 'over.mp4')]);
  writeFileSync(join(dir, 'edit.json'), JSON.stringify({ title: 'seek', fps: 25, master: 'mic', cams: { over: { file: 'over.mp4' }, mic: { file: mic } }, segments: [] }));
  writeFileSync(join(dir, 'plan.json'), JSON.stringify({ cam: 'over', audio: 'mic', shots: [{ start: 12, end: 16, window: [{ t: 12, x: 0.5 }] }], steady: null }));
  await renderAsmr({ edit: join(dir, 'edit.json'), plan: join(dir, 'plan.json'), draft: true, log() {} });
  const ref = readAudio(mic, { from: 12, to: 16, mode: 'output' });
  const got = join(dir, '.work', 'asmr', 'sound.wav');
  assert.ok(Math.abs(lagBetween(ref, got)) < 0.01, `lag ${lagBetween(ref, got)}`);
});
