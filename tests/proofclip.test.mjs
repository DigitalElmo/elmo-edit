// Proof clip: validation, window box inside the panel, label + credit in the HTML, muted video, always split.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tmpdir, makeClip } from './helpers/fixtures.mjs';
import { build } from '../kit/graphics/build.mjs';
import { COMPONENTS } from '../kit/graphics/components/index.mjs';
import { proofBox } from '../kit/graphics/components/proofclip.mjs';
import { captionY } from '../kit/graphics/engine/captions.mjs';
import { splitSpans } from '../kit/tools/lib/filtergraph.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const BRAND = join(ROOT, 'brands', 'digital-elmo');
const clipDir = tmpdir();
const CLIP = makeClip(clipDir, { seconds: 3, width: 1280, height: 720, tone: false, name: 'proof.mp4' });

async function buildItems(items, { split, duration = 4 } = {}) {
  const dir = tmpdir();
  mkdirSync(join(dir, 'out'), { recursive: true });
  writeFileSync(join(dir, 'timeline.json'), JSON.stringify({ fps: 30, width: 1080, height: 1920, duration, items, ...(split ? { split } : {}) }));
  const r = await build({ timeline: join(dir, 'timeline.json'), brand: BRAND, bg: 'transparent', out: join(dir, 'out', 'index.html'), noCaptions: true });
  return { ...r, html: r.errors.length ? '' : readFileSync(r.outPath, 'utf8') };
}
const pc = (props = {}, extra = {}) => ({ component: 'proofclip', start: 1, end: 3, broll: CLIP, credit: '@someone on X · 24 Nov 2026', props, ...extra });

test('a proof clip without broll or without credit is refused with a plain message', async () => {
  const a = await buildItems([pc({}, { broll: undefined })]);
  assert.match(a.errors.join('\n'), /needs b-roll/);
  const b = await buildItems([pc({}, { credit: undefined })]);
  assert.match(b.errors.join('\n'), /needs "credit"/);
  const c = await buildItems([pc({}, { credit: '   ' })]);
  assert.match(c.errors.join('\n'), /needs "credit"/);
});

test('bad label, sound and fit are refused', async () => {
  assert.match((await buildItems([pc({ fit: 'stretch' })])).errors.join(), /"fit"/);
  assert.match((await buildItems([pc({ sound: 'yes' })])).errors.join(), /"sound"/);
  assert.match((await buildItems([pc({ label: '' })])).errors.join(), /"label"/);
});

test('proofBox: the largest 16:9 window that fits', () => {
  const wide = proofBox({ room: 760, safeW: 800, chrome: 200 });
  assert.equal(wide.winW, 800); assert.equal(wide.winH, 450); assert.equal(wide.height, 650);
  const tall = proofBox({ room: 400, safeW: 800, chrome: 200 });
  assert.ok(Math.abs(tall.winW / tall.winH - 16 / 9) < 0.02);
  assert.ok(tall.height <= 400);
});

