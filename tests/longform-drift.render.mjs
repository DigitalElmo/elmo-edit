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
