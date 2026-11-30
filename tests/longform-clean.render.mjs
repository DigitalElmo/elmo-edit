import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { writeClean, measureSource, clipRuns, isSafetyTrack, micScore } from '../kit/tools/lib/clipping.mjs';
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

// ---- robustness (review fixes) ----
import { streamPcm } from '../kit/tools/lib/clipping.mjs';
const sine = (file, expr, secs, extra = ['-c:a', 'pcm_f32le'], cl = 'stereo') => execFileSync('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i', `anullsrc=r=48000:cl=${cl}:d=${secs}`, '-af', `aeval=${expr}`, ...extra, file]);

test('a 25 s file arrives in three blocks (10 + 10 + a short last one) and clipping in the last block is counted', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'elmo blocks '));
  const f = join(dir, 'long.wav');
  const e = `if(between(t\\,21\\,22)\\,clip(1.5*sin(${T})\\,-1\\,1)\\,0.3*sin(${T}))`;
  sine(f, `${e}|${e}`, 25);
  const sizes = [];
  await streamPcm(f, { rate: 16000, channels: 1, onBlock: (b) => sizes.push(b.length) });
  assert.deepEqual(sizes, [160000, 160000, 80000]);
  const m = await measureSource(f);
  assert.equal(m.seconds, 25);
  assert.ok(Math.abs(m.fraction - 1 / 25) < 0.021, `fraction ${m.fraction}`);
  assert.ok(Number.isFinite(m.floorDb) && Number.isFinite(m.rmsDb));
});

test('an unreadable file gives a plain error instead of hanging', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'elmo bad '));
  const f = join(dir, 'broken.wav');
  writeFileSync(f, 'this is not audio');
  await assert.rejects(measureSource(f), /couldn't read the sound/);
  await assert.rejects(writeClean(f, join(dir, 'o.wav')), /couldn't clean the sound/);
  await assert.rejects(writeClean(f, join(dir, 'o2.wav'), { safety: { gain: 2 } }), /couldn't (read|clean)/);
});

test('a writer that fails rejects with a plain message instead of hanging', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'elmo writer '));
  const f = join(dir, 'a.wav');
  sine(f, `clip(1.5*sin(${T})\\,-1\\,1)|0.75*sin(${T})`, 12);
  await assert.rejects(writeClean(f, join(dir, 'no such folder', 'o.wav'), { safety: { gain: 2 } }), /couldn't clean the sound/);
});

test('silent and mono sources get finite scores and mono is not a safety track', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'elmo odd '));
  const silent = join(dir, 'silent.wav'), mono = join(dir, 'mono.wav');
  execFileSync('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo:d=2', '-c:a', 'pcm_f32le', silent]);
  sine(mono, `0.2*sin(${T})`, 2, ['-ac', '1', '-c:a', 'pcm_f32le'], 'mono');
  const s = await measureSource(silent);
  assert.ok(Number.isFinite(micScore(s)) && s.fraction === 0);
  const m = await measureSource(mono);
  assert.ok(Number.isFinite(micScore(m)));
  assert.equal(isSafetyTrack(m), false);
});

test('clean() skips a camera with no sound and removes a stale clean copy for one that no longer clips', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'elmo stale '));
  execFileSync('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'testsrc=size=64x64:rate=10:duration=1', join(dir, 'mute.mp4')]);
  sine(join(dir, 'ok.wav'), `0.1*sin(${T})|0.1*sin(${T})`, 1);
  mkdirSync(join(dir, 'clean'));
  writeFileSync(join(dir, 'clean', 'ok.wav'), 'old');
  const editPath = join(dir, 'edit.json');
  writeFileSync(editPath, JSON.stringify({ master: 'ok', cams: { ok: { file: 'ok.wav', audio: 'clean/ok.wav' }, mute: { file: 'mute.mp4' } }, segments: [] }));
  const msgs = [];
  await clean({ edit: editPath, prefs: { mic: 'auto' }, log: (m) => msgs.push(m) });
  const edit = JSON.parse(readFileSync(editPath, 'utf8'));
  assert.ok(msgs.some((m) => /mute has no sound/.test(m)));
  assert.equal(edit.mic, 'ok');
  assert.equal(edit.cams.ok.audio, undefined);
  assert.equal(existsSync(join(dir, 'clean', 'ok.wav')), false);
  assert.deepEqual(Object.keys(JSON.parse(readFileSync(join(dir, 'mics.json'), 'utf8'))), ['ok']);
});

import { chainLatency, bestLag, CLEAN_CHAIN, REPAIRED_CHAIN } from '../kit/tools/lib/clipping.mjs';
const left = (f) => { const a = readF32(f); return Float32Array.from({ length: a.length >> 1 }, (_, i) => a[2 * i]); };

test('the cleaned sound lines up with the raw sound to within 1 ms (the chain used to delay it by 25 ms) (Task 23)', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'elmo clean align '));
  const src = join(dir, 'pink.wav');
  execFileSync('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'anoisesrc=d=4:c=pink:r=48000:s=3:a=0.1', '-ac', '2', '-c:a', 'pcm_f32le', src]);
  const lat = await chainLatency(CLEAN_CHAIN);
  assert.ok(lat > 0 && lat < 4800, `the plain chain's latency should be measured, got ${lat}`);
  assert.ok((await chainLatency(REPAIRED_CHAIN)) >= 0);
  const raw = left(src);
  for (const [name, opts] of [['plain', {}], ['repaired', { safety: { gain: 1 } }]]) {
    const out = join(dir, `${name}.wav`);
    await writeClean(src, out, opts);
    const got = left(out);
    const ahead = bestLag(raw, got, 2400), behind = bestLag(got, raw, 2400);
    assert.ok(ahead <= 48 && behind <= 48, `${name}: cleaned is ${ahead} samples late / ${behind} early (limit 48 = 1 ms)`);
    assert.ok(Math.abs(got.length - raw.length) <= 1, `${name}: length ${got.length} vs ${raw.length}`);
  }
});
