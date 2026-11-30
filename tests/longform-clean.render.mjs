import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { writeClean, measureSource, clipRuns, isSafetyTrack } from '../kit/tools/lib/clipping.mjs';
import { clean } from '../kit/tools/longform.mjs';

const T = '2*PI*220*t';
const make = (file, expr, secs = 3, extra = []) => execFileSync('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i', `anullsrc=r=48000:cl=stereo:d=${secs}`, '-af', `aeval=${expr}`, ...extra, file]);
const readF32 = (file) => {
  const raw = execFileSync('ffmpeg', ['-v', 'error', '-i', file, '-f', 'f32le', '-ac', '2', '-ar', '48000', '-'], { maxBuffer: 1 << 28 });
  const a = new Float32Array(raw.length / 4);
  new Uint8Array(a.buffer).set(raw);
  return a;
};
const peak = (a) => a.reduce((m, x) => Math.max(m, Math.abs(x)), 0);

test('a clipped sine comes out unclipped in float and 6 dB down', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'elmo clean '));
  const src = join(dir, 'sony.wav'), out = join(dir, 'sony clean.wav');
  make(src, `clip(1.2*sin(${T})\\,-1\\,1)|clip(1.2*sin(${T})\\,-1\\,1)`, 3, ['-c:a', 'pcm_f32le']);
  assert.ok(clipRuns(readF32(src).filter((_, i) => i % 2 === 0), { rate: 48000 }).fraction > 0.9);
  await writeClean(src, out);
  const a = readF32(out);
  assert.equal(clipRuns(a.filter((_, i) => i % 2 === 0), { rate: 48000, limit: 0.99 }).runs.length, 0);
  const p = peak(a.subarray(1 * 48000, 2 * 48000));
  assert.ok(p > 0.5 && p < 0.9, `peak ${p} should be about 0.6 (1.2 declipped, minus 6 dB)`);
});

test('a safety track repairs the clipped channel from the quieter one', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'elmo safety '));
  const src = join(dir, 'a.wav'), out = join(dir, 'a clean.wav');
  make(src, `clip(1.5*sin(${T})\\,-1\\,1)|0.75*sin(${T})`, 3, ['-c:a', 'pcm_f32le']);
  const m = await measureSource(src);
  assert.ok(m.fraction > 0.9);
  assert.equal(isSafetyTrack(m), true, JSON.stringify(m));
  await writeClean(src, out, { safety: { gain: m.gain } });
  const p = peak(readF32(out).subarray(1 * 48000, 2 * 48000));
  assert.ok(p > 0.65 && p < 0.85, `peak ${p} should be about 0.75 (1.5 restored, minus 6 dB)`);
});

test('clean() cleans only the camera that clips, picks the cleanest mic, and writes mics.json', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'elmo clean all '));
  make(join(dir, 'sony.wav'), `clip(1.2*sin(${T})\\,-1\\,1)|clip(1.2*sin(${T})\\,-1\\,1)`, 3, ['-c:a', 'pcm_f32le']);
  make(join(dir, 'iphone.wav'), `0.03*sin(${T})|0.03*sin(${T})`, 3, ['-c:a', 'pcm_f32le']);
  const editPath = join(dir, 'edit.json');
  writeFileSync(editPath, JSON.stringify({ master: 'sony', cams: { sony: { file: 'sony.wav' }, iphone: { file: 'iphone.wav' } }, segments: [] }));
  const msgs = [];
  const r = await clean({ edit: editPath, prefs: { mic: 'auto' }, log: (m) => msgs.push(m) });
  const edit = JSON.parse(readFileSync(editPath, 'utf8'));
  assert.equal(edit.cams.sony.audio, 'clean/sony.wav');
  assert.ok(existsSync(join(dir, 'clean', 'sony.wav')));
  assert.equal(edit.cams.iphone.audio, undefined);
  assert.equal(edit.mic, 'iphone');
  assert.match(msgs.at(-1), /iphone's mic sounds cleanest/);
  const mics = JSON.parse(readFileSync(join(dir, 'mics.json'), 'utf8'));
  assert.ok(mics.sony.fraction > 0.9 && mics.iphone.fraction === 0);
  assert.ok(mics.iphone.score < mics.sony.score);
  // a second run measures the original again and keeps the same result
  await clean({ edit: editPath, prefs: { mic: 'sony' }, log: () => {} });
  const again = JSON.parse(readFileSync(editPath, 'utf8'));
  assert.equal(again.cams.sony.audio, 'clean/sony.wav');
  assert.equal(again.mic, 'sony');
  assert.ok(r.mics.sony);
});
