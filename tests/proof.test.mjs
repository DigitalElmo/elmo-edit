import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tmpdir } from './helpers/fixtures.mjs';
import { syntheticImage, bbox } from '../kit/tools/lib/image.mjs';
import {
  CENTRED, needsSymmetry, checkSymmetry, checkFace, checkTopBar, checkCaptionCollision, checkFrame0,
  checkMediaLengths, captionBoxFromSnapshot, cutToSourceTime,
} from '../kit/tools/lib/checks.mjs';
import { parseArgs } from '../kit/graphics/engine/args.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const BUILD = join(ROOT, 'kit', 'graphics', 'build.mjs');
const W = 1080;

test('bbox finds the opaque rectangle and ignores faint pixels', () => {
  const img = syntheticImage(100, 100, [{ x0: 10, y0: 20, x1: 29, y1: 49 }]);
  assert.deepEqual(bbox(img), { x0: 10, y0: 20, x1: 29, y1: 49 });
  assert.equal(bbox(syntheticImage(100, 100, [{ x0: 1, y0: 1, x1: 5, y1: 5 }], 8)), null);
  assert.equal(bbox(syntheticImage(10, 10)), null);
});

test('checkSymmetry: centred box passes, 10 px shift fails, tolerance is 4', () => {
  assert.equal(checkSymmetry({ x0: 140, y0: 0, x1: 939, y1: 50 }, W).ok, true); // 800 wide, centre 540
  const shifted = checkSymmetry({ x0: 150, y0: 0, x1: 949, y1: 50 }, W);
  assert.equal(shifted.ok, false);
  assert.match(shifted.message, /10 px/);
  assert.equal(checkSymmetry({ x0: 144, y0: 0, x1: 943, y1: 50 }, W).ok, true); // 4 px off
  assert.equal(checkSymmetry(null, W).ok, true); // nothing visible: not a symmetry problem
});

test('needsSymmetry: centred components and stickers without x only', () => {
  for (const c of ['hook', 'quote', 'endcard', 'wanted']) assert.ok(CENTRED.includes(c) && needsSymmetry({ component: c }));
  assert.equal(needsSymmetry({ component: 'sticker', props: { text: 'x' } }), true);
  assert.equal(needsSymmetry({ component: 'sticker', props: { text: 'x', x: 56 } }), false);
  assert.equal(needsSymmetry({ component: 'tag', props: {} }), false);
  assert.equal(needsSymmetry({ component: 'lowerthird', props: {} }), false);
});

test('checkFace: big overlap fails unless the item is split', () => {
  const zone = [600, 1230];
  const big = { x0: 0, y0: 700, x1: 1079, y1: 1100 }; // 400 of 630 rows covered
  assert.equal(checkFace(big, zone, W).ok, false);
  assert.equal(checkFace(big, zone, W, { split: true }).ok, true);
  assert.equal(checkFace({ x0: 100, y0: 100, x1: 900, y1: 400 }, zone, W).ok, true); // above the face
  assert.equal(checkFace({ x0: 0, y0: 600, x1: 1079, y1: 700 }, zone, W).ok, true); // 100/630 = 16 %
  assert.equal(checkFace(null, zone, W).ok, true);
});

test('checkCaptionCollision: overlap fails, apart passes, missing caption passes', () => {
  const item = { x0: 100, y0: 1200, x1: 900, y1: 1400 };
  assert.equal(checkCaptionCollision(item, { x0: 200, y0: 1350, x1: 880, y1: 1450 }).ok, false);
  assert.equal(checkCaptionCollision(item, { x0: 200, y0: 1500, x1: 880, y1: 1600 }).ok, true);
  assert.equal(checkCaptionCollision(item, null).ok, true);
  assert.equal(checkCaptionCollision(null, { x0: 0, y0: 0, x1: 5, y1: 5 }).ok, true);
});

test('checkFrame0: needs a centred, non-null box at t=0', () => {
  assert.equal(checkFrame0([{ x0: 140, y0: 0, x1: 939, y1: 50 }], W).ok, true);
  assert.equal(checkFrame0([null], W).ok, false);
  assert.equal(checkFrame0([], W).ok, false);
  assert.equal(checkFrame0([{ x0: 10, y0: 0, x1: 300, y1: 50 }], W).ok, false);
  assert.equal(checkFrame0([{ x0: 10, y0: 0, x1: 300, y1: 50 }, { x0: 140, y0: 0, x1: 939, y1: 50 }], W).ok, true);
});

