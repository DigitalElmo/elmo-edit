import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { layout, chunks, chunkGraph, voiceCams, voiceBatches, editWords, coverageProblems } from '../kit/tools/lib/longform.mjs';
import { voice, seeks } from './helpers/voice.mjs';
import { punchIns } from '../kit/tools/lib/movement.mjs';
import { movement, segmentsFromCutlist } from '../kit/tools/longform.mjs';

const land = { matrix: 'bt709', range: 'tv', width: 3840, height: 2160 };
const port = { matrix: 'bt709', range: 'tv', width: 2160, height: 3840 };
const edit = (segs, extra = {}) => ({
  master: 'face', fps: 25,
  cams: { face: { file: 'face.mp4', offset: 0 }, top: { file: 'top.mov', offset: 0 }, phone: { file: 'phone.mov', offset: 0 } },
  segments: segs, ...extra,
});
const graphFor = (e, infos = { face: land, top: land, phone: port }, opts = {}) =>
  chunkGraph(e, chunks(layout(e, 25))[0], { width: 1920, height: 1080, fps: 25, infos, ...opts });

test('speed 8 segment lasts 1/8 in the edit and its frames are counted correctly', () => {
  const e = edit([{ start: 0, end: 8, video: 'face', speed: 8 }, { start: 8, end: 10, video: 'face' }]);
  const laid = layout(e, 25);
  assert.equal(laid[0].frames, 25);
  assert.equal(laid[0].editEnd, 1);
  assert.equal(laid[1].editStart, 1);
  assert.equal(laid[1].frames, 50);
  // a speed that does not divide evenly snaps to the frame grid: 7 s / 4 = 1.75 s = 43.75 -> 44 frames
  assert.equal(layout(edit([{ start: 0, end: 7, video: 'face', speed: 4 }]), 25)[0].frames, 44);
  const { inputs, graph } = graphFor(e);
  const g = graph.join(';');
  assert.match(g, /trim=duration=8,setpts=\(PTS-STARTPTS\)\/8,fps=25/);
  assert.match(g, /trim=end_frame=25,setpts=PTS-STARTPTS/);
  assert.deepEqual(inputs[0].slice(-4), ['-t', '8.5', '-i', 'face.mp4']);
});

test('speed rejects 0, negative and non-numbers in plain words', () => {
  for (const bad of [0, -2, 'fast', NaN, null]) {
    assert.throws(() => layout(edit([{ start: 0, end: 4, video: 'face', speed: bad }]), 25), /speed must be a number above 0/, String(bad));
  }
  assert.doesNotThrow(() => layout(edit([{ start: 0, end: 4, video: 'face', speed: 0.5 }]), 25));
});

test('a speed segment is silent in the voice track and gets no captions', () => {
  const e = edit([{ start: 0, end: 4, video: 'face' }, { start: 4, end: 12, video: 'face', speed: 8 }, { start: 12, end: 14, video: 'face' }]);
  const laid = layout(e, 25);
  const { graph } = voice(e, laid, 25);
  const g = graph.join(';');
  assert.match(g, /anullsrc=r=48000:cl=stereo,atrim=end=1,asetpts=PTS-STARTPTS\[a1\]/);
  assert.match(g, /concat=n=3:v=0:a=1/);
  const words = [{ w: 'a', start: 1, end: 1.5 }, { w: 'b', start: 6, end: 6.5 }, { w: 'c', start: 13, end: 13.5 }];
  assert.deepEqual(editWords(words, laid, e).map((w) => w.w), ['a', 'c']);
});

test('two speed segments in a row are one silent run of the right length', () => {
  const e = edit([{ start: 0, end: 8, video: 'face', speed: 8 }, { start: 8, end: 16, video: 'face', speed: 4 }]);
  const { graph } = voice(e, layout(e, 25), 25);
  assert.match(graph.join(';'), /anullsrc=r=48000:cl=stereo,atrim=end=3,/);
});

