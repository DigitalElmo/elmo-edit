import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync, readdirSync, writeFileSync, existsSync, symlinkSync, mkdirSync, copyFileSync, cpSync, realpathSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { tmpdir } from './helpers/fixtures.mjs';
import { makeScale } from '../kit/graphics/engine/scale.mjs';
import { chunkWords, captionY } from '../kit/graphics/engine/captions.mjs';
import { normalizeTimeline } from '../kit/graphics/engine/timeline.mjs';
import { validateTimeline } from '../kit/graphics/engine/validate.mjs';
import { parseArgs, isMain } from '../kit/graphics/engine/args.mjs';
import { COMPONENTS } from '../kit/graphics/components/index.mjs';
import { DEFAULT_BRAND } from '../kit/tools/lib/brand.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const GRAPHICS = join(ROOT, 'kit', 'graphics');
const BUILD = join(GRAPHICS, 'build.mjs');
const EXAMPLES = join(ROOT, 'kit', 'examples');
const brand = () => ({ ...structuredClone(DEFAULT_BRAND), dir: ROOT });
const W = (w, start, end) => ({ w, start, end });

test('K scaling: u(56) at width 1440 is 75, q snaps to frames', () => {
  const s = makeScale({ width: 1440, fps: 30 });
  assert.equal(s.K, 4 / 3);
  assert.equal(s.u(56), 75);
  assert.equal(makeScale({ width: 1080, fps: 30 }).u(56), 56);
  const { q } = makeScale({ width: 1080, fps: 30 });
  assert.equal(q(1.01), 1);
  assert.equal(q(0.05), 0.0667);
});

test('chunkWords: max words, punctuation break, gap break, end rules, strip trailing punctuation', () => {
  const rules = { maxWords: 3, maxChars: 18, gap: 0.4 };
  const words = [
    W('this', 0.0, 0.2), W('is', 0.2, 0.3), W('fine.', 0.3, 0.6), // punctuation closes chunk
    W('one', 0.7, 0.8), W('two', 0.8, 0.9), W('three', 0.9, 1.0), W('four', 1.0, 1.1), // max 3 words
    W('after', 2.0, 2.2), // gap > 0.4 before it
  ];
  const ch = chunkWords(words, rules);
  assert.deepEqual(ch.map((c) => c.words.map((w) => w.w).join(' ')), ['this is fine', 'one two three', 'four', 'after']);
  assert.equal(ch[0].start, 0);
  assert.equal(ch[0].end, 0.7); // next chunk start
  assert.equal(ch[2].end, 1.35); // last end + 0.25 (gap to next is bigger)
  assert.equal(ch[3].end, 2.45);
});

test('chunkWords: 18-character limit splits long words', () => {
  const ch = chunkWords([W('extraordinary', 0, 0.5), W('ideas', 0.5, 0.7), W('win', 0.7, 0.9)], { maxWords: 3, maxChars: 18, gap: 0.4 });
  // "extraordinary ideas" is 19 chars, so "ideas" starts a new chunk.
  assert.deepEqual(ch.map((c) => c.words.map((w) => w.w).join(' ')), ['extraordinary', 'ideas win']);
});

test('chunkWords accepts text/word keys and the example words file', () => {
  const ch = chunkWords([{ text: 'hi', start: 0, end: 0.2 }, { word: 'there', start: 0.2, end: 0.4 }], { maxWords: 3, maxChars: 18, gap: 0.4 });
  assert.equal(ch[0].words.map((w) => w.w).join(' '), 'hi there');
  const ex = JSON.parse(readFileSync(join(EXAMPLES, 'captions-words.json'), 'utf8'));
  assert.ok(chunkWords(ex, { maxWords: 3, maxChars: 18, gap: 0.4 }).length >= 3);
});