test('checkMediaLengths reuses validateMedia: short clip is one failing check, ok timeline one passing', async () => {
  const T = { items: [{ idx: 0, component: 'broll', start: 0, end: 5, broll: 'a.mp4' }] };
  const comps = { broll: { broll: 'full' } };
  const dir = tmpdir();
  writeFileSync(join(dir, 'a.mp4'), 'x');
  const short = await checkMediaLengths(T, { COMPONENTS: comps, baseDir: dir, probeFn: async () => ({ duration: 2 }) });
  assert.equal(short.length, 1);
  assert.equal(short[0].ok, false);
  assert.equal(short[0].item, 0);
  assert.match(short[0].message, /2\.00s long/);
  const fine = await checkMediaLengths(T, { COMPONENTS: comps, baseDir: dir, probeFn: async () => ({ duration: 9 }) });
  assert.deepEqual(fine.map((c) => c.ok), [true]);
});

test('captionBoxFromSnapshot is just bbox of the captions-only layer', () => {
  assert.deepEqual(captionBoxFromSnapshot(syntheticImage(50, 50, [{ x0: 3, y0: 4, x1: 10, y1: 12 }])), { x0: 3, y0: 4, x1: 10, y1: 12 });
});

test('cutToSourceTime maps cut time through the segments', () => {
  const segs = [[1, 3], [5, 9]];
  assert.equal(cutToSourceTime(0, segs), 1);
  assert.equal(cutToSourceTime(1.5, segs), 2.5);
  assert.equal(cutToSourceTime(2, segs), 5);
  assert.equal(cutToSourceTime(4, segs), 7);
  assert.equal(cutToSourceTime(99, segs, 30), 9 - 1 / 30); // past the end: last frame, not past the file
  assert.equal(cutToSourceTime(99, [[0, 0.01]], 30), 0); // never before the segment start
  assert.equal(cutToSourceTime(2.5, null), 2.5); // no cutlist: identity
});

test('parseArgs reads --only (number), --captions-only and --no-captions', () => {
  const a = parseArgs(['--timeline', 't.json', '--only', '2', '--captions-only']);
  assert.equal(a.only, 2);
  assert.equal(a.captionsOnly, true);
  assert.equal(parseArgs(['--no-captions']).noCaptions, true);
  assert.throws(() => parseArgs(['--only', 'x']), /item index/);
});

function buildTo(dir, tl, extra) {
  mkdirSync(dir, { recursive: true });
  const f = join(dir, 'tl.json');
  writeFileSync(f, JSON.stringify(tl));
  const r = spawnSync(process.execPath, [BUILD, '--timeline', f, '--out', join(dir, 'index.html'), ...extra], { encoding: 'utf8' });
  return { r, html: r.status === 0 ? readFileSync(join(dir, 'index.html'), 'utf8') : '' };
}

test('build --only renders one item and no captions; --captions-only renders only captions', () => {
  const words = join(tmpdir(), 'words.json');
  writeFileSync(words, JSON.stringify([{ w: 'hello', start: 0, end: 0.5 }, { w: 'there', start: 0.5, end: 1 }]));
  const tl = {
    duration: 2, words,
    items: [
      { component: 'hook', start: 0, end: 2, props: { line1: 'One line', line2: 'Two line' } },
      { component: 'sticker', start: 0.5, end: 2, props: { text: 'Hey', y: 900 } },
    ],
  };
  const only1 = buildTo(join(tmpdir(), 'only1'), tl, ['--only', '1']);
  assert.equal(only1.r.status, 0, only1.r.stderr);
  assert.match(only1.html, /id="it1"/);
  assert.doesNotMatch(only1.html, /id="it0"/);
  assert.doesNotMatch(only1.html, /id="cap0"/);
  const caps = buildTo(join(tmpdir(), 'caps'), tl, ['--captions-only']);
  assert.match(caps.html, /id="cap0"/);
  assert.doesNotMatch(caps.html, /id="it0"/);
  const nocap = buildTo(join(tmpdir(), 'nocap'), tl, ['--no-captions']);
  assert.match(nocap.html, /id="it0"/);
  assert.doesNotMatch(nocap.html, /id="cap0"/);
  const bad = buildTo(join(tmpdir(), 'bad'), tl, ['--only', '7']);
  assert.equal(bad.r.status, 1);
  assert.match(bad.r.stderr, /no item 7/);
});

test('checkTopBar: a split card reaching into the top 150 px (Instagram header) is a warning, not a failure', () => {
  const W = 1080;
  const high = checkTopBar({ x0: 40, y0: 60, x1: 1040, y1: 700 }, W, { split: true });
  assert.equal(high.ok, false);
  assert.equal(high.warn, true);
  assert.match(high.message, /Instagram/);
  assert.equal(checkTopBar({ x0: 40, y0: 150, x1: 1040, y1: 700 }, W, { split: true }).ok, true);
  assert.equal(checkTopBar({ x0: 40, y0: 60, x1: 1040, y1: 700 }, W, { split: false }).ok, true);
  // scales with the canvas: 300 px on a 2160-wide reel
  assert.equal(checkTopBar({ x0: 0, y0: 200, x1: 10, y1: 900 }, 2160, { split: true }).ok, false);
  assert.equal(checkTopBar({ x0: 0, y0: 300, x1: 10, y1: 900 }, 2160, { split: true }).ok, true);
});
