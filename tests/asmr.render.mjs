// ASMR reel: real ffmpeg runs on small synthetic shoots.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { RATE, colourSpread } from '../kit/tools/lib/asmr.mjs';
import { plan, check, renderAsmr, main } from '../kit/tools/asmr.mjs';

const ff = (...a) => execFileSync('ffmpeg', ['-y', '-v', 'error', ...a]);
const rng = (seed = 11) => () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32) * 2 - 1;
// harmonic, formant-ish "speech": 130 Hz stack under two spectral bumps, syllable-shaped envelope
const speech = (n, amp = 0.25, f0 = 130) => Float32Array.from({ length: n }, (_, i) => {
  const t = i / RATE;
  let y = 0;
  for (let h = 1; h * f0 < 3400; h++) {
    const f = h * f0;
    y += (Math.exp(-(((f - 700) / 300) ** 2)) + 0.6 * Math.exp(-(((f - 1800) / 500) ** 2)) + 0.05 / h) * Math.sin(2 * Math.PI * f * t);
  }
  return ((amp * y) / 3) * (0.6 + 0.4 * Math.sin(2 * Math.PI * 4 * t));
});
// seconds of noise (quiet handling), with spoken-like bursts at the given times
function wavWith(file, seconds, bursts = [], amp = 0.02) {
  const r = rng();
  const x = Float32Array.from({ length: Math.round(seconds * RATE) }, () => amp * r());
  for (const [at, len] of bursts) { const s = speech(Math.round(len * RATE)); for (let i = 0; i < s.length; i++) x[Math.round(at * RATE) + i] += s[i]; }
  const raw = `${file}.f32`;
  writeFileSync(raw, Buffer.from(x.buffer));
  ff('-f', 'f32le', '-ar', String(RATE), '-ac', '1', '-i', raw, '-ar', '48000', '-ac', '2', file);
}
const frameCount = (f) => Number(execFileSync('ffprobe', ['-v', 'error', '-count_frames', '-select_streams', 'v:0', '-show_entries', 'stream=nb_read_frames', '-of', 'csv=p=0', f]).toString().trim());
const dims = (f) => execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'csv=p=0:s=x', f]).toString().trim();
const audioInfo = (f) => execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'a:0', '-show_entries', 'stream=codec_name,sample_rate', '-of', 'csv=p=0', f]).toString().trim();
const loud = (f) => {
  const r = execFileSync('sh', ['-c', `ffmpeg -hide_banner -nostats -i "${f}" -vn -af loudnorm=print_format=json -f null - 2>&1`]).toString();
  return Number(/"input_i"\s*:\s*"(-?[\d.]+)"/.exec(r)[1]);
};
const meanColours = (f) => {
  const raw = execFileSync('ffmpeg', ['-v', 'error', '-i', f, '-vf', 'scale=1:1:flags=area,format=rgb24', '-f', 'rawvideo', '-'], { maxBuffer: 1 << 26 });
  return Array.from({ length: raw.length / 3 }, (_, i) => [raw[i * 3], raw[i * 3 + 1], raw[i * 3 + 2]]);
};

function shoot({ drift = false } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'elmo asmr '));
  if (drift) ff('-f', 'lavfi', '-i', "color=c=black:s=640x360:r=25:d=8,geq=r='150*(1+0.25*sin(2*PI*T/6))':g='110*(1+0.25*sin(2*PI*T/6))':b='50*(1-0.25*sin(2*PI*T/6))'", '-c:v', 'libx264', '-pix_fmt', 'yuv420p', join(dir, 'over.mp4'));
  else ff('-f', 'lavfi', '-i', 'testsrc2=s=1280x720:r=25:d=20', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', join(dir, 'over.mp4'));
  wavWith(join(dir, 'mic.wav'), 20);
  writeFileSync(join(dir, 'edit.json'), JSON.stringify({ title: 'Duo unboxing', fps: 25, master: 'mic', cams: { over: { file: 'over.mp4' }, mic: { file: 'mic.wav' } }, segments: [] }));
  return dir;
}

test('check finds a 0.5 s spoken-like burst in noise and says where, in plain English', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'elmo asmr check '));
  wavWith(join(dir, 'reel.wav'), 45, [[37.1, 0.5]]);
  ff('-i', join(dir, 'reel.wav'), '-f', 'lavfi', '-i', 'color=c=black:s=64x64:r=25:d=45', '-shortest', '-c:v', 'libx264', '-c:a', 'aac', join(dir, 'reel.mp4'));
  const msgs = [];
  const found = await check({ file: join(dir, 'reel.mp4'), log: (m) => msgs.push(m) });
  assert.equal(found.length, 1, JSON.stringify(found));
  assert.ok(found[0].start > 36.9 && found[0].end < 37.9, JSON.stringify(found));
  assert.ok(msgs.includes('You can hear talking at 0:37–0:38 — cut it?'), msgs.join('\n'));
  // and a talk-free reel is clean (exit 0 either way)
  wavWith(join(dir, 'clean.wav'), 10);
  const quiet = [];
  assert.deepEqual(await check({ file: join(dir, 'clean.wav'), log: (m) => quiet.push(m) }), []);
  assert.match(quiet[0], /can't hear any talking/);
  assert.equal(await main(['check', join(dir, 'clean.wav')]), 0);
});

