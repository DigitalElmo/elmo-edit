import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { execFileSync } from 'node:child_process';
import { driftRatio, driftReport, confidenceVerdict, driftPoints } from '../kit/tools/lib/drift.mjs';
import { layout, camTime, soundDecodeArgs, chunks, chunkGraph, coverageProblems } from '../kit/tools/lib/longform.mjs';
import { toMaster } from '../kit/tools/asmr.mjs';
import { voice, seeks } from './helpers/voice.mjs';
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
  const trims = seeks(voice(e, layout(e, 25), 25));
  assert.deepEqual(trims, [[98, 100, 'mic.wav'], [197.6, 199.6, 'mic.wav']]);
});

test('the sound decode adds asetrate only for the recorder with speed', () => {
  const e = {
    fps: 25, master: 'cam', cams: { cam: { file: 'cam.mp4', offset: 0 }, mic: { file: 'mic.wav', offset: 1, speed: 1.00002 } },
    segments: [{ start: 5, end: 7, video: 'cam', audio: 'cam' }, { start: 8, end: 10, video: 'cam', audio: 'mic' }],
  };
  const af = (cam) => { const a = soundDecodeArgs(e, cam, 'out.wav'); return a[a.indexOf('-af') + 1]; };
  assert.ok(!/asetrate/.test(af('cam')));
  assert.match(af('mic'), /^aresample=48000,asetrate=48000\*1\.00002,aresample=48000,aformat=/);
  // the voice reads the resampled wav on the master clock: 8 s on the master is 7 s on the mic's fixed clock
  assert.deepEqual(seeks(voice(e, layout(e, 25), 25)).map((x) => x.slice(0, 2)), [[5, 7], [7, 9]]);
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

// --- Task 22 (real footage): steps, stray windows, init defaults ---

// A 4-minute pair where one recording dropped 0.73 s of sound around 17.5 s. `fake` answers like sync():
// a window reports the side of the step that covers most of it.
function stepEdit(dur = 240) {
  const dir = mkdtempSync(join(tmpdir(), 'elmo step '));
  const main = join(dir, 'main.mp4'); const rec = join(dir, 'rec.wav');
  execFileSync('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i', `color=c=black:size=160x90:rate=30:duration=${dur}`, '-f', 'lavfi', '-i', `anullsrc=d=${dur}`, '-shortest', '-c:v', 'libx264', '-c:a', 'aac', main]);
  execFileSync('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i', `anullsrc=d=${dur}`, rec]);
  const editPath = join(dir, 'edit.json');
  writeFileSync(editPath, JSON.stringify({ fps: 30, master: 'cam', cams: { cam: { file: main, offset: 0 }, rec: { file: rec, offset: 0 } }, segments: [] }));
  return editPath;
}
const sideOf = (startAt, maxSeconds, at, before, after) => (startAt + maxSeconds / 2 < at ? before : after);

test('drift: a 0.73 s step at 17.5 s with two corrupted windows becomes two anchors 0.2 s apart at the step', async () => {
  const editPath = stepEdit(120);
  const calls = [];
  const syncFn = async (_m, _o, { startAt, maxSeconds, expectOffset }) => {
    calls.push({ startAt, maxSeconds, expectOffset });
    if (maxSeconds === 30 && startAt === 40) return { offset: 0.35, confidence: 30 };   // corrupted, sure of itself
    if (maxSeconds === 30 && startAt === 70) return { offset: -0.1, confidence: 4 };    // corrupted, unsure
    return { offset: sideOf(startAt, maxSeconds, 17.5, 0, -0.73), confidence: 30 };
  };
  const lines = [];
  await drift({ edit: editPath, every: 5, log: (l) => lines.push(l), syncFn });
  const rec = JSON.parse(readFileSync(editPath, 'utf8')).cams.rec;
  assert.equal(rec.speed, undefined);
  assert.equal(rec.anchors.length, 2, JSON.stringify(rec.anchors));
  const [a, b] = rec.anchors;
  assert.ok(Math.abs(b.at - a.at - 0.2) < 1e-6, 'two anchors 0.2 s apart');
  assert.ok(Math.abs((a.at + b.at) / 2 - 17.5) <= 0.5, `step at ${(a.at + b.at) / 2}`);
  assert.ok(Math.abs(a.offset) < 0.01 && Math.abs(b.offset + 0.73) < 0.01, JSON.stringify(rec.anchors));
  // the bisect uses 10 s windows, expects the middle of the two sides, and stays bounded
  const bis = calls.filter((c) => c.maxSeconds === 10);
  assert.ok(bis.length >= 1 && bis.length <= 8, `${bis.length} bisect checks`);
  for (const c of bis) assert.ok(Math.abs(c.expectOffset + 0.365) < 0.01);
  assert.match(lines.join('\n'), /One recording lost about 0\.73 s of sound around 0:1[78]/);
});