test('speed works with a layout: both pictures sped up, one frame count', () => {
  const e = edit([{ start: 0, end: 8, video: 'face', speed: 4, layout: { type: 'pip', cam: 'top' } }]);
  const { graph, inputs } = graphFor(e);
  assert.equal(graph.join(';').match(/setpts=\(PTS-STARTPTS\)\/4/g).length, 2);
  assert.equal(inputs.length, 2);
  assert.equal(layout(e, 25)[0].frames, 50);
});

test('skips are validated and kept', () => {
  const e = edit([{ start: 0, end: 4, video: 'face' }], { skips: [{ at: 2, label: '3 hours later' }] });
  assert.deepEqual(layout(e, 25).length, 1);
  assert.deepEqual(e.skips, [{ at: 2, label: '3 hours later' }]);
  assert.throws(() => layout(edit([{ start: 0, end: 4, video: 'face' }], { skips: [{ at: 9, label: 'late' }] }), 25), /time skip 1 is at 9s, but the video is only 4s long/);
  assert.throws(() => layout(edit([{ start: 0, end: 4, video: 'face' }], { skips: [{ at: -1, label: 'x' }] }), 25), /time skip 1/);
  assert.throws(() => layout(edit([{ start: 0, end: 4, video: 'face' }], { skips: [{ label: 'x' }] }), 25), /time skip 1 needs an "at"/);
  assert.throws(() => layout(edit([{ start: 0, end: 4, video: 'face' }], { skips: [{ at: 1, label: 5 }] }), 25), /label must be text/);
  assert.throws(() => layout(edit([{ start: 0, end: 4, video: 'face' }], { skips: {} }), 25), /skips must be a list/);
});

test('fit validation: unknown mode, side without fitWith, unknown fitWith', () => {
  const seg = (x) => edit([{ start: 0, end: 4, video: 'phone', ...x }]);
  assert.throws(() => layout(seg({ fit: 'stretch' }), 25), /fit must be blur, side, track or brand/);
  assert.throws(() => layout(seg({ fit: 'side' }), 25), /fit "side" needs fitWith/);
  assert.throws(() => layout(seg({ fit: 'side', fitWith: 'nope' }), 25), /fitWith camera "nope"/);
  assert.throws(() => layout(seg({ fit: 'side', fitWith: 'face', layout: { type: 'pip', cam: 'top' } }), 25), /fit "side" can't be combined with a layout/);
  assert.doesNotThrow(() => layout(seg({ fit: 'blur' }), 25));
});

test('fit blur builds a cover + gblur background behind the fitted shot', () => {
  const { graph, warnings } = graphFor(edit([{ start: 0, end: 4, video: 'phone', fit: 'blur' }]));
  const g = graph.join(';');
  assert.match(g, /split/);
  assert.match(g, /scale=1920:1080:force_original_aspect_ratio=increase:flags=lanczos,crop=1920:1080,gblur=sigma=40/);
  assert.match(g, /scale=-2:1080:flags=lanczos/);
  assert.match(g, /overlay=\(W-w\)\/2:\(H-h\)\/2/);
  assert.deepEqual(warnings, []);
});

test('fit brand uses the brand background colour', () => {
  const e = edit([{ start: 0, end: 4, video: 'phone', fit: 'brand' }]);
  const g = graphFor(e, undefined, { brandColour: '#112233' }).graph.join(';');
  assert.match(g, /color=c=0x112233:s=1920x1080:r=25/);
  assert.doesNotMatch(g, /gblur/);
  // no brand colour given: the kit's own dark navy
  assert.match(graphFor(e).graph.join(';'), /color=c=0x0E1A3A:s=1920x1080/);
});

test('fit side puts the upright shot at full height next to the other camera', () => {
  const e = edit([{ start: 0, end: 4, video: 'phone', fit: 'side', fitWith: 'face' }]);
  const { graph, inputs } = graphFor(e);
  const g = graph.join(';');
  assert.equal(inputs.length, 2);
  // 1080 * 2160/3840 = 607.5 -> 608 wide, gap 8, the other camera takes the rest (1920-608-8 = 1304)
  assert.match(g, /scale=608:1080:force_original_aspect_ratio=increase/);
  assert.match(g, /scale=1304:1080:force_original_aspect_ratio=increase/);
  assert.match(g, /overlay=616:0/);
});

test('fit track crops a landscape window that follows the subject', () => {
  const trackPoints = [{ t: 0, x: 0.5, y: 0.2 }, { t: 2, x: 0.5, y: 0.5 }, { t: 4, x: 0.5, y: 0.8 }];
  const { graph, warnings } = graphFor(edit([{ start: 0, end: 4, video: 'phone', fit: 'track', trackPoints }]));
  const g = graph.join(';');
  // 2160 wide -> window 2160 x 1215 (even), moving down the frame
  assert.match(g, /crop=2160:1216:0:'trunc\(\(if\(lt\(t,/);
  assert.match(g, /scale=1920:1080:flags=lanczos/);
  assert.deepEqual(warnings, []);
});

test('fit track without tracker points warns and centres', () => {
  const { graph, warnings } = graphFor(edit([{ start: 0, end: 4, video: 'phone', fit: 'track' }]));
  assert.match(graph.join(';'), /crop=2160:1216:0:'1312'/);
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /segment 1: no tracking points for fit "track", so I centred the picture/);
});

test('fit on a landscape clip is ignored with a warning', () => {
  const { graph, warnings } = graphFor(edit([{ start: 0, end: 4, video: 'face', fit: 'blur' }]));
  assert.doesNotMatch(graph.join(';'), /gblur/);
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /segment 1: "face" is already wide, so fit "blur" was left out/);
});

