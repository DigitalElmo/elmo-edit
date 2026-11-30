// Landscape canvas (1920 design grid) and the brand's long-form look. The vertical (1080 grid)
// pipeline must stay exactly as it was.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tmpdir } from './helpers/fixtures.mjs';
import { makeScale, DESIGN_WIDTH, DESIGN_WIDTH_LANDSCAPE } from '../kit/graphics/engine/scale.mjs';
import { normalizeTimeline, LANDSCAPE } from '../kit/graphics/engine/timeline.mjs';
import { validateTimeline } from '../kit/graphics/engine/validate.mjs';
import { COMPONENTS } from '../kit/graphics/components/index.mjs';
import { build, engineContext } from '../kit/graphics/build.mjs';
import { DEFAULT_BRAND, validateBrand, validateLook, brandCss, fontFiles, fontAssets, loadBrand, NO_LOOK_MESSAGE } from '../kit/tools/lib/brand.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const EXAMPLES = join(ROOT, 'kit', 'examples');

const LOOK = {
  name: 'Test look',
  panel: { shape: 'box', radius: 12, border: 2, blur: 20 },
  colours: { bg: '#101820', ink: '#F4F1EA', accent: '#FF6B35', panelBg: '#101820CC' },
  fonts: {
    display: { family: 'Anton', package: 'anton', weights: [400] },
    body: { family: 'Inter', package: 'inter', weights: [500] },
    mono: { family: 'JetBrains Mono', package: 'jetbrains-mono', weights: [700] },
  },
  motion: 'slide',
  positions: { name: 'bl', chapter: 'left' },
};

const brand = (look) => {
  const b = { ...structuredClone(DEFAULT_BRAND), dir: ROOT };
  if (look) b.longform = { look: structuredClone(look) };
  return b;
};

// A brand.json on disk (merged onto DEFAULT_BRAND by loadBrand), with or without a look.
function brandFile(look) {
  const dir = tmpdir();
  const file = join(dir, 'brand.json');
  writeFileSync(file, JSON.stringify({ id: 'test', name: 'Test', ...(look ? { longform: { look } } : {}) }));
  return file;
}

function timelineFile(raw) {
  const dir = tmpdir();
  const file = join(dir, 'timeline.json');
  writeFileSync(file, JSON.stringify(raw));
  return file;
}

// --- scale -----------------------------------------------------------------------------------

test('makeScale: landscape design grid is 1920 wide, vertical stays on 1080', () => {
  assert.equal(DESIGN_WIDTH, 1080);
  assert.equal(DESIGN_WIDTH_LANDSCAPE, 1920);
  assert.equal(makeScale({ width: 1920, fps: 30, orientation: 'landscape' }).K, 1);
  assert.equal(makeScale({ width: 3840, fps: 30, orientation: 'landscape' }).K, 2);
  assert.equal(makeScale({ width: 3840, fps: 30, orientation: 'landscape' }).u(96), 192);
  assert.equal(makeScale({ orientation: 'landscape' }).K, 1, 'landscape with no width is 1920 wide');
  assert.equal(makeScale({ orientation: 'landscape' }).designWidth, 1920);
  // Vertical: exactly as before (no orientation, or 'vertical').
  assert.equal(makeScale({ width: 1440, fps: 30 }).K, 4 / 3);
  assert.equal(makeScale({ width: 1440, fps: 30, orientation: 'vertical' }).K, 4 / 3);
  assert.equal(makeScale().K, 1);
  assert.equal(makeScale().designWidth, 1080);
  assert.equal(makeScale({ width: 1080, fps: 30 }).u(56), 56);
});

// --- timeline ----------------------------------------------------------------------------------