test('drift: a step with stray windows, using the numbers from the 30 Nov run (5 s and 30 s spacing), lands at 17-20 s', async () => {
  // These numbers were measured on two OBS recordings (startAt -> [offset, confidence], 30 s windows), but that "step"
  // turned out to be ffmpeg input seeking misreading one file's audio (fixed in sync.mjs: see the pcmArgs test); the
  // recordings themselves line up throughout. They stay here as a realistic shape: a jump plus confident strays.
  const thirty = { 0: [0.001, 9.1], 30: [-0.375, 5.3], 45: [-0.738, 3.9], 60: [-0.735, 19.2], 75: [-0.524, 37.9], 90: [-0.730, 28.2], 135: [-0.743, 74.2], 195: [-0.732, 47.7] };
  const five = { 15: [0.001, 20], 20: [-0.737, 20], 25: [-0.6, 20], 50: [-0.052, 20], 95: [-0.423, 20] };
  for (const every of [5, 30]) {
    const editPath = stepEdit(240);
    const syncFn = async (_m, _o, { startAt, maxSeconds }) => {
      if (maxSeconds === 10) return { offset: sideOf(startAt, 10, 18.3, 0.001, -0.735), confidence: 12 };
      const hit = (every === 5 && five[startAt]) || thirty[startAt];
      if (hit) return { offset: hit[0], confidence: hit[1] };
      return { offset: startAt < 17 ? 0.001 : -0.735, confidence: 20 };
    };
    const lines = [];
    await drift({ edit: editPath, every, log: (l) => lines.push(l), syncFn });
    const rec = JSON.parse(readFileSync(editPath, 'utf8')).cams.rec;
    assert.equal(rec.anchors?.length, 2, `every ${every}: ${JSON.stringify(rec.anchors)} ${lines}`);
    const mid = (rec.anchors[0].at + rec.anchors[1].at) / 2;
    assert.ok(mid >= 17 && mid <= 20, `every ${every}: step at ${mid}`);
    assert.ok(Math.abs(rec.anchors[0].offset - 0.001) < 0.005, JSON.stringify(rec.anchors));
    assert.ok(Math.abs(rec.anchors[1].offset + 0.735) < 0.01, JSON.stringify(rec.anchors));
    assert.match(lines.join('\n'), /One recording lost about 0\.7\d s of sound around 0:(17|18|19|20)/);
  }
});

