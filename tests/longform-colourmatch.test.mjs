import test from 'node:test';
import assert from 'node:assert/strict';
import { meanRgb, matchGains, gainsFilter, sampleTimes, matchCameras, preGradeChain, describeGains } from '../kit/tools/lib/colourmatch.mjs';
import { chunkGraph, cameraPre, cameraFinish } from '../kit/tools/lib/longform.mjs';

const W = 64, H = 36;
const frame = (fn) => { const b = Buffer.alloc(W * H * 3); for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const [r, g, bl] = fn(x, y); const i = (y * W + x) * 3; b[i] = r; b[i + 1] = g; b[i + 2] = bl; } return b; };

test('meanRgb averages only the box (0-1 of the frame)', () => {
  const f = frame((x) => (x < 32 ? [200, 100, 50] : [0, 0, 0]));
  assert.deepEqual(meanRgb(f, [0, 0, 0.5, 1]).map(Math.round), [200, 100, 50]);
  assert.deepEqual(meanRgb(f, [0.5, 0, 0.5, 1]).map(Math.round), [0, 0, 0]);
  assert.deepEqual(meanRgb(f, [0, 0, 1, 1]).map(Math.round), [100, 50, 25]);
});

test('meanRgb rejects a wrong-sized frame and an empty box', () => {
  assert.throws(() => meanRgb(Buffer.alloc(10), [0, 0, 1, 1]), /picture/);
  assert.throws(() => meanRgb(frame(() => [1, 1, 1]), [0.5, 0.5, 0, 0]), /box/);
});

test('matchGains clamps to 0.8..1.25 and leaves near-black channels alone', () => {
  assert.deepEqual(matchGains([100, 100, 100], [100, 100, 100]), [1, 1, 1]);
  assert.deepEqual(matchGains([200, 50, 100], [100, 100, 100]).map((x) => +x.toFixed(3)), [1.25, 0.8, 1]);
  assert.equal(matchGains([100, 100, 100], [1.5, 100, 100])[0], 1);
  assert.equal(matchGains([100, 100, 100], [100, 100, 0])[2], 1);
});

test('gainsFilter format rounds to 3 decimals', () => {
  assert.equal(gainsFilter([1.02, 0.99, 0.95]), 'colorchannelmixer=rr=1.020:gg=0.990:bb=0.950');
  assert.equal(gainsFilter([1.00049, 1, 0.8]), 'colorchannelmixer=rr=1.000:gg=1.000:bb=0.800');
});

test('describeGains says it in plain words', () => {
  assert.match(describeGains('iphone', 'sony', [1.06, 1, 0.92]), /iphone looked a bit blue next to the sony, so I warmed it up slightly/i);
  assert.match(describeGains('iphone', 'sony', [0.94, 1, 1.07]), /cooled it down/);
  assert.match(describeGains('iphone', 'sony', [1, 1, 1]), /already matched/);
});

const edit = { master: 'sony', cams: { sony: { file: 'a.mp4', offset: 0 }, iphone: { file: 'b.mp4', offset: 10 }, far: { file: 'c.mp4', offset: 500 } } };

test('sampleTimes spreads 10 master times over the overlap and skips uncovered times', () => {
  const t = sampleTimes(edit, 'sony', 'iphone', { sony: 100, iphone: 50, far: 20 });
  assert.equal(t.length, 10);
  assert.ok(t.every((x) => x >= 10 && x <= 60), t.join());
  assert.deepEqual([...t].sort((a, b) => a - b), t);
  assert.deepEqual(sampleTimes(edit, 'sony', 'far', { sony: 100, iphone: 50, far: 20 }), []);
});

test('matchCameras measures at matching times, writes gains for others and not the reference', async () => {
  const seen = [];
  const readFrame = async (cam, t) => { seen.push([cam, t]); return frame(() => (cam === 'sony' ? [120, 100, 100] : [100, 100, 120])); };
  const r = await matchCameras({ edit, ref: 'sony', box: [0.4, 0.4, 0.2, 0.2], durations: { sony: 100, iphone: 50, far: 20 }, readFrame });
  assert.equal(r.gains.iphone.filter, 'colorchannelmixer=rr=1.200:gg=1.000:bb=0.833');
  assert.ok(!r.gains.sony);
  assert.ok(r.skipped.far && /never on camera at the same time/.test(r.skipped.far));
  assert.equal(seen.filter(([c]) => c === 'iphone').length, 10);
  // the iphone clip time is master time minus its offset
  const sonyT = seen.filter(([c]) => c === 'sony').map(([, t]) => t);
  const phoneT = seen.filter(([c]) => c === 'iphone').map(([, t]) => t);
  assert.ok(phoneT.every((p, i) => Math.abs(p - (sonyT[i] - 10)) < 1e-6));
});

test('matchCameras warns on a clipped-highlight box but still gives gains', async () => {
  const readFrame = async (cam) => frame(() => (cam === 'sony' ? [255, 252, 250] : [240, 240, 240]));
  const r = await matchCameras({ edit, ref: 'sony', box: [0, 0, 1, 1], durations: { sony: 100, iphone: 50, far: 20 }, readFrame });
  assert.ok(r.warnings.some((w) => /too bright/.test(w) && /less bright spot/.test(w)));
  assert.ok(r.gains.iphone);
});

