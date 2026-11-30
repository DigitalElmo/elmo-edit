import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { driftRatio, driftReport, confidenceVerdict, driftPoints } from '../kit/tools/lib/drift.mjs';
import { voiceGraph, layout, camTime } from '../kit/tools/lib/longform.mjs';
import { init, drift } from '../kit/tools/longform.mjs';
import { bestLag } from '../kit/tools/sync.mjs';

test('driftRatio for 30 ms over 1200 s = 1.000025', () => {
  assert.equal(driftRatio({ at: 0, offset: 1 }, { at: 1200, offset: 1.03 }), 1.000025);
});

test('driftReport: a steady slide is linear, a wobble needs re-anchoring', () => {
  const fps = 25;
  const steady = [0, 120, 240, 360, 480].map((at) => ({ at, offset: 2 + at * 0.00002 }));
  const r = driftReport(steady, fps);
  assert.equal(r.linear, true);
  assert.ok(Math.abs(r.ratio - 1.00002) < 1e-7);
  assert.ok(r.maxFrames < 1);
  const big = driftReport([0, 600, 1200].map((at) => ({ at, offset: at * 0.0001 })), fps);
  assert.equal(big.linear, true);
  assert.ok(big.maxFrames > 1);
  const wobble = driftReport([{ at: 0, offset: 0 }, { at: 100, offset: 0.2 }, { at: 200, offset: 0 }, { at: 300, offset: 0.2 }], fps);
  assert.equal(wobble.linear, false);
});

test('confidenceVerdict thresholds 25/12/3', () => {
  assert.equal(confidenceVerdict(25), 'good');
  assert.equal(confidenceVerdict(12), 'check');
  assert.equal(confidenceVerdict(3), 'stop');
  assert.equal(confidenceVerdict(20), 'check');
  assert.equal(confidenceVerdict(8), 'check');
  assert.equal(confidenceVerdict(7.99), 'stop');
});

test('driftPoints stays bounded at 60 and inside the overlap', () => {
  const p = driftPoints(0, 36000, { every: 60 });
  assert.ok(p.length <= 60 && p.length >= 2);
  assert.ok(p.at(-1) + 30 <= 36000 + 1e-6);
  assert.deepEqual(driftPoints(0, 20), []);
});

test('bestLag range limits where the peak may be', () => {
  const a = Float64Array.from({ length: 800 }, (_, i) => Math.sin(i * i * 0.001));
  const b = new Float64Array(800); b.set(a.subarray(0, 700), 100); // b is a delayed by 100
  assert.equal(bestLag(a, b).lag, -100);
});

test('bestLag range: a weaker in-range peak beats a stronger one outside; empty range gives -Infinity', () => {
  const sig = Float64Array.from({ length: 1000 }, (_, i) => Math.sin(i * i * 0.0013) + Math.cos(i * 0.37 * Math.sin(i * 0.01)));
  const shift = (x, d) => { const o = new Float64Array(1000); o.set(x.subarray(0, 1000 - d), d); return o; };
  const strong = shift(sig, 100);
  const mixed = strong.map((v, i) => v + (i >= 300 ? 0.5 * sig[i - 300] : 0)); // strong copy at lag -100, weak at -300
  assert.equal(bestLag(sig, mixed).lag, -100);
  assert.equal(bestLag(sig, mixed, { min: -400, max: -200 }).lag, -300);
  const none = bestLag(sig, mixed, { min: 5000, max: 6000 });
  assert.equal(none.confidence, -Infinity);
});

test('camTime follows anchors: interpolates between them, holds the ends; speed/offset cams unchanged', () => {
  const e = { cams: { a: { offset: 1 }, b: { offset: 9, anchors: [{ at: 100, offset: 2 }, { at: 200, offset: 2.4 }, { at: 400, offset: 2.4 }] } } };
  assert.equal(camTime(e, 'a', 50), 49);
  assert.equal(camTime(e, 'b', 50), 48);        // before the first anchor: held at 2
  assert.ok(Math.abs(camTime(e, 'b', 150) - 147.8) < 1e-9);
  assert.ok(Math.abs(camTime(e, 'b', 300) - 297.6) < 1e-9);
  assert.ok(Math.abs(camTime(e, 'b', 500) - 497.6) < 1e-9); // after the last: held
});