test('drift: when the sound near the step is too unclear, the step goes in the middle of what is known and says so', async () => {
  const editPath = stepEdit(120);
  const syncFn = async (_m, _o, { startAt, maxSeconds }) => (maxSeconds === 10
    ? { offset: 2.5, confidence: 1.2 }   // matches neither side: the sound there is unclear
    : { offset: sideOf(startAt, 30, 27.5, 0, -0.73), confidence: 30 });
  const lines = [];
  await drift({ edit: editPath, every: 10, log: (l) => lines.push(l), syncFn });
  const rec = JSON.parse(readFileSync(editPath, 'utf8')).cams.rec;
  assert.equal(rec.anchors.length, 2);
  const mid = (rec.anchors[0].at + rec.anchors[1].at) / 2;
  // last window on the old side starts at 10, first on the new side starts at 20 (ends at 50): middle = 30
  assert.ok(Math.abs(mid - 30) < 1e-6, `step at ${mid}`);
  assert.match(lines.join('\n'), /couldn't pin it down/i);
});

test('drift: a steady ramp with one stray window is still a speed fix, not anchors', async () => {
  const editPath = stepEdit(240);
  const syncFn = async (_m, _o, { startAt }) => (startAt === 60 ? { offset: 0.9, confidence: 25 } : { offset: startAt * 0.0005, confidence: 30 });
  const lines = [];
  await drift({ edit: editPath, every: 30, log: (l) => lines.push(l), syncFn });
  const rec = JSON.parse(readFileSync(editPath, 'utf8')).cams.rec;
  assert.equal(rec.anchors, undefined);
  assert.ok(Math.abs(rec.speed - 1 / 1.0005) < 1e-6, String(rec.speed));
  assert.match(lines.join('\n'), /left out 1 check .*at 60s/);
  assert.match(lines.join('\n'), /drifts \d+ ms/);
});

test('drift: a lone stray check at the very start is not taken for a step once the sound disagrees with it', async () => {
  const editPath = stepEdit(240);
  const calls = [];
  const syncFn = async (_m, _o, { startAt, maxSeconds }) => {
    calls.push(maxSeconds);
    if (maxSeconds === 30 && startAt === 0) return { offset: 0.5, confidence: 30 };
    return { offset: -0.73, confidence: 30 };
  };
  const lines = [];
  await drift({ edit: editPath, every: 30, log: (l) => lines.push(l), syncFn });
  const rec = JSON.parse(readFileSync(editPath, 'utf8')).cams.rec;
  assert.equal(rec.anchors, undefined, JSON.stringify(rec.anchors));
  assert.match(lines.join('\n'), /left out the check at 0s/);
  assert.match(lines.join('\n'), /No drift/);
  assert.ok(calls.filter((m) => m === 10).length <= 8);
});

test('bisectStep: a straddling window (low confidence, but right on one side) still steers; one matching neither side stops it', async () => {
  const { bisectStep } = await import('../kit/tools/lib/drift.mjs');
  const near = await bisectStep({ lo: 0, hi: 40, before: 0, after: -0.73, tol: 0.034, measure: async (t) => ({ offset: t < 17.5 ? 0 : -0.73, confidence: Math.abs(t - 17.5) < 3 ? 1.3 : 30 }) });
  assert.equal(near.unclear, false);
  assert.ok(near.exact && Math.abs(near.at - 17.5) <= 0.5, JSON.stringify(near));
  assert.ok(near.checks <= 8);
  const lost = await bisectStep({ lo: 0, hi: 40, before: 0, after: -0.73, tol: 0.034, measure: async () => ({ offset: 3.1, confidence: 1.3 }) });
  assert.deepEqual([lost.unclear, lost.at, lost.checks], [true, 20, 1]);
  const capped = await bisectStep({ lo: 0, hi: 1000, before: 0, after: -0.73, measure: async () => ({ offset: 0, confidence: 30 }) });
  assert.equal(capped.checks, 8);
  assert.equal(capped.exact, false);
});

test('drift decodes each file once for the whole run, however many windows it checks', async () => {
  const editPath = stepEdit(240);
  const decoded = [];
  // stand-in decoder: the same 240 s of noise for both files, 4 kHz mono 16-bit
  const noise = Buffer.alloc(240 * 4000 * 2);
  let seed = 7;
  for (let i = 0; i < noise.length / 2; i++) { seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5; noise.writeInt16LE((seed >> 18) % 12000, i * 2); }
  const decodeFn = async (file, out) => { decoded.push(file); writeFileSync(out, noise); };
  let windows = 0;
  const lines = [];
  await drift({ edit: editPath, every: 10, log: (l) => lines.push(l), decodeFn, syncFn: async (...a) => { windows++; return (await import('../kit/tools/sync.mjs')).sync(...a); } });
  assert.ok(windows >= 20, `${windows} windows`);
  assert.equal(decoded.length, 2, decoded.join('\n'));
  assert.equal(new Set(decoded).size, 2);
  assert.deepEqual(lines, ['No drift: every check on the rec was within one frame.']);
  // working files are cleaned up
  assert.equal(existsSync(join(dirname(editPath), '.work', 'drift-pcm')), false);
});

test('init: frame rate and size come from the master (nearest standard rate), portrait master gets a 1920x1080 frame', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'elmo init '));
  const land = join(dir, 'land.mp4'); const port = join(dir, 'port.mp4');
  execFileSync('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'testsrc=size=1280x720:rate=30000/1001:duration=2', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', land]);
  execFileSync('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'testsrc=size=360x640:rate=60:duration=2', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', port]);
  const a = await init({ master: `cam=${land}`, out: join(dir, 'a.json'), log: () => {} });
  assert.equal(a.fps, '30000/1001');
  assert.deepEqual([a.width, a.height], [1280, 720]);
  const b = await init({ master: `cam=${port}`, out: join(dir, 'b.json'), log: () => {} });
  assert.equal(b.fps, 60);
  assert.deepEqual([b.width, b.height], [1920, 1080]);
  const c = await init({ master: `cam=${land}`, out: join(dir, 'c.json'), fps: 25, log: () => {} });
  assert.equal(c.fps, 25, 'an fps you give wins');
});

