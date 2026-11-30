import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { drift, encode } from '../kit/tools/longform.mjs';
import { voiceGraph, layout, soundDecodeArgs } from '../kit/tools/lib/longform.mjs';
import { decodedSounds } from '../kit/tools/lib/sounds.mjs';
import { sync, decodeToFile } from '../kit/tools/sync.mjs';
import { writeFilterScript } from '../kit/tools/lib/ffmpeg.mjs';

const ff = (...a) => execFileSync('ffmpeg', ['-y', '-v', 'error', '-nostdin', ...a]);

test('a tone track resampled 0.02 % slower is measured within 1 ms per minute, and the fix lines the end back up', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'elmo drift render '));
  const SECS = 300;
  const ref = join(dir, 'ref.wav'); const main = join(dir, 'main.mp4'); const mic = join(dir, 'mic.wav');
  // speech-like bursts: noise under a slow on/off envelope
  ff('-f', 'lavfi', '-i', `anoisesrc=d=${SECS + 2}:c=white:r=48000:seed=11`, '-af', "tremolo=f=2.3:d=1,volume=0.5", '-ac', '1', ref);
  ff('-f', 'lavfi', '-i', `color=c=black:size=160x90:rate=25:duration=${SECS}`, '-i', ref, '-t', String(SECS), '-c:v', 'libx264', '-c:a', 'aac', '-b:a', '256k', '-map', '0:v', '-map', '1:a', main);
  // the recorder: same sound, but its clock is 0.02 % slow, so its recording comes out 0.02 % longer
  ff('-i', ref, '-af', 'asetrate=48000*0.9998,aresample=48000', '-ac', '1', mic);
  const editPath = join(dir, 'edit.json');
  writeFileSync(editPath, JSON.stringify({ fps: 25, master: 'cam', cams: { cam: { file: main, offset: 0 }, mic: { file: mic, offset: 0 } }, segments: [{ start: 10, end: 290, video: 'cam', audio: 'mic' }] }));
  const lines = [];
  await drift({ edit: editPath, every: 30, log: (l) => lines.push(l) });
  const saved = JSON.parse(readFileSync(editPath, 'utf8')).cams.mic;
  console.log(lines.join('\n'), saved);
  // 0.02 % of 300 s = 60 ms: that is the drift over the recording, 12 ms per minute
  assert.match(lines[0], /^The mic drifts \d+ ms over \d+ minutes - I'll correct it\.$/);
  assert.ok(Math.abs(saved.speed - 1 / 0.9998) < 0.00002, `speed ${saved.speed}`); // within 1 ms per minute is 1.7e-5
  assert.ok(saved.speed > 1, 'a slow recorder is sped up');
  // apply the fix the way the encoder does, and compare the last 30 s with the master by sound
  const edit = JSON.parse(readFileSync(editPath, 'utf8'));
  edit.segments = [{ start: 0, end: 290, video: 'cam', audio: 'mic' }];
  assert.match(soundDecodeArgs(edit, 'mic', 'x.wav').join(' '), /asetrate=48000\*1\.0002/);
  const v = voiceGraph(edit, layout(edit, 25), 25, { wavs: await decodedSounds(edit, ['mic'], join(dir, 'sound')) });
  const script = writeFilterScript(dir, 'v.txt', v.graph);
  const fixed = join(dir, 'fixed.wav');
  ff(...v.inputs.flat(), '-/filter_complex', script, '-map', '[voice]', '-ac', '1', '-c:a', 'pcm_s16le', fixed);
  const end = await sync(main, fixed, { startAt: 255, maxSeconds: 30, expectOffset: 0 });
  const start = await sync(main, fixed, { startAt: 5, maxSeconds: 30, expectOffset: 0 });
  assert.ok(Math.abs(end.offset - start.offset) <= 0.001 + 1e-9, `after the fix the end is ${end.offset} vs start ${start.offset}`);
  // and without the fix it is visibly out
  const raw = await sync(main, mic, { startAt: 255, maxSeconds: 30, expectOffset: 0 });
  assert.ok(Math.abs(raw.offset) > 0.04, `uncorrected end ${raw.offset}`);
});