for (const panelH of [840, 500]) {
  test(`the window, chip and credit fit inside the panel (panelH ${panelH})`, async () => {
    const r = await buildItems([pc()], panelH === 840 ? {} : { split: { panelH } });
    assert.deepEqual(r.errors, []);
    const num = (re) => Number(r.html.match(re)[1]);
    const chipTop = num(/class="pc-chip" style="top:(\d+)px/);
    const win = r.html.match(/class="pc-win pc-cover" style="top:(\d+)px;left:(\d+)px;width:(\d+)px;height:(\d+)px"/);
    const credTop = num(/class="pc-credit" style="top:(\d+)px/);
    assert.ok(win, 'window box');
    const [top, left, w, h] = win.slice(1).map(Number);
    assert.ok(chipTop >= 40 - 1, `chip below the top margin (${chipTop})`);
    assert.ok(credTop + 46 <= panelH - 40, `credit ends inside the panel margin (${credTop})`);
    assert.ok(top + h + 12 <= credTop, 'credit under the window');
    assert.ok(left >= 0 && left + w + 12 + 14 <= 1080, 'window inside the canvas');
    assert.ok(Math.abs(w / h - 16 / 9) < 0.02, '16:9');
    assert.match(r.html, new RegExp(`<div class="sp-panel" style="height:${panelH}px">`));
  });
}

test('label (default and custom), credit text and a muted video appear in the HTML; contain letterboxes', async () => {
  const d = await buildItems([pc()]);
  assert.match(d.html, /class="pc-chip"[^>]*>Receipts</);
  assert.match(d.html, /@someone on X · 24 Nov 2026/);
  const v = d.html.match(/<video[^>]*id="it0-v"[^>]*>/)[0];
  assert.match(v, /\smuted\s/);
  assert.match(v, /data-track-index="20"/);
  const c = await buildItems([pc({ label: 'Proof', fit: 'contain', sound: true })]);
  assert.match(c.html, /class="pc-chip"[^>]*>Proof</);
  assert.match(c.html, /pc-win pc-contain/);
  assert.match(c.html, /<video[^>]*\smuted\s/, 'still muted in the graphics render when sound is true');
});

test('a clip shorter than its item is accepted (it holds its last frame)', async () => {
  const r = await buildItems([pc({}, { start: 0.5, end: 3.9 })]);
  assert.deepEqual(r.errors, []);
});

test('a proof clip always counts as split: panel, caption zone, encode span', async () => {
  const r = await buildItems([pc()]);
  assert.match(r.html, /id="sp0"/);
  const T = { captions: { y: 1250, splitY: 868 }, items: [{ component: 'proofclip', start: 1, end: 3, props: {} }] };
  assert.equal(captionY(2, T).y, 868);
  assert.deepEqual(splitSpans(T.items), [[1, 3]]);
  assert.ok(COMPONENTS.proofclip.defaults.split);
});

test('a credit longer than 48 characters warns that the date may be cut off; a short one does not', async (t) => {
  const warn = t.mock.method(console, 'warn', () => {});
  await buildItems([pc({}, { credit: '@someone_with_a_very_long_handle on X, posted 24 November 2026' })]);
  assert.ok(warn.mock.calls.some((c) => /date may be cut off/.test(String(c.arguments[0]))));
  warn.mock.resetCalls();
  await buildItems([pc()]);
  assert.ok(!warn.mock.calls.some((c) => /cut off/.test(String(c.arguments[0]))));
});

test('validateMedia: a proof clip shorter than its item passes, but a corrupt clip or a brollStart past the end errors', async () => {
  const { validateMedia } = await import('../kit/graphics/engine/validate.mjs');
  const { normalizeTimeline } = await import('../kit/graphics/engine/timeline.mjs');
  const { loadBrand } = await import('../kit/tools/lib/brand.mjs');
  const dir = tmpdir();
  makeClip(dir, { seconds: 2, width: 320, height: 180, name: 'p.mp4', tone: false });
  writeFileSync(join(dir, 'bad.mp4'), 'not a video');
  const T = (extra) => normalizeTimeline({ duration: 20, items: [{ component: 'proofclip', start: 0, end: 6, credit: '@a, 1 Nov', props: {}, ...extra }] }, loadBrand(BRAND));
  const opts = { baseDir: dir };
  assert.deepEqual(await validateMedia(T({ broll: 'p.mp4' }), COMPONENTS, opts), []);
  const corrupt = await validateMedia(T({ broll: 'bad.mp4' }), COMPONENTS, opts);
  assert.equal(corrupt.length, 1); assert.match(corrupt[0], /cannot read b-roll/);
  const past = await validateMedia(T({ broll: 'p.mp4', brollStart: 5 }), COMPONENTS, opts);
  assert.equal(past.length, 1, 'brollStart past the clip end must error');
});
