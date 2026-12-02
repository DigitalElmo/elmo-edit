import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, existsSync, readFileSync, readdirSync } from 'node:fs';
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
  await assert.rejects(clip({ edit: editPath, from: 2, to: 6, name: 'hook', platform: 'darwin', log() {} }), /already a clip called "hook".*--force/);
  await assert.rejects(clip({ edit: editPath, from: 2, to: 6, name: 'x', platform: 'linux', log() {} }), /needs a Mac.*--mode center/);
  assert.ok(!existsSync(join(dir, 'shorts', 'x')));
  await assert.rejects(clip({ edit: editPath, from: 2, to: 6, name: '', log() {} }), /--name/);
  assert.ok(readFileSync(editPath, 'utf8'));
});

// stand-ins for the slow parts of clip(): probing, the sound decode and the reframe
const fakeInfo = { width: 1920, height: 1080, hasVideo: true, hasAudio: true, hdr: 'none', matrix: 'bt709', range: 'tv', pixFmt: 'yuv420p', duration: 100 };
const fakes = (calls) => ({
  probeFn: async () => fakeInfo,
  soundsFn: async (e, cams, dir) => { calls.decoded = cams; calls.soundDir = dir; return Object.fromEntries(cams.map((c) => [c, `/snd/${c}.wav`])); },
  reframeFn: async (file, o) => { (calls.reframes ??= []).push({ file, ...o }); },
  runFn: async (a) => { (calls.runs ??= []).push(a); },
});
const voiceRun = (calls) => calls.runs.find((a) => a.join(' ').includes('pcm_s24le') && a.includes('-filter_complex'));
const seeksOf = (a) => a.flatMap((x, i) => (x === '-i' ? [[Number(a[i - 4 + 1]), Number(a[i - 2 + 1]), a[i + 1]]] : []));

test('clip sound reads each piece from the decoded sound (decoded from the start, shared with the long-form voice)', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'elmo clip seek '));
  const editPath = join(dir, 'edit.json');
  writeFileSync(editPath, JSON.stringify(E));
  writeFileSync(join(dir, 'face.mp4'), 'x');
  writeFileSync(join(dir, 'top.mov'), 'x');
  const calls = {};
  await clip({ edit: editPath, from: 8, to: 13, name: 'seek', mode: 'center', log() {}, ...fakes(calls) });
  assert.deepEqual(calls.decoded, ['face']);
  assert.equal(calls.soundDir, join(dir, '.work', 'sound'));
  const voice = voiceRun(calls);
  assert.doesNotMatch(voice.join(' '), /asplit/);
  // edit 8-10 is face 28-30, edit 10-13 is top's picture with the master's sound, 30-33
  assert.deepEqual(seeksOf(voice), [[28, 2, '/snd/face.wav'], [30, 3, '/snd/face.wav']]);
});

test('clip sound follows each piece: the segment audio, else edit.mic, else the master', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'elmo clip mic '));
  const editPath = join(dir, 'edit.json');
  // edit 0-10 face picture (sound = mic "top"), edit 10-20 top picture with face sound
  writeFileSync(editPath, JSON.stringify({ ...edit([{ start: 20, end: 30, video: 'face' }, { start: 30, end: 40, video: 'top', audio: 'face' }]), mic: 'top' }));
  writeFileSync(join(dir, 'face.mp4'), 'x');
  writeFileSync(join(dir, 'top.mov'), 'x');
  const calls = {};
  await clip({ edit: editPath, from: 8, to: 13, name: 'mic', mode: 'center', log() {}, ...fakes(calls) });
  assert.deepEqual(calls.decoded, ['top', 'face']);
  // top started 10 s later on the master clock: master 28 is its 18 s
  assert.deepEqual(seeksOf(voiceRun(calls)), [[18, 2, '/snd/top.wav'], [30, 3, '/snd/face.wav']]);
});