test('a 0.73 s gap inserted at 17.5 s is found by sound and saved as a step there', { timeout: 300_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'elmo drift step '));
  const SECS = 120;
  const ref = join(dir, 'ref.wav'); const main = join(dir, 'main.mp4'); const rec = join(dir, 'rec.wav');
  ff('-f', 'lavfi', '-i', `anoisesrc=d=${SECS + 2}:c=white:r=48000:seed=7`, '-af', 'tremolo=f=2.3:d=1,volume=0.5', '-ac', '1', ref);
  ff('-f', 'lavfi', '-i', `color=c=black:size=160x90:rate=30:duration=${SECS}`, '-i', ref, '-t', String(SECS), '-c:v', 'libx264', '-c:a', 'aac', '-b:a', '256k', '-map', '0:v', '-map', '1:a', main);
  // a 0.73 s gap inserted in the recorder at 17.5 s (the other recording dropped that moment): everything after
  // comes 0.73 s later in the recorder
  ff('-i', ref, '-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=mono:d=0.73', '-filter_complex', '[0:a]asplit[x][y];[x]atrim=end=17.5[p];[y]atrim=start=17.5,asetpts=PTS-STARTPTS[q];[p][1:a][q]concat=n=3:v=0:a=1[a]', '-map', '[a]', '-ac', '1', rec);
  const editPath = join(dir, 'edit.json');
  writeFileSync(editPath, JSON.stringify({ fps: 30, master: 'cam', cams: { cam: { file: main, offset: 0 }, rec: { file: rec, offset: 0 } }, segments: [] }));
  const lines = [];
  await drift({ edit: editPath, every: 10, log: (l) => lines.push(l) });
  const saved = JSON.parse(readFileSync(editPath, 'utf8')).cams.rec;
  console.log(lines.join('\n'), saved);
  assert.equal(saved.anchors?.length, 2, JSON.stringify(saved.anchors));
  const mid = (saved.anchors[0].at + saved.anchors[1].at) / 2;
  assert.ok(Math.abs(mid - 17.5) <= 0.5, `step at ${mid}`);
  assert.ok(Math.abs(saved.anchors[0].offset) < 0.01 && Math.abs(saved.anchors[1].offset + 0.73) < 0.01, JSON.stringify(saved.anchors));
  assert.match(lines.join('\n'), /One recording lost about 0\.73 s of sound around 0:1[78]/);
});

test('a 30-minute pair checked every 10 s (60 windows, the most drift takes) finishes quickly: each file is decoded once', { timeout: 300_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'elmo drift long '));
  const SECS = 1800;
  const main = join(dir, 'main.m4a'); const rec = join(dir, 'rec.m4a');
  ff('-f', 'lavfi', '-i', `anoisesrc=d=${SECS}:c=pink:r=16000:seed=3`, '-af', 'tremolo=f=1.7:d=1', '-ac', '1', '-c:a', 'aac', '-b:a', '64k', main);
  ff('-i', main, '-c', 'copy', rec);
  const editPath = join(dir, 'edit.json');
  writeFileSync(editPath, JSON.stringify({ fps: 30, master: 'cam', cams: { cam: { file: main, offset: 0 }, rec: { file: rec, offset: 0 } }, segments: [] }));
  const t0 = Date.now();
  const lines = [];
  const decoded = [];
  await drift({ edit: editPath, every: 10, log: (l) => lines.push(l), decodeFn: (f, out) => { decoded.push(f); return decodeToFile(f, out); } });
  const secs = (Date.now() - t0) / 1000;
  console.log(`${secs.toFixed(1)} s`, lines.join(' | '));
  assert.deepEqual(lines, ['No drift: every check on the rec was within one frame.']);
  // decoding from the start for every window took 16.9 s here (60 windows x 2 files) and grows with the square of
  // the length (hours for a 3-hour stream); decoding each file once took 4.8 s on the same Mac. The decode count is
  // the real check (wall-clock time swings 4x when the whole render suite runs side by side); the time is a loose bound.
  assert.deepEqual(decoded.sort(), [main, rec].sort(), 'each file decoded exactly once');
  assert.ok(secs < 60, `drift took ${secs.toFixed(1)} s`);
});

test('a step in the middle of one long segment: a click lands within 20 ms of its time on both sides of the jump', { timeout: 300_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'elmo step voice '));
  const main = join(dir, 'main.mp4'); const rec = join(dir, 'rec.wav'); const clicks = join(dir, 'clicks.wav');
  // 20 ms clicks at 5 s and 25 s on the master; the recorder has 0.73 s of silence inserted at 15 s (its 25 s click is at 25.73)
  ff('-f', 'lavfi', '-i', 'sine=frequency=1000:sample_rate=48000:duration=30', '-af', "volume='if(between(t,5,5.02)+between(t,25,25.02),1,0)':eval=frame", '-ac', '1', clicks);
  ff('-f', 'lavfi', '-i', 'color=c=black:size=160x90:rate=25:duration=30', '-i', clicks, '-c:v', 'libx264', '-c:a', 'pcm_s16le', '-map', '0:v', '-map', '1:a', '-t', '30', main.replace('.mp4', '.mov'));
  ff('-i', clicks, '-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=mono:d=0.73', '-filter_complex', '[0:a]asplit[x][y];[x]atrim=end=15[p];[y]atrim=start=15,asetpts=PTS-STARTPTS[q];[p][1:a][q]concat=n=3:v=0:a=1[a]', '-map', '[a]', rec);
  const edit = {
    fps: 25, master: 'cam',
    cams: { cam: { file: main.replace('.mp4', '.mov'), offset: 0 }, rec: { file: rec, offset: 0, anchors: [{ at: 14.9, offset: 0 }, { at: 15.1, offset: -0.73 }] } },
    segments: [{ start: 0, end: 30, video: 'cam', audio: 'rec' }],
  };
  const v = voiceGraph(edit, layout(edit, 25), 25, { wavs: await decodedSounds(edit, ['rec'], join(dir, 'sound')) });
  const script = writeFilterScript(dir, 'v.txt', v.graph);
  const out = join(dir, 'voice.raw');
  ff(...v.inputs.flat(), '-/filter_complex', script, '-map', '[voice]', '-ac', '1', '-ar', '48000', '-f', 's16le', out);
  const buf = readFileSync(out);
  const onset = (from) => { for (let i = Math.round(from * 48000); i < buf.length / 2; i++) if (Math.abs(buf.readInt16LE(i * 2)) > 1000) return i / 48000; return null; };
  const a = onset(4); const b = onset(20);
  console.log('clicks at', a, b);
  assert.ok(Math.abs(a - 5) <= 0.02, `first click at ${a}`);
  assert.ok(Math.abs(b - 25) <= 0.02, `second click at ${b} (0.73 s late without the split)`);
});