const sentenceWords = () => {
  // a sentence every 4 s for 100 s: three words each, "." on the third
  const w = [];
  for (let s = 0; s < 25; s++) for (let k = 0; k < 3; k++) w.push({ w: k === 2 ? 'end.' : 'word', start: s * 4 + k * 0.6, end: s * 4 + k * 0.6 + 0.4 });
  return w;
};
const segs100 = () => Array.from({ length: 10 }, (_, i) => ({ start: i * 10, end: (i + 1) * 10, video: 'face' }));

test('punchIns subtle every ~20 s, lively every ~8 s, none empty', () => {
  const words = sentenceWords();
  const subtle = punchIns(words, segs100(), 'subtle');
  assert.deepEqual(subtle.map((z) => z.segment), [0, 2, 4, 6, 8]);
  for (const z of subtle) assert.deepEqual([z.from, z.to, z.cx, z.cy], [1, 1.06, 0.5, 0.5]);
  const lively = punchIns(words, segs100(), 'lively');
  assert.ok(lively.length >= 4 && lively.length <= 7, String(lively.length));
  for (const z of lively) assert.deepEqual([z.from, z.to], [1.15, 1.15]);
  assert.ok(lively.every((z, i) => i === 0 || z.segment > lively[i - 1].segment));
  assert.deepEqual(punchIns(words, segs100(), 'none'), []);
  assert.throws(() => punchIns(words, segs100(), 'wild'), /movement must be subtle, lively or none/);
});

test('punchIns lively alternates with wide: neighbouring picks are not both punched', () => {
  const lively = punchIns(sentenceWords(), segs100(), 'lively').map((z) => z.segment);
  // 12 windows of 8 s over 10 segments of 10 s: every other pick punched
  assert.ok(lively.length < 8);
  for (let i = 1; i < lively.length; i++) assert.ok(lively[i] - lively[i - 1] > 1, `neighbours ${lively}`);
});

test('lively never punches neighbours even when several picks fall in one segment', () => {
  // 3 long-ish segments with many picks each
  const segs = [{ start: 0, end: 30, video: 'face' }, { start: 30, end: 60, video: 'face' }, { start: 60, end: 90, video: 'face' }, { start: 90, end: 100, video: 'face' }];
  const out = punchIns(sentenceWords(), segs, 'lively').map((z) => z.segment);
  assert.deepEqual(out, [0, 2]);
});

test('punchIns never zooms a time-lapse, but speed 1 counts as normal', () => {
  const segs = segs100();
  segs[0].speed = 4;
  segs[2].speed = 1;
  const out = punchIns(sentenceWords(), segs, 'subtle').map((z) => z.segment);
  assert.deepEqual(out, [2, 4, 6, 8]);
});

