import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync, existsSync } from 'node:fs';
import { join, sep } from 'node:path';
import { tmpdir } from './helpers/fixtures.mjs';
import { elmoHome } from '../kit/tools/lib/paths.mjs';
import { loadBrand, validateBrand, brandCss, exampleBrandNotice, EXAMPLE_BRAND_NOTICE, EXAMPLE_MARKER, fontFiles, fontAssets, safeLeft, DEFAULT_BRAND } from '../kit/tools/lib/brand.mjs';

function withHome(fn) {
  const home = tmpdir();
  const prev = process.env.ELMO_HOME;
  process.env.ELMO_HOME = home;
  try { return fn(home); } finally {
    if (prev === undefined) delete process.env.ELMO_HOME; else process.env.ELMO_HOME = prev;
  }
}

test('elmoHome honours ELMO_HOME', () => {
  withHome((home) => assert.equal(elmoHome(), home));
});

test('shipped brand loads with defaults and absolute dir', () => withHome(() => {
  const b = loadBrand();
  assert.equal(b.colors.primary, '#2447FF');
  assert.equal(b.colors.key, '#FF00FF');
  assert.equal(b.canvas.width, 1080);
  assert.deepEqual(b.layout.faceZone, [600, 1230]);
  assert.equal(b.captions.maxWords, 3);
  assert.ok(b.dir.startsWith('/') || /^[A-Za-z]:/.test(b.dir));
  assert.deepEqual(validateBrand(b), []);
}));

test('explicit path override merges deeply onto defaults', () => withHome(() => {
  const d = tmpdir();
  writeFileSync(join(d, 'brand.json'), JSON.stringify({ id: 'mine', colors: { primary: '#112233' }, layout: { captionY: 1300 } }));
  const b = loadBrand(d);
  assert.equal(b.colors.primary, '#112233');
  assert.equal(b.colors.ink, DEFAULT_BRAND.colors.ink);
  assert.equal(b.layout.captionY, 1300);
  assert.equal(b.layout.safeWidth, 884);
  assert.equal(b.dir, d);
}));

test('user brand id and activeBrand config resolve from ELMO_HOME', () => withHome((home) => {
  mkdirSync(join(home, 'brands', 'zed'), { recursive: true });
  writeFileSync(join(home, 'brands', 'zed', 'brand.json'), JSON.stringify({ id: 'zed', handle: '@zed' }));
  assert.equal(loadBrand('zed').handle, '@zed');
  writeFileSync(join(home, 'config.json'), JSON.stringify({ activeBrand: 'zed' }));
  assert.equal(loadBrand().handle, '@zed');
}));

test('validateBrand catches bad hex, missing colour, bad font, inverted faceZone', () => {
  const b = structuredClone(DEFAULT_BRAND);
  b.colors.primary = 'blue';
  delete b.colors.paper;
  b.fonts.display.family = '';
  b.layout.faceZone = [1230, 600];
  const errs = validateBrand(b).join('\n');
  assert.match(errs, /colors\.primary/);
  assert.match(errs, /colors\.paper/);
  assert.match(errs, /fonts\.display/);
  assert.match(errs, /faceZone/);
  const c = structuredClone(DEFAULT_BRAND);
  c.layout.faceZone = [600, 5000];
  assert.match(validateBrand(c).join('\n'), /faceZone/);
});

test('loadBrand throws on invalid brand', () => withHome(() => {
  const d = tmpdir();
  writeFileSync(join(d, 'brand.json'), JSON.stringify({ colors: { ink: 'nope' } }));
  assert.throws(() => loadBrand(d), /colors\.ink/);
}));

test('safeLeft is 91 for defaults', () => {
  assert.equal(safeLeft(DEFAULT_BRAND), 91);
});

test('brandCss has tokens and Inter Tight 800 font-face whose file exists', () => withHome(() => {
  const b = loadBrand();
  const css = brandCss(b, { K: 1 });
  assert.match(css, /--primary:#2447FF/);
  assert.match(css, /--safe-l:91px/);
  assert.match(css, /--safe-w:884px/);
  assert.match(css, /@font-face\{[^}]*font-family:'Inter Tight'[^}]*font-weight:800[^}]*url\('assets\/fonts\/inter-tight-latin-800-normal\.woff2'\)/);
  assert.match(brandCss(b, { K: 2 }), /--safe-l:182px/);
  const files = fontFiles(b);
  const it = files.find((f) => f.family === 'Inter Tight' && f.weight === 800);
  assert.ok(it && existsSync(it.src));
  for (const f of files) assert.ok(existsSync(f.src), f.src);
  assert.ok(files.find((f) => f.family === 'Inter' && f.weight === 500));
  assert.ok(files.find((f) => f.family === 'Inter' && f.weight === 700));
  assert.ok(files.find((f) => f.family === 'JetBrains Mono' && f.weight === 700));
  assert.ok(files.find((f) => f.family === 'Anton' && f.weight === 400));
}));

test('activeBrand that does not resolve throws Brand not found', () => withHome((home) => {
  writeFileSync(join(home, 'config.json'), JSON.stringify({ activeBrand: 'ghost' }));
  assert.throws(() => loadBrand(), /Brand not found: ghost/);
}));

test('brandCss escapes quotes and backslashes in font family names', () => {
  const b = structuredClone(DEFAULT_BRAND);
  b.dir = tmpdir();
  b.fonts.display = { family: "O'Brien\\Sans", file: 'x.woff2', weights: [800] };
  const css = brandCss(b);
  assert.ok(css.includes("--f-display:'O\\'Brien\\\\Sans', sans-serif"), css);
  assert.ok(css.includes("font-family:'O\\'Brien\\\\Sans'"));
});