test('voiceGraph trims an anchored recorder at a different offset per segment', () => {
  const e = {
    fps: 25, master: 'cam', cams: { cam: { file: 'cam.mp4', offset: 0 }, mic: { file: 'mic.wav', offset: 0, anchors: [{ at: 100, offset: 2 }, { at: 200, offset: 2.4 }] } },
    segments: [{ start: 100, end: 102, video: 'cam', audio: 'mic' }, { start: 200, end: 202, video: 'cam', audio: 'mic' }],
  };
  const v = voiceGraph(e, layout(e, 25), 25);
  const trims = v.graph.filter((x) => x.includes('atrim=start='));
  assert.match(trims[0], /atrim=start=98:end=100/);
  assert.match(trims[1], /atrim=start=197\.6:end=199\.6/);
});

test('voiceGraph adds asetrate only for the recorder with speed', () => {
  const e = {
    fps: 25, master: 'cam', cams: { cam: { file: 'cam.mp4', offset: 0 }, mic: { file: 'mic.wav', offset: 1, speed: 1.00002 } },
    segments: [{ start: 5, end: 7, video: 'cam', audio: 'cam' }, { start: 8, end: 10, video: 'cam', audio: 'mic' }],
  };
  const v = voiceGraph(e, layout(e, 25), 25);
  const lines = v.graph.filter((x) => /^\[\d+:a\]/.test(x));
  assert.equal(lines.length, 2);
  assert.ok(!/asetrate/.test(lines[0]));
  assert.match(lines[1], /\[1:a\]aresample=48000,asetrate=48000\*1\.00002,aresample=48000,aformat=/);
});

test('no-audio camera asks for an offset', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'elmo drift '));
  const tone = join(dir, 'main.mp4'); const mute = join(dir, 'mute.mp4');
  execFileSync('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'testsrc=size=160x90:rate=25:duration=2', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=2', '-shortest', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', tone]);
  execFileSync('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'testsrc=size=160x90:rate=25:duration=2', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', mute]);
  const out = join(dir, 'edit.json');
  await assert.rejects(init({ master: `main=${tone}`, cam: [`top=${mute}`], out }), /top.*no sound.*--offset top=<seconds>/s);
  const e = await init({ master: `main=${tone}`, cam: [`top=${mute}`], out, offset: ['top=1.5'], log: () => {} });
  assert.equal(e.cams.top.offset, 1.5);
  await assert.rejects(init({ master: `main=${tone}`, cam: [`top=${mute}`], out, offset: ['tpo=1'] }), /no camera called/);
});

test('drift sub-command: no drift leaves speed unset; linear drift saves speed; messages are plain', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'elmo drift '));
  const main = join(dir, 'main.mp4'); const mic = join(dir, 'mic.wav');
  execFileSync('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'color=c=black:size=160x90:rate=25:duration=400', '-f', 'lavfi', '-i', 'anullsrc=d=400', '-shortest', '-c:v', 'libx264', '-c:a', 'aac', main]);
  execFileSync('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'anullsrc=d=400', mic]);
  const editPath = join(dir, 'edit.json');
  const mk = () => writeFileSync(editPath, JSON.stringify({ fps: 25, master: 'cam', cams: { cam: { file: main, offset: 0 }, mic: { file: mic, offset: 2 } }, segments: [] }));
  const lines = [];
  mk();
  await drift({ edit: editPath, every: 100, log: (l) => lines.push(l), syncFn: async () => ({ offset: 2, confidence: 30 }) });
  assert.deepEqual(lines, ['No drift: every check on the mic was within one frame.']);
  assert.equal(JSON.parse(readFileSync(editPath)).cams.mic.speed, undefined);
  lines.length = 0; mk();
  await drift({ edit: editPath, every: 100, log: (l) => lines.push(l), syncFn: async (_m, _o, { startAt }) => ({ offset: 2 + startAt * 0.0005, confidence: 30 }) });
  assert.match(lines[0], /^The mic drifts \d+ ms over \d+ minutes? - I'll correct it\.$/);
  const saved = JSON.parse(readFileSync(editPath)).cams.mic;
  assert.ok(Math.abs(saved.speed - 1 / 1.0005) < 1e-6);
  lines.length = 0; mk();
  await drift({ edit: editPath, every: 100, log: (l) => lines.push(l), syncFn: async (_m, _o, { startAt }) => ({ offset: 2 + (Math.round(startAt / 100) % 2) * 0.3, confidence: 30 }) });
  assert.match(lines[0], /piece by piece at each cut/);
  const s2 = JSON.parse(readFileSync(editPath)).cams.mic;
  assert.ok(Array.isArray(s2.anchors) && s2.speed === undefined);
});