test('C1: every clip piece goes through the long video camera steps (blurs, LUT, match, grade) before the crop', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'elmo clip privacy '));
  const editPath = join(dir, 'edit.json');
  writeFileSync(join(dir, 'face.mp4'), 'x');
  writeFileSync(join(dir, 'top.mov'), 'x');
  writeFileSync(join(dir, 'top.cube'), 'LUT_3D_SIZE 2\n');
  writeFileSync(editPath, JSON.stringify({
    ...E,
    cams: { face: { file: 'face.mp4', offset: 0, grade: 'eq=contrast=1.1' }, top: { file: 'top.mov', offset: 10, lut: 'top.cube', match: 'colorchannelmixer=rr=1.02', grade: 'eq=saturation=1.2' } },
    // an email on the top camera's screen, from its 21 s to 24 s (master 31-34)
    blurs: [{ cam: 'top', from: 21, to: 24, box: [0.1, 0.2, 0.3, 0.1] }, { cam: 'face', from: 90, to: 95, box: [0, 0, 0.1, 0.1] }],
  }));
  const calls = {};
  await clip({ edit: editPath, from: 8, to: 13, name: 'private', mode: 'center', log() {}, ...fakes(calls) });
  const [face, top] = calls.reframes;
  const fg = face.piece.graph.join(';');
  assert.match(fg, /eq=contrast=1\.1/);
  assert.doesNotMatch(fg, /boxblur/, 'the face blur is at 90 s, nowhere near this piece');
  const tg = top.piece.graph.join(';');
  assert.match(tg, /lut3d=file='[^']*top\.cube'/);
  assert.match(tg, /colorchannelmixer=rr=1\.02,eq=saturation=1\.2/, 'match then grade, like the encoder');
  assert.match(tg, /crop=w=iw\*0\.3:h=ih\*0\.1:x=iw\*0\.1:y=ih\*0\.2,boxblur/);
  // the piece starts at top's 20 s, the blur from its 21 s
  assert.match(tg, /enable='between\(t,1,3\.5\)'/);
  assert.deepEqual(top.piece.inputs[0].slice(-6), ['-ss', '20', '-t', '3.5', '-i', join(dir, 'top.mov')]);
  assert.equal(top.piece.frames, 75);
});

test('I2: a camera with a clock fix is read on its own clock in a clip: picture stretched back, tracker on raw time', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'elmo clip speed '));
  const editPath = join(dir, 'edit.json');
  writeFileSync(join(dir, 'face.mp4'), 'x');
  writeFileSync(join(dir, 'top.mov'), 'x');
  writeFileSync(editPath, JSON.stringify({ ...E, cams: { ...E.cams, top: { file: 'top.mov', offset: 10, speed: 1.001 } } }));
  const calls = {};
  await clip({ edit: editPath, from: 10, to: 14, name: 'speedy', mode: 'center', log() {}, ...fakes(calls) });
  const [top] = calls.reframes;
  // master 30 -> top's fixed clock 20 -> its file's 20.02 s; 4 s read as 4.004 s of file
  assert.deepEqual(top.piece.inputs[0].slice(-6, -2), ['-ss', '20.02', '-t', '4.504']);
  assert.match(top.piece.graph.join(';'), /setpts=\(PTS-STARTPTS\)\/1\.001,fps=25/);
  assert.equal(top.start, 20.02);
  assert.ok(Math.abs(top.end - 24.024) < 1e-9);
  assert.equal(top.timeScale, 1.001);
});

test('M3: clip --force builds beside the old clip and keeps it when the new one fails', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'elmo clip force '));
  const editPath = join(dir, 'edit.json');
  writeFileSync(editPath, JSON.stringify(E));
  writeFileSync(join(dir, 'face.mp4'), 'x');
  writeFileSync(join(dir, 'top.mov'), 'x');
  mkdirSync(join(dir, 'shorts', 'hook'), { recursive: true });
  writeFileSync(join(dir, 'shorts', 'hook', 'source.mkv'), 'old clip');
  const f = fakes({});
  await assert.rejects(clip({ edit: editPath, from: 2, to: 6, name: 'hook', mode: 'center', force: true, log() {}, ...f, reframeFn: async () => { throw new Error('disk full'); } }), /disk full/);
  assert.equal(readFileSync(join(dir, 'shorts', 'hook', 'source.mkv'), 'utf8'), 'old clip');
  assert.deepEqual(readdirSync(join(dir, 'shorts')), ['hook'], 'no half-built folder left behind');
  await assert.rejects(clip({ edit: join(dir, 'nope.json'), from: 2, to: 6, name: 'x', mode: 'center', log() {}, ...f }), /can't find edit\.json at .*nope\.json/);
});