test('landscape timeline is 1920x1080 with K 1 at 1920 and 2 at 3840', () => {
  const T = normalizeTimeline({ orientation: 'landscape', duration: 5, items: [] }, brand(LOOK));
  assert.equal(T.orientation, 'landscape');
  assert.equal(T.width, 1920);
  assert.equal(T.height, 1080);
  assert.equal(T.fps, 30);
  assert.equal(makeScale({ width: T.width, orientation: T.orientation }).K, 1);
  assert.deepEqual(T.zones.titleSafe, { x: 96, y: 54, w: 1728, h: 972 });
  assert.deepEqual(T.titleSafe, T.zones.titleSafe);

  const T4 = normalizeTimeline({ orientation: 'landscape', width: 3840, duration: 5, items: [] }, brand(LOOK));
  assert.equal(T4.width, 3840);
  assert.equal(T4.height, 2160, 'height follows 16:9 when only the width is given');
  assert.equal(makeScale({ width: T4.width, orientation: T4.orientation }).K, 2);
  assert.deepEqual(T4.zones.titleSafe, { x: 192, y: 108, w: 3456, h: 1944 });

  const Th = normalizeTimeline({ orientation: 'landscape', height: 2160, duration: 5, items: [] }, brand(LOOK));
  assert.equal(Th.width, 3840, 'width follows 16:9 when only the height is given');
  assert.deepEqual(LANDSCAPE.titleSafe, { x: 96, y: 54, w: 1728, h: 972 });
});

test('landscape: captions are off by default (long-form captions are a YouTube .srt), but can be switched on', () => {
  const T = normalizeTimeline({ orientation: 'landscape', duration: 5, items: [] }, brand(LOOK));
  assert.equal(T.captions.enabled, false);
  const On = normalizeTimeline({ orientation: 'landscape', duration: 5, items: [], captions: { enabled: true } }, brand(LOOK));
  assert.equal(On.captions.enabled, true);
  assert.ok(On.captions.y > 0 && On.captions.y < On.height, 'switched-on captions sit inside the frame');
  assert.deepEqual(On.captions.zones, []);
});

test('landscape zones: top/lower/center inside titleSafe, and timeline zones still override', () => {
  const T = normalizeTimeline({ orientation: 'landscape', duration: 5, items: [] }, brand(LOOK));
  const ts = T.zones.titleSafe;
  for (const k of ['top', 'lower', 'center']) {
    assert.ok(T.zones[k] >= ts.y && T.zones[k] < ts.y + ts.h, `${k} (${T.zones[k]}) inside titleSafe`);
  }
  const O = normalizeTimeline({ orientation: 'landscape', duration: 5, items: [], zones: { lower: 700 } }, brand(LOOK));
  assert.equal(O.zones.lower, 700);
  assert.deepEqual(O.zones.titleSafe, ts);
});

test('vertical timelines unchanged (no orientation, or orientation "vertical")', () => {
  const raw = { duration: 5, items: [{ component: 'hook', start: 0, end: 1, props: { line1: 'Hi' } }] };
  const T = normalizeTimeline(raw, brand(LOOK));
  assert.ok(!Object.hasOwn(T, 'orientation'), 'vertical T keeps its old shape (no orientation key added)');
  assert.ok(!Object.hasOwn(T, 'titleSafe'));
  assert.equal(T.width, 1080);
  assert.equal(T.height, 1920);
  assert.deepEqual(T.zones, { top: 220, lower: 1450, center: 220 });
  assert.deepEqual(T.captions, { enabled: true, maxWords: 3, maxChars: 18, gap: 0.4, case: 'upper', y: 1250, size: 80, splitY: 868, zones: [] });
  const V = normalizeTimeline({ ...raw, orientation: 'vertical' }, brand(LOOK));
  assert.deepEqual(V, { ...T, orientation: 'vertical' });
  // 1440-wide vertical scales the brand zones on the 1080 grid, as before.
  assert.deepEqual(normalizeTimeline({ ...raw, width: 1440, height: 2560 }, brand()).zones, { top: 293, lower: 1933, center: 293 });
});

test('an unknown orientation is a plain validation error naming the choices', () => {
  const T = normalizeTimeline({ orientation: 'sideways', duration: 5, items: [] }, brand());
  const errs = validateTimeline(T, COMPONENTS);
  assert.equal(errs.length, 1);
  assert.match(errs[0], /orientation/);
  assert.match(errs[0], /"vertical" or "landscape"/);
  assert.match(errs[0], /sideways/);
});

// --- brand look --------------------------------------------------------------------------------