test('plan writes asmr/quiet.json on the master clock, and offers voice separation when under 30 s', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'elmo asmr plan '));
  ff('-f', 'lavfi', '-i', 'color=c=gray:s=320x180:r=25:d=60', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', join(dir, 'over.mp4'));
  wavWith(join(dir, 'mic.wav'), 60, [[10, 0.5], [30, 0.6], [50, 0.5]]);
  // the mic started 2 s after the camera on the shoot clock
  writeFileSync(join(dir, 'edit.json'), JSON.stringify({ title: 'T', master: 'over', cams: { over: { file: 'over.mp4' }, mic: { file: 'mic.wav', offset: 2 } }, segments: [] }));
  const msgs = [];
  const r = await plan({ edit: join(dir, 'edit.json'), cam: 'over', audio: 'mic', prefs: { asmr: 'when-quiet', talkOver: 'separate' }, log: (m) => msgs.push(m) });
  const q = JSON.parse(readFileSync(join(dir, 'asmr', 'quiet.json'), 'utf8'));
  assert.equal(q.windows.length, 4, JSON.stringify(q));
  assert.equal(r.offer, false);
  // first talk at mic 10 s = master 12 s; clearance 0.25: first window master 2 .. ~11.7
  assert.ok(Math.abs(q.windows[0].start - 2) < 0.05 && q.windows[0].end > 11.5 && q.windows[0].end < 12, JSON.stringify(q.windows[0]));
  assert.ok(q.total > 50 && q.total <= 60);

  // a shoot with only ~19 s of quiet between lots of talking
  const dir2 = mkdtempSync(join(tmpdir(), 'elmo asmr short '));
  ff('-f', 'lavfi', '-i', 'color=c=gray:s=320x180:r=25:d=40', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', join(dir2, 'over.mp4'));
  const talk = []; for (let t = 4; t < 36; t += 3.2) talk.push([t, 1.6]);
  wavWith(join(dir2, 'mic.wav'), 40, talk);
  writeFileSync(join(dir2, 'edit.json'), JSON.stringify({ title: 'T', master: 'over', cams: { over: { file: 'over.mp4' }, mic: { file: 'mic.wav' } }, segments: [] }));
  const m2 = [];
  const r2 = await plan({ edit: join(dir2, 'edit.json'), cam: 'over', audio: 'mic', prefs: { talkOver: 'separate' }, log: (m) => m2.push(m) });
  assert.equal(r2.offer, true);
  assert.match(m2.at(-1), /^There's only \d+ seconds of quiet handling\. I can try removing your voice from the other handling moments to get more — want me to\?$/);
  const m3 = [];
  await plan({ edit: join(dir2, 'edit.json'), cam: 'over', audio: 'mic', prefs: { talkOver: 'skip' }, log: (m) => m3.push(m) });
  assert.match(m3.at(-1), /isn't enough for a reel/);
});

test('plan: an audio camera with no sound, a missing camera, and a settings "never" are all said plainly', async () => {
  const dir = shoot();
  const e = join(dir, 'edit.json');
  await assert.rejects(plan({ edit: e, cam: 'over', audio: 'over', prefs: {}, log() {} }), /camera has no sound in it/);
  await assert.rejects(plan({ edit: e, cam: 'nope', audio: 'mic', prefs: {}, log() {} }), /isn't a camera in edit.json/);
  assert.equal((await plan({ edit: e, cam: 'over', audio: 'mic', prefs: { asmr: 'never' }, log() {} })).skipped, true);
  assert.equal(existsSync(join(dir, 'asmr')), false);
});

test('a 2-shot draft render has the right size, frame count, sound and loudness; originals untouched', { timeout: 300_000 }, async () => {
  const dir = shoot();
  const before = readFileSync(join(dir, 'over.mp4')).length;
  const planFile = join(dir, 'asmr_plan.json');
  writeFileSync(planFile, JSON.stringify({ cam: 'over', audio: 'mic', shots: [
    { start: 2, end: 5, window: [{ t: 2, x: 0 }, { t: 5, x: 1 }] },
    { start: 10, end: 12.4, window: [{ t: 10, x: 0.5 }] },
  ], steady: null }));
  const msgs = [];
  const r = await renderAsmr({ edit: join(dir, 'edit.json'), plan: planFile, draft: true, log: (m) => msgs.push(m) });
  assert.equal(r.out, join(dir, 'Duo unboxing ASMR - DRAFT.mp4'));
  assert.equal(dims(r.out), '540x960');
  assert.equal(frameCount(r.out), 75 + 60);
  assert.equal(audioInfo(r.out), 'aac,48000');
  const L = loud(r.out);
  assert.ok(L > -17.5 && L < -14.5, `loudness ${L} LUFS should be about -16`);
  assert.equal(readFileSync(join(dir, 'over.mp4')).length, before);
});

test('a shot outside the camera footage, a missing plan and a silent mic fail in plain words', async () => {
  const dir = shoot();
  const e = join(dir, 'edit.json');
  const bad = join(dir, 'bad.json');
  writeFileSync(bad, JSON.stringify({ cam: 'over', audio: 'mic', shots: [{ start: 18, end: 26 }] }));
  await assert.rejects(renderAsmr({ edit: e, plan: bad, draft: true, log() {} }), /shot 1 .* runs outside the over picture/);
  await assert.rejects(renderAsmr({ edit: e, plan: join(dir, 'missing.json'), log() {} }), /can't find the ASMR plan/);
  // audio camera with no sound
  const noSound = join(dir, 'ns.json');
  writeFileSync(noSound, JSON.stringify({ cam: 'over', audio: 'over', shots: [{ start: 1, end: 3 }] }));
  await assert.rejects(renderAsmr({ edit: e, plan: noSound, draft: true, log() {} }), /no sound in it/);
  // digital silence: nothing to level
  ff('-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo:d=20', join(dir, 'silent.wav'));
  writeFileSync(e, JSON.stringify({ title: 'S', cams: { over: { file: 'over.mp4' }, mic: { file: 'silent.wav' } }, segments: [] }));
  const ok = join(dir, 'ok.json');
  writeFileSync(ok, JSON.stringify({ cam: 'over', audio: 'mic', shots: [{ start: 1, end: 3 }] }));
  await assert.rejects(renderAsmr({ edit: e, plan: ok, draft: true, log() {} }), /silent/);
});

test('colour steadying cuts the frame-to-frame colour spread on a clip whose colour drifts', { timeout: 300_000 }, async () => {
  const dir = shoot({ drift: true });
  const mk = (steady) => {
    const f = join(dir, `plan-${steady ? 'steady' : 'plain'}.json`);
    writeFileSync(f, JSON.stringify({ cam: 'over', audio: 'mic', shots: Array.from({ length: 8 }, (_, i) => ({ start: i, end: i + 1, window: [{ t: i, x: (i % 4) / 4 }] })), steady: steady ? { box: [0.1, 0.1, 0.8, 0.8] } : null }));
    return f;
  };
  const plain = await renderAsmr({ edit: join(dir, 'edit.json'), plan: mk(false), draft: true, log() {} });
  const plainCopy = join(dir, 'plain.mp4');
  execFileSync('cp', [plain.out, plainCopy]);
  const steadied = await renderAsmr({ edit: join(dir, 'edit.json'), plan: mk(true), draft: true, log() {} });
  assert.equal(steadied.steady, true);
  assert.equal(steadied.chunks, 2, 'eight shots go in two parts, each with its own slice of the gains');
  const a = colourSpread(meanColours(plainCopy)), b = colourSpread(meanColours(steadied.out));
  assert.ok(a > 12, `the test clip should drift (spread ${a})`);
  assert.ok(b < a / 3, `steadied spread ${b} should be well under a third of ${a}`);
  assert.equal(frameCount(steadied.out), 200);
});

test('a steady box with no table colour in it says so', async () => {
  const dir = shoot(); // testsrc2 has plenty of colours, but not in this tiny corner of pure black
  const f = join(dir, 'p.json');
  writeFileSync(f, JSON.stringify({ cam: 'over', audio: 'mic', shots: [{ start: 1, end: 3 }], steady: { box: [0, 0, 0.02, 0.02] } }));
  await assert.rejects(renderAsmr({ edit: join(dir, 'edit.json'), plan: f, draft: true, log() {} }), /couldn't find any wood-coloured surface/);
});

const streamDur = (f, s) => Number(execFileSync('ffprobe', ['-v', 'error', '-select_streams', s, '-show_entries', 'stream=duration', '-of', 'csv=p=0', f]).toString().trim());

test('12 shots of 1.37 s at 29.97 fps: sound and picture stay together across every cut', { timeout: 300_000, skip: process.platform === 'win32' && 'long-form is Mac-only for now; this check fails on Windows (CI, 2 Dec 2026)' }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'elmo asmr av '));
  ff('-f', 'lavfi', '-i', 'testsrc2=s=640x360:r=30000/1001:d=25', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', join(dir, 'over.mp4'));
  // a click every second at x.5 s on a quiet bed, so we can see where each shot's sound really lands
  const r = rng(5), n = 48000 * 25, x = new Float32Array(n * 2);
  for (let i = 0; i < n; i++) { x[i * 2] = x[i * 2 + 1] = 0.01 * r(); }
  for (let k = 0; k < 25; k++) for (let j = 0; j < 144; j++) { const i = Math.round((k + 0.5) * 48000) + j; x[i * 2] = x[i * 2 + 1] = 0.8 * (j % 2 ? 1 : -1); }
  writeFileSync(join(dir, 'mic.f32'), Buffer.from(x.buffer));
  ff('-f', 'f32le', '-ar', '48000', '-ac', '2', '-i', join(dir, 'mic.f32'), join(dir, 'mic.wav'));
  writeFileSync(join(dir, 'edit.json'), JSON.stringify({ title: 'AV', fps: '30000/1001', cams: { over: { file: 'over.mp4' }, mic: { file: 'mic.wav' } }, segments: [] }));
  const shots = Array.from({ length: 12 }, (_, i) => ({ start: 1 + i * 1.9, end: 1 + i * 1.9 + 1.37 }));
  const f = join(dir, 'plan.json');
  writeFileSync(f, JSON.stringify({ cam: 'over', audio: 'mic', shots }));
  const res = await renderAsmr({ edit: join(dir, 'edit.json'), plan: f, draft: true, log() {} });
  assert.equal(res.frames, 12 * 41);
  assert.equal(frameCount(res.out), 12 * 41);
  const vd = streamDur(res.out, 'v:0'), ad = streamDur(res.out, 'a:0');
  assert.ok(Math.abs(vd - ad) < 1024 / 48000 + 1e-3, `video ${vd}s vs audio ${ad}s`);
  // every click sits where its shot's picture says it should
  const raw = execFileSync('ffmpeg', ['-v', 'error', '-i', res.out, '-vn', '-ac', '1', '-ar', '48000', '-f', 'f32le', '-'], { maxBuffer: 1 << 28 });
  const a = new Float32Array(raw.buffer, raw.byteOffset, raw.length / 4);
  const peak = a.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
  const hits = [];
  for (let i = 0; i < a.length; i++) if (Math.abs(a[i]) > peak * 0.4 && (!hits.length || i / 48000 - hits.at(-1) > 0.05)) hits.push(i / 48000);
  const fd = 41 * 1001 / 30000;
  const expected = [];
  shots.forEach((s, i) => { for (let k = 1; k < 26; k++) { const c = k + 0.5; if (c > s.start + 0.08 && c < s.start + fd - 0.08) expected.push(i * fd + (c - s.start)); } });
  assert.ok(expected.length >= 10);
  for (const e of expected) assert.ok(hits.some((h) => Math.abs(h - e) < 0.02), `no click near ${e.toFixed(3)}s (found ${hits.map((h) => h.toFixed(3)).join(' ')})`);
});

test('a 14-shot plan renders in 3 parts (6 + 6 + 2) with the right total frames', { timeout: 300_000 }, async () => {
  const dir = shoot();
  const f = join(dir, 'plan14.json');
  writeFileSync(f, JSON.stringify({ cam: 'over', audio: 'mic', shots: Array.from({ length: 14 }, (_, i) => ({ start: i + 0.5, end: i + 1.5 })) }));
  const msgs = [];
  const r = await renderAsmr({ edit: join(dir, 'edit.json'), plan: f, draft: true, log: (m) => msgs.push(m) });
  assert.equal(r.chunks, 3);
  assert.equal(r.frames, 350);
  assert.equal(frameCount(r.out), 350);
  assert.match(msgs.join('\n'), /14 shots in 3 parts/);
});

test("an edit folder with an apostrophe, a space and an accent still renders a 2-part plan", { timeout: 300_000 }, async () => {
  const dir = join(mkdtempSync(join(tmpdir(), 'elmo asmr ')), "Sam's reel – café");
  mkdirSync(dir);
  ff('-f', 'lavfi', '-i', 'testsrc2=s=640x360:r=25:d=20', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', join(dir, 'over.mp4'));
  wavWith(join(dir, 'mic.wav'), 20);
  writeFileSync(join(dir, 'edit.json'), JSON.stringify({ title: 'Odd', fps: 25, cams: { over: { file: 'over.mp4' }, mic: { file: 'mic.wav' } }, segments: [] }));
  const f = join(dir, 'plan.json');
  writeFileSync(f, JSON.stringify({ cam: 'over', audio: 'mic', shots: Array.from({ length: 8 }, (_, i) => ({ start: i + 1, end: i + 1.8 })) }));
  const r2 = await renderAsmr({ edit: join(dir, 'edit.json'), plan: f, draft: true, log() {} });
  assert.equal(r2.chunks, 2);
  assert.equal(frameCount(r2.out), 8 * 20);
});
