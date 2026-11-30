import test from 'node:test';
import assert from 'node:assert/strict';
import { chunkGraph, lutFilter, checkLuts, LUT_SOURCES } from '../kit/tools/lib/longform.mjs';
import { nearestRate, refuse360, cfrName } from '../kit/tools/lib/normalise.mjs';

const edit = (cam) => ({ fps: 25, cams: { a: { file: '/x/a.mov', offset: 0, ...cam } } });
const chunk = { start: 0, end: 1, frames: 25, segments: [{ start: 0, end: 1, frames: 25, video: 'a', audio: 'a', editStart: 0, editEnd: 1 }] };
const opts = { width: 1920, height: 1080, fps: 25, infos: { a: { range: 'tv' } } };

test('lut goes before grade and is quoted', () => {
  const lut = "/Users/me/My LUTs/Dad's: S-Log3.cube";
  const { graph } = chunkGraph(edit({ lut, grade: 'eq=contrast=1.1' }), chunk, opts);
  const first = graph[0];
  const i = first.indexOf('lut3d=');
  assert.ok(i > 0 && i < first.indexOf('eq=contrast'), first);
  assert.ok(first.includes("lut3d=file='/Users/me/My LUTs/Dad\\'\\''s\\: S-Log3.cube':interp=tetrahedral"), first);
  assert.ok(first.includes('format=gbrpf32le,lut3d='));
  assert.ok(first.includes('interp=tetrahedral,format=yuv420p10le,eq='));
  assert.equal(lutFilter('/a b.cube'), "format=gbrpf32le,lut3d=file='/a b.cube':interp=tetrahedral,format=yuv420p10le");
});

test('lut comes after a tone map', () => {
  const { graph } = chunkGraph(edit({ lut: '/l.cube' }), chunk, { ...opts, tones: { a: 'zscale=t=linear' } });
  assert.ok(graph[0].indexOf('zscale') < graph[0].indexOf('lut3d'));
});

test('no lut leaves the chain as it was', () => {
  const { graph } = chunkGraph(edit({}), chunk, opts);
  assert.ok(!graph[0].includes('lut3d'));
});

test('chunkGraph reads the steady-rate copy when there is one', () => {
  const { inputs } = chunkGraph(edit({ cfr: '/x/cfr/a-cfr.mov' }), chunk, opts);
  assert.equal(inputs[0].at(-1), '/x/cfr/a-cfr.mov');
});

test('missing lut names the camera and the download page', () => {
  const e = edit({ lut: '/nope.cube', family: 'sony' });
  assert.throws(() => checkLuts(e, () => false), (err) => {
    assert.match(err.message, /"a"/);
    assert.match(err.message, /\/nope\.cube/);
    assert.ok(err.message.includes('https://pro.sony/ue_US/support-resources'));
    return true;
  });
  assert.doesNotThrow(() => checkLuts(e, () => true));
  assert.equal(LUT_SOURCES.gopro, 'https://gopro.github.io/labs/log/');
  assert.equal(Object.keys(LUT_SOURCES).length, 5);
});

test('nearestRate snaps to a standard rate', () => {
  assert.equal(nearestRate(29.98), '30000/1001');
  assert.equal(nearestRate(59.9), '60000/1001');
  assert.equal(nearestRate(25.02), '25');
  assert.equal(nearestRate(23.9), '24000/1001');
});

test('360 source refused in plain words', () => {
  assert.throws(() => refuse360([{ name: 'VID_1.insv', flags: ['360-export-first'] }]), /VID_1\.insv.*360.*export/s);
  assert.doesNotThrow(() => refuse360([{ name: 'a.mp4', flags: ['vfr'] }]));
});

test('proxy names land in cfr/ and never collide with the original', () => {
  assert.equal(cfrName('/d/cfr', '/m/IMG_1.MOV'), '/d/cfr/IMG_1-cfr.mov');
});
