import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdirSync, writeFileSync, existsSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tmpdir } from './helpers/fixtures.mjs';
import { COMPONENTS } from '../kit/graphics/components/index.mjs';
import { bandFit } from '../kit/graphics/components/receipt.mjs';
import { readdirSync } from 'node:fs';
import { build } from '../kit/graphics/build.mjs';
import { dispatch, commands } from '../kit/tools/elmo.mjs';
import { slugify, parseCarousel, slideTimeline, checkOutDir } from '../kit/tools/carousel.mjs';
import { makeScale } from '../kit/graphics/engine/scale.mjs';
import { makeIcons, esc, jsLiteral } from '../kit/graphics/engine/html.mjs';
import { colorVar } from '../kit/graphics/engine/colors.mjs';
import { DEFAULT_BRAND, safeLeft } from '../kit/tools/lib/brand.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const EXAMPLES = join(ROOT, 'kit', 'examples');
const BRAND = join(ROOT, 'brands', 'digital-elmo');

function ctx(size) {
  const b = { ...structuredClone(DEFAULT_BRAND), dir: ROOT };
  const { u, q } = makeScale({ width: 1080, fps: 30 });
  return {
    u, q, esc, jsLiteral, colorVar, sel: '#it0', idx: 0, id: 'it0', brand: b, W: 1080, H: 1350,
    SAFE_L: u(safeLeft(b)), SAFE_W: u(b.layout.safeWidth), zones: { top: 100, lower: 900, center: 300 }, icons: makeIcons(u),
    placeholder: () => '<div class="ph"></div>', asset: (s) => `assets/img/${s}`, assetSize: () => ({ width: 600, height: 600 }),
  };
}
const receipt = (props, c = ctx()) => COMPONENTS.receipt.render({ start: 0, end: 3, idx: 0, props: { ...COMPONENTS.receipt.defaults, ...props } }, c);

test('bandFit: the band rows fill the card height exactly (no cover crop)', () => {
  const r = bandFit({ natW: 1080, natH: 1920, band: [640, 1300], cardW: 956, cardH: 533 });
  assert.equal(r.widthLimited, false);
  assert.ok(Math.abs(r.k - 533 / 660) < 1e-9);
  assert.ok(Math.abs(r.top - -640 * r.k) < 1e-9, 'row y0 sits at the top edge');
  assert.ok(Math.abs(r.top + 1300 * r.k - 533) < 1e-9, 'row y1 sits at the bottom edge');
  assert.ok(r.width <= 956);
});

test('bandFit: a band wider than the card scales to the card width and reports it', () => {
  const r = bandFit({ natW: 1000, natH: 3000, band: [100, 200], cardW: 500, cardH: 600 });
  assert.equal(r.widthLimited, true);
  assert.ok(Math.abs(r.width - 500) < 1e-9);
});

test('receipt band: no cover crop, image positioned by percentages', () => {
  const { html, warnings } = receipt({ image: 'a.png', band: [100, 550] });
  assert.match(html, /class="rc-band"/);
  assert.doesNotMatch(html, /object-position/);
  assert.equal((warnings ?? []).length, 0);
  assert.doesNotMatch(receipt({ image: 'a.png' }).html, /rc-band/);
});

test('receipt band: validation names the problem; band past the image end warns', () => {
  const v = COMPONENTS.receipt.validate;
  assert.match(v({ image: 'a.png', band: [10] }).join(), /band/);
  assert.match(v({ image: 'a.png', band: 'x' }).join(), /band/);
  assert.match(v({ image: 'a.png', band: [300, 100] }).join(), /band/);
  assert.match(v({ image: 'a.png', band: [-5, 100] }).join(), /band/);
  assert.match(v({ image: 'a.png', band: [0, NaN] }).join(), /band/);
  assert.deepEqual(v({ image: 'a.png', band: [100, 400] }), []);
  const w = receipt({ image: 'a.png', band: [100, 900] }).warnings;
  assert.match(w[0], /^item 0 \(receipt\): band/);
});

test('build: solid brand backgrounds paper, primary and ink', async () => {
  const dir = tmpdir();
  const tl = join(dir, 't.json');
  writeFileSync(tl, JSON.stringify({ width: 1080, height: 1350, duration: 2, items: [{ component: 'sticker', start: 0, end: 2, props: { text: 'Hi' } }] }));
  for (const bg of ['paper', 'primary', 'ink']) {
    const out = join(dir, bg, 'index.html');
    const r = await build({ timeline: tl, brand: BRAND, bg, out });
    assert.deepEqual(r.errors, []);
    const html = readFileSync(out, 'utf8');
    assert.match(html, new RegExp(`bg-fill bg-${bg}`));
    assert.match(html, new RegExp(`html, body \\{ background: var\\(--${bg}\\)`));
  }
  const bad = await build({ timeline: tl, brand: BRAND, bg: 'nope.mp4', out: join(dir, 'x', 'index.html') });
  assert.match(bad.errors.join(), /background video not found/);
});

