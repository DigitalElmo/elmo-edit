import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  RATE, voicing, quietWindows, createDetector, voicedRanges, shortMessage, talkingLine, surfaceMean, steadyGains, colourSpread,
  sendcmdScript, windowExpr, validatePlan, totalSeconds,
} from '../kit/tools/lib/asmr.mjs';
import { plan, vadRangesFromJson, whisperVad, runStep, check, renderAsmr } from '../kit/tools/asmr.mjs';
import { commands } from '../kit/tools/elmo.mjs';

// seeded noise so the tests never flake
const rng = (seed = 7) => () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32) * 2 - 1;
const noise = (n, amp, r = rng()) => Float32Array.from({ length: n }, () => amp * r());
// "spoken-like": 130 Hz glottal-ish harmonic stack, harmonics weighted by two formant bumps, with a slow syllable envelope
const speech = (n, rate = RATE, f0 = 130, amp = 0.2) => Float32Array.from({ length: n }, (_, i) => {
  const t = i / rate;
  let y = 0;
  for (let h = 1; h * f0 < 3400; h++) {
    const f = h * f0;
    const w = Math.exp(-(((f - 700) / 300) ** 2)) + 0.6 * Math.exp(-(((f - 1800) / 500) ** 2)) + 0.05 / h;
    y += w * Math.sin(2 * Math.PI * f * t);
  }
  return (amp * y) / 3 * (0.6 + 0.4 * Math.sin(2 * Math.PI * 4 * t));
});

test('voicing is high for a 150 Hz harmonic tone and low for noise', () => {
  const n = RATE * 0.04;
  const tone = Float32Array.from({ length: n }, (_, i) => Math.sin((2 * Math.PI * 150 * i) / RATE) + 0.5 * Math.sin((2 * Math.PI * 300 * i) / RATE) + 0.3 * Math.sin((2 * Math.PI * 450 * i) / RATE));
  assert.ok(voicing(tone, RATE) > 0.9, `tone ${voicing(tone, RATE)}`);
  const r = rng(3);
  for (let k = 0; k < 20; k++) assert.ok(voicing(noise(n, 1, r), RATE) < 0.45, 'noise should not look pitched');
});

test('quietWindows respects clearance and minimum length', () => {
  const w = quietWindows([{ start: 5, end: 7 }], [{ start: 12, end: 12.5 }], { clearance: 0.25, minLen: 1, duration: 20 });
  assert.deepEqual(w, [{ start: 0, end: 4.75 }, { start: 7.25, end: 11.75 }, { start: 12.75, end: 20 }]);
  // a 1.4 s gap loses 0.5 s to clearance and no longer clears minLen
  const short = quietWindows([{ start: 2, end: 3 }, { start: 4.4, end: 5 }], [], { clearance: 0.25, minLen: 1, duration: 8 });
  assert.deepEqual(short, [{ start: 0, end: 1.75 }, { start: 5.25, end: 8 }]);
  assert.deepEqual(quietWindows([], [], { duration: 0.8 }), []);
  assert.deepEqual(quietWindows([], [], { duration: 3 }), [{ start: 0, end: 3 }]);
  assert.equal(totalSeconds(w), 4.75 + 4.5 + 7.25);
});

test('the detector finds a 0.5 s spoken-like burst in noise, and ignores taps and thumps', () => {
  const total = RATE * 6, burstAt = RATE * 3;
  const x = noise(total, 0.02);
  const s = speech(RATE * 0.5);
  for (let i = 0; i < s.length; i++) x[burstAt + i] += s[i];
  const d = createDetector();
  for (let k = 0; k < x.length; k += 8000) d.push(x.subarray(k, k + 8000)); // streamed in odd-sized blocks too
  const ranges = voicedRanges(d.finish());
  assert.equal(ranges.length, 1, JSON.stringify(ranges));
  assert.ok(ranges[0].start > 2.9 && ranges[0].start < 3.15 && ranges[0].end > 3.4 && ranges[0].end < 3.65, JSON.stringify(ranges));

  // loud but not pitched: a noise tap and a 90 Hz thump
  const y = noise(total, 0.02);
  for (let i = 0; i < RATE * 0.3; i++) { y[RATE + i] += 0.5 * noise(1, 1)[0]; y[RATE * 4 + i] += 0.6 * Math.sin((2 * Math.PI * 90 * i) / RATE); }
  const d2 = createDetector();
  d2.push(y);
  assert.deepEqual(voicedRanges(d2.finish()), []);
});