test('speed 1 keeps the sound and the captions; slow motion is silent with a plain warning', () => {
  const e = edit([{ start: 0, end: 4, video: 'face', speed: 1 }, { start: 4, end: 8, video: 'face', speed: 0.5 }]);
  const laid = layout(e, 25);
  assert.equal(laid[0].speed, undefined);
  assert.equal(laid[0].frames, 100);
  assert.equal(laid[1].frames, 200);
  const g = voice(e, laid, 25).text;
  assert.match(g, /seek=start=0:end=4/);
  assert.match(g, /anullsrc=r=48000:cl=stereo,atrim=end=8/);
  assert.deepEqual(editWords([{ w: 'a', start: 1, end: 1.5 }], laid, e).map((w) => w.w), ['a']);
  assert.match(graphFor(e).warnings[0], /segment 2: slow motion plays without sound/);
});

test('a fitWith camera is checked against its own footage', () => {
  const e = edit([{ start: 0, end: 4, video: 'phone', fit: 'side', fitWith: 'top' }]);
  const problems = coverageProblems(e, layout(e, 25), { face: 100, top: 2, phone: 100 });
  assert.equal(problems.length, 1);
  assert.match(problems[0], /segment 1: camera "top" only covers 0-2.00s of its file, this needs 0.00-4.00s/);
});

test('the saved upright-footage setting is used when a segment has no fit of its own', () => {
  const e = edit([{ start: 0, end: 4, video: 'phone' }, { start: 4, end: 8, video: 'face' }, { start: 8, end: 12, video: 'phone', fit: 'brand' }]);
  const blur = graphFor(e, undefined, { defaultFit: 'blur' });
  assert.equal(blur.graph.join(';').match(/gblur/g).length, 1); // phone without fit; landscape + explicit brand untouched
  assert.deepEqual(blur.warnings, []);
  const brand = graphFor(e, undefined, { defaultFit: 'brand' }).graph.join(';');
  assert.doesNotMatch(brand, /gblur/);
  // 'side' needs a partner: falls back to blur, with one plain note
  const side = graphFor(e, undefined, { defaultFit: 'side' });
  assert.match(side.graph.join(';'), /gblur/);
  assert.equal(side.warnings.length, 1);
  assert.match(side.warnings[0], /saved setting for upright footage is "side by side"/);
  // no setting, no change
  assert.doesNotMatch(graphFor(e).graph.join(';'), /gblur/);
});

test('existing zooms are kept, and layouts are never zoomed', () => {
  const segs = segs100();
  segs[0].zoom = { from: 1, to: 1.1 };
  segs[2].layout = { type: 'pip', cam: 'top' };
  const out = punchIns(sentenceWords(), segs, 'subtle');
  assert.deepEqual(out.map((z) => z.segment), [4, 6, 8]);
});

test('punchIns starts only on sentence starts that sit inside a kept segment', () => {
  const words = sentenceWords();
  // drop 10-30 s: the 20 s mark falls in a gap, so its push-in starts at the next kept sentence (30 s)
  const segs = [{ start: 0, end: 10, video: 'face' }, { start: 30, end: 50, video: 'face' }];
  assert.deepEqual(punchIns(words, segs, 'subtle').map((z) => z.segment), [0, 1]);
});

test('movement command attaches zooms to a saved edit and leaves zoomed segments alone', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'elmo move '));
  const segs = segs100();
  segs[0].zoom = { from: 1, to: 1.1 };
  writeFileSync(join(dir, 'edit.json'), JSON.stringify(edit(segs)));
  writeFileSync(join(dir, 'words.json'), JSON.stringify(sentenceWords()));
  const lines = [];
  await movement({ edit: join(dir, 'edit.json'), level: undefined, prefs: { movement: 'subtle' }, log: (m) => lines.push(m) });
  const saved = JSON.parse(readFileSync(join(dir, 'edit.json'), 'utf8'));
  assert.deepEqual(saved.segments[0].zoom, { from: 1, to: 1.1 });
  assert.deepEqual(saved.segments.map((s, i) => (s.zoom && i > 0 ? i : -1)).filter((i) => i >= 0), [2, 4, 6, 8]);
  assert.match(lines.join('\n'), /4 slow push-ins/);
  await movement({ edit: join(dir, 'edit.json'), level: 'none', prefs: { movement: 'subtle' }, log: (m) => lines.push(m) });
  assert.match(lines.at(-1), /movement setting is none/);
  await assert.rejects(movement({ edit: join(dir, 'edit.json'), level: 'wild', prefs: {}, log() {} }), /subtle, lively or none/);
  await assert.rejects(movement({ edit: join(dir, 'nope.json'), prefs: { movement: 'subtle' }, log() {} }), /./);
});

