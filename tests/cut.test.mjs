import { test } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { planSegments, trimSegment, remapWords, droppedWords, isTight, cutContext } from '../kit/tools/lib/words.mjs';
import { applyWordFixes } from '../kit/tools/transcribe.mjs';
import { tmpdir } from './helpers/fixtures.mjs';
import { cutGraph } from '../kit/tools/cut.mjs';
import { dispatch } from '../kit/tools/elmo.mjs';

const W = (w, start, end) => ({ w, start, end });
const close = (a, b) => assert.ok(Math.abs(a - b) < 1e-4, `${a} != ${b}`);

test('a 0.8 s pause becomes a cut with 0.15 before and 0.25 after speech', () => {
  const words = [W('one', 0.5, 1.0), W('two', 1.8, 2.3)];
  const segs = planSegments(words, 10, { minPause: 0.5, pre: 0.15, post: 0.25 });
  assert.equal(segs.length, 2);
  close(segs[0][0], 0.35); close(segs[0][1], 1.25);
  close(segs[1][0], 1.65); close(segs[1][1], 2.55);
});

test('audio silences drive the plan when given: only those longer than minPause cut', () => {
  const words = [W('x', 0, 1)]; // word times are ignored for gaps
  const segs = planSegments(words, 10, { silences: [[2, 2.3], [3, 4.5]] });
  assert.equal(segs.length, 2);
  close(segs[0][0], 0); close(segs[0][1], 3.25);
  close(segs[1][0], 4.35); close(segs[1][1], 10);
});

test('a leading silence is trimmed to 0.15 before speech', () => {
  const segs = planSegments([], 10, { silences: [[0, 2]] });
  close(segs[0][0], 1.85); close(segs[0][1], 10);
});

test('a 0.4 s pause is kept', () => {
  const segs = planSegments([W('a', 0, 1), W('b', 1.4, 2)], 10);
  assert.equal(segs.length, 1);
});

test('padding is clamped to the clip and overlapping segments merge', () => {
  const segs = planSegments([W('a', 0.05, 1), W('b', 1.6, 2.9)], 3, { minPause: 0.5, pre: 0.4, post: 0.4 });
  assert.deepEqual(segs, [[0, 3]]);
});

test('boundaries snap outward to the source frame grid', () => {
  const segs = planSegments([W('a', 1.0, 2.0), W('b', 3.0, 4.0)], 10, { fps: 30 });
  for (const [a, b] of segs) {
    close(a * 30, Math.round(a * 30)); close(b * 30, Math.round(b * 30));
  }
  assert.ok(segs[0][0] <= 0.85 && segs[0][1] >= 2.25);
});

test('remap shifts words after a 1 s cut by the removed time, padding included', () => {
  const words = [W('one', 0.5, 1.0), W('two', 2.0, 2.5)];
  const segs = planSegments(words, 10); // [0.35,1.25] [1.85,2.75]
  const out = remapWords(words, segs);
  close(out[0].start, 0.15);
  // second segment starts at cut time 0.9; "two" is 0.15 into it
  close(out[1].start, 1.05); close(out[1].end, 1.55);
  assert.deepEqual(out.map((w) => w.w), ['one', 'two']);
});

test('remap snaps words inside a cut to the nearest kept edge and droppedWords lists them', () => {
  const words = [W('keep', 0, 1), W('lost', 1.5, 1.9), W('next', 3, 3.5)];
  const segs = [[0, 1.2], [2.8, 4]];
  const out = remapWords(words, segs);
  assert.equal(out.length, 3);
  close(out[1].start, 1.2); close(out[1].end, 1.2);
  close(out[2].start, 1.4);
  assert.deepEqual(droppedWords(words, segs).map((w) => w.w), ['lost']);
});

test('a cut under 0.15 s is not made', () => {
  const segs = planSegments([], 10, { silences: [[2, 2.6]], pre: 0.3, post: 0.25, minPause: 0.5 });
  assert.equal(segs.length, 1); // the 0.6 s silence would remove only 0.05 s after padding
});

test('cutGraph fades each join 12 ms, joins, highpasses at 75 Hz', () => {
  const g = cutGraph([[0, 1], [2, 3.5]]);
  assert.equal(g.length, 3);
  assert.match(g[0], /atrim=start=0:end=1,asetpts=PTS-STARTPTS,afade=t=in:d=0.012,afade=t=out:st=0.988:d=0.012\[a0\]/);
  assert.equal(g[2], '[a0][a1]concat=n=2:v=0:a=1,aresample=48000,highpass=f=75[c]');
});