test('DEFAULT_BRAND ships no look and is valid without one', () => {
  assert.equal(DEFAULT_BRAND.longform, undefined);
  assert.deepEqual(validateBrand(brand()), []);
  assert.deepEqual(validateBrand(brand(LOOK)), []);
  assert.deepEqual(validateLook(LOOK), []);
});

test('invalid look shape names the allowed shapes', () => {
  const errs = validateBrand(brand({ ...LOOK, panel: { ...LOOK.panel, shape: 'circle' } }));
  assert.equal(errs.length, 1);
  assert.match(errs[0], /longform\.look\.panel\.shape/);
  assert.match(errs[0], /"box", "pill", "bar" or "none"/);
  assert.match(errs[0], /"circle"/);
});

test('look validation: every field gets a plain message naming what is allowed', () => {
  const bad = {
    name: '',
    panel: { shape: 'box', radius: -1, border: 'thick', blur: null },
    colours: { bg: 'red', ink: '#FFF', accent: '#FF6B35', panelBg: undefined },
    fonts: { display: { family: 'X', weights: [400] }, body: { package: 'inter', weights: [500] }, mono: LOOK.fonts.mono },
    motion: 'spin',
    positions: { name: 'middle', chapter: 'right' },
  };
  const errs = validateLook(bad);
  const has = (re) => assert.ok(errs.some((e) => re.test(e)), `expected an error matching ${re}\n${errs.join('\n')}`);
  has(/longform\.look\.name needs a name/);
  has(/longform\.look\.panel\.radius must be a number, 0 or more/);
  has(/longform\.look\.panel\.border must be a number, 0 or more.*"thick"/);
  has(/longform\.look\.panel\.blur must be a number, 0 or more/);
  has(/longform\.look\.colours\.bg must be a hex colour.*"red"/);
  has(/longform\.look\.colours\.ink must be a hex colour/);
  has(/longform\.look\.colours\.panelBg is missing/);
  has(/longform\.look\.fonts\.display needs a package or a file/);
  has(/longform\.look\.fonts\.body needs a family/);
  has(/longform\.look\.motion must be one of "slide", "fade", "pop", "wipe" or "draw".*"spin"/);
  has(/longform\.look\.positions\.name must be one of "bl", "br", "tl" or "tr".*"middle"/);
  has(/longform\.look\.positions\.chapter must be one of "left" or "centre".*"right"/);
  assert.equal(errs.length, 12);
  // Missing sections are named, not crashed on.
  const empty = validateLook({});
  for (const k of ['name', 'panel', 'colours', 'fonts', 'motion', 'positions']) {
    assert.ok(empty.some((e) => e.includes(`longform.look.${k}`)), `names ${k}`);
  }
  assert.match(validateLook('combo')[0], /longform\.look must be a set of settings/);
});

test('loadBrand rejects a brand.json with a bad look, naming the field', () => {
  const file = brandFile({ ...LOOK, motion: 'spin' });
  assert.throws(() => loadBrand(file), /longform\.look\.motion must be one of/);
  assert.equal(loadBrand(brandFile(LOOK)).longform.look.name, 'Test look');
});

// --- fonts and CSS -------------------------------------------------------------------------------

test('look fonts are bundled only for landscape; vertical CSS and fonts are untouched by a look', () => {
  const plain = brand();
  const withLook = brand(LOOK);
  assert.deepEqual(fontFiles(withLook), fontFiles(plain));
  assert.deepEqual(fontAssets(withLook), fontAssets(plain));
  assert.equal(brandCss(withLook, { K: 1 }), brandCss(plain, { K: 1 }));
  assert.equal(brandCss(withLook, { K: 1, orientation: 'vertical' }), brandCss(plain, { K: 1 }));
  const lf = fontFiles(withLook, { look: true });
  // Inter 500 is already a brand font; Anton 400 and JetBrains Mono 700 too in DEFAULT_BRAND, so give the look a new weight.
  assert.ok(lf.length >= fontFiles(plain).length);
  const extra = { ...LOOK, fonts: { ...LOOK.fonts, body: { family: 'Inter', package: 'inter', weights: [500, 900] } } };
  const files = fontFiles(brand(extra), { look: true });
  assert.ok(files.some((f) => f.family === 'Inter' && f.weight === 900), 'look-only weight is bundled');
  assert.ok(!fontFiles(brand(extra)).some((f) => f.weight === 900), 'not bundled for vertical');
  assert.ok(fontAssets(brand(extra), { look: true }).some((f) => f.file === 'inter-latin-900-normal.woff2'));
});

