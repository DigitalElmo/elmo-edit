import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, mkdtempSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseProbe } from '../kit/tools/lib/ffmpeg.mjs';
import { classify, groupChapters, markTests, expandPaths, questionsFor, EXPORT_FIRST_MESSAGE, entryFromProbe } from '../kit/tools/lib/inventory.mjs';

const DIR = join(dirname(fileURLToPath(import.meta.url)), 'fixtures', 'probe');
const raw = (name) => JSON.parse(readFileSync(join(DIR, `${name}.json`), 'utf8'));
const info = (name) => parseProbe(raw(name), { file: name, allowNoVideo: true });
const cls = (name) => classify(name, info(name));
const flagsOf = (name) => [...cls(name).flags].sort();

test('fixtures carry no absolute paths', () => {
  for (const f of readdirSync(DIR)) assert.doesNotMatch(readFileSync(join(DIR, f), 'utf8'), /\/Volumes|\/Users/);
});

test('parseProbe adds bit depth, chroma, brand, timecode, audio and Dolby Vision', () => {
  const sony = info('C4431.MP4');
  assert.equal(sony.bitDepth, 10);
  assert.equal(sony.chroma, '422');
  assert.equal(sony.brand, 'XAVC');
  assert.equal(sony.timecode, '02:39:46:06');
  assert.equal(sony.vfr, false);
  assert.equal(sony.dolbyVision, false);
  assert.deepEqual(sony.audio, { channels: 2, sampleFmt: 's16', rate: 48000, codec: 'pcm_s16be' });
  const ip = info('IMG_9588.MOV');
  assert.equal(ip.dolbyVision, true);
  assert.equal(ip.make, 'Apple');
  assert.equal(ip.model, 'iPhone 16 Pro Max');
  assert.equal(ip.timecode, null);
  assert.equal(ip.vfr, false);
  assert.equal(info('IMG_9601.MOV').vfr, true);
});

test('parseProbe still throws on audio-only unless allowed', () => {
  assert.throws(() => parseProbe(raw('DJI_01_20261130_101200.WAV'), { file: 'x.wav' }), /No video stream/);
});

test('classify Sony XAVC 10-bit 4:2:2 -> sony, hardware decode fails', () => {
  const c = cls('C4431.MP4');
  assert.equal(c.family, 'sony');
  assert.equal(c.role, 'camera');
  assert.deepEqual(flagsOf('C4431.MP4'), ['hw-decode-fails']);
});

test('classify iPhone HEVC HLG rotated -180', () => {
  assert.equal(cls('IMG_9588.MOV').family, 'iphone');
  assert.deepEqual(flagsOf('IMG_9588.MOV'), ['hdr', 'rotated']);
});

test('classify iPhone variable frame rate', () => {
  assert.equal(cls('IMG_9601.MOV').family, 'iphone');
  assert.deepEqual(flagsOf('IMG_9601.MOV'), ['hdr', 'rotated', 'vfr']);
});

test('classify GoPro, DJI', () => {
  assert.equal(cls('GX010042.MP4').family, 'gopro');
  assert.deepEqual(flagsOf('GX010042.MP4'), []);
  assert.equal(cls('DJI_20261130_0001.MP4').family, 'dji');
  assert.equal(cls('DJI_20261130_0001.MP4').role, 'camera');
});

test('classify DJI Mic 32-bit float WAV -> recorder, float-audio', () => {
  const c = cls('DJI_01_20261130_101200.WAV');
  assert.equal(c.family, 'recorder');
  assert.equal(c.role, 'recorder');
  assert.deepEqual(flagsOf('DJI_01_20261130_101200.WAV'), ['float-audio']);
});

test('screen recording has no-audio flag', () => {
  const n = 'Screen Recording 2026-11-30 at 10.05.12.mov';
  assert.equal(cls(n).family, 'screen');
  assert.ok(cls(n).flags.includes('no-audio'));
  assert.ok(cls(n).flags.includes('vfr'));
});

test('.insv is unsupported with the export-first message', () => {
  const n = 'VID_20261130_101500_00_001.insv';
  const c = cls(n);
  assert.equal(c.family, 'insta360');
  assert.equal(c.role, 'unsupported');
  assert.ok(c.flags.includes('360-export-first'));
  const e = entryFromProbe(`/x/${n}`, info(n), { size: 1 });
  assert.equal(e.note, EXPORT_FIRST_MESSAGE);
  assert.match(EXPORT_FIRST_MESSAGE, /export/i);
  assert.doesNotMatch(EXPORT_FIRST_MESSAGE, /codec|HEVC|fisheye/i);
});

