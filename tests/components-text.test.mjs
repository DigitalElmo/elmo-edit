import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeScale } from '../kit/graphics/engine/scale.mjs';
import { makeIcons } from '../kit/graphics/engine/html.mjs';
import { esc, jsLiteral } from '../kit/graphics/engine/html.mjs';
import { colorVar } from '../kit/graphics/engine/colors.mjs';
import { normalizeTimeline } from '../kit/graphics/engine/timeline.mjs';
import { validateTimeline } from '../kit/graphics/engine/validate.mjs';
import { COMPONENTS } from '../kit/graphics/components/index.mjs';
import { formatNumber } from '../kit/graphics/components/stat.mjs';
import { DEFAULT_BRAND } from '../kit/tools/lib/brand.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const EXAMPLES = join(ROOT, 'kit', 'examples');
const brand = () => ({ ...structuredClone(DEFAULT_BRAND), dir: ROOT });
const HEX = /#[0-9a-fA-F]{3,6}\b/;

function ctxFor(b = brand(), width = 1080) {
  const { u, q } = makeScale({ width, fps: 30 });
  return { u, q, esc, jsLiteral, sel: '#it0', idx: 0, id: 'it0', brand: b, zones: { top: 220, lower: 1400, center: 220 }, icons: makeIcons(u), colorVar, W: width, H: 1920 };
}
const run = (name, props, b) => {
  const c = COMPONENTS[name];
  return c.render({ component: name, start: 0, end: 1.5, idx: 0, props: { ...c.defaults, ...props } }, ctxFor(b));
};

const CASES = {
  stamp: { props: { line1: 'Read this', line2: 'before you pay', tag: 'Heads up' }, texts: ['Read this', 'before you pay', 'Heads up'] },
  stat: { props: { value: 42, prefix: '$', unit: 'M', tag: 'Tagline', sublabel: 'Sub text', source: 'Src' }, texts: ['Tagline', 'Sub text', 'Src'] },
  quote: { props: { text: 'Free things are rarely free', highlight: 'rarely free', attribution: 'Someone', tag: 'Quote' }, texts: ['Free', 'rarely', 'Someone', 'Quote'] },
  series: { props: { title: 'Quick tips', ep: 'EP 07', kicker: 'New' }, texts: ['Quick tips', 'EP 07', 'New'] },
  versus: { props: { title: 'Same tool', tag: 'Tg', left: { name: 'Left', item: 'Thing', status: 'off' }, right: { name: 'Right', item: 'Thing', status: 'on' } }, texts: ['Same tool', 'Left', 'Right', 'off', 'on', 'Tg'] },
  checklist: { props: { title: 'It blocks:', items: ['One', { text: 'Two', at: 1 }] }, texts: ['It blocks:', 'One', 'Two'] },
  endcard: { props: { keyword: 'GUIDE', sub: 'Links in DM', tag: 'Tag' }, texts: ['GUIDE', 'Links in DM', 'COMMENT', 'Tag'] },
  poll: { props: { choices: ['First?', 'Second?'], tag: 'Pick', cta: 'Vote' }, texts: ['First?', 'Second?', 'Pick', 'Vote'] },
  step: { props: { n: 3, text: 'Open settings' }, texts: ['3', 'Open settings'] },
};

for (const [name, c] of Object.entries(CASES)) {
  test(`${name}: render() contains its prop text and no hex literals`, () => {
    const { html, js } = run(name, c.props);
    for (const t of c.texts) assert.ok(html.includes(t), `${name} html missing "${t}"`);
    assert.doesNotMatch(html + js, HEX);
    assert.match(js, /tl\./);
  });
}

test('every text card is registered with the contract fields', () => {
  for (const k of Object.keys(CASES)) {
    const c = COMPONENTS[k];
    assert.ok(c, k);
    assert.equal(c.name, k);
    assert.ok(Number.isInteger(c.track));
    assert.equal(typeof c.render, 'function');
  }
});

test('required props are enforced by validateTimeline, naming item and component', () => {
  const items = [
    { component: 'stamp', props: {} },
    { component: 'stat', props: {} },
    { component: 'quote', props: {} },
    { component: 'series', props: {} },
    { component: 'versus', props: { left: { name: 'A' } } },
    { component: 'checklist', props: {} },
    { component: 'endcard', props: {} },
    { component: 'poll', props: { choices: ['only one'] } },
    { component: 'step', props: { n: 1 } },
  ].map((it, i) => ({ ...it, start: i, end: i + 1 }));
  const T = normalizeTimeline({ duration: 10, items }, brand());
  const all = validateTimeline(T, COMPONENTS).join('\n');
  assert.match(all, /item 0 \(stamp\).*line1/);
  assert.match(all, /item 1 \(stat\).*value/);
  assert.match(all, /item 2 \(quote\).*text/);
  assert.match(all, /item 3 \(series\).*title/);
  assert.match(all, /item 4 \(versus\).*"right"/);
  assert.match(all, /item 5 \(checklist\).*items/);
  assert.match(all, /item 6 \(endcard\).*keyword/);
  assert.match(all, /item 7 \(poll\).*two/);
  assert.match(all, /item 8 \(step\).*text/);
});