test('I2: a camera whose clock runs 1 % slow, with the fix saved: its picture and its sound both land on the master clock', { timeout: 300_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'elmo drift picture '));
  // the camera's file has a flash and a click at master 4 s and 52 s, which its slow clock puts at 4.04 s and 52.52 s
  const at = (a, b) => `between(t,${a},${b})`;
  ff('-f', 'lavfi', '-i', 'color=c=black:size=160x90:rate=25:duration=61', '-f', 'lavfi', '-i', `aevalsrc='0.02*sin(2*PI*200*t)+0.9*(${at(4.04, 4.06)}+${at(52.52, 52.54)})*sin(2*PI*1000*t)':s=48000:d=61`,
    '-vf', `drawbox=c=white:t=fill:enable='${at(4.04, 4.2)}+${at(52.52, 52.68)}'`, '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'pcm_s16le', '-shortest', join(dir, 'rec.mov'));
  ff('-f', 'lavfi', '-i', 'color=c=gray:size=160x90:rate=25:duration=61', '-f', 'lavfi', '-i', 'sine=frequency=300:sample_rate=48000:duration=61', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', join(dir, 'cam.mp4'));
  const editPath = join(dir, 'edit.json');
  writeFileSync(editPath, JSON.stringify({ title: 'Drift', fps: 25, width: 320, height: 180, master: 'cam',
    cams: { cam: { file: 'cam.mp4', offset: 0 }, rec: { file: 'rec.mov', offset: 0, speed: 1.01 } },
    segments: [{ start: 0, end: 58, video: 'rec', audio: 'rec' }] }));
  const r = await encode({ edit: editPath, log() {} });
  // picture: first bright frame after 2 s and after 30 s
  const px = execFileSync('ffmpeg', ['-v', 'error', '-i', r.out, '-vf', 'scale=8:8,format=gray', '-f', 'rawvideo', '-'], { maxBuffer: 1 << 26 });
  const bright = (from) => { for (let f = from; f * 64 < px.length; f++) { let m = 0; for (let i = 0; i < 64; i++) m += px[f * 64 + i]; if (m / 64 > 128) return f; } return null; };
  const f1 = bright(50); const f2 = bright(750);
  // sound: first click after 2 s and after 30 s
  const raw = execFileSync('ffmpeg', ['-v', 'error', '-i', r.out, '-vn', '-ac', '1', '-ar', '48000', '-f', 'f32le', '-'], { maxBuffer: 1 << 28 });
  const a = new Float32Array(raw.buffer, raw.byteOffset, raw.length / 4);
  const peak = a.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
  const onset = (from) => { for (let i = Math.round(from * 48000); i < a.length; i++) if (Math.abs(a[i]) > peak * 0.5) return i / 48000; return null; };
  const c1 = onset(2); const c2 = onset(30);
  console.log('flash frames', f1, f2, 'clicks', c1, c2);
  assert.ok(Math.abs(f1 - 100) <= 1, `first flash on frame ${f1} (4 s = frame 100)`);
  assert.ok(Math.abs(f2 - 1300) <= 1, `second flash on frame ${f2} (52 s = frame 1300; 1313 without the fix)`);
  assert.ok(Math.abs(c1 - 4) <= 0.02, `first click at ${c1}`);
  assert.ok(Math.abs(c2 - 52) <= 0.02, `second click at ${c2}`);
  // lips stay with the sound: picture and sound agree within a frame at both ends
  assert.ok(Math.abs(f2 / 25 - c2) <= 0.04 + 1e-9);
});