test('bare loadBrand argument is an id, not a path in cwd', () => withHome(() => {
  const d = tmpdir();
  mkdirSync(join(d, 'digital-elmo'));
  writeFileSync(join(d, 'digital-elmo', 'brand.json'), JSON.stringify({ handle: '@impostor' }));
  const prev = process.cwd();
  process.chdir(d);
  try {
    assert.notEqual(loadBrand('digital-elmo').handle, '@impostor');
    assert.equal(loadBrand(`.${sep}digital-elmo`).handle, '@impostor');
    writeFileSync(join(d, 'mine.json'), JSON.stringify({ handle: '@file' }));
    assert.equal(loadBrand('mine.json').handle, '@file');
  } finally { process.chdir(prev); }
}));

test('fontAssets gives unique file names when basenames collide', () => {
  const b = structuredClone(DEFAULT_BRAND);
  b.dir = tmpdir();
  b.fonts.display = { family: 'Brand Display', file: join('a', 'font.woff2'), weights: [800] };
  b.fonts.accent = { family: 'Brand Accent', file: join('b', 'font.woff2'), weights: [400] };
  const files = fontAssets(b).map((f) => f.file);
  assert.equal(new Set(files).size, files.length);
  assert.ok(files.includes('font.woff2'));
  assert.ok(files.includes('brand-accent-font.woff2'));
  const css = brandCss(b);
  assert.match(css, /url\('assets\/fonts\/brand-accent-font\.woff2'\)/);
});

test('reel snapshot <kitRoot>/brand/brand.json wins when no brand is named', () => withHome((home) => {
  const kit = tmpdir();
  mkdirSync(join(kit, 'brand'));
  writeFileSync(join(kit, 'brand', 'brand.json'), JSON.stringify({ handle: '@snapshot' }));
  writeFileSync(join(home, 'config.json'), JSON.stringify({ activeBrand: 'ghost' }));
  assert.equal(loadBrand(undefined, { kitRoot: kit }).handle, '@snapshot');
  assert.equal(loadBrand('digital-elmo', { kitRoot: kit }).handle, '@digital_elmo'); // explicit arg first
}));

test('nothing resolves: error names every place tried', () => withHome(() => {
  const kit = tmpdir();
  assert.throws(() => loadBrand(undefined, { kitRoot: kit, repoRoot: tmpdir() }), (e) => {
    assert.match(e.message, /No brand found/);
    assert.ok(e.message.includes(join(kit, 'brand', 'brand.json')));
    assert.match(e.message, /config\.json/);
    assert.match(e.message, /digital-elmo/);
    return true;
  });
}));

test('brand text token defaults to white and reaches the CSS', () => {
  assert.equal(DEFAULT_BRAND.colors.text, '#FFFFFF');
  assert.match(brandCss({ ...structuredClone(DEFAULT_BRAND), dir: tmpdir() }), /--text:#FFFFFF/);
});

test('brandCss escapes quotes and backslashes in font family names', () => {
  const b = structuredClone(DEFAULT_BRAND);
  b.dir = '/x';
  b.fonts.display.family = "Bob's \\ Font";
  const css = brandCss(b);
  assert.ok(css.includes("--f-display:'Bob\\'s \\\\ Font', sans-serif"), css);
  assert.ok(css.includes("@font-face{font-family:'Bob\\'s \\\\ Font'"), css);
});

test('example-brand notice: only when the shipped example is reached by default', () => withHome((home) => {
  const roots = { kitRoot: join(home, 'nokit'), env: {} };
  assert.match(EXAMPLE_BRAND_NOTICE, /example Digital Elmo brand/);
  assert.match(EXAMPLE_BRAND_NOTICE, /@digital_elmo/);
  assert.match(EXAMPLE_BRAND_NOTICE, /\/elmo-edit:brand/);
  // nothing chosen: notice
  assert.equal(exampleBrandNotice(undefined, roots), EXAMPLE_BRAND_NOTICE);
  // named explicitly (even digital-elmo): none
  assert.equal(exampleBrandNotice('digital-elmo', roots), null);
  // brand use digital-elmo (activeBrand set): none
  writeFileSync(join(home, 'config.json'), JSON.stringify({ activeBrand: 'digital-elmo' }));
  assert.equal(exampleBrandNotice(undefined, roots), null);
  writeFileSync(join(home, 'config.json'), '{}');
  assert.equal(exampleBrandNotice(undefined, roots), EXAMPLE_BRAND_NOTICE);
  // opt-out for the demo
  assert.equal(exampleBrandNotice(undefined, { ...roots, env: { ELMO_EXAMPLE_BRAND_OK: '1' } }), null);
  // reel snapshot: notice only when it carries the marker
  const kit = join(home, 'reel');
  mkdirSync(join(kit, 'brand'), { recursive: true });
  writeFileSync(join(kit, 'brand', 'brand.json'), '{}');
  assert.equal(exampleBrandNotice(undefined, { kitRoot: kit, env: {} }), null);
  writeFileSync(join(kit, 'brand', EXAMPLE_MARKER), 'x');
  assert.equal(exampleBrandNotice(undefined, { kitRoot: kit, env: {} }), EXAMPLE_BRAND_NOTICE);
  // `brand use digital-elmo` after the reel was made: the example is now a deliberate choice, so no notice
  writeFileSync(join(home, 'config.json'), JSON.stringify({ activeBrand: 'digital-elmo' }));
  assert.equal(exampleBrandNotice(undefined, { kitRoot: kit, env: {} }), null);
  // another brand chosen later: this reel still shows the example brand, so the notice stays
  writeFileSync(join(home, 'config.json'), JSON.stringify({ activeBrand: 'my-brand' }));
  assert.equal(exampleBrandNotice(undefined, { kitRoot: kit, env: {} }), EXAMPLE_BRAND_NOTICE);
}));