test('versus requires a name on each side', () => {
  const T = normalizeTimeline({ duration: 2, items: [{ component: 'versus', start: 0, end: 1, props: { left: { item: 'x' }, right: { name: 'B' } } }] }, brand());
  assert.match(validateTimeline(T, COMPONENTS).join('\n'), /item 0 \(versus\).*"left" needs a name/);
});

test('stat formats 1234567 as 1,234,567 with locale en-AU, from brand.locale', () => {
  assert.equal(formatNumber(1234567, 0, 'en-AU'), '1,234,567');
  assert.equal(formatNumber(1234.5, 2, 'en-AU'), '1,234.50');
  const { js } = run('stat', { value: 1234567 }, { ...brand(), locale: 'en-AU' });
  assert.match(js, /toLocaleString\("en-AU"/);
  const de = run('stat', { value: 1234567 }, { ...brand(), locale: 'de-DE' }).js;
  assert.match(de, /toLocaleString\("de-DE"/);
  assert.equal(formatNumber(1234567, 0, 'de-DE'), '1.234.567');
});

test('stat text mode and numSize/textSize; no default tag, label, prefix or unit', () => {
  const t = run('stat', { text: 'WORTH\nBILLIONS' });
  assert.match(t.html, /stat-tl/);
  assert.equal((t.html.match(/class="stat-tl"/g) || []).length, 2);
  const n = run('stat', { value: 5 });
  assert.doesNotMatch(n.html, /stat-tag|stat-label|stat-src/);
  assert.match(n.html, /stat-val">0</);
  assert.match(run('stat', { value: 5, numSize: 100 }).html, /font-size:100px/);
  assert.match(run('stat', { text: 'AB', textSize: 90 }).html, /font-size:90px/);
});

test('quote: mark false hides the mark; highlight phrase marks every word in it', () => {
  assert.doesNotMatch(run('quote', { text: 'a b c', mark: false }).html, /qt-mark/);
  assert.match(run('quote', { text: 'a b c' }).html, /qt-mark/);
  const h = run('quote', { text: 'Pay with your privacy, always.', highlight: 'your privacy' }).html;
  assert.equal((h.match(/qt-hl/g) || []).length, 2);
  assert.equal((run('quote', { text: 'plain words' }).html.match(/qt-hl/g) || []).length, 0);
});

test('endcard: verb defaults from brand.endcard.verb, an explicit verb wins, no verb is an error', () => {
  assert.match(run('endcard', { keyword: 'K' }).html, />COMMENT</);
  assert.match(run('endcard', { keyword: 'K', verb: 'DM ME' }).html, />DM ME</);
  assert.match(run('endcard', { keyword: 'K' }, { ...brand(), endcard: { verb: 'REPLY', sub: '' } }).html, />REPLY</);
  assert.throws(() => run('endcard', { keyword: 'K' }, { ...brand(), endcard: {} }), /item 0 \(endcard\): no verb/);
  assert.match(run('endcard', { keyword: 'K' }).html, /&ldquo;K&rdquo;/);
  assert.doesNotMatch(run('endcard', { keyword: 'K', quotes: false }).html, /ldquo/);
});

test('no reel copy leaks in when optional text is omitted', () => {
  const stamp = run('stamp', { line1: 'Only' }).html;
  assert.doesNotMatch(stamp, /stamp-l2|stamp-tag/);
  assert.doesNotMatch(run('series', { title: 'T' }).html, /sr-ep|sr-kick/);
  assert.doesNotMatch(run('checklist', { items: ['a'] }).html, /cl-title|cl-tag/);
  assert.doesNotMatch(run('poll', { choices: ['a', 'b'] }).html, /pl-cta|pl-tag/);
  const src = readdirSync(join(ROOT, 'kit', 'graphics', 'components'), { recursive: true }).filter((f) => f.endsWith('.mjs')).map((f) => readFileSync(join(ROOT, 'kit', 'graphics', 'components', f), 'utf8')).join('\n');
  for (const bad of ['CANCEL YOUR', 'ADOBE', 'uBlock', 'FIREFOX', 'CHROME', 'Settlement', 'QUICK FIX', 'privacy', 'Comment below', "I'll send"]) {
    assert.ok(!src.includes(bad), `reel copy "${bad}" found in components`);
  }
});

test('unit rule: sizes scale with K, y given is canvas px', () => {
  const c = ctxFor(brand(), 1440);
  const s = COMPONENTS.step;
  const out = s.render({ start: 0, end: 1, idx: 0, props: { ...s.defaults, n: 1, text: 'x', y: 500 } }, c).html;
  assert.match(out, /top:500px/);
  assert.match(out, /font-size:53px/); // u(40) at width 1440
});

test('text card styles use tokens only (no hex, no rgb literals)', () => {
  const dir = join(ROOT, 'kit', 'graphics', 'styles', 'components');
  for (const name of Object.keys(CASES)) {
    const css = readFileSync(join(dir, `${name}.css`), 'utf8');
    assert.doesNotMatch(css, HEX, name);
    assert.doesNotMatch(css, /(?<![-\w])(rgba?|white|black)(?![-\w])/i, name);
  }
});

test('the example timeline validates', () => {
  const T = normalizeTimeline(JSON.parse(readFileSync(join(EXAMPLES, 'text-cards.json'), 'utf8')), brand());
  assert.deepEqual(validateTimeline(T, COMPONENTS, { baseDir: EXAMPLES }), []);
  assert.equal(T.items.length, 9);
});
