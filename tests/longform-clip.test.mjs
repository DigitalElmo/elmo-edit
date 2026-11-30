import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, existsSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { layout } from '../kit/tools/lib/longform.mjs';
import { mapRange } from '../kit/tools/lib/shorts.mjs';
import { clip } from '../kit/tools/longform.mjs';

// face master (offset 0), top camera started 10 s later on the master clock.
const edit = (segments) => ({
  master: 'face', fps: 25,
  cams: { face: { file: 'face.mp4', offset: 0 }, top: { file: 'top.mov', offset: 10 } },
  segments,
});
const E = edit([
  { start: 20, end: 30, video: 'face' },        // edit 0-10
  { start: 30, end: 40, video: 'top' },         // edit 10-20
  { start: 40, end: 48, video: 'face', speed: 8 }, // edit 20-21
  { start: 50, end: 54, video: { file: 'b.mp4' }, audio: 'face' }, // edit 21-25 b-roll
  { start: 60, end: 70, video: 'face' },        // edit 25-35
]);
const map = (e, a, b) => mapRange(e, layout(e, 25), a, b, 25);

test('a range inside one segment maps to that camera and source time', () => {
  const r = map(E, 2, 6);
  assert.deepEqual(r.pieces, [{ cam: 'face', srcStart: 22, srcEnd: 26, masterStart: 22, dur: 4 }]);
  assert.deepEqual(r.notes, []);
});

test('edit time maps to the right camera and source time across a cut', () => {
  const r = map(E, 8, 13);
  assert.equal(r.pieces.length, 2);
  assert.deepEqual(r.pieces[0], { cam: 'face', srcStart: 28, srcEnd: 30, masterStart: 28, dur: 2 });
  // top: master 30 is camera time 20 (offset 10)
  assert.deepEqual(r.pieces[1], { cam: 'top', srcStart: 20, srcEnd: 23, masterStart: 30, dur: 3 });
});

test('a range spanning two segments is split at the cut', () => {
  const r = map(E, 5, 15);
  assert.deepEqual(r.pieces.map((p) => [p.cam, p.dur]), [['face', 5], ['top', 5]]);
});

test('speed segments and b-roll are skipped with a plain note', () => {
  const r = map(E, 18, 30);
  assert.deepEqual(r.pieces.map((p) => p.cam), ['top', 'face']);
  assert.equal(r.notes.length, 2);
  assert.match(r.notes[0], /sped up/);
  assert.match(r.notes[1], /b-roll/);
});

test('a range that is only speed or b-roll is a plain error', () => {
  assert.throws(() => map(E, 20.5, 24), /nothing I can cut/i);
});

test('outside the edit, empty or backwards ranges give plain errors', () => {
  assert.throws(() => map(E, 30, 40), /only 35s long/);
  assert.throws(() => map(E, -1, 4), /before the start/);
  assert.throws(() => map(E, 5, 5), /empty/);
  assert.throws(() => map(E, 9, 4), /after the start/);
  assert.throws(() => map(E, 5.001, 5.002), /empty/);
});

test('range ends snap to the frame grid', () => {
  const r = map(E, 2.01, 4.99);
  assert.equal(r.pieces[0].srcStart, 22);
  assert.equal(r.pieces[0].dur, 3);
});

test('clip refuses an existing folder without --force, and tracking off-Mac says use centre', async () => {
  const dir = mkdtempSync(join(tmpdir(), "elmo clip's "));
  const editPath = join(dir, 'edit.json');
  writeFileSync(editPath, JSON.stringify(E));
  mkdirSync(join(dir, 'shorts', 'hook'), { recursive: true });
  await assert.rejects(clip({ edit: editPath, from: 2, to: 6, name: 'hook', log() {} }), /already a clip called "hook".*--force/);
  await assert.rejects(clip({ edit: editPath, from: 2, to: 6, name: 'x', platform: 'linux', log() {} }), /needs a Mac.*--mode center/);
  assert.ok(!existsSync(join(dir, 'shorts', 'x')));
  await assert.rejects(clip({ edit: editPath, from: 2, to: 6, name: '', log() {} }), /--name/);
  assert.ok(readFileSync(editPath, 'utf8'));
});

test('clip sound is decoded from the start and cut by time (no input seeking), matching the long-form voice', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'elmo clip seek '));
  const editPath = join(dir, 'edit.json');
  writeFileSync(editPath, JSON.stringify(E));
  writeFileSync(join(dir, 'face.mp4'), 'x');
  writeFileSync(join(dir, 'top.mov'), 'x');
  const runs = [];
  await clip({ edit: editPath, from: 8, to: 13, name: 'seek', mode: 'center', log() {}, reframeFn: async () => {}, runFn: async (a) => { runs.push(a); } });
  const voice = runs.find((a) => a.join(' ').includes('pcm_s24le') && a.includes('-filter_complex'));
  const firstInput = voice.indexOf('-i');
  assert.ok(!voice.slice(0, firstInput).includes('-ss'), `no -ss before the sound input: ${voice.join(' ')}`);
  const fg = voice[voice.indexOf('-filter_complex') + 1];
  assert.match(fg, /atrim=start=28:end=30/);
  assert.match(fg, /atrim=start=30:end=33/);
});

test('clip sound follows each piece: the segment audio, else edit.mic, else the master', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'elmo clip mic '));
  const editPath = join(dir, 'edit.json');
  // edit 0-10 face picture (sound = mic "top"), edit 10-20 top picture with face sound
  writeFileSync(editPath, JSON.stringify({ ...edit([{ start: 20, end: 30, video: 'face' }, { start: 30, end: 40, video: 'top', audio: 'face' }]), mic: 'top' }));
  writeFileSync(join(dir, 'face.mp4'), 'x');
  writeFileSync(join(dir, 'top.mov'), 'x');
  const runs = [];
  await clip({ edit: editPath, from: 8, to: 13, name: 'mic', mode: 'center', log() {}, reframeFn: async () => {}, runFn: async (a) => { runs.push(a); } });
  const voice = runs.find((a) => a.includes('-filter_complex') && a.join(' ').includes('pcm_s24le'));
  const ins = voice.flatMap((x, i) => (x === '-i' ? [voice[i + 1]] : []));
  assert.deepEqual(ins.map((f) => f.split('/').at(-1)), ['top.mov', 'face.mp4']);
  const fg = voice[voice.indexOf('-filter_complex') + 1];
  // top started 10 s later on the master clock: master 28 is its 18 s
  assert.match(fg, /\[0s0\]atrim=start=18:end=20/);
  assert.match(fg, /\[1s0\]atrim=start=30:end=33/);
});
