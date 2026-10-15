import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync, copyFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tmpdir, makeClip } from './helpers/fixtures.mjs';
import { probe } from '../kit/tools/lib/ffmpeg.mjs';
import { readRgba } from '../kit/tools/lib/image.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const ELMO = join(ROOT, 'kit', 'tools', 'elmo.mjs');
const EXAMPLES = join(ROOT, 'kit', 'examples');

// A reel folder with graphics/timeline.json and cut/words.json (the layout proof.mjs expects).
function reel(items, { duration = 2 } = {}) {
  const dir = join(tmpdir(), 'reel folder');
  mkdirSync(join(dir, 'graphics'), { recursive: true });
  mkdirSync(join(dir, 'cut'), { recursive: true });
  copyFileSync(join(EXAMPLES, 'captions-words.json'), join(dir, 'cut', 'words.json'));
  writeFileSync(join(dir, 'graphics', 'timeline.json'), JSON.stringify({ fps: 30, width: 1080, height: 1920, duration, words: '../cut/words.json', items }));
  return dir;
}
const proof = (dir, extra = []) => spawnSync(process.execPath, [ELMO, 'proof', '--project', join(dir, 'graphics'), ...extra], { encoding: 'utf8' });
const report = (dir) => JSON.parse(readFileSync(join(dir, 'graphics', 'proof', 'report.json'), 'utf8'));

test('HyperFrames snapshots keep alpha on --bg transparent, so a box measures only the item', { timeout: 300_000 }, async () => {
  const dir = reel([{ component: 'hook', start: 0, end: 2, props: { line1: 'Your phone', line2: 'is listening', instant: true } }]);
  const r = proof(dir, ['--keep']);
  assert.equal(r.status, 0, r.stderr + r.stdout);
  const shot = join(dir, 'graphics', 'proof', 'work', 'item-0', 'snaps');
  const png = join(shot, 'frame-00-at-0s.png');
  assert.ok(existsSync(png));
  const img = await readRgba(png);
  let clear = 0;
  let solid = 0;
  for (let i = 3; i < img.data.length; i += 4) { if (img.data[i] === 0) clear++; else if (img.data[i] === 255) solid++; }
  assert.ok(clear > img.width * img.height * 0.5, 'most pixels are fully transparent');
  assert.ok(solid > 1000, 'the item itself is opaque');
});

test('a hook passes; a left-aligned sticker with x:56 is not symmetry-checked; contact sheet maps cut time to source', { timeout: 300_000 }, async () => {
  const dir = reel([
    { component: 'hook', start: 0, end: 2, props: { line1: 'Your phone', line2: 'is listening', instant: true } },
    { component: 'sticker', start: 0.5, end: 2, props: { text: 'Left', x: 56, y: 1500, color: 'highlight' } },
    { component: 'sticker', start: 0.5, end: 2, props: { text: 'Mid', y: 1650 } },
  ]);
  const src = makeClip(tmpdir(), { seconds: 6 });
  writeFileSync(join(dir, 'cut', 'cutlist.json'), JSON.stringify({ source: 'x', segments: [[1, 2], [4, 5.5]] }));
  const r = proof(dir, ['--source', src, '--cutlist', join(dir, 'cut', 'cutlist.json')]);
  assert.equal(r.status, 0, r.stderr + r.stdout);
  const rep = report(dir);
  assert.equal(rep.ok, true);
  const sym = rep.checks.filter((c) => c.id === 'symmetry').map((c) => c.item);
  assert.deepEqual(sym, [0, 2], 'items 0 (hook) and 2 (sticker without x) are checked, item 1 (x:56) is not');
  assert.ok(rep.checks.some((c) => c.id === 'frame0' && c.ok));
  assert.equal(rep.contact, 'proof/contact.jpg');
  const contact = join(dir, 'graphics', 'proof', 'contact.jpg');
  const p = await probe(contact);
  assert.equal(p.height, 640);
  assert.equal(p.width, 360 * 3); // one tile per distinct time: 0, 1 and 1.25 (two items share a midpoint)
  assert.equal(existsSync(join(dir, 'graphics', 'proof', 'work')), false, 'work folder is cleaned up');
  if (process.env.ELMO_KEEP_SNAPSHOTS) copyFileSync(contact, process.env.ELMO_KEEP_SNAPSHOTS);
});

test('accent-pack gtatitle and wanted pass the symmetry and frame-0 checks with default placement', { timeout: 300_000 }, () => {
  const dir = reel([
    { component: 'gtatitle', start: 0, end: 1, props: { lines: ['THE GOVERNMENT', 'POSTED GTA 6'], y: 200, instant: true } },
    { component: 'wanted', start: 1, end: 2, props: { fillAt: 1.1, label: 'stealing cars', y: 250 } },
  ]);
  const r = proof(dir);
  const rep = report(dir);
  const bad = rep.checks.filter((c) => !c.ok && ['symmetry', 'frame0'].includes(c.id)).map((c) => `${c.id}:${c.item ?? '-'} ${c.message}`);
  assert.deepEqual(bad, [], r.stderr + r.stdout);
});

test('nothing on screen at frame 0 fails with exit 1 and a message', { timeout: 300_000 }, () => {
  const dir = reel([{ component: 'sticker', start: 1, end: 2, props: { text: 'Late', y: 900 } }]);
  const r = proof(dir);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /FAIL frame0/);
  const rep = report(dir);
  assert.equal(rep.ok, false);
  assert.equal(rep.checks.find((c) => c.id === 'frame0').ok, false);
});

const failingIds = (rep) => rep.checks.filter((c) => !c.ok).map((c) => `${c.id}:${c.item ?? '-'}`).sort();

test('a b-roll clip shorter than its slot writes a failing media check to report.json and exits 1', { timeout: 300_000 }, () => {
  const dir = reel([
    { component: 'hook', start: 0, end: 2, props: { line1: 'Your phone', line2: 'is listening', instant: true } },
    { component: 'cutaway', start: 0.5, end: 2, broll: 'short clip.mp4' },
  ]);
  makeClip(join(dir, 'graphics'), { seconds: 1, name: 'short clip.mp4' });
  const r = proof(dir);
  assert.equal(r.status, 1, r.stderr + r.stdout);
  assert.match(r.stderr, /FAIL media item 1 \(cutaway\)/);
  const rep = report(dir);
  assert.equal(rep.ok, false);
  assert.deepEqual(failingIds(rep), ['media:1']);
  assert.match(rep.checks[0].message, /1\.00s long/);
});

test('an off-centre item and a big non-split item over the face fail with the specific check ids', { timeout: 300_000 }, () => {
  // Item 0: one over-long word overflows the safe width, so the box is off centre.
  // Item 1: a large headline at y 650 covers most of the face zone and runs into the captions.
  const dir = reel([
    { component: 'toptitle', start: 0, end: 2, props: { text: 'Supercalifragilisticexpialidocious Supercalifragilisticexpialidocious', size: 200, y: 300 } },
    { component: 'toptitle', start: 0, end: 2, props: { text: 'big face cover words here for lines', size: 160, y: 650 } },
  ]);
  const r = proof(dir);
  assert.equal(r.status, 1, r.stderr);
  const rep = report(dir);
  const ids = failingIds(rep);
  assert.ok(ids.includes('symmetry:0'), ids.join(', '));
  assert.ok(ids.includes('face:1'), ids.join(', '));
  assert.ok(!ids.includes('face:0') && !ids.includes('symmetry:1'), ids.join(', '));
});
