import test from 'node:test';
import assert from 'node:assert/strict';
import { chunkGraph, lutFilter, checkLuts, LUT_SOURCES } from '../kit/tools/lib/longform.mjs';
import { nearestRate, refuse360, cfrName } from '../kit/tools/lib/normalise.mjs';

const edit = (cam) => ({ fps: 25, cams: { a: { file: '/x/a.mov', offset: 0, ...cam } } });
const chunk = { start: 0, end: 1, frames: 25, segments: [{ start: 0, end: 1, frames: 25, video: 'a', audio: 'a', editStart: 0, editEnd: 1 }] };
const opts = { width: 1920, height: 1080, fps: 25, infos: { a: { range: 'tv' } } };

test('lut goes before grade and is quoted', () => {
  const lut = "/Volumes/My Drive/My LUTs/Dad's: S-Log3.cube";
  const { graph } = chunkGraph(edit({ lut, grade: 'eq=contrast=1.1' }), chunk, opts);
  const first = graph[0];
  const i = first.indexOf('lut3d=');
  assert.ok(i > 0 && i < first.indexOf('eq=contrast'), first);
  assert.ok(first.includes("lut3d=file='/Volumes/My Drive/My LUTs/Dad\\'\\''s\\: S-Log3.cube':interp=tetrahedral"), first);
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
  assert.equal(cfrName('/d/cfr', '/m/IMG_1.MOV'), join('/d/cfr', 'IMG_1-cfr.mov'));
});

import { proxyArgs, normalise, makeProxy } from '../kit/tools/lib/normalise.mjs';
import { mkdtempSync, mkdirSync, writeFileSync, symlinkSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';

test('proxyArgs is the exact ProRes 422 HQ steady-rate recipe with the source colour tags', () => {
  assert.deepEqual(proxyArgs('/in.mov', '/out.mov', '30000/1001', { primaries: 'bt2020', trc: 'arib-std-b67', space: 'bt2020nc', range: 'tv' }), [
    '-y', '-hide_banner', '-loglevel', 'error', '-nostdin', '-i', '/in.mov', '-map', '0:v:0', '-map', '0:a?',
    '-vf', 'fps=30000/1001', '-c:v', 'prores_ks', '-profile:v', '3', '-pix_fmt', 'yuv422p10le',
    '-color_primaries', 'bt2020', '-color_trc', 'arib-std-b67', '-colorspace', 'bt2020nc', '-color_range', 'tv',
    '-c:a', 'pcm_s24le', '/out.mov']);
  assert.ok(!proxyArgs('/i', '/o', '25').includes('-color_trc'));
});

const dirs = () => mkdtempSync(join(tmpdir(), 'elmo norm '));
const entry = (file, extra = {}) => ({ file, name: file.split('/').pop(), files: [file], role: 'camera', family: 'iphone', flags: [], fps: 29.97, ...extra });

test('normalise: proxies only vfr clips, matches cams by real path (relative, absolute, symlink) and sets cfr', async () => {
  const d = dirs();
  mkdirSync(join(d, 'clips'));
  const vfr = join(d, 'clips', 'IMG_1.MOV'); const cfr = join(d, 'clips', 'IMG_2.MOV'); const link = join(d, 'link.MOV');
  writeFileSync(vfr, ''); writeFileSync(cfr, ''); symlinkSync(vfr, link);
  const inv = { files: [entry('clips/IMG_1.MOV', { flags: ['vfr'] }), entry(cfr)] };
  const calls = [];
  const edit = { cams: { a: { file: 'link.MOV' }, b: { file: cfr }, c: { file: 'clips/IMG_1.MOV' } } };
  const logs = [];
  await normalise(inv, { dir: join(d, 'cfr'), edit, invDir: d, editDir: d, log: (m) => logs.push(m),
    tagsOf: async () => ({}), runFfmpeg: async (args) => { calls.push(args); writeFileSync(args.at(-1), ''); } });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].at(-1), join(d, 'cfr', 'IMG_1-cfr.mov.part.mov'));
  assert.equal(edit.cams.a.cfr, join(d, 'cfr', 'IMG_1-cfr.mov'));
  assert.equal(edit.cams.c.cfr, join(d, 'cfr', 'IMG_1-cfr.mov'));
  assert.equal(edit.cams.b.cfr, undefined);
  assert.match(logs[0], /changing frame rate/);
});