test('landscape brandCss emits the --lf-* look variables, scaled by K', () => {
  const css = brandCss(brand(LOOK), { K: 2, orientation: 'landscape' });
  for (const v of ['--lf-bg:#101820', '--lf-ink:#F4F1EA', '--lf-accent:#FF6B35', '--lf-panel-bg:#101820CC',
    "--lf-font-display:'Anton', sans-serif", "--lf-font-body:'Inter', sans-serif", "--lf-font-mono:'JetBrains Mono', monospace",
    '--lf-radius:24px', '--lf-border:4px', '--lf-blur:40px']) {
    assert.ok(css.includes(v), `has ${v}`);
  }
  // Safe area in landscape is the title-safe box.
  assert.match(css, /--safe-l:192px/);
  assert.match(css, /--safe-w:3456px/);
  const extra = { ...LOOK, fonts: { ...LOOK.fonts, body: { family: 'Inter', package: 'inter', weights: [900] } } };
  assert.match(brandCss(brand(extra), { orientation: 'landscape' }), /font-family:'Inter';font-weight:900/);
});

test('a timeline titleSafe override reaches both ctx and the --safe-l / --safe-w CSS', async () => {
  const ts = { x: 120, y: 60, w: 1680, h: 960 };
  const T = normalizeTimeline({ orientation: 'landscape', duration: 3, items: [], zones: { titleSafe: ts } }, brand(LOOK));
  const ctx = engineContext(T, brand(LOOK));
  assert.deepEqual(ctx.titleSafe, ts);
  assert.equal(ctx.SAFE_L, 120);
  assert.equal(ctx.SAFE_W, 1680);
  const css = brandCss(brand(LOOK), { K: 1, orientation: 'landscape', titleSafe: ts });
  assert.match(css, /--safe-l:120px;--safe-w:1680px/);
  const out = join(tmpdir(), 'index.html');
  const r = await build({ timeline: timelineFile({ orientation: 'landscape', duration: 3, items: [], zones: { titleSafe: ts } }), brand: brandFile(LOOK), bg: 'transparent', out });
  assert.deepEqual(r.errors, []);
  assert.match(readFileSync(out, 'utf8'), /--safe-l:120px;--safe-w:1680px/);
});

test('landscape brandCss without a look fails with a plain message pointing at the look designer', () => {
  assert.throws(() => brandCss(brand(), { orientation: 'landscape' }), (e) => e.message === NO_LOOK_MESSAGE);
  assert.match(NO_LOOK_MESSAGE, /look designer/);
  assert.match(NO_LOOK_MESSAGE, /no long-form look/);
});

// --- component context ---------------------------------------------------------------------------

test('engineContext gives components orientation, titleSafe and the look', () => {
  const T = normalizeTimeline({ orientation: 'landscape', width: 3840, duration: 5, items: [] }, brand(LOOK));
  const ctx = engineContext(T, brand(LOOK));
  assert.equal(ctx.orientation, 'landscape');
  assert.equal(ctx.K, 2);
  assert.equal(ctx.u(96), 192);
  assert.deepEqual(ctx.titleSafe, { x: 192, y: 108, w: 3456, h: 1944 });
  assert.equal(ctx.look.name, 'Test look');
  assert.equal(ctx.SAFE_L, 192);
  assert.equal(ctx.SAFE_W, 3456);
  assert.equal(ctx.W, 3840);
  assert.equal(ctx.H, 2160);

  const V = normalizeTimeline({ duration: 5, items: [] }, brand(LOOK));
  const vctx = engineContext(V, brand(LOOK));
  assert.equal(vctx.orientation, 'vertical');
  assert.equal(vctx.titleSafe, null);
  assert.equal(vctx.K, 1);
  assert.equal(vctx.SAFE_L, 91);
  assert.equal(vctx.SAFE_W, 884);
});

