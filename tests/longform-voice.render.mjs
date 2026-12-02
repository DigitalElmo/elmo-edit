// The long-form voice track on real ffmpeg: cold opens from late in a long recording, and edits with hundreds of cuts.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { encode } from '../kit/tools/longform.mjs';
import { layout, voiceGraph, voiceBatches } from '../kit/tools/lib/longform.mjs';
import { decodedSounds } from '../kit/tools/lib/sounds.mjs';
import { writeFilterScript } from '../kit/tools/lib/ffmpeg.mjs';

const ff = (...a) => execFileSync('ffmpeg', ['-y', '-v', 'error', '-nostdin', ...a]);
const between = (a, b) => `between(t,${a},${b})`;
// mono sound: a quiet tone with loud 20 ms clicks at the given times
// (at = a list of times, or an expression in t that is 1 during a click)
const clicks = (file, secs, at) => ff('-f', 'lavfi', '-i', `aevalsrc='0.02*sin(2*PI*200*t)+0.9*(${Array.isArray(at) ? at.map((t) => between(t, t + 0.02)).join('+') : at})*sin(2*PI*1000*t)':s=48000:d=${secs}`, '-c:a', 'pcm_s16le', file);
const soundOf = (file) => {
  const raw = execFileSync('ffmpeg', ['-v', 'error', '-i', file, '-vn', '-ac', '1', '-ar', '48000', '-f', 'f32le', '-'], { maxBuffer: 1 << 28 });
  return new Float32Array(raw.buffer, raw.byteOffset, raw.length / 4);
};
const onsets = (a) => {
  const peak = a.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
  const out = [];
  for (let i = 0; i < a.length; i++) if (Math.abs(a[i]) > peak * 0.5 && (!out.length || i / 48000 - out.at(-1) > 0.1)) out.push(i / 48000);
  return out;
};

test('I1: a cold open from 30 minutes into a recording plays the right moment, and ffmpeg stays small', { timeout: 600_000, skip: process.platform === 'win32' && 'long-form is Mac-only for now; this check fails on Windows (CI, 2 Dec 2026)' }, async (ctx) => {
  const dir = mkdtempSync(join(tmpdir(), 'elmo cold open '));
  ctx.after(() => rmSync(dir, { recursive: true, force: true })); // ~850 MB of decoded sound per run
  const SECS = 1800;
  clicks(join(dir, 'rec.wav'), SECS, [5, 1795]);
  ff('-f', 'lavfi', '-i', `color=c=gray:size=64x36:rate=5:duration=${SECS}`, '-f', 'lavfi', '-i', `sine=frequency=300:sample_rate=48000:duration=${SECS}`, '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', join(dir, 'cam.mp4'));
  const edit = { title: 'Cold open', fps: 25, width: 320, height: 180, master: 'cam',
    cams: { cam: { file: join(dir, 'cam.mp4'), offset: 0 }, rec: { file: join(dir, 'rec.wav'), offset: 0 } },
    // the line from 29:50 plays first, then the start of the talk
    segments: [{ start: 1790, end: 1800, video: 'cam', audio: 'rec' }, { start: 0, end: 10, video: 'cam', audio: 'rec' }] };
  const editPath = join(dir, 'edit.json');
  writeFileSync(editPath, JSON.stringify(edit));
  const r = await encode({ edit: editPath, log() {} });
  const hits = onsets(soundOf(r.out));
  console.log('clicks at', hits);
  assert.equal(hits.length, 2, `two clicks (${hits})`);
  assert.ok(Math.abs(hits[0] - 5) <= 0.02, `29:55 lands at 0:05 (${hits[0]})`);
  assert.ok(Math.abs(hits[1] - 15) <= 0.02, `0:05 lands at 0:15 (${hits[1]})`);
  // the voice graph for the same cold open followed by the rest of the talk (0:00 to 29:40), run on its own: every
  // run reads its own stretch of the decoded sound, so ffmpeg never holds the talk while it reads up to 29:50 (one
  // decoder split in two held 1.4 GB here before the fix)
  const whole = { ...edit, segments: [edit.segments[0], { start: 0, end: 1780, video: 'cam', audio: 'rec' }] };
  const wavs = await decodedSounds(whole, ['rec'], join(dir, '.work', 'sound'));
  const v = voiceGraph(whole, layout(whole, 25), 25, { wavs });
  assert.doesNotMatch(v.graph.join(';'), /asplit/);
  const script = writeFilterScript(dir, 'voice.txt', v.graph);
  const t = spawnSync('/usr/bin/time', ['-l', 'ffmpeg', '-y', '-v', 'error', '-nostdin', ...v.inputs.flat(), '-/filter_complex', script, '-map', '[voice]', '-f', 'null', '-'], { encoding: 'utf8' });
  assert.equal(t.status, 0, t.stderr);
  const rss = Number(/(\d+)\s+maximum resident set size/.exec(t.stderr)[1]);
  console.log(`voice ffmpeg peak memory ${(rss / 1e6).toFixed(0)} MB`);
  assert.ok(rss < 150e6, `voice ffmpeg used ${(rss / 1e6).toFixed(0)} MB`);
});

test('I1: an edit with more cuts than one ffmpeg should open is built in batches, sample-exact, mutes kept', { timeout: 600_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'elmo many cuts '));
  // a click at x.25 s of every second for 130 s
  clicks(join(dir, 'cam.wav'), 131, 'between(mod(t,1),0.25,0.27)');
  ff('-f', 'lavfi', '-i', 'color=c=gray:size=64x36:rate=25:duration=131', '-i', join(dir, 'cam.wav'), '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'pcm_s16le', '-shortest', join(dir, 'cam.mov'));
  // 64 pieces of 0.6 s (15 frames), every other second, in reverse order (every one a real cut): 38.4 s
  const segments = Array.from({ length: 64 }, (_, k) => ({ start: 2 * (63 - k), end: 2 * (63 - k) + 0.6, video: 'cam' }));
  const edit = { title: 'Many cuts', fps: 25, width: 320, height: 180, master: 'cam', cams: { cam: { file: join(dir, 'cam.mov'), offset: 0 } }, segments, mutes: [{ start: 37.4, end: 38.4 }] };
  assert.ok(voiceBatches(edit, layout(edit, 25), 25).length >= 2, 'more than one batch');
  const editPath = join(dir, 'edit.json');
  writeFileSync(editPath, JSON.stringify(edit));
  const r = await encode({ edit: editPath, log() {} });
  const a = soundOf(r.out);
  assert.ok(Math.abs(a.length / 48000 - 38.4) < 0.03, `${a.length / 48000} s`);
  const hits = onsets(a);
  // every piece starts on a second and holds that second's click 0.25 s in; the last two are muted
  assert.equal(hits.length, 62, `${hits.length} clicks`);
  hits.forEach((h, k) => assert.ok(Math.abs(h - (k * 0.6 + 0.25)) <= 0.01, `click ${k} at ${h}`));
});
