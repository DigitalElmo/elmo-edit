import { test } from 'node:test';
import assert from 'node:assert/strict';
import { layout, chunks, chunkGraph, coverageProblems, layoutCams } from '../kit/tools/lib/longform.mjs';

const info = { matrix: 'bt709', range: 'tv' };
const edit = (seg) => ({
  master: 'face', fps: 25,
  cams: { face: { file: 'face.mp4', offset: 0 }, top: { file: 'top.mov', offset: 10 } },
  segments: [{ start: 20, end: 24, video: 'top', audio: 'face', ...seg }],
});
const graphFor = (e) => {
  const laid = layout(e, 25);
  return chunkGraph(e, chunks(laid)[0], { width: 3840, height: 2160, fps: 25, infos: { face: info, top: info } });
};

test('layoutCams lists the extra cameras a layout pulls in', () => {
  assert.deepEqual(layoutCams(undefined), []);
  assert.deepEqual(layoutCams({ type: 'pip', cam: 'face' }), ['face']);
  assert.deepEqual(layoutCams({ type: 'split', left: 'top', right: 'face' }), ['top', 'face']);
});

test('layout rejects bad layouts', () => {
  assert.throws(() => layout(edit({ layout: { type: 'grid' } }), 25), /pip" or "split/);
  assert.throws(() => layout(edit({ layout: { type: 'pip', cam: 'side' } }), 25), /unknown layout camera "side"/);
  assert.throws(() => layout(edit({ layout: { type: 'pip', cam: 'face', corner: 'middle' } }), 25), /corner/);
  assert.throws(() => layout(edit({ layout: { type: 'pip', cam: 'face', size: 0.9 } }), 25), /size/);
  assert.throws(() => layout(edit({ layout: { type: 'split', left: 'top', right: 'face', ratio: 0.9 } }), 25), /ratio/);
});

test('pip: main cam full frame, inset cam synced, rounded and bordered, bottom right by default', () => {
  const { inputs, graph } = graphFor(edit({ layout: { type: 'pip', cam: 'face' } }));
  assert.equal(inputs.length, 2);
  assert.deepEqual(inputs[0].slice(-4), ['-t', '4.5', '-i', 'top.mov']);
  assert.ok(inputs[0].includes('10'), 'top starts 10 s into its own file');
  assert.ok(inputs[1].includes('20') && inputs[1].includes('face.mp4'), 'inset reads the face cam at the same moment');
  const g = graph.join(';');
  assert.match(g, /scale=1076:606/);
  assert.match(g, /alphamerge/);
  assert.match(g, /geq=lum=/);
  // 3840 - 134 margin - 1076 - 2*12 border = 2606; 2160 - 134 - 606 - 24 = 1396
  assert.match(g, /overlay=2606:1396/);
});

test('pip in the top left sits at the margin', () => {
  const g = graphFor(edit({ layout: { type: 'pip', cam: 'face', corner: 'tl' } })).graph.join(';');
  assert.match(g, /overlay=134:134\[/);
});

test('split: two crops that fill the frame with a gap, focus moves the crop', () => {
  const { inputs, graph } = graphFor(edit({ layout: { type: 'split', left: 'top', right: 'face', ratio: 0.6, focus: { right: 0.25 } } }));
  assert.equal(inputs.length, 2);
  const g = graph.join(';');
  // gap 16; left 0.6 * 3824 = 2294; right 3840 - 16 - 2294 = 1530
  assert.match(g, /crop=2294:2160:\(iw-2294\)\*0\.5:/);
  assert.match(g, /crop=1530:2160:\(iw-1530\)\*0\.25:/);
  assert.match(g, /overlay=2310:0/);
});

test('coverage checks the layout cameras too', () => {
  const e = edit({ start: 2, end: 6, video: 'face', layout: { type: 'pip', cam: 'top' } });
  const laid = layout(e, 25);
  const p = coverageProblems(e, laid, { face: 100, top: 100 });
  assert.equal(p.length, 1);
  assert.match(p[0], /camera "top"/);
});