test('sync windows read the sound the way the encoder does: decoded from the start, then cut (no input seeking)', async () => {
  const { pcmArgs } = await import('../kit/tools/sync.mjs');
  // Input seeking (-ss before -i) misreads some OBS .mov audio tracks by ~0.74 s from about 18 s in, which looked
  // like dropped sound. The voice track is decoded from the start and cut by time, so sync must do the same.
  const a = pcmArgs('/x/cam.mov', 30, 125);
  assert.ok(a.indexOf('-ss') > a.indexOf('-i'), `-ss must come after -i: ${a.join(' ')}`);
  assert.deepEqual(a.slice(a.indexOf('-ss'), a.indexOf('-ss') + 4), ['-ss', '125', '-t', '30']);
  assert.ok(!pcmArgs('/x/cam.mov', 30, 0).includes('-ss'));
});

// --- Final review I2: the clock fix (cams.<x>.speed) applies to picture, clips, ASMR and the coverage check ---
const landI = { matrix: 'bt709', range: 'tv', width: 1920, height: 1080 };
const fixed = (segs, extra = {}) => ({
  fps: 25, master: 'cam', cams: { cam: { file: 'cam.mp4', offset: 0 }, rec: { file: 'rec.mp4', offset: 2, speed: 1.01 } }, segments: segs, ...extra,
});

test('I2: a camera with a clock fix is read on its own clock and stretched back; blurs stay in its file seconds', () => {
  const e = fixed([{ start: 12, end: 14, video: 'rec', audio: 'rec' }], { blurs: [{ cam: 'rec', from: 10.5, to: 11, box: [0, 0, 0.1, 0.1] }] });
  const laid = layout(e, 25);
  const g = chunkGraph(e, chunks(laid)[0], { width: 1920, height: 1080, fps: 25, infos: { cam: landI, rec: landI } });
  // master 12 -> rec's fixed clock 10 -> its file's 10.1 s; 2 s of edit read as 2.02 s of file
  assert.deepEqual(g.inputs[0].slice(-6, -2), ['-ss', '10.1', '-t', '2.52']);
  const gs = g.graph.join(';');
  assert.match(gs, /setpts=\(PTS-STARTPTS\)\/1\.01,fps=25,/);
  assert.match(gs, /enable='between\(t,0\.4,0\.9\)'/);
  // a time-lapse on that camera reads speed x fix
  const t = fixed([{ start: 12, end: 20, video: 'rec', speed: 4 }]);
  const tg = chunkGraph(t, chunks(layout(t, 25))[0], { width: 1920, height: 1080, fps: 25, infos: { cam: landI, rec: landI } }).graph.join(';');
  assert.match(tg, /trim=duration=8\.08,setpts=\(PTS-STARTPTS\)\/4\.04,fps=25/);
  // the master and cameras without a fix are untouched
  const m = fixed([{ start: 12, end: 14, video: 'cam' }]);
  const mg = chunkGraph(m, chunks(layout(m, 25))[0], { width: 1920, height: 1080, fps: 25, infos: { cam: landI, rec: landI } });
  assert.deepEqual(mg.inputs[0].slice(-6, -2), ['-ss', '12', '-t', '2.5']);
  assert.doesNotMatch(mg.graph.join(';'), /setpts=\(PTS-STARTPTS\)\//);
});

test('I2: the coverage check uses the length on the fixed clock (M5)', () => {
  // a 100 s file sped up by 1.01 covers 99.01 s of the master
  assert.deepEqual(coverageProblems(fixed([{ start: 2, end: 99, video: 'cam', audio: 'rec' }]), layout(fixed([{ start: 2, end: 99, video: 'cam', audio: 'rec' }]), 25), { cam: 200, rec: 100 }), []);
  const late = fixed([{ start: 2, end: 101.5, video: 'cam', audio: 'rec' }]);
  const p = coverageProblems(late, layout(late, 25), { cam: 200, rec: 100 });
  assert.equal(p.length, 1);
  assert.match(p[0], /camera "rec" only covers 0-99\.01s of its file, this needs 0\.00-99\.52s/);
});

test('I2: ASMR maps a recorder file second to the master clock through its clock fix', () => {
  const c = { offset: 2, speed: 1.01 };
  assert.ok(Math.abs(toMaster(c, 10.1) - 12) < 1e-9);
  assert.equal(toMaster({ offset: 2 }, 10), 12);
});

test('I2: the colour match samples a camera with a clock fix at its own file seconds', async () => {
  const { sampleTimes } = await import('../kit/tools/lib/colourmatch.mjs');
  const e = { cams: { a: { offset: 0 }, b: { offset: 0, speed: 2 } } };
  // b's 10 s file covers only 5 s of the master once its clock is fixed (speed 2, exaggerated)
  const t = sampleTimes(e, 'a', 'b', { a: 10, b: 10 });
  assert.ok(t.length && t.every((x) => x <= 4.95 + 1e-9), `sampled ${t}`);
});

test('M3 + M4: init refuses to replace an edit (--force keeps edit.json.bak), and a sound-only master is a plain message', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'elmo init guard '));
  const cam = join(dir, 'cam.mp4'); const rec = join(dir, 'rec.wav');
  execFileSync('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'testsrc=size=320x180:rate=25:duration=2', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', cam]);
  execFileSync('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=2', rec]);
  const out = join(dir, 'edit.json');
  await assert.rejects(init({ master: `mic=${rec}`, out, log: () => {} }), /"mic" .* is a sound recorder with no picture, so it can't be the master camera/);
  await init({ master: `cam=${cam}`, out, title: 'First', log: () => {} });
  const work = JSON.parse(readFileSync(out, 'utf8'));
  work.segments.push({ start: 0, end: 1, video: 'cam' });
  writeFileSync(out, JSON.stringify(work));
  await assert.rejects(init({ master: `cam=${cam}`, out, title: 'Second', log: () => {} }), /already an edit at .*edit\.json.*won't overwrite.*--force/s);
  assert.equal(JSON.parse(readFileSync(out, 'utf8')).segments.length, 2, 'the edit is untouched');
  await init({ master: `cam=${cam}`, out, title: 'Second', force: true, log: () => {} });
  assert.equal(JSON.parse(readFileSync(out, 'utf8')).title, 'Second');
  assert.equal(JSON.parse(readFileSync(`${out}.bak`, 'utf8')).segments.length, 2, 'the old edit is kept as edit.json.bak');
});