test('normalise: a cam missing from the inventory gets a plain warning', async () => {
  const d = dirs();
  const warns = [];
  await normalise({ files: [entry(join(d, 'x.mov'))] }, { dir: d, edit: { cams: { z: { file: 'nowhere.mov' } } }, invDir: d, editDir: d, warn: (m) => warns.push(m) });
  assert.match(warns[0], /"z".*isn't in the inventory/);
});

test('normalise: LUT from prefs, model before family, own lut wins, log hint without a mapping', async () => {
  const d = dirs();
  const f = (n) => join(d, n);
  const inv = { files: [
    entry(f('s.mp4'), { family: 'sony', model: 'ZV-E10M2' }), entry(f('s2.mp4'), { family: 'sony' }),
    entry(f('i.mov'), { family: 'iphone', flags: ['log-possible'] }), entry(f('o.mp4'), { family: 'sony' }),
  ] };
  const edit = { cams: { m: { file: f('s.mp4') }, fam: { file: f('s2.mp4') }, hint: { file: f('i.mov') }, own: { file: f('o.mp4'), lut: '/mine.cube' } } };
  const logs = [];
  await normalise(inv, { dir: d, edit, invDir: d, editDir: d, log: (m) => logs.push(m),
    prefs: { gear: { luts: { 'ZV-E10M2': '/model.cube', sony: '/family.cube' } } } });
  assert.equal(edit.cams.m.lut, '/model.cube');
  assert.equal(edit.cams.fam.lut, '/family.cube');
  assert.equal(edit.cams.own.lut, '/mine.cube');
  assert.equal(edit.cams.hint.lut, undefined);
  assert.ok(logs.some((l) => /^hint might be shot in a flat 'log'/.test(l)));
});

test('normalise refuses a 360 file before making anything', async () => {
  const calls = [];
  await assert.rejects(normalise({ files: [entry('/a.mp4', { flags: ['vfr'] }), entry('/b.insv', { family: 'insta360', role: 'unsupported', flags: ['360-export-first'] })] },
    { dir: '/nope', runFfmpeg: async (a) => calls.push(a) }), /b\.insv.*360/s);
  assert.equal(calls.length, 0);
});

test('makeProxy cleans up its part file when ffmpeg fails', async () => {
  const d = dirs();
  await assert.rejects(makeProxy(entry(join(d, 'a.mov')), join(d, 'cfr'), () => {}, { tagsOf: async () => ({}), runFfmpeg: async (a) => { writeFileSync(a.at(-1), 'x'); throw new Error('boom'); } }), /boom/);
  assert.ok(!existsSync(join(d, 'cfr', 'a-cfr.mov.part.mov')));
});

test('nearestRate keeps 15 and 20 fps, and a rate far from every standard rate stays native (Task 23)', () => {
  assert.equal(nearestRate(20), '20');
  assert.equal(nearestRate(19.99), '20');
  assert.equal(nearestRate(15), '15');
  assert.equal(nearestRate(29.97), '30000/1001');
  assert.equal(nearestRate(23.976), '24000/1001');
  assert.equal(nearestRate(22), '22');
  assert.equal(nearestRate(17.5), '17500/1000');
});

test('normalise: LUT keys may be the maker name (apple, samsung, google, sony, dji, gopro) (Task 23)', async () => {
  const d = dirs();
  const f = (n) => join(d, n);
  const inv = { files: [
    entry(f('a.mov'), { family: 'iphone' }), entry(f('b.mp4'), { family: 'android' }), entry(f('c.mp4'), { family: 'android' }),
    entry(f('d.mp4'), { family: 'sony' }), entry(f('e.mp4'), { family: 'dji' }), entry(f('g.mp4'), { family: 'gopro' }),
  ] };
  const edit = { cams: Object.fromEntries(['a.mov', 'b.mp4', 'd.mp4', 'e.mp4', 'g.mp4'].map((n) => [n[0], { file: f(n) }])) };
  await normalise(inv, { dir: d, edit, invDir: d, editDir: d, log: () => {},
    prefs: { gear: { luts: { apple: '/apple.cube', Samsung: '/sam.cube', sony: '/sony.cube', dji: '/dji.cube', gopro: '/gp.cube' } } } });
  assert.equal(edit.cams.a.lut, '/apple.cube');
  assert.equal(edit.cams.b.lut, '/sam.cube');
  assert.equal(edit.cams.d.lut, '/sony.cube');
  assert.equal(edit.cams.e.lut, '/dji.cube');
  assert.equal(edit.cams.g.lut, '/gp.cube');
});