test('build instantAll: entry tweens are written as end-state sets at 0; exits and loops stay', async () => {
  const dir = tmpdir();
  const tl = join(dir, 't.json');
  writeFileSync(tl, JSON.stringify({ width: 1080, height: 1350, duration: 3, items: [{ component: 'stat', start: 0, end: 3, props: { value: 12, tag: 'T' } }] }));
  const a = join(dir, 'a', 'index.html');
  const b = join(dir, 'b', 'index.html');
  await build({ timeline: tl, brand: BRAND, bg: 'paper', out: a });
  await build({ timeline: tl, brand: BRAND, bg: 'paper', out: b, instantAll: true });
  assert.doesNotMatch(readFileSync(a, 'utf8'), /__instantTl\(/);
  assert.match(readFileSync(b, 'utf8'), /__instantTl\(tl\)/);
});

test('slugify and output-dir rules', () => {
  assert.equal(slugify('Sony is  COOKED!', 3), 'sony-is-cooked');
  assert.equal(slugify('', 3), 'slide-3');
  assert.equal(slugify('日本', 2), 'slide-2');
  const d = tmpdir();
  assert.doesNotThrow(() => checkOutDir(join(d, 'new'), false));
  mkdirSync(join(d, 'empty'));
  assert.doesNotThrow(() => checkOutDir(join(d, 'empty'), false));
  mkdirSync(join(d, 'full'));
  writeFileSync(join(d, 'full', 'x.txt'), '1');
  assert.throws(() => checkOutDir(join(d, 'full'), false), /not empty.*--force/);
  assert.doesNotThrow(() => checkOutDir(join(d, 'full'), true));
});

test('parseCarousel: defaults, slide-1 instant, validation', () => {
  const ok = parseCarousel({ slides: [{ title: 'One', items: [{ component: 'hook', props: { line1: 'A' } }] }, { title: 'Two', items: [{ component: 'stamp', start: 0.2, end: 2, props: { line1: 'B' } }] }] });
  assert.deepEqual(ok.errors, []);
  assert.equal(ok.carousel.width, 1080);
  assert.equal(ok.carousel.height, 1350);
  assert.equal(ok.carousel.background, 'paper');
  const t1 = slideTimeline(ok.carousel, ok.carousel.slides[0], 0);
  assert.equal(t1.duration, 6);
  assert.equal(t1.items[0].start, 0);
  assert.equal(t1.items[0].end, 6);
  const t2 = slideTimeline(ok.carousel, ok.carousel.slides[1], 1);
  assert.equal(t2.items[0].end, 2);
  for (const [raw, re] of [
    [{ slides: [] }, /slides/],
    [{ slides: [{ title: 'x' }] }, /slide 1.*items/],
    [{ background: 'pink', slides: [{ items: [{ component: 'hook' }] }] }, /background/],
    [{ slides: [{ items: [{}] }] }, /slide 1.*item 0.*component/],
    [{ slides: [{ duration: -1, items: [{ component: 'hook' }] }] }, /slide 1.*duration/],
  ]) assert.match(parseCarousel(raw).errors.join('\n'), re);
});

test('the shipped example parses, uses a band receipt, and carousel is registered', () => {
  const raw = JSON.parse(readFileSync(join(EXAMPLES, 'carousel.json'), 'utf8'));
  const r = parseCarousel(raw);
  assert.deepEqual(r.errors, []);
  assert.ok(r.carousel.slides.length >= 2 && r.carousel.slides.length <= 3);
  assert.ok(r.carousel.slides.some((s) => s.items.some((i) => i.component === 'receipt' && Array.isArray(i.props.band))));
  assert.ok(Object.hasOwn(commands, 'carousel'));
  assert.equal(existsSync(join(EXAMPLES, 'assets', 'test-card.png')), true);
});

test('slideTimeline makes asset paths absolute against the carousel folder (receipt image, broll)', () => {
  const c = parseCarousel({ slides: [{ items: [{ component: 'receipt', props: { image: 'assets/a.png', title: 'plain' } }, { component: 'cutaway', broll: 'b/c.mp4', props: {} }] }] }).carousel;
  const t = slideTimeline(c, c.slides[0], 0, { baseDir: '/x/my folder' });
  assert.equal(t.items[0].props.image, resolve('/x/my folder', 'assets/a.png'));
  assert.equal(t.items[1].broll, resolve('/x/my folder', 'b/c.mp4'));
});

test('checkOutDir: a file path gives a clear error', () => {
  const d = tmpdir();
  writeFileSync(join(d, 'f'), '1');
  assert.throws(() => checkOutDir(join(d, 'f'), true), /is a file, not a folder/);
});

test('receipt band: start row past the image end warns', () => {
  assert.match(receipt({ image: 'a.png', band: [700, 800] }).warnings.join(), /band starts at row 700/);
});

test('every component exit tween is written tl.exit (never tl.to near the end)', () => {
  const dir = join(ROOT, 'kit', 'graphics', 'components');
  for (const f of readdirSync(dir).filter((x) => x.endsWith('.mjs') && x !== 'index.mjs')) {
    for (const [n, line] of readFileSync(join(dir, f), 'utf8').split('\n').entries()) {
      assert.doesNotMatch(line, /tl\.to\(.*q\(end - /, `${f}:${n + 1} uses tl.to for an exit; use tl.exit`);
    }
  }
});

test('noExit build: tl.exit is a no-op on the page', async () => {
  const dir = tmpdir();
  const tl = join(dir, 't.json');
  writeFileSync(tl, JSON.stringify({ width: 1080, height: 1350, duration: 2, items: [{ component: 'sticker', start: 0, end: 2, props: { text: 'Hi' } }] }));
  await build({ timeline: tl, brand: BRAND, bg: 'paper', out: join(dir, 'a', 'index.html'), noExit: true });
  await build({ timeline: tl, brand: BRAND, bg: 'paper', out: join(dir, 'b', 'index.html') });
  assert.match(readFileSync(join(dir, 'a', 'index.html'), 'utf8'), /tl\.exit = \(\) => tl;/);
  assert.match(readFileSync(join(dir, 'b', 'index.html'), 'utf8'), /tl\.exit = \(t, to, pos\) => tl\.to/);
});

// ---- stacked screenshots (receipt `images`) ----
import { stackFit, STACK_GAP } from '../kit/graphics/components/receipt.mjs';

test('stackFit: one common width, heights + gaps fit the room, never wider than the card', () => {
  const sizes = [{ natW: 1000, natH: 3000 }, { natW: 500, natH: 800, band: [100, 500] }];
  const f = stackFit({ sizes, cardW: 900, roomH: 800, gap: 12 });
  assert.ok(f.width <= 900);
  assert.ok(f.heights.reduce((a, b) => a + b, 0) + 12 <= 800 + 1e-6);
  assert.ok(Math.abs(f.heights[0] - 3 * f.width) < 1e-6);
  assert.ok(Math.abs(f.heights[1] - 0.8 * f.width) < 1e-6, 'band rows set the crop height');
  assert.ok(f.warnings.some((w) => /scaled down/.test(w)));
  const roomy = stackFit({ sizes: [{ natW: 1000, natH: 300 }, { natW: 1000, natH: 300 }], cardW: 900, roomH: 2000, gap: 12 });
  assert.equal(roomy.width, 900);
  assert.deepEqual(roomy.warnings, []);
});

test('stackFit: warns when a crop would drop under 160 px', () => {
  const f = stackFit({ sizes: Array(4).fill({ natW: 1000, natH: 1000 }), cardW: 900, roomH: 500, gap: STACK_GAP });
  assert.ok(f.warnings.some((w) => /160/.test(w)));
});

test('receipt images: validation', () => {
  const v = COMPONENTS.receipt.validate;
  const two = [{ image: 'a.png' }, { image: 'b.png', band: [0, 100] }];
  assert.deepEqual(v({ images: two }), []);
  assert.match(v({ image: 'a.png', images: two }).join(), /not both/);
  assert.match(v({ images: [{ image: 'a.png' }] }).join(), /2 to 4/);
  assert.match(v({ images: Array(5).fill({ image: 'a.png' }) }).join(), /2 to 4/);
  assert.match(v({ images: [{ image: 'a.png' }, { image: 'b.mp4' }] }).join(), /entry 2.*\.png/);
  assert.match(v({ images: [{ image: 'a.png' }, { image: 'b.png', band: [5] }] }).join(), /entry 2.*band/);
  assert.match(v({}).join(), /"image"/);
  assert.deepEqual(COMPONENTS.receipt.assets({ images: two }), ['a.png', 'b.png']);
});

test('receipt images: renders one card with each crop, title and source once', () => {
  const { html, warnings } = receipt({ images: [{ image: 'a.png', band: [0, 200] }, { image: 'b.png', band: [100, 400] }], title: 'T', source: 'S' });
  assert.equal((html.match(/class="rc-crop"/g) ?? []).length, 2);
  assert.equal((html.match(/rc-head/g) ?? []).length, 1);
  assert.equal((html.match(/rc-src/g) ?? []).length, 1);
  assert.deepEqual(warnings, []);
});

test('receipt images in a split panel: tall crops shrink together to fit the room, card height reported', () => {
  const c = { ...ctx(), room: 700, assetSize: () => ({ width: 1000, height: 3000 }) };
  const lay = COMPONENTS.receipt.splitLayout({ images: [{ image: 'a.png' }, { image: 'b.png' }], title: 'T' }, c);
  assert.ok(lay.height <= 700 + 1, `card ${lay.height} fits room 700`);
  assert.ok(lay.props.stackHeight > 0 && lay.props.stackHeight < 700);
  const r = COMPONENTS.receipt.render({ start: 0, end: 3, idx: 0, props: { ...COMPONENTS.receipt.defaults, images: [{ image: 'a.png' }, { image: 'b.png' }], title: 'T', ...lay.props } }, c);
  assert.match(r.warnings.join(), /scaled down/);
});