test('under 30 s of quiet produces the plain offer (separate) or a plain no (skip)', () => {
  assert.match(shortMessage(19, 'separate'), /^There's only 19 seconds of quiet handling\. I can try removing your voice from the other handling moments to get more — want me to\?$/);
  const skip = shortMessage(19, 'skip');
  assert.match(skip, /isn't enough for a reel/);
  assert.match(skip, /silent pass/);
  assert.equal(shortMessage(30, 'separate'), null);
  assert.equal(shortMessage(61, 'skip'), null);
});

test('talkingLine reads in plain English', () => {
  assert.equal(talkingLine({ start: 37.1, end: 37.6 }), 'You can hear talking at 0:37–0:38 — cut it?');
  assert.equal(talkingLine({ start: 61, end: 64.2 }), 'You can hear talking at 1:01–1:05 — cut it?');
});

test('surfaceMean keeps wood and leaves skin out', () => {
  const W = 4, H = 4, px = new Uint8Array(W * H * 3);
  for (let i = 0; i < W * H; i++) px.set(i < 8 ? [150, 110, 50] : [220, 170, 150], i * 3); // wood, then skin (r-g large, g-b small)
  const m = surfaceMean(px, W, H, [0, 0, 1, 1], 4);
  assert.deepEqual(m.map(Math.round), [150, 110, 50]);
  assert.equal(surfaceMean(px.fill(10), W, H, [0, 0, 1, 1], 4), null);
});

test('steadyGains pulls a drifting colour onto the median and cuts the spread', () => {
  const fps = 25;
  const means = Array.from({ length: 200 }, (_, i) => { const k = 1 + 0.25 * Math.sin(i / 20); return [150 * k, 110 * k, 50 / k]; });
  const gains = steadyGains(means, { fps });
  const after = means.map((m, i) => m.map((v, c) => v * gains[i][c]));
  assert.ok(colourSpread(after) < colourSpread(means) / 3, `${colourSpread(means)} -> ${colourSpread(after)}`);
  assert.throws(() => steadyGains([null, null], { fps }), /couldn't find any wood-coloured surface/);
  // frames with no surface hold the neighbours instead of jumping
  const holes = means.map((m, i) => (i % 7 === 0 ? null : m));
  assert.equal(steadyGains(holes, { fps }).length, 200);
});

test('sendcmdScript puts each frame\'s gains half a frame early', () => {
  const s = sendcmdScript([[1, 1, 1], [1.1, 1, 0.9]], 25);
  assert.match(s, /^0\.02000 colorchannelmixer@st rr 1\.10000, colorchannelmixer@st gg 1\.00000, colorchannelmixer@st bb 0\.90000;\n$/);
});

test('windowExpr moves the crop between keyframes and stays inside the travel', () => {
  const e = windowExpr([{ t: 10, x: 0 }, { t: 12, x: 1 }], 10, 2000);
  const f = (t) => Function('t', `const lt=(a,b)=>a<b?1:0, trunc=Math.trunc, if_=(c,a,b)=>c?a:b; return ${e.replace(/\bif\(/g, 'if_(')}`)(t);
  assert.equal(f(0), 0);
  assert.equal(f(1), 1000);
  assert.equal(f(2), 2000);
  assert.equal(f(5), 2000);
});

const edit = { cams: { a: { file: 'a.mp4', offset: 0 }, b: { file: 'b.wav', offset: 2 } } };
test('validatePlan gives plain errors for a bad plan', () => {
  const dur = { cam: 100, audio: 100 };
  const ok = { cam: 'a', audio: 'b', shots: [{ start: 10, end: 14, window: [{ t: 10, x: 0.2 }] }] };
  assert.equal(validatePlan(ok, { edit, durations: dur }).shots.length, 1);
  assert.throws(() => validatePlan({ ...ok, cam: 'zzz' }, { edit, durations: dur }), /"zzz", which isn't a camera/);
  assert.throws(() => validatePlan({ ...ok, shots: [] }, { edit, durations: dur }), /no shots/);
  assert.throws(() => validatePlan({ ...ok, shots: [{ start: 5, end: 5.1 }] }, { edit, durations: dur }), /shorter than a fifth/);
  assert.throws(() => validatePlan({ ...ok, shots: [{ start: 95, end: 104 }] }, { edit, durations: dur }), /shot 1 .* runs outside the a picture/);
  // camera b starts 2 s late on the shoot clock, so master 1.0 is before its sound begins
  assert.throws(() => validatePlan({ ...ok, shots: [{ start: 1, end: 4 }] }, { edit, durations: dur }), /outside the b sound/);
  assert.throws(() => validatePlan({ ...ok, steady: { box: [0, 0, 2, 1] } }, { edit, durations: dur }), /four numbers/);
  assert.throws(() => validatePlan(null, { edit, durations: dur }), /not a plan/);
});

test('plan: asmr "never" switches it off and does no work', async () => {
  const msgs = [];
  const r = await plan({ edit: '/nowhere/edit.json', cam: 'a', audio: 'b', prefs: { asmr: 'never' }, log: (m) => msgs.push(m) });
  assert.equal(r.skipped, true);
  assert.match(msgs[0], /ASMR reels are switched off in your settings/);
});

test('whisper VAD is optional: no model means null, and its json is read as ranges', async () => {
  assert.equal(await whisperVad('x.wav', { env: { ELMO_VAD_MODEL: '/no/such.bin' }, exists: () => false, workDir: tmpdir() }), null);
  assert.deepEqual(vadRangesFromJson({ transcription: [{ offsets: { from: 1000, to: 2500 }, text: ' hi' }, { offsets: { from: 2600, to: 3000 }, text: ' there' }, { offsets: { from: 9000, to: 9500 }, text: ' ' }] }), [{ start: 1, end: 2.5 }, { start: 2.6, end: 3 }]);
});

test('asmr is registered with the kit', () => { assert.ok(Object.hasOwn(commands, 'asmr')); });

test('errors: missing plan, missing reel, ffmpeg failure all say what to do', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'elmo asmr err '));
  writeFileSync(join(dir, 'edit.json'), JSON.stringify({ cams: { a: { file: 'a.mp4' } } }));
  await assert.rejects(renderAsmr({ edit: join(dir, 'edit.json'), plan: join(dir, 'nope.json') }), /can't find the ASMR plan/);
  await assert.rejects(renderAsmr({ edit: join(dir, 'edit.json') }), /--plan .* is required/);
  writeFileSync(join(dir, 'bad.json'), '{oops');
  await assert.rejects(renderAsmr({ edit: join(dir, 'edit.json'), plan: join(dir, 'bad.json') }), /isn't valid JSON/);
  await assert.rejects(check({ file: join(dir, 'gone.mp4') }), /can't find/);
  await assert.rejects(runStep(['-y', '-i', join(dir, 'missing.mp4'), join(dir, 'o.mp4')], 'testing'), /I couldn't finish the ASMR reel: ffmpeg stopped while testing/);
});
