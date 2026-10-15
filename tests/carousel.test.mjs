import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdirSync, writeFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tmpdir } from './helpers/fixtures.mjs';
import { COMPONENTS } from '../kit/graphics/components/index.mjs';
import { bandFit } from '../kit/graphics/components/receipt.mjs';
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
  assert.match(readFileSync(b, 'utf8'), /__instantTl\(tl, /);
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
  const t1 = slideTimeline(ok.carousel, ok.carousel.slides[0], 0, { pad: 0.5 });
  assert.equal(t1.duration, 6.5);
  assert.equal(t1.items[0].start, 0);
  assert.equal(t1.items[0].end, 6.5);
  const t2 = slideTimeline(ok.carousel, ok.carousel.slides[1], 1, { pad: 0.5 });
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