// --- Task 22: segments in any order (cold opens, story reordering) ---
import { joinsFromLaid } from '../kit/tools/lib/qa.mjs';
import { mapRange } from '../kit/tools/lib/shorts.mjs';

const coldOpen = (extra = {}) => edit([
  { start: 50, end: 54, video: 'face' },   // edit 0-4: the cold open, taken from later in the recording
  { start: 0, end: 10, video: 'face' },    // edit 4-14: the story from the start
  { start: 10, end: 12, video: 'top' },    // edit 14-16: carries straight on (camera switch)
  { start: 54, end: 60, video: 'face' },   // edit 16-22: back to where the cold open left off
], extra);

test('cold open: layout accepts segments in any master-time order and lays them end to end', () => {
  const laid = layout(coldOpen(), 25);
  assert.deepEqual(laid.map((s) => [s.editStart, s.editEnd]), [[0, 4], [4, 14], [14, 16], [16, 22]]);
  assert.deepEqual(laid.warnings, []);
});

test('overlapping or repeated ranges are allowed, with a plain warning', () => {
  const e = edit([{ start: 50, end: 54, video: 'face' }, { start: 0, end: 10, video: 'face' }, { start: 52, end: 56, video: 'top' }, { start: 0, end: 3, video: 'face' }]);
  const laid = layout(e, 25);
  assert.equal(laid.length, 4);
  assert.equal(laid.warnings.length, 2);
  assert.match(laid.warnings[0], /^Segment 3 \(52-56\) uses footage that segment 1 already uses \(52-54\), so that moment plays twice\. That's fine if you meant it\.$/);
  assert.match(laid.warnings[1], /^Segment 4 \(0-3\) uses footage that segment 2 already uses \(0-3\)/);
});

test('cold open: editWords maps words per segment, and a repeated range repeats its words', () => {
  const words = [{ w: 'hi', start: 1, end: 1.5 }, { w: 'later', start: 52, end: 52.5 }, { w: 'end', start: 58, end: 58.5 }];
  const laid = layout(coldOpen(), 25);
  assert.deepEqual(editWords(words, laid, coldOpen()).map((w) => [w.w, w.start]), [['later', 2], ['hi', 5], ['end', 20]]);
  const rep = edit([{ start: 0, end: 4, video: 'face' }, { start: 0, end: 4, video: 'face' }]);
  assert.deepEqual(editWords(words, layout(rep, 25), rep).map((w) => [w.w, w.start]), [['hi', 1], ['hi', 5]]);
});

test('cold open: voiceGraph only joins runs that carry on in both edit and source time', () => {
  const e = coldOpen();
  const g = voice(e, layout(e, 25), 25).text;
  // 50-54 | 0-12 (the camera switch at 10 carries on, one run) | 54-60: three runs, the jump back is a real cut
  assert.match(g, /concat=n=3:v=0:a=1/);
  assert.match(g, /seek=start=50:end=54/);
  assert.match(g, /seek=start=0:end=12/);
  assert.match(g, /seek=start=54:end=60/);
  // 54 follows 50-54 in the source but not in the edit: never merged across the story
  assert.doesNotMatch(g, /seek=start=50:end=60/);
});

test('cold open: qa treats every jump in the source as a join, backwards ones too', () => {
  const e = coldOpen();
  assert.deepEqual(joinsFromLaid(layout(e, 25), e), [4, 16]);
});

test('cold open: a short-form clip maps edit time back to the right moment of the recording', () => {
  const e = coldOpen();
  const r = mapRange(e, layout(e, 25), 2, 6, 25);
  assert.deepEqual(r.pieces.map((p) => [p.cam, p.masterStart, p.dur]), [['face', 52, 2], ['face', 0, 2]]);
});

test('edit.mic: a segment without its own audio uses the chosen mic (else the master)', () => {
  const e = edit([{ start: 0, end: 4, video: 'face' }, { start: 4, end: 8, video: 'top', audio: 'face' }], { mic: 'top' });
  assert.deepEqual(voiceCams(e, layout(e, 25), 25), ['top', 'face']);
  // the words are the same speech whichever mic carries it
  assert.deepEqual(editWords([{ w: 'a', start: 1, end: 1.5 }], layout(e, 25), e).map((w) => w.w), ['a']);
  assert.deepEqual(joinsFromLaid(layout(e, 25), e), [4]);
  const none = edit([{ start: 0, end: 4, video: 'top' }]);
  assert.deepEqual(voiceCams(none, layout(none, 25), 25), ['face']);
  assert.throws(() => layout(edit([{ start: 0, end: 4, video: 'face' }], { mic: 'nope' }), 25), /chosen mic "nope" isn't one of the cameras/);
  // segments made from the cut list leave the sound to the chosen mic
  const cut = segmentsFromCutlist(edit([], { mic: 'top' }), { segments: [[1, 3], [5, 6]] });
  assert.ok(cut.segments.every((s) => s.audio === undefined));
  assert.deepEqual(voiceCams(cut, layout(cut, 25), 25), ['top']);
});

// --- Task 22 review: a jump in a recording takes effect mid-segment ---
const stepped = (segs, fps = 25) => ({
  master: 'face', fps,
  cams: { face: { file: 'face.mp4', offset: 0 }, rec: { file: 'rec.mov', offset: 0, anchors: [{ at: 17.39, offset: 0 }, { at: 17.59, offset: -0.73 }] } },
  segments: segs,
});

test('a jump inside one long segment splits it on the frame grid, and each piece reads its own offset', () => {
  const e = stepped([{ start: 0, end: 60, video: 'rec', audio: 'rec' }]);
  const laid = layout(e, 25);
  // jump midpoint 17.49 s -> frame 437 (17.48 s), half a frame early: the piece after it still gets the new offset
  assert.deepEqual(laid.map((s) => [s.start, s.end, s.frames, s.editStart]), [[0, 17.48, 437, 0], [17.48, 60, 1063, 17.48]]);
  assert.equal(laid.reduce((t, s) => t + s.frames, 0), 1500);
  const g = voice(e, laid, 25).text;
  assert.match(g, /seek=start=0:end=17\.48,/);
  assert.match(g, /seek=start=18\.21:end=60\.73,/);
  assert.match(g, /concat=n=2:v=0:a=1/);
  const pic = chunkGraph(e, chunks(laid, 600)[0], { width: 1920, height: 1080, fps: 25, infos: { rec: land, face: land } });
  assert.deepEqual(pic.inputs.map((i) => i[i.indexOf('-ss') + 1]), ['0', '18.21']);
  // qa sees the jump as a cut in the sound; a short-form clip across it takes two pieces
  assert.deepEqual(joinsFromLaid(laid, e), [17.48]);
  const r = mapRange(e, laid, 16, 19, 25);
  assert.deepEqual(r.pieces.map((p) => [p.srcStart, p.dur]), [[16, 1.48], [18.21, 1.52]]);
});

test('a jump only matters where that recording is used; a push-in carries on across the split', () => {
  const e = stepped([{ start: 0, end: 60, video: 'face', audio: 'face' }]);
  assert.equal(layout(e, 25).length, 1);
  const g = voice(e, layout(e, 25), 25).text;
  assert.match(g, /seek=start=0:end=60,/);
  const z = stepped([{ start: 0, end: 60, video: 'rec', audio: 'face', zoom: { from: 1, to: 1.06 } }]);
  const laid = layout(z, 25);
  assert.equal(laid.length, 2);
  const zg = chunkGraph(z, chunks(laid, 600)[0], { width: 1920, height: 1080, fps: 25, infos: { rec: land, face: land } }).graph.join(';');
  assert.match(zg, /min\(in\/1499,1\)/);
  assert.match(zg, /min\(\(in\+437\)\/1499,1\)/);
  // the voice (face) runs on in one piece: no cut where only the picture's recording jumps
  assert.match(voice(z, laid, 25).text, /seek=start=0:end=60,/);
  assert.deepEqual(joinsFromLaid(laid, z), []);
});

// --- Final review I1 + M1 ---
test('I1: a cold open from late in a long recording: every run reads its own stretch of the decoded wav, no asplit fan-out', () => {
  const e = edit([{ start: 3000, end: 3010, video: 'face' }, { start: 0, end: 600, video: 'face' }, { start: 3010, end: 3020, video: 'top', audio: 'top' }, { start: 600, end: 610, video: 'face' }]);
  const v = voice(e, layout(e, 25), 25);
  assert.doesNotMatch(v.text, /asplit/);
  assert.deepEqual(seeks(v), [[3000, 3010, 'face.wav'], [0, 600, 'face.wav'], [3010, 3020, 'top.wav'], [600, 610, 'face.wav']]);
  // each run's own input feeds only that run
  assert.deepEqual(v.graph.filter((l) => /^\[\d+:a\]/.test(l)).map((l) => /^\[(\d+):a\].*\[s(\d+)_0\]$/.exec(l).slice(1).map(Number)), [[0, 0], [1, 1], [2, 2], [3, 3]]);
});

test('I1: a long edit is built in batches of at most 48 inputs, covering every run once; mutes only on the whole voice', () => {
  const segs = Array.from({ length: 130 }, (_, k) => ({ start: 2 * k, end: 2 * k + 1, video: 'face', ...(k % 3 === 0 ? { audio: { face: 0, top: -6 } } : {}) }));
  const e = edit(segs, { mutes: [{ start: 3, end: 4 }] });
  const laid = layout(e, 25);
  const b = voiceBatches(e, laid, 25);
  assert.ok(b.length >= 3);
  assert.equal(b[0][0], 0);
  assert.equal(b.at(-1)[1], 130);
  b.forEach(([x, y], i) => { if (i) assert.equal(x, b[i - 1][1]); });
  for (const r of b) {
    const v = voice(e, laid, 25, { runs: r });
    assert.ok(v.inputs.length <= 48, `${v.inputs.length} inputs`);
    assert.doesNotMatch(v.graph.at(-1), /volume=0/);
  }
  assert.match(voice(e, laid, 25).graph.at(-1), /volume=0:enable='between\(t,3,4\)'/);
});

test('M1: a chunk holds at most 12 segments, and a long segment is split into pieces of 120 s or less', () => {
  const many = edit(Array.from({ length: 30 }, (_, k) => ({ start: k, end: k + 0.5, video: 'face' })));
  const c = chunks(layout(many, 25));
  assert.deepEqual(c.map((x) => x.segments.length), [12, 12, 6]);
  const long = edit([{ start: 0, end: 600, video: 'face', zoom: { from: 1, to: 1.06 } }, { start: 700, end: 710, video: { file: 'b.mp4', from: 3 } }]);
  const laid = layout(long, 25);
  const lc = chunks(laid);
  assert.deepEqual(lc.map((x) => x.frames), [3000, 3000, 3000, 3000, 3000, 250]);
  assert.equal(lc.reduce((t, x) => t + x.frames, 0), 15250);
  assert.deepEqual(lc.map((x) => x.segments[0].start), [0, 120, 240, 360, 480, 700]);
  assert.deepEqual(lc[2].segments[0].zoomSpan, { offset: 6000, total: 15000 });
  // the push-in carries on across the pieces, and the picture of each piece starts where the last one stopped
  const g = chunkGraph(long, lc[2], { width: 1920, height: 1080, fps: 25, infos: { face: land } });
  assert.match(g.graph.join(';'), /min\(\(in\+6000\)\/14999,1\)/);
  assert.deepEqual(g.inputs[0].slice(-6, -2), ['-ss', '240', '-t', '120.5']);
  // the voice still plays the whole segment as one run
  assert.equal(voice(long, laid, 25).runs, 2);
});
