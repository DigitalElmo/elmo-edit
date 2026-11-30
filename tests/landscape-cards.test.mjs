// Landscape (16:9 long-form) cards: lf-name, lf-callout, lf-chapter, lf-bignum, lf-spec, lf-compare,
// lf-correction, lf-price, lf-skip, lf-endscreen. Every colour, font, shape and motion comes from the
// brand's long-form look.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tmpdir } from './helpers/fixtures.mjs';
import { LOOKS, LF_NAMES, SAMPLE, lookBrandFile, allCardsTimeline } from './helpers/landscape.mjs';
import { normalizeTimeline } from '../kit/graphics/engine/timeline.mjs';
import { validateTimeline } from '../kit/graphics/engine/validate.mjs';
import { COMPONENTS } from '../kit/graphics/components/index.mjs';
import { build, engineContext } from '../kit/graphics/build.mjs';
import { DEFAULT_BRAND, brandCss } from '../kit/tools/lib/brand.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const LF_DIR = join(ROOT, 'kit', 'graphics', 'components', 'landscape');
const LF_CSS = join(ROOT, 'kit', 'graphics', 'styles', 'landscape.css');
const HEX = /#[0-9a-fA-F]{3,8}\b/;

const brandWith = (look) => ({ ...structuredClone(DEFAULT_BRAND), dir: ROOT, longform: { look: structuredClone(look) } });
const landscapeT = (items, over = {}) => normalizeTimeline({ orientation: 'landscape', duration: 30, items, ...over }, brandWith(LOOKS.a));

// Render one card straight through its component with the real engine context.
function render(name, props = SAMPLE[name], { look = LOOKS.a, width = 1920, start = 0, end = 3 } = {}) {
  const b = brandWith(look);
  const T = normalizeTimeline({ orientation: 'landscape', width, duration: 30, items: [] }, b);
  const c = COMPONENTS[name];
  const item = { component: name, start, end, idx: 0, props: { ...c.defaults, ...props } };
  return c.render(item, { ...engineContext(T, b), idx: 0, id: 'it0', sel: '#it0' });
}
const errsFor = (name, props) => validateTimeline(landscapeT([{ component: name, start: 0, end: 3, props }]), COMPONENTS).join('\n');

test('all ten lf cards are registered as landscape components with the contract fields', () => {
  for (const name of LF_NAMES) {
    const c = COMPONENTS[name];
    assert.ok(c, name);
    assert.equal(c.name, name);
    assert.equal(c.orientation, 'landscape');
    assert.ok(Number.isInteger(c.track), `${name} track`);
    assert.equal(typeof c.render, 'function');
    assert.ok(typeof c.summary === 'string' && c.summary.length > 10, `${name} summary`);
    assert.ok(existsSync(join(ROOT, 'kit', 'graphics', 'components', c.file)), `${name} file ${c.file}`);
  }
  for (const [name, c] of Object.entries(COMPONENTS)) {
    if (!name.startsWith('lf-')) assert.notEqual(c.orientation, 'landscape', name);
  }
});