// --- build ----------------------------------------------------------------------------------------

test('build: a landscape timeline makes a 1920x1080 page with the look variables and look fonts', async () => {
  const extra = { ...LOOK, fonts: { ...LOOK.fonts, body: { family: 'Inter', package: 'inter', weights: [900] } } };
  const tl = timelineFile({ orientation: 'landscape', duration: 3, items: [] });
  const out = join(tmpdir(), 'index.html');
  const r = await build({ timeline: tl, brand: brandFile(extra), bg: 'transparent', out });
  assert.deepEqual(r.errors, []);
  const html = readFileSync(out, 'utf8');
  assert.match(html, /data-width="1920" data-height="1080"/);
  assert.match(html, /--lf-accent:#FF6B35/);
  assert.match(html, /--lf-radius:12px/);
  assert.ok(existsSync(join(dirname(out), 'assets', 'fonts', 'inter-latin-900-normal.woff2')), 'look font copied into the render');
  assert.match(r.summary, /^1920x1080 \(x1\.0000\)/);

  const out4 = join(tmpdir(), 'index.html');
  const r4 = await build({ timeline: timelineFile({ orientation: 'landscape', width: 3840, duration: 3, items: [] }), brand: brandFile(LOOK), bg: 'transparent', out: out4 });
  assert.deepEqual(r4.errors, []);
  const html4 = readFileSync(out4, 'utf8');
  assert.match(html4, /data-width="3840" data-height="2160"/);
  assert.match(html4, /--lf-radius:24px/);
});

test('build: a landscape timeline with no look in the brand stops with the look-designer message', async () => {
  const out = join(tmpdir(), 'index.html');
  const r = await build({ timeline: timelineFile({ orientation: 'landscape', duration: 3, items: [] }), brand: brandFile(null), bg: 'transparent', out });
  assert.deepEqual(r.errors, [NO_LOOK_MESSAGE]);
  assert.ok(!existsSync(out), 'nothing written');
});

test('build: vertical example pages are byte-identical whether or not the brand has a look', async () => {
  for (const name of ['text-cards.json', 'accent.json', 'overlays.json']) {
    const a = join(tmpdir(), 'index.html');
    const b = join(tmpdir(), 'index.html');
    const ra = await build({ timeline: join(EXAMPLES, name), brand: brandFile(null), bg: 'key', out: a });
    const rb = await build({ timeline: join(EXAMPLES, name), brand: brandFile(LOOK), bg: 'key', out: b });
    assert.deepEqual([ra.errors, rb.errors], [[], []]);
    assert.equal(readFileSync(b, 'utf8'), readFileSync(a, 'utf8'), name);
  }
});

// Goldens built by the base commit d2f7b1e (before the landscape canvas existed) with the shipped
// digital-elmo brand and bg key. The current build must reproduce them byte for byte: vertical output
// may not drift. Rebuild them only for a deliberate vertical change. Staged media file names carry a
// hash of the source's absolute path (engine/media.mjs), which differs per checkout, so that one hash
// is masked on both sides.
const maskStagedHash = (html) => html.replace(/(assets\/(?:img|media)\/[^"/]+)-[0-9a-f]{8}(\.[A-Za-z0-9]+")/g, '$1-HASH$2');
test('vertical example pages match the goldens built before the landscape canvas (d2f7b1e)', async () => {
  const GOLD = join(ROOT, 'tests', 'fixtures', 'golden');
  const shipped = join(ROOT, 'brands', 'digital-elmo', 'brand.json');
  for (const [name, words] of [['text-cards', null], ['accent', null], ['media-cards', null], ['hook', 'captions-words.json']]) {
    const out = join(tmpdir(), 'index.html');
    const r = await build({ timeline: join(EXAMPLES, `${name}.json`), words: words ? join(EXAMPLES, words) : undefined, brand: shipped, bg: 'key', out });
    assert.deepEqual(r.errors, [], name);
    assert.equal(maskStagedHash(readFileSync(out, 'utf8')), maskStagedHash(readFileSync(join(GOLD, `${name}.html`), 'utf8')), `${name}: vertical HTML differs from the golden`);
  }
});
