import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { drift } from '../kit/tools/longform.mjs';
import { voiceGraph, layout } from '../kit/tools/lib/longform.mjs';
import { sync } from '../kit/tools/sync.mjs';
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
  const v = voiceGraph(edit, layout(edit, 25), 25);
  assert.match(v.graph.join('\n'), /asetrate=48000\*1\.0002/);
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
  await drift({ edit: editPath, every: 10, log: (l) => lines.push(l) });
  const secs = (Date.now() - t0) / 1000;
  console.log(`${secs.toFixed(1)} s`, lines.join(' | '));
  assert.deepEqual(lines, ['No drift: every check on the rec was within one frame.']);
  // decoding from the start for every window took 16.9 s here (60 windows x 2 files) and grows with the square of
  // the length (hours for a 3-hour stream); decoding each file once took 4.8 s on the same Mac
  assert.ok(secs < 12, `drift took ${secs.toFixed(1)} s`);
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
  const v = voiceGraph(edit, layout(edit, 25), 25);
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
