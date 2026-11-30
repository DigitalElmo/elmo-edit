import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fpsOf, layout, chunks, chunkGraph, voiceGraph, zoomFilter, blursFor } from '../kit/tools/lib/longform.mjs';

const info = { matrix: 'bt709', range: 'tv' };
const base = (extra = {}) => ({
  master: 'face', fps: '30000/1001',
  cams: { face: { file: 'face.mp4', offset: 0, audio: 'face-clean.wav' }, top: { file: 'top.mov', offset: 10 } },
  segments: [{ start: 20, end: 24, video: 'face', audio: 'face' }],
  ...extra,
});
const graph = (e) => {
  const { fps } = fpsOf(e);
  return chunkGraph(e, chunks(layout(e, fps))[0], { width: 3840, height: 2160, fps, infos: { face: info, top: info } }).graph.join(';');
};

test('fpsOf keeps 29.97 exact for filters and numeric for maths', () => {
  assert.deepEqual(fpsOf({ fps: '30000/1001' }), { fps: 30000 / 1001, fpsStr: '30000/1001' });
  assert.deepEqual(fpsOf({ fps: 25 }), { fps: 25, fpsStr: '25' });
  assert.throws(() => fpsOf({ fps: '30/0' }), /not a valid fraction/);
});

test('filters use the exact fraction', () => {
  assert.match(graph(base()), /fps=30000\/1001/);
});

test('zoom: validated, full-frame only, sub-pixel perspective push-in', () => {
  assert.throws(() => layout(base({ segments: [{ start: 0, end: 2, video: 'face', zoom: { to: 2 } }] }), 25), /zoom to/);
  assert.throws(() => layout(base({ segments: [{ start: 0, end: 2, video: 'face', zoom: { to: 1.1 }, layout: { type: 'pip', cam: 'top' } }] }), 25), /full-frame/);
  const g = graph(base({ segments: [{ start: 20, end: 24, video: 'face', zoom: { from: 1, to: 1.08 } }] }));
  assert.match(g, /perspective=.*interpolation=cubic:sense=source:eval=frame/);
  assert.match(zoomFilter({ from: 1, to: 1.1 }, 3840, 2160, 100), /in\/99/);
});

test('blur: only on its camera and time, crop+boxblur+overlay in source coordinates', () => {
  const e = base({ blurs: [{ cam: 'face', from: 21, to: 22, box: [0.1, 0.2, 0.3, 0.1] }, { cam: 'top', from: 0, to: 99, box: [0, 0, 1, 1] }] });
  assert.equal(blursFor(e, 'face', 20, 4).length, 1);
  assert.equal(blursFor(e, 'face', 30, 4).length, 0);
  const g = graph(e);
  assert.match(g, /crop=w=iw\*0\.3:h=ih\*0\.1:x=iw\*0\.1:y=ih\*0\.2,boxblur/);
  assert.match(g, /enable='between\(t,1,2\)'/);
  assert.equal((g.match(/boxblur/g) ?? []).length, 1, 'the top-cam blur is not applied to a face shot');
});

test('voice: a camera switch mid-sentence is one continuous piece, cleaned audio file used', () => {
  const e = base({ segments: [
    { start: 20, end: 22, video: 'face', audio: 'face' },
    { start: 22, end: 24, video: 'top', audio: 'face' },
    { start: 30, end: 32, video: 'face', audio: 'face' },
  ] });
  const { fps } = fpsOf(e);
  const v = voiceGraph(e, layout(e, fps), fps);
  assert.deepEqual(v.inputs, [['-i', 'face-clean.wav']]);
  const trims = v.graph.filter((x) => x.includes('atrim=start='));
  assert.equal(trims.length, 2, 'two pieces: 20-24 joined, 30-32 separate');
  assert.match(trims[0], /atrim=start=20:end=24\.004/, 'both segments, 60 frames each at 29.97');
});