test('ProRes from an iPhone may be log; stills are still', () => {
  const pr = { ...info('IMG_9588.MOV'), codec: 'prores', hdr: 'none' };
  assert.ok(classify('IMG_9700.MOV', pr).flags.includes('log-possible'));
  const still = classify('IMG_0001.HEIC', { ...info('IMG_9588.MOV') });
  assert.equal(still.role, 'still');
});

test('groupChapters joins GoPro GX010042 + GX020042 in chapter order', () => {
  const mk = (n) => entryFromProbe(`/c/${n}`, info(n), { size: n.startsWith('GX01') ? 3998000000 : 1750000000 });
  const out = groupChapters([mk('GX020042.MP4'), mk('GX010042.MP4'), mk('C4431.MP4')]);
  assert.equal(out.length, 2);
  const g = out.find((e) => e.family === 'gopro');
  assert.deepEqual(g.files.map((f) => f.split('/').pop()), ['GX010042.MP4', 'GX020042.MP4']);
  assert.ok(Math.abs(g.duration - (1394.56 + 610.2)) < 1e-6);
  assert.equal(g.chapters, 2);
});

test('groupChapters keeps different GoPro recordings apart', () => {
  const a = entryFromProbe('/c/GX010042.MP4', info('GX010042.MP4'), { size: 1 });
  const b = entryFromProbe('/c/GX010043.MP4', info('GX010042.MP4'), { size: 1 });
  assert.equal(groupChapters([a, b]).length, 2);
});

test('groupChapters joins DJI files only when the first hit the split and the next starts right after', () => {
  const base = entryFromProbe('/c/DJI_20261130_0001.MP4', info('DJI_20261130_0001.MP4'), { size: 4000100000 });
  const next = { ...base, file: '/c/DJI_20261130_0002.MP4', name: 'DJI_20261130_0002.MP4', size: 900000000, duration: 200, startTime: '2026-11-30T03:18:33.000Z', files: ['/c/DJI_20261130_0002.MP4'] };
  const joined = groupChapters([base, next]);
  assert.equal(joined.length, 1);
  assert.equal(joined[0].files.length, 2);
  const late = { ...next, startTime: '2026-11-30T05:00:00.000Z' };
  assert.equal(groupChapters([base, late]).length, 2);
  const small = { ...base, size: 500000000 };
  assert.equal(groupChapters([small, next]).length, 2);
});

test('markTests flags the 8 s Sony take before a 23 min take', () => {
  const mk = (n) => entryFromProbe(`/c/${n}`, info(n), { size: 1 });
  const out = markTests([mk('C4431.MP4'), mk('C4424.MP4'), mk('IMG_9588.MOV')]);
  assert.equal(out.find((e) => e.name === 'C4424.MP4').test, true);
  assert.ok(!out.find((e) => e.name === 'C4431.MP4').test);
  assert.ok(!out.find((e) => e.name === 'IMG_9588.MOV').test);
  assert.deepEqual(out.map((e) => e.name), ['C4431.MP4', 'C4424.MP4', 'IMG_9588.MOV']);
});

test('markTests ignores a short clip from a different camera', () => {
  const mk = (n) => entryFromProbe(`/c/${n}`, info(n), { size: 1 });
  const out = markTests([mk('C4424.MP4'), mk('IMG_9588.MOV')]);
  assert.ok(!out[0].test);
});

test('unknown camera produces a question, not an error', () => {
  const n = 'MOV_0007.MP4';
  assert.equal(cls(n).family, 'unknown');
  const e = entryFromProbe(`/c/${n}`, info(n), { size: 1 });
  const qs = questionsFor([e]);
  assert.equal(qs.length, 1);
  assert.match(qs[0], /MOV_0007\.MP4/);
  assert.match(qs[0], /\?/);
});

test('expandPaths lists media in folders, skipping AppleDouble and hidden files', () => {
  const d = mkdtempSync(join(tmpdir(), 'inv-'));
  mkdirSync(join(d, 'sub'));
  for (const f of ['C0001.MP4', '._C0001.MP4', '.hidden.mov', 'notes.txt', 'IMG_1.HEIC', 'sub/GX010001.MP4']) writeFileSync(join(d, f), 'x');
  const got = expandPaths([d]).map((p) => p.slice(d.length + 1)).sort();
  assert.deepEqual(got, ['C0001.MP4', 'IMG_1.HEIC', 'sub/GX010001.MP4']);
});