test('matchCameras errors plainly: unknown reference, bad box, no camera overlaps, failing reader', async () => {
  const d = { sony: 100, iphone: 50, far: 20 };
  const ok = async () => frame(() => [100, 100, 100]);
  await assert.rejects(matchCameras({ edit, ref: 'nope', box: [0, 0, 1, 1], durations: d, readFrame: ok }), /no camera called "nope"/);
  await assert.rejects(matchCameras({ edit, ref: 'sony', box: [0.9, 0.9, 0.5, 0.5], durations: d, readFrame: ok }), /box/);
  const lone = { master: 'sony', cams: { sony: { file: 'a', offset: 0 } } };
  await assert.rejects(matchCameras({ edit: lone, ref: 'sony', box: [0, 0, 1, 1], durations: { sony: 5 }, readFrame: ok }), /no other camera/);
  const far = { master: 'sony', cams: { sony: { file: 'a', offset: 0 }, far: { file: 'c', offset: 500 } } };
  await assert.rejects(matchCameras({ edit: far, ref: 'sony', box: [0, 0, 1, 1], durations: { sony: 100, far: 20 }, readFrame: ok }), /same time/);
  await assert.rejects(matchCameras({ edit, ref: 'sony', box: [0, 0, 1, 1], durations: d, readFrame: async (c) => { throw new Error('ffmpeg broke'); } }), /ffmpeg broke/);
});

test('the measure chain is the encoder pre-grade chain (bt709, pc + LUT, 601, HLG)', () => {
  const cases = [
    ['sdr709', { hdr: 'none', range: 'tv', rotation: 0, matrix: 'bt709' }, null, null],
    ['sdr pc + lut', { hdr: 'none', range: 'pc', rotation: 0, matrix: 'bt709' }, '/x/my lut.cube', null],
    ['sdr 601', { hdr: 'none', range: 'tv', rotation: 0, matrix: 'smpte170m' }, null, null],
    ['hlg', { hdr: 'hlg', range: 'tv', rotation: 0, matrix: 'bt2020nc' }, null, 'zscale'],
  ];
  for (const [name, info, lut, hdr] of cases) {
    const m = preGradeChain(info, { lut, caps: { zscale: true } }).chain;
    const tone = hdr ? m[0] : null;
    if (hdr) assert.match(tone, /^zscale/);
    const e = { fps: 25, master: 'a', cams: { a: { file: 'a.mp4', offset: 0, ...(lut ? { lut } : {}) } } };
    const seg = { start: 0, end: 2, frames: 50, editStart: 0, editEnd: 2, video: 'a', audio: 'a', index: 0 };
    const g = chunkGraph(e, { index: 0, segments: [seg], start: 0, end: 2, frames: 50 }, { width: 1920, height: 1080, fps: 25, infos: { a: info }, tones: tone ? { a: tone } : {} }).graph;
    const pre = cameraPre(tone, lut).join(',');
    const fin = cameraFinish(info, tone).join(',');
    assert.ok(g.some((l) => l.includes(`[0:v]${pre}[v0g]`)), name + ' pre: ' + g.join('\n'));
    assert.ok(g.some((l) => l.includes(fin + ',trim=')), name + ' finish');
    assert.ok(m.join(',').startsWith(`${pre},${fin},scale=64:36`), name + ': ' + m.join(','));
    assert.match(m.at(-1), /^format=rgb24$/);
    if (name === 'sdr pc + lut') assert.match(m.join(','), /lut3d.*in_range=full:out_range=tv/);
    if (name === 'sdr 601') assert.match(m.join(','), /^null,colorspace=all=bt709:iall=bt601-6-525/);
  }
});

test('an hdr camera with no tone map available does not crash the chain', () => {
  const c = preGradeChain({ hdr: 'hlg', range: 'tv', rotation: 0, matrix: 'bt2020nc' }, { caps: {} });
  assert.ok(c.chain.length > 2);
});

test('matchCameras warns when a gain hits the clamp', async () => {
  const d = { sony: 100, iphone: 50, far: 20 };
  const r = await matchCameras({ edit, ref: 'sony', box: [0, 0, 1, 1], durations: d, readFrame: async (c) => frame(() => (c === 'sony' ? [250, 100, 100] : [100, 100, 100])) });
  assert.ok(r.warnings.some((w) => /white or grey area/.test(w)));
});

test('chunkGraph applies the match gains before an existing grade, and only once on a re-run', () => {
  const e = { fps: 25, master: 'sony', cams: { sony: { file: 'a.mp4', offset: 0 }, iphone: { file: 'b.mp4', offset: 0, grade: 'eq=contrast=1.1', match: 'colorchannelmixer=rr=1.020:gg=1.000:bb=0.950' } },
    segments: [{ start: 0, end: 2, video: 'iphone', audio: 'sony' }] };
  const seg = { start: 0, end: 2, frames: 50, editStart: 0, editEnd: 2, video: 'iphone', audio: 'sony', index: 0 };
  const chunk = { index: 0, segments: [seg], start: 0, end: 2, frames: 50 };
  const infos = { sony: { range: 'tv' }, iphone: { range: 'tv' } };
  const g = chunkGraph(e, chunk, { width: 1920, height: 1080, fps: 25, infos }).graph.join('\n');
  const line = g.split('\n').find((l) => l.includes('v0g]'));
  assert.ok(line.indexOf('colorchannelmixer') < line.indexOf('eq=contrast=1.1'), line);
  assert.equal((g.match(/colorchannelmixer/g) ?? []).length, 1);
  const none = chunkGraph({ ...e, cams: { ...e.cams, iphone: { file: 'b.mp4', offset: 0, grade: 'eq=contrast=1.1' } } }, chunk, { width: 1920, height: 1080, fps: 25, infos }).graph.join('\n');
  assert.ok(!/colorchannelmixer/.test(none));
});