test('captionY: default, explicit zones, split auto-zone, legacy altY/altRanges', () => {
  const T = normalizeTimeline({
    duration: 20,
    captions: { y: 1400, size: 80, zones: [{ start: 2, end: 4, y: 900 }], altY: 770, altRanges: [[10, 12]] },
    items: [{ component: 'sticker', start: 5, end: 8, props: { text: 'X', split: true } }],
  }, brand());
  assert.deepEqual(captionY(1, T), { y: 1400, size: 80 });
  assert.deepEqual(captionY(3, T), { y: 900, size: 80 });
  assert.deepEqual(captionY(6, T), { y: 868, size: 80 }); // brand.layout.splitCaptionY
  assert.deepEqual(captionY(11, T), { y: 770, size: 80 });
  assert.deepEqual(captionY(9, T), { y: 1400, size: 80 });
  const T2 = normalizeTimeline({ duration: 9, captions: { splitY: 800, splitSize: 66 }, items: [{ component: 'sticker', start: 0, end: 3, props: { text: 'X', split: true } }] }, brand());
  assert.deepEqual(captionY(1, T2), { y: 800, size: 66 });
  assert.equal(captionY(5, T2).y, 1250); // brand.layout.captionY
});

test('normalizeTimeline takes canvas and zones from the brand when missing', () => {
  const T = normalizeTimeline({ duration: 2, items: [] }, brand());
  assert.equal(T.width, 1080);
  assert.equal(T.height, 1920);
  assert.equal(T.fps, 30);
  assert.deepEqual(T.zones, { top: 220, lower: 1450, center: 220 });
  const T2 = normalizeTimeline({ duration: 2, zones: { top: 300 }, items: [] }, brand());
  assert.equal(T2.zones.top, 300);
  assert.equal(T2.zones.lower, 1450);
});

test('validateTimeline names the item for missing props, unknown component, bad times, missing b-roll', () => {
  const T = normalizeTimeline({
    duration: 5,
    items: [
      { component: 'hook', start: 0, end: 2, props: { line2: 'two' } },
      { component: 'nope', start: 0, end: 1 },
      { component: 'sticker', start: 3, end: 3, props: { text: 'A' } },
      { component: 'tag', start: 4, end: 6, props: { text: 'B' } },
      { component: 'toptitle', start: 0, end: 1, props: { text: 'C' }, broll: 'missing clip.mp4' },
    ],
  }, brand());
  const errs = validateTimeline(T, COMPONENTS, { baseDir: tmpdir() });
  const all = errs.join('\n');
  assert.match(all, /item 0 \(hook\).*line1/);
  assert.match(all, /item 1.*unknown component "nope"/);
  assert.match(all, /item 2 \(sticker\).*end.*start/);
  assert.match(all, /item 3 \(tag\).*beyond.*duration/);
  assert.match(all, /item 4 \(toptitle\): toptitle does not take b-roll/);
  assert.equal(errs.length, 5);
});

test('validateTimeline reports a missing b-roll file for a component that takes b-roll', () => {
  const win = { name: 'win', track: 4, requires: [], defaults: {}, broll: 'window', render: () => ({ html: '', js: '' }) };
  const T = normalizeTimeline({ duration: 5, items: [{ component: 'win', start: 0, end: 1, broll: 'missing clip.mp4' }] }, brand());
  assert.deepEqual(validateTimeline(T, { ...COMPONENTS, win }, { baseDir: tmpdir() }), ['item 0 (win): b-roll file not found: missing clip.mp4']);
});

test('isMain matches through symlinks', () => {
  const d = tmpdir();
  const real = join(d, 'real.mjs');
  writeFileSync(real, '');
  const link = join(d, 'link.mjs');
  symlinkSync(real, link);
  assert.equal(isMain(pathToFileURL(real).href, link), true);
  assert.equal(isMain(pathToFileURL(link).href, real), true);
  assert.equal(isMain(pathToFileURL(real).href, join(d, 'other.mjs')), false);
  assert.equal(isMain(pathToFileURL(real).href, undefined), false);
});