test('M3: steps that need edit.json, the cut list or the words say so plainly when they are missing', async () => {
  const { main } = await import('../kit/tools/longform.mjs');
  const dir = mkdtempSync(join(tmpdir(), 'elmo missing '));
  const nope = join(dir, 'edit.json');
  const errs = [];
  const orig = console.error;
  console.error = (m) => errs.push(String(m));
  try {
    for (const [args, re] of [
      [['encode', '--edit', nope], /can't find edit\.json at .*, so I can't run the encode step/],
      [['cards', '--edit', nope], /can't find edit\.json at .*the cards step/],
      [['clip', '--edit', nope, '--from', '1', '--to', '2', '--name', 'x', '--mode', 'center'], /can't find edit\.json at .*the clip step/],
      [['subs', '--edit', nope, '--words', join(dir, 'words.json')], /can't find edit\.json at .*the subtitles step/],
      [['segments', '--edit', nope, '--cutlist', join(dir, 'cutlist.json')], /can't find edit\.json at .*the segments step/],
      [['show', '--edit', nope], /can't find edit\.json at .*the show step/],
    ]) {
      errs.length = 0;
      assert.equal(await main(args), 1, args.join(' '));
      assert.match(errs.join('\n'), re, args[0]);
    }
    writeFileSync(nope, JSON.stringify({ master: 'cam', fps: 25, cams: { cam: { file: 'cam.mp4', offset: 0 } }, segments: [{ start: 0, end: 1, video: 'cam' }] }));
    errs.length = 0;
    assert.equal(await main(['segments', '--edit', nope, '--cutlist', join(dir, 'cutlist.json')]), 1);
    assert.match(errs.join('\n'), /can't find the cut list at .*cutlist\.json\. Run the cut step first/);
    errs.length = 0;
    assert.equal(await main(['subs', '--edit', nope, '--words', join(dir, 'words.json')]), 1);
    assert.match(errs.join('\n'), /can't find the words at .*words\.json\. Run the transcribe step first/);
    writeFileSync(nope, '{"master": ');
    errs.length = 0;
    assert.equal(await main(['show', '--edit', nope]), 1);
    assert.match(errs.join('\n'), /isn't valid JSON/);
  } finally { console.error = orig; }
});
