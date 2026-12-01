// Proof clip: validation, window box inside the panel, label + credit in the HTML, muted video, always split.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tmpdir, makeClip } from './helpers/fixtures.mjs';
import { build } from '../kit/graphics/build.mjs';
import { COMPONENTS } from '../kit/graphics/components/index.mjs';
import { proofBox, cropPlacement } from '../kit/graphics/components/proofclip.mjs';
import { captionY } from '../kit/graphics/engine/captions.mjs';
import { splitSpans } from '../kit/tools/lib/filtergraph.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const BRAND = join(ROOT, 'brands', 'digital-elmo');
const clipDir = tmpdir();
const CARD_PNG = join(ROOT, 'kit', 'examples', 'assets', 'test-card.png');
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
  test(`the label line sits under Instagram's top bar and the window fits below it inside the panel (panelH ${panelH})`, async () => {
    const r = await buildItems([pc()], panelH === 840 ? {} : { split: { panelH } });
    assert.deepEqual(r.errors, []);
    const line = r.html.match(/class="pc-line" style="top:(\d+)px;left:(\d+)px;height:(\d+)px/);
    const win = r.html.match(/class="pc-win pc-cover" style="top:(\d+)px;left:(\d+)px;width:(\d+)px;height:(\d+)px"/);
    assert.ok(line && win, 'label line and window');
    const [lineTop, lineLeft, lineH] = line.slice(1).map(Number);
    const [top, left, w, h] = win.slice(1).map(Number);
    assert.equal(lineTop, 150, 'label line starts at the top-bar line');
    assert.equal(lineLeft, left, 'label line lines up with the window');
    assert.ok(top >= lineTop + lineH + 22, 'window under the label line');
    assert.ok(top + h + 12 + 14 <= panelH - 34 + 1, `window ends above the seam (${top + h})`);
    assert.ok(left >= 0 && left + w + 12 + 14 <= 1080, 'window inside the canvas');
    assert.ok(Math.abs(w / h - 16 / 9) < 0.02, '16:9');
    if (panelH === 840) assert.ok(w >= 950, `window uses most of the width (${w})`);
    assert.match(r.html, new RegExp(`<div class="sp-panel" style="height:${panelH}px">`));
  });
}

test('the credit sits in the label line on a solid ink strip (readable on any panel colour)', async () => {
  const r = await buildItems([pc()]);
  assert.match(r.html, /class="pc-line"[^>]*><span class="pc-chip">Receipts<\/span><span class="pc-credit">@someone on X · 24 Nov 2026<\/span><\/div>/);
  assert.match(r.html, /\.pc-line\s*\{[^}]*background:\s*var\(--ink\)/);
});

test('brollCrop: the window takes the box shape and the video is placed so the box fills it', async () => {
  const r = await buildItems([pc({}, { brollCrop: [640, 360, 320, 240] })]);
  assert.deepEqual(r.errors, []);
  const [w, h] = r.html.match(/class="pc-win pc-cover" style="top:\d+px;left:\d+px;width:(\d+)px;height:(\d+)px"/).slice(1).map(Number);
  assert.ok(Math.abs(w / h - 320 / 240) < 0.02, `window has the crop's shape (${w}x${h})`);
  const v = r.html.match(/<video[^>]*id="it0-v"[^>]*style="([^"]*)"/)[1];
  const n = (k) => Number(v.match(new RegExp(`${k}:(-?[\\d.]+)px`))[1]);
  // clip is 1280x720; scale = w / 320, so the box's left edge (640 px) lands on the window's left edge
  const k = w / 320;
  assert.ok(Math.abs(n('width') - 1280 * k) < 1, 'video scaled by the crop');
  assert.ok(Math.abs(n('left') + 640 * k) < 1 && Math.abs(n('top') + 360 * k) < 1, 'crop box at the window corner');
  const bad = await buildItems([pc({}, { brollCrop: [0, 0, 0, 10] })]);
  assert.match(bad.errors.join(), /"brollCrop"/);
});