test('each lf card validates its props', () => {
  for (const name of LF_NAMES) assert.equal(errsFor(name, SAMPLE[name]), '', `${name} sample props are valid`);
  const cases = [
    ['lf-name', {}, /item 0 \(lf-name\): missing required prop "text"/],
    ['lf-callout', { points: [] }, /item 0 \(lf-callout\): "points" needs 1 to 3 points/],
    ['lf-callout', { points: [1, 2, 3, 4].map(() => ({ x: 500, y: 500, label: 'x' })) }, /"points" needs 1 to 3 points, got 4/],
    ['lf-callout', { points: [{ x: 20, y: 500, label: 'Edge' }] }, /points\[0\]\.x must be a number from 136 to 1784/],
    ['lf-callout', { points: [{ x: 500, y: 1050, label: 'Low' }] }, /points\[0\]\.y must be a number from 94 to 986/],
    ['lf-callout', { points: [{ x: 500, y: 500 }] }, /points\[0\] needs a "label"/],
    ['lf-chapter', { index: 0, total: 5, title: 'T' }, /"index" must be a whole number, 1 or more/],
    ['lf-chapter', { index: 6, total: 5, title: 'T' }, /"index" \(6\) can't be more than "total" \(5\)/],
    ['lf-chapter', { index: 1, total: 5 }, /missing required prop "title"/],
    ['lf-bignum', { items: [] }, /"items" needs 1 or 2 numbers/],
    ['lf-bignum', { items: [{ value: 'lots' }] }, /items\[0\]\.value must be a number, got "lots"/],
    ['lf-bignum', { items: [1, 2, 3].map((v) => ({ value: v })) }, /"items" needs 1 or 2 numbers, got 3/],
    ['lf-spec', { rows: [] }, /"rows" needs 1 to 6 rows/],
    ['lf-spec', { rows: Array.from({ length: 7 }, (_, i) => ({ k: `k${i}`, v: 'v' })) }, /"rows" needs 1 to 6 rows, got 7/],
    ['lf-spec', { rows: [{ k: 'Weight' }] }, /rows\[0\] needs "k" \(the label\) and "v" \(the value\)/],
    ['lf-compare', { left: { title: 'A', rows: ['1'] } }, /missing required prop "right"/],
    ['lf-compare', { left: { rows: ['1'] }, right: { title: 'B', rows: ['2'] } }, /"left" needs a "title"/],
    ['lf-compare', { left: { title: 'A', rows: [] }, right: { title: 'B', rows: ['2'] } }, /"left\.rows" needs 1 to 6 rows/],
    ['lf-correction', {}, /missing required prop "text"/],
    ['lf-price', {}, /missing required prop "value"/],
    ['lf-name', { text: 'A', corner: 'middle' }, /"corner" must be one of "bl", "br", "tl" or "tr", got "middle"/],
    ['lf-spec', { rows: [{ k: 'a', v: 'b' }], side: 'up' }, /"side" must be one of "left" or "right", got "up"/],
    ['lf-bignum', { items: [{ value: 1 }], at: 'middle' }, /"at" must be one of "centre", "top" or "bottom", got "middle"/],
  ];
  for (const [name, props, re] of cases) assert.match(errsFor(name, props), re, `${name} ${JSON.stringify(props)}`);
  for (const at of ['top', 'centre', 'bottom']) {
    assert.equal(errsFor('lf-bignum', { items: [{ value: 1 }], at }), '', at);
    assert.match(render('lf-bignum', { items: [{ value: 1 }], at }).html, new RegExp(`class="lf-area lf-at-${at}"`), at);
  }
  // lf-skip needs nothing: its label falls back to "Later".
  assert.equal(errsFor('lf-skip', {}), '');
  assert.match(render('lf-skip', {}).html, />Later</);
});

test('landscape cards refuse vertical timelines and reel cards refuse landscape ones, in plain words', () => {
  const vertical = normalizeTimeline({ duration: 5, items: [{ component: 'lf-name', start: 0, end: 2, props: { text: 'A' } }] }, brandWith(LOOKS.a));
  assert.match(validateTimeline(vertical, COMPONENTS).join('\n'), /item 0 \(lf-name\): this is a landscape \(16:9\) card, but the timeline is vertical; add "orientation": "landscape" to the timeline or use a reel card/);
  const land = landscapeT([{ component: 'hook', start: 0, end: 2, props: { line1: 'Hi' } }]);
  assert.match(validateTimeline(land, COMPONENTS).join('\n'), /item 0 \(hook\): this is a vertical reel card and would be squashed on a landscape timeline; use an lf- card \(lf-name, lf-callout/);
});

test('lf-endscreen is opaque', () => {
  const { html, js } = render('lf-endscreen');
  assert.match(html, /class="lf-end-bg"/);
  assert.doesNotMatch(js, /lf-end-bg/, 'the background is never animated, so it is solid from the first frame to the last');
  const css = readFileSync(LF_CSS, 'utf8');
  assert.match(css, /\.lf-end-bg\s*\{[^}]*position:\s*absolute;[^}]*inset:\s*0;[^}]*background:\s*var\(--lf-bg-solid\)/);
  // --lf-bg-solid drops any see-through part of the look's bg colour.
  const css2 = brandCss(brandWith({ ...LOOKS.a, colours: { ...LOOKS.a.colours, bg: '#0B122080' } }), { orientation: 'landscape' });
  assert.match(css2, /--lf-bg-solid:#0B1220;/);
  // Two 16:9 YouTube element boxes, each a third of the frame width, plus the subscribe circle.
  const boxes = [...html.matchAll(/class="lf-end-box" style="width:(\d+)px;height:(\d+)px"/g)].map((m) => [Number(m[1]), Number(m[2])]);
  assert.deepEqual(boxes, [[640, 360], [640, 360]]);
  assert.match(html, /class="lf-end-sub"/);
  const boxes4k = [...render('lf-endscreen', SAMPLE['lf-endscreen'], { width: 3840 }).html.matchAll(/class="lf-end-box" style="width:(\d+)px;height:(\d+)px"/g)].map((m) => [Number(m[1]), Number(m[2])]);
  assert.deepEqual(boxes4k, [[1280, 720], [1280, 720]]);
});

test('no lf card contains a hard-coded hex colour or font name (grep the source)', () => {
  const files = readdirSync(LF_DIR).filter((f) => f.endsWith('.mjs'));
  assert.ok(files.length >= 11, files.join(', '));
  for (const f of files) {
    const src = readFileSync(join(LF_DIR, f), 'utf8');
    assert.doesNotMatch(src, HEX, `${f} has a hex colour`);
    assert.doesNotMatch(src, /font-family|rgba?\(|hsla?\(/, `${f} sets a colour or font itself`);
  }
  const css = readFileSync(LF_CSS, 'utf8');
  assert.doesNotMatch(css, HEX, 'landscape.css has a hex colour');
  assert.doesNotMatch(css, /rgba?\(|hsla?\(|(?<![-\w])(white|black)(?![-\w])/, 'landscape.css names a colour');
  for (const m of css.matchAll(/font-family:\s*([^;}]+)/g)) assert.match(m[1], /^var\(--lf-font-(display|body|mono)\)/, m[0]);
  for (const m of css.matchAll(/(?<![-\w])(color|background|border-color|fill|stroke):\s*([^;}]+)/g)) {
    assert.match(m[2], /var\(--lf-|none|transparent|currentColor|color-mix\(in srgb, var\(--lf-/, `${m[0]} uses only look colours`);
  }
  // And the rendered markup for both looks.
  for (const look of [LOOKS.a, LOOKS.b]) {
    for (const name of LF_NAMES) {
      const { html, js } = render(name, SAMPLE[name], { look });
      assert.doesNotMatch(html + js, HEX, `${name} output`);
    }
  }
});

test('no-panel cards get a soft look-coloured scrim behind the text, feathered inside the card', () => {
  const css = readFileSync(LF_CSS, 'utf8');
  const rule = /\.lf-shape-none::before\s*\{([^}]*)\}/.exec(css);
  assert.ok(rule, 'scrim rule');
  // Inside the card box (inset 0): never outside titleSafe and never overflow for the fit step.
  assert.match(rule[1], /inset:\s*0;/);
  assert.match(rule[1], /background:\s*color-mix\(in srgb, var\(--lf-bg\)/, 'in the look background colour');
  assert.match(rule[1], /mask-image:/, 'feathered to nothing at its edges');
  // Small labels on no-panel cards are bigger and at full strength.
  assert.match(css, /\.lf-shape-none \.lf-kicker[^{]*\{[^}]*font-size: calc\(28px/);
});

test('panel shape, radius, border and blur visibly change the cards', () => {
  const css = readFileSync(LF_CSS, 'utf8');
  for (const shape of ['box', 'pill', 'bar', 'none']) {
    assert.match(css, new RegExp(`\\.lf-shape-${shape}\\b[^{]*\\{`), `CSS rule for ${shape}`);
    const { html } = render('lf-name', SAMPLE['lf-name'], { look: { ...LOOKS.a, panel: { ...LOOKS.a.panel, shape } } });
    assert.match(html, new RegExp(`class="lf-card lf-shape-${shape}\\b`), shape);
  }
  assert.match(css, /var\(--lf-radius\)/);
  assert.match(css, /var\(--lf-border\)/);
  assert.match(css, /var\(--lf-blur\)/);
  // Blur also pads the cards in from the title-safe edge so the soft glow never leaves it.
  const pad = (look) => Number(/class="lf-area[^"]*" style="[^"]*padding:(\d+)px/.exec(render('lf-name', SAMPLE['lf-name'], { look }).html)[1]);
  assert.ok(pad({ ...LOOKS.a, panel: { ...LOOKS.a.panel, blur: 60 } }) > pad({ ...LOOKS.a, panel: { ...LOOKS.a.panel, blur: 0 } }));
});

test('each motion is its own GSAP variant, shared by every card', () => {
  const jsFor = (motion, name = 'lf-name') => render(name, SAMPLE[name], { look: { ...LOOKS.a, motion } }).js;
  const marks = { slide: /x:-?\d+/, fade: /opacity:0/, pop: /scale:0\.\d/, wipe: /clipPath:"inset\(-100% 200% -100% -100%\)"/, draw: /clipPath:"inset\(-100% -100% 200% -100%\)"/ };
  const seen = new Set();
  for (const [motion, re] of Object.entries(marks)) {
    const js = jsFor(motion);
    assert.match(js, re, motion);
    assert.match(js, /tl\.exit\(/, `${motion} leaves with tl.exit`);
    seen.add(js);
  }
  assert.equal(seen.size, 5, 'five different timelines');
  assert.doesNotMatch(jsFor('fade'), /clipPath|scale:/);
  // The same variant drives other cards.
  for (const name of ['lf-chapter', 'lf-spec', 'lf-price', 'lf-skip']) assert.match(jsFor('pop', name), /scale:0\.\d/, name);
  // One helper owns the motions: no card file names a motion itself.
  for (const f of readdirSync(LF_DIR).filter((x) => x.endsWith('.mjs') && x !== 'look.mjs')) {
    assert.doesNotMatch(readFileSync(join(LF_DIR, f), 'utf8'), /'(slide|wipe|pop|draw)'/, `${f} has its own motion code`);
  }
});

test('positions: name corner places lf-name, lf-price and lf-correction; chapter left or centre', () => {
  const at = (name, look, props = SAMPLE[name]) => /class="lf-area lf-at-([a-z]+)"/.exec(render(name, props, { look }).html)[1];
  for (const corner of ['bl', 'br', 'tl', 'tr']) {
    const look = { ...LOOKS.a, positions: { ...LOOKS.a.positions, name: corner } };
    assert.equal(at('lf-name', look), corner);
    // Correction: same side, other vertical corner. Price: the corner diagonal from the name. So the
    // three never share a corner.
    const flip = { b: 't', t: 'b' }[corner[0]] + corner[1];
    const diag = { b: 't', t: 'b' }[corner[0]] + { l: 'r', r: 'l' }[corner[1]];
    assert.equal(at('lf-correction', look), flip);
    assert.equal(at('lf-price', look), diag);
    assert.equal(new Set([corner, flip, diag]).size, 3);
    // The spec panel takes the other side.
    assert.equal(at('lf-spec', look), corner[1] === 'l' ? 'right' : 'left');
  }
  assert.equal(at('lf-name', LOOKS.a, { text: 'A', corner: 'tr' }), 'tr', 'a card can override its corner');
  assert.equal(at('lf-chapter', LOOKS.a), 'left');
  assert.equal(at('lf-chapter', LOOKS.b), 'centre');
  for (const name of ['lf-bignum', 'lf-compare', 'lf-skip']) assert.equal(at(name, LOOKS.a), 'centre', name);
});

test('cards sit inside titleSafe: the area box is the title-safe box at any size', () => {
  for (const width of [1920, 3840]) {
    const ts = width === 1920 ? { x: 96, y: 54, w: 1728, h: 972 } : { x: 192, y: 108, w: 3456, h: 1944 };
    for (const name of LF_NAMES.filter((n) => !['lf-callout', 'lf-endscreen'].includes(n))) {
      const { html } = render(name, SAMPLE[name], { width });
      const m = /class="lf-area[^"]*" style="left:(\d+)px;top:(\d+)px;width:(\d+)px;height:(\d+)px/.exec(html);
      assert.ok(m, `${name} has an area`);
      assert.deepEqual(m.slice(1).map(Number), [ts.x, ts.y, ts.w, ts.h], `${name} at ${width}`);
    }
  }
});

test('lf-callout: labels stay inside titleSafe and lines run from each point', () => {
  const pts = [{ x: 150, y: 110, label: 'Top left', value: 'v' }, { x: 1770, y: 970, label: 'Bottom right' }, { x: 960, y: 540, label: 'Middle' }];
  const { html, js } = render('lf-callout', { points: pts });
  const labels = [...html.matchAll(/class="lf-co-label lf-card[^"]*" data-lf-fit style="([^"]+)"/g)].map((m) => m[1]);
  assert.equal(labels.length, 3);
  for (const s of labels) {
    const n = (k) => { const m = new RegExp(`(?:^|;)${k}:(-?\\d+)px`).exec(s); return m ? Number(m[1]) : null; };
    const maxW = n('max-width');
    if (n('left') != null) assert.ok(n('left') >= 96 && n('left') + maxW <= 96 + 1728, s);
    if (n('right') != null) assert.ok(n('right') >= 1920 - (96 + 1728) && 1920 - n('right') - maxW >= 96, s);
    if (n('top') != null) assert.ok(n('top') >= 54, s);
    if (n('bottom') != null) assert.ok(n('bottom') >= 1080 - (54 + 972), s);
  }
  assert.equal((html.match(/<polyline /g) ?? []).length, 3);
  assert.match(js, /strokeDashoffset/);
  assert.match(html, />Top left</);
  assert.match(html, />v</);
});

test('lf-bignum counts up to each value in the brand locale', () => {
  const { html, js } = render('lf-bignum', { items: [{ value: 4400, unit: 'mAh', label: 'Battery' }] });
  assert.match(js, /v:4400/);
  assert.match(js, /"en-AU"/);
  assert.match(html, /mAh/);
  assert.match(html, /Battery/);
});

test('lf-bignum: the first visible frame shows the start value, the count rises, and ends on the final value', () => {
  const { html, js } = render('lf-bignum', { items: [{ value: 11.3, unit: 'mm' }, { value: 4400 }] }, { start: 2, end: 5 });
  // The page holds the start text; the final text is kept for the fit step to size the box.
  assert.match(html, /<span class="lf-num-v" data-lf-final="11\.3" data-lf-start="0\.0">0\.0<\/span>/);
  assert.match(html, /data-lf-final="4,400" data-lf-start="0">0</);
  // Run the emitted timeline against a stand-in tl and read the number at given times.
  const els = new Map();
  const document = { querySelector: (q) => { if (!els.has(q)) els.set(q, { textContent: 'unset' }); return els.get(q); } };
  const tweens = [];
  const tl = { to: (target, vars, pos) => tweens.push({ target, vars, pos }), fromTo() {}, set() {}, exit() {} };
  new Function('tl', 'document', js)(tl, document);
  const counts = tweens.filter((tw) => typeof tw.vars.onUpdate === 'function');
  assert.equal(counts.length, 2);
  const shown = (tw, t) => {
    const p = Math.min(1, Math.max(0, (t - tw.pos) / tw.vars.duration));
    tw.target.v = tw.vars.v * (typeof tw.vars.ease === 'function' ? tw.vars.ease(p) : p);
    tw.vars.onUpdate();
    return els.get([...els.keys()].find((k) => k.includes(`lf-num-${counts.indexOf(tw)} `))).textContent;
  };
  for (const tw of counts) assert.equal(tw.pos, 2, 'the count tween starts with the card, so it writes the start value from the first frame');
  assert.equal(shown(counts[0], 2), '0.0');
  assert.equal(shown(counts[0], 2.05), '0.0');
  assert.equal(shown(counts[0], 2.2), '0.0', 'holds at the start value while the card comes in');
  const mid = Number(shown(counts[0], 2.6));
  assert.ok(mid > 0 && mid < 11.3, `rising (${mid})`);
  assert.equal(shown(counts[0], 4), '11.3');
  assert.equal(shown(counts[1], 2.05), '0');
  assert.equal(shown(counts[1], 4.5), '4,400');
  // Numbers never get narrower glyphs than the final one: tabular digits, width locked by the fit step.
  const css = readFileSync(LF_CSS, 'utf8');
  assert.match(css, /\.lf-num-v\s*\{[^}]*display:\s*inline-block[^}]*font-variant-numeric:\s*tabular-nums/);
});

test('copy is escaped in every lf card', () => {
  const bad = '<i>&"\'';
  const props = {
    'lf-name': { text: bad, sub: bad },
    'lf-callout': { points: [{ x: 640, y: 560, label: bad, value: bad }] },
    'lf-chapter': { index: 1, total: 2, title: bad, label: bad },
    'lf-bignum': { items: [{ value: 3, unit: bad, label: bad }] },
    'lf-spec': { title: bad, rows: [{ k: bad, v: bad }] },
    'lf-compare': { left: { title: bad, rows: [bad] }, right: { title: bad, rows: [bad] } },
    'lf-correction': { text: bad, note: bad, label: bad },
    'lf-price': { value: bad, source: bad, label: bad },
    'lf-skip': { label: bad },
    'lf-endscreen': { title: bad },
  };
  for (const name of LF_NAMES) {
    assert.equal(errsFor(name, props[name]), '', name);
    const { html } = render(name, props[name]);
    assert.doesNotMatch(html, /<i>/, name);
    assert.doesNotMatch(html, /&"/, name);
    assert.match(html, /&lt;i&gt;&amp;&quot;&#39;/, name);
  }
});

test('absurdly long text is refused with a plain message naming the limit', () => {
  const long = (n) => 'x'.repeat(n);
  const cases = [
    ['lf-chapter', { index: 1, total: 2, title: long(61) }, /That chapter title is long \(61 characters\): keep it to 60 characters or fewer so it fits on screen\./],
    ['lf-name', { text: long(41) }, /That name is long \(41 characters\): keep it to 40/],
    ['lf-name', { text: 'A', sub: long(61) }, /That line under the name is long \(61 characters\): keep it to 60/],
    ['lf-callout', { points: [{ x: 640, y: 560, label: long(33) }] }, /That callout label \(point 1\) is long \(33 characters\): keep it to 32/],
    ['lf-callout', { points: [{ x: 640, y: 560, label: 'a', value: long(17) }] }, /That callout value \(point 1\) is long/],
    ['lf-spec', { rows: [{ k: 'a', v: long(29) }] }, /That spec value \(row 1\) is long \(29 characters\): keep it to 28/],
    ['lf-spec', { rows: [{ k: long(25), v: 'b' }] }, /That spec label \(row 1\) is long/],
    ['lf-compare', { left: { title: long(29), rows: ['1'] }, right: { title: 'B', rows: ['2'] } }, /That left column title is long/],
    ['lf-compare', { left: { title: 'A', rows: [long(41)] }, right: { title: 'B', rows: ['2'] } }, /That left column row 1 is long/],
    ['lf-correction', { text: long(81) }, /That correction is long \(81 characters\): keep it to 80/],
    ['lf-price', { value: long(17) }, /That price is long/],
    ['lf-price', { value: '$1', source: long(41) }, /That source is long/],
    ['lf-skip', { label: long(41) }, /That time-skip wording is long/],
    ['lf-endscreen', { title: long(51) }, /That end-screen title is long/],
    ['lf-bignum', { items: [{ value: 1, unit: long(9) }] }, /That unit \(number 1\) is long/],
    ['lf-bignum', { items: [{ value: 1, label: long(31) }] }, /That label \(number 1\) is long/],
    ['lf-bignum', { items: [{ value: 12345678901 }] }, /That number \(number 1\) is long/],
  ];
  for (const [name, props, re] of cases) assert.match(errsFor(name, props), re, `${name} ${JSON.stringify(props)}`);
  // Right at the limit is fine.
  assert.equal(errsFor('lf-chapter', { index: 1, total: 2, title: long(60) }), '');
});

test('lf-callout point limits follow the timeline title-safe box, not fixed numbers', () => {
  const custom = { x: 200, y: 100, w: 1520, h: 880 }; // canvas px at 1920
  const T = (pts, zones) => landscapeT([{ component: 'lf-callout', start: 0, end: 3, props: { points: pts } }], zones ? { zones } : {});
  const errs = (pts, zones) => validateTimeline(T(pts, zones), COMPONENTS).join('\n');
  assert.equal(errs([{ x: 150, y: 120, label: 'a' }]), '', 'inside the default box');
  assert.match(errs([{ x: 150, y: 120, label: 'a' }], { titleSafe: custom }), /points\[0\]\.x must be a number from 240 to 1680.*got 150/);
  assert.match(errs([{ x: 900, y: 120, label: 'a' }], { titleSafe: custom }), /points\[0\]\.y must be a number from 140 to 940.*got 120/);
  // At 4K the box is in 4K px but points stay on the 1920 frame: the limits are the same numbers.
  const T4 = normalizeTimeline({ orientation: 'landscape', width: 3840, duration: 5, items: [{ component: 'lf-callout', start: 0, end: 3, props: { points: [{ x: 1790, y: 500, label: 'a' }] } }] }, brandWith(LOOKS.a));
  assert.match(validateTimeline(T4, COMPONENTS).join('\n'), /from 136 to 1784/);
});

test('fit: every lf text box is measured in the page and scaled down instead of clipped or spilling', async () => {
  for (const name of LF_NAMES) {
    assert.match(render(name).html, /data-lf-fit/, `${name} has a fit box`);
  }
  const css = readFileSync(LF_CSS, 'utf8');
  for (const m of css.matchAll(/font-size:\s*([^;}]+)/g)) assert.match(m[1], /^calc\(\d+px \* var\(--lf-fit, 1\)\)$/, m[0]);
  // The fit script is added once to landscape pages only.
  const tl = join(tmpdir(), 'timeline.json');
  writeFileSync(tl, JSON.stringify(allCardsTimeline(3)));
  const out = join(tmpdir(), 'index.html');
  assert.deepEqual((await build({ timeline: tl, brand: lookBrandFile(LOOKS.a), bg: 'transparent', out })).errors, []);
  const page = readFileSync(out, 'utf8');
  assert.equal((page.match(/function __lfFit/g) ?? []).length, 1);
  assert.match(page, /document\.fonts\.ready\.then\(__lfFit\)/);
  const vout = join(tmpdir(), 'index.html');
  assert.deepEqual((await build({ timeline: join(ROOT, 'kit', 'examples', 'text-cards.json'), bg: 'key', out: vout })).errors, []);
  assert.doesNotMatch(readFileSync(vout, 'utf8'), /__lfFit/);
});

test('build: every lf card in one landscape timeline, for both looks, with landscape.css loaded once', async () => {
  for (const look of [LOOKS.a, LOOKS.b]) {
    const tl = join(tmpdir(), 'timeline.json');
    writeFileSync(tl, JSON.stringify(allCardsTimeline(3)));
    const out = join(tmpdir(), 'index.html');
    const r = await build({ timeline: tl, brand: lookBrandFile(look), bg: 'transparent', out });
    assert.deepEqual(r.errors, []);
    const page = readFileSync(out, 'utf8');
    assert.equal((page.match(/\.lf-area\s*\{/g) ?? []).length, 1);
    assert.match(page, /data-width="1920" data-height="1080"/);
    for (const name of LF_NAMES) assert.ok(page.includes(`lf-${name.slice(3)}`), name);
    assert.doesNotMatch(page.split('<body>')[1], HEX, 'no hex colour in the page body');
  }
});

test('I4: lf-bignum side left / right puts the numbers in that third (corners with at top / bottom); bad sides are plain errors', () => {
  assert.match(errsFor('lf-bignum', { items: [{ value: 1 }], side: 'middle' }), /"side" must be one of "left" or "right", got "middle"/);
  for (const [side, at, want] of [['left', undefined, 'left'], ['right', undefined, 'right'], ['left', 'top', 'tl'], ['right', 'bottom', 'br'], ['right', 'centre', 'right']]) {
    assert.equal(errsFor('lf-bignum', { items: [{ value: 1 }], side, ...(at ? { at } : {}) }), '');
    const r = render('lf-bignum', { items: [{ value: 1 }, { value: 2 }], side, ...(at ? { at } : {}) });
    assert.match(r.html, new RegExp(`class="lf-area lf-at-${want}"`), `${side} ${at}`);
    assert.match(r.html, /class="lf-card [^"]*lf-bignum lf-side"/);
  }
  // no side: centred as before
  assert.doesNotMatch(render('lf-bignum', { items: [{ value: 1 }] }).html, /lf-side/);
});