test('isTight is true when no gap exceeds the pause threshold', () => {
  assert.equal(isTight([W('a', 0, 1), W('b', 1.5, 2)], 0.5), true);
  assert.equal(isTight([W('a', 0, 1), W('b', 1.6, 2)], 0.5), false);
});

test('cutContext shows up to four words either side', () => {
  const words = ['a', 'b', 'c', 'd', 'e'].map((w, i) => W(w, i, i + 0.5)).concat([W('f', 9, 9.5), W('g', 9.6, 10)]);
  assert.equal(cutContext(words, 4.6, 8.9), 'b c d e | f g');
});

test('word fixes are case-insensitive, whole-word and may span words', () => {
  const words = [W('Hello', 0, 0.3), W('hyper', 0.3, 0.5), W('frames,', 0.5, 0.9), W('classy', 1, 1.3), W('tell', 1.3, 1.6)];
  const out = applyWordFixes(words, { 'hyper frames': 'HyperFrames', Class: 'CLASS', tell: 'Tell' });
  assert.deepEqual(out.map((w) => w.w), ['Hello', 'HyperFrames', 'classy', 'Tell']);
  close(out[1].start, 0.3); close(out[1].end, 0.9);
});

test('cut plan and show work end to end on a words file', async () => {
  const dir = tmpdir();
  const words = join(dir, 'words.json');
  writeFileSync(words, JSON.stringify([W('one', 0.5, 1.0), W('two', 1.0, 1.4), W('three', 2.4, 3.0)]));
  // needs a real clip for fps/duration
  const { makeClip } = await import('./helpers/fixtures.mjs');
  const loud = makeClip(dir, { seconds: 4, width: 160, height: 284, name: 'loud.mp4' });
  const clip = join(dir, 'gap clip.mp4');
  const { spawnSync } = await import('node:child_process');
  const mute = spawnSync('ffmpeg', ['-v', 'error', '-y', '-i', loud, '-af', "volume=0:enable='between(t,1.5,2.4)'", '-c:v', 'copy', clip]);
  assert.equal(mute.status, 0, String(mute.stderr));
  const out = join(dir, 'cutlist.json');
  assert.equal(await dispatch(['cut', 'plan', clip, '--words', words, '--out', out]), 0);
  const { readFileSync } = await import('node:fs');
  const plan = JSON.parse(readFileSync(out, 'utf8'));
  assert.equal(plan.segments.length, 2);
  assert.equal(plan.removed.length, 1);
  assert.equal(plan.removed[0].reason, 'pause');
  assert.equal(plan.removed[0].context, 'one two | three');
  assert.equal(await dispatch(['cut', 'show', out]), 0);
});

test('trimSegment keeps every inner pause and trims only head and tail (words)', () => {
  const words = [W('one', 1.0, 1.4), W('two', 3.0, 3.5)];
  assert.deepEqual(trimSegment(words, 6, { fps: 30 }), [[0.833333, 3.766667]]);
  assert.deepEqual(trimSegment(words, 6), [[0.85, 3.75]]);
  assert.deepEqual(trimSegment([], 6), [[0, 6]], 'no words: keep everything');
});

test('trimSegment uses measured silences touching the clip edges, and only those', () => {
  const sil = [[0, 1.2], [2.5, 4.0], [5.5, 7]];
  assert.deepEqual(trimSegment([W('a', 0.9, 2.4), W('b', 4.1, 5.4)], 7, { silences: sil }), [[1.05, 5.75]]);
  assert.deepEqual(trimSegment([], 7, { silences: [[2.5, 4.0]] }), [[0, 7]], 'no edge silence: nothing trimmed');
  assert.deepEqual(trimSegment([], 7, { silences: [[0, 0.3]] }), [[0.15, 7]]);
});

test('trimSegment on a fully silent clip keeps the whole clip and warns', () => {
  const warns = [];
  assert.deepEqual(trimSegment([], 7, { silences: [[0, 7]], warn: (m) => warns.push(m) }), [[0, 7]]);
  assert.match(warns[0], /no speech/i);
  const w2 = [];
  assert.deepEqual(trimSegment([], 6, { warn: (m) => w2.push(m) }), [[0, 6]]);
  assert.match(w2[0], /no speech/i);
});