test('cropPlacement keeps the frame covered and centres the box', () => {
  const c = cropPlacement({ winW: 880, winH: 592, srcW: 1920, srcH: 1080, crop: [1400, 730, 520, 350] });
  assert.ok(c.left <= 0 && c.left + c.width >= 880 - 1e-6 && c.top <= 0 && c.top + c.height >= 592 - 1e-6);
  assert.ok(Math.abs(c.left + 1400 * (880 / 520)) < 1);
});

test('segments: several parts of one clip play back to back in one window that stays up (no exit at the join)', async () => {
  const r = await buildItems([pc({}, { start: 0.5, end: 3, segments: [[0, 1.5], [2, 3]] })]);
  assert.deepEqual(r.errors, []);
  const vids = [...r.html.matchAll(/<video id="(it0-v\d*)"[^>]*data-start="([\d.]+)" data-duration="([\d.]+)"(?: data-media-start="([\d.]+)")? data-track-index="(\d+)"/g)];
  assert.equal(vids.length, 2);
  assert.deepEqual(vids.map((m) => [m[1], Number(m[2]), Number(m[3]), Number(m[4] ?? 0), Number(m[5])]), [['it0-v', 0.5, 1.5, 0, 20], ['it0-v1', 2, 1, 2, 20]]);
  // one window, one entry and one exit for the whole item
  assert.equal((r.html.match(/class="pc-win/g) ?? []).length, 1);
  assert.equal((r.html.match(/tl\.exit\("#it0 \.pc-line, #it0 \.pc-win"/g) ?? []).length, 1);
  assert.match(r.html, /tl\.exit\("#it0 \.pc-line, #it0 \.pc-win", \{[^}]*\}, 2\.8/);
});

test('segments are checked: pairs, no brollStart with them, and they must add up to the item length', async () => {
  assert.match((await buildItems([pc({}, { segments: [[2, 1]] })])).errors.join(), /part 1 must start/);
  assert.match((await buildItems([pc({}, { segments: [[0, 2]], brollStart: 1 })])).errors.join(), /either "brollStart" or "segments"/);
  assert.match((await buildItems([pc({}, { segments: [[0, 1]] })])).errors.join(), /add up to 1\.00s but the item lasts 2\.00s; set "end" to 2\.00/);
  assert.match((await buildItems([pc({}, { start: 0, end: 3, segments: [[0, 1], [2.5, 4.5]] })])).errors.join(), /part 2 ends at 4\.5s but b-roll/);
});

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

test('touching split cards cut straight from one to the next (no fade out, no slide in at the join)', async () => {
  const r = await buildItems([pc({}, { start: 0.5, end: 2 }), pc({}, { start: 2, end: 3.5 }), { component: 'receipt', start: 3.5, end: 3.9, props: { split: true, image: CARD_PNG } }], { duration: 4 });
  assert.deepEqual(r.errors, []);
  assert.match(r.html, /tl\.exit\("#it0 \.pc-line, #it0 \.pc-win", \{opacity:0, duration:0\.001\}, 1\.9980\);/, 'first clip is gone by the join frame');
  assert.match(r.html, /tl\.fromTo\("#it0 \.pc-line", \{opacity:0, x:-40\}/, 'first clip still slides in (nothing before it)');
  assert.match(r.html, /tl\.fromTo\("#it1 \.pc-line, #it1 \.pc-win", \{opacity:0\}, \{opacity:1, duration:0\.001\}, 1\.9980\);/, 'second clip is up on the join frame');
  assert.doesNotMatch(r.html, /tl\.fromTo\("#it1 \.pc-line", \{opacity:0, x/);
  assert.match(r.html, /tl\.exit\("#it1 \.pc-line, #it1 \.pc-win", \{opacity:0, duration:0\.001\}, 3\.4980\);/);
  assert.doesNotMatch(r.html, /tl\.fromTo\("#it2 \.rc-crop"/, 'the receipt after it cuts in too');
  assert.match(r.html, /tl\.exit\("#it2 \.rc-split"/, 'the last card still fades out');
});