test('base styles use brand tokens only: no literal white/black, no unused card/tag', () => {
  const css = readFileSync(join(GRAPHICS, 'styles', 'base.css'), 'utf8');
  assert.doesNotMatch(css, /(?<!-)\b(white|black)\b(?!-)/);
  assert.doesNotMatch(css, /^\.(card|tag)\s*\{/m);
  assert.doesNotMatch(readFileSync(BUILD, 'utf8'), /'(white|black)'/);
});

test('build.mjs defaults --out to the graphics project folder, and --bg video resolves against cwd', () => {
  const d = tmpdir();
  const proj = join(d, 'graphics');
  mkdirSync(proj);
  for (const f of ['build.mjs', 'hyperframes.json', 'meta.json']) copyFileSync(join(GRAPHICS, f), join(proj, f));
  cpSync(join(GRAPHICS, 'engine'), join(proj, 'engine'), { recursive: true });
  cpSync(join(GRAPHICS, 'components'), join(proj, 'components'), { recursive: true });
  cpSync(join(GRAPHICS, 'styles'), join(proj, 'styles'), { recursive: true });
  // The copy needs the kit helpers one level up, as in the real kit layout.
  symlinkSync(join(ROOT, 'kit', 'tools'), join(d, 'tools'));
  symlinkSync(join(ROOT, 'kit', 'node_modules'), join(d, 'node_modules'));
  const ex = join(d, 'examples');
  mkdirSync(ex);
  copyFileSync(join(EXAMPLES, 'hook.json'), join(ex, 'hook.json'));
  copyFileSync(join(EXAMPLES, 'captions-words.json'), join(ex, 'captions-words.json'));
  const r = spawnSync(process.execPath, [join(proj, 'build.mjs'), '--timeline', join('..', 'examples', 'hook.json'),
    '--brand', join(ROOT, 'brands', 'digital-elmo'), '--bg', 'transparent'], { cwd: proj, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.ok(existsSync(join(proj, 'index.html')));
  assert.equal(existsSync(join(ex, 'index.html')), false);
  // --bg relative path is taken from cwd, not from the timeline folder.
  const r2 = spawnSync(process.execPath, [join(proj, 'build.mjs'), '--timeline', join(ex, 'hook.json'),
    '--brand', join(ROOT, 'brands', 'digital-elmo'), '--bg', 'bg clip.mp4'], { cwd: d, encoding: 'utf8' });
  assert.equal(r2.status, 1);
  assert.ok(r2.stderr.includes(`background video not found: ${join(realpathSync(d), 'bg clip.mp4')}`), r2.stderr);
});

test('validateTimeline passes the example and rejects an unknown sticker colour', () => {
  const T = normalizeTimeline(JSON.parse(readFileSync(join(EXAMPLES, 'hook.json'), 'utf8')), brand());
  assert.deepEqual(validateTimeline(T, COMPONENTS, { baseDir: EXAMPLES }), []);
  const bad = normalizeTimeline({ duration: 2, items: [{ component: 'sticker', start: 0, end: 1, props: { text: 'A', color: 'chartreuse' } }] }, brand());
  assert.match(validateTimeline(bad, COMPONENTS).join('\n'), /item 0 \(sticker\).*color/);
});

test('every component follows the module contract', () => {
  for (const [key, c] of Object.entries(COMPONENTS)) {
    assert.equal(c.name, key);
    assert.ok(Number.isInteger(c.track), `${key}.track`);
    assert.ok(Array.isArray(c.requires), `${key}.requires`);
    assert.equal(typeof c.defaults, 'object');
    assert.equal(typeof c.render, 'function');
  }
  for (const k of ['hook', 'sticker', 'toptitle', 'tag']) assert.ok(COMPONENTS[k], k);
});

test('no hex colour literals in components or styles', () => {
  const dirs = [join(GRAPHICS, 'components'), join(GRAPHICS, 'styles'), join(GRAPHICS, 'styles', 'components')];
  for (const d of dirs) {
    for (const f of readdirSync(d, { withFileTypes: true })) {
      if (!f.isFile()) continue;
      const src = readFileSync(join(d, f.name), 'utf8');
      assert.doesNotMatch(src, /#[0-9a-fA-F]{3,8}\b(?![-\w])/, `${f.name} has a hex colour`);
    }
  }
});

test('parseArgs reads the CLI flags', () => {
  const a = parseArgs(['--timeline', 't.json', '--words', 'w.json', '--brand', 'x', '--bg', 'transparent', '--out', 'o.html']);
  assert.deepEqual(a, { timeline: 't.json', words: 'w.json', brand: 'x', bg: 'transparent', out: 'o.html' });
  assert.throws(() => parseArgs(['--bogus', '1']), /bogus/);
});

test('build.mjs exits 1 and prints validation errors', () => {
  const d = tmpdir();
  const tl = join(d, 'timeline.json');
  writeFileSync(tl, JSON.stringify({ duration: 2, items: [{ component: 'hook', start: 0, end: 1, props: {} }] }));
  const r = spawnSync(process.execPath, [BUILD, '--timeline', tl, '--out', join(d, 'index.html')], { encoding: 'utf8' });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /item 0 \(hook\).*line1/);
  assert.equal(existsSync(join(d, 'index.html')), false);
});

test('build.mjs writes a composition with fonts, gsap, brand tokens and captions', () => {
  const d = tmpdir();
  const out = join(d, 'comp dir', 'index.html');
  const r = spawnSync(process.execPath, [BUILD, '--timeline', join(EXAMPLES, 'hook.json'),
    '--words', join(EXAMPLES, 'captions-words.json'), '--bg', 'transparent', '--out', out], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  const html = readFileSync(out, 'utf8');
  const comp = dirname(out);
  assert.ok(existsSync(join(comp, 'assets', 'vendor', 'gsap.min.js')));
  assert.ok(existsSync(join(comp, 'assets', 'fonts', 'inter-tight-latin-800-normal.woff2')));
  assert.ok(existsSync(join(comp, 'hyperframes.json')));
  assert.match(html, /src="assets\/vendor\/gsap\.min\.js"/);
  assert.match(html, /--highlight:#FFE14D/);
  assert.match(html, /data-composition-id="main"/);
  assert.match(html, /window\.__timelines\["main"\] = tl/);
  assert.match(html, /class="clip layer"[^>]*data-track-index="2"/); // hook
  assert.match(html, /class="hook-tag sticker-sm is-static"/); // instant hook draws its tag on frame 0
  assert.match(html, /id="cap0"/);
  assert.match(html, /cssVar\("--highlight"\)/);
  assert.doesNotMatch(html, /tl\.fromTo\("#it0 \.hook"/); // instant: no entry animation
});

test('unit rule: tag default position is K-scaled, explicit x/y are canvas px', () => {
  const { u, q } = makeScale({ width: 1440, fps: 30 });
  const ctx = { u, q, esc: (s) => String(s), sel: '#it0' };
  const tag = COMPONENTS.tag;
  const dflt = tag.render({ start: 0, end: 1, props: { ...tag.defaults, text: 'A' } }, ctx).html;
  assert.match(dflt, /left:53px;top:53px/);
  const given = tag.render({ start: 0, end: 1, props: { ...tag.defaults, text: 'A', x: 40, y: 60 } }, ctx).html;
  assert.match(given, /left:40px;top:60px/);
});

test('default lower card zone sits below the default caption row (no overlap)', () => {
  const b = brand();
  assert.equal(b.layout.cardZone.lower, 1450);
  assert.ok(b.layout.cardZone.lower >= b.layout.captionY + 165 + 30, 'caption row (about 165 px tall) plus a gap fits above it');
});
