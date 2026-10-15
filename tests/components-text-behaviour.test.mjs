import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeScale } from '../kit/graphics/engine/scale.mjs';
import { makeIcons, esc, jsLiteral } from '../kit/graphics/engine/html.mjs';
import { colorVar } from '../kit/graphics/engine/colors.mjs';
import { COMPONENTS } from '../kit/graphics/components/index.mjs';
import { formatNumber } from '../kit/graphics/components/stat.mjs';
import { validateTimeline } from '../kit/graphics/engine/validate.mjs';
import { normalizeTimeline } from '../kit/graphics/engine/timeline.mjs';
import { DEFAULT_BRAND } from '../kit/tools/lib/brand.mjs';

const brand = (over = {}) => ({ ...structuredClone(DEFAULT_BRAND), ...over });
const { u, q } = makeScale({ width: 1080, fps: 30 });
const ctxFor = (b = brand()) => ({ u, q, esc, jsLiteral, sel: '#it0', idx: 0, id: 'it0', brand: b, zones: { top: 220, lower: 1400, center: 220 }, icons: makeIcons(u), colorVar, W: 1080, H: 1920 });
const run = (name, props, { start = 0, end = 1.5, b } = {}) => {
  const c = COMPONENTS[name];
  return c.render({ component: name, start, end, idx: 0, props: { ...c.defaults, ...props } }, ctxFor(b));
};
const BAD = '<b>"&';
const TEXT_CASES = {
  stamp: { line1: BAD, line2: BAD, tag: BAD },
  stat: { value: 7, prefix: BAD, unit: BAD, tag: BAD, sublabel: BAD, source: BAD, sourceLabel: BAD },
  quote: { text: `${BAD} word`, attribution: BAD, tag: BAD },
  series: { title: BAD, ep: BAD, kicker: BAD },
  versus: { title: BAD, tag: BAD, vsLabel: BAD, left: { name: BAD, item: BAD, status: BAD }, right: { name: BAD, item: BAD, status: BAD } },
  checklist: { title: BAD, tag: BAD, items: [BAD, { text: BAD }] },
  endcard: { keyword: BAD, verb: BAD, sub: BAD, tag: BAD },
  poll: { choices: [BAD, BAD], tag: BAD, cta: BAD, orLabel: BAD },
  step: { n: BAD, text: BAD },
};
const FULL = {
  ...TEXT_CASES,
  stat: { value: 1234.5, tag: 'T', sublabel: 'S', source: 'X', sourceLabel: 'Source:', prefix: '$', unit: 'M' },
  checklist: { title: 'T', tag: 'G', items: ['a', { text: 'b', at: 0.77 }, { text: 'c', at: 9 }] },
  endcard: { keyword: 'K', sub: 's', tag: 't' },
  poll: { choices: ['a', 'b'], tag: 't', cta: 'c' },
  versus: { title: 'T', tag: 'G', left: { name: 'L', item: 'i', status: 's' }, right: { name: 'R', item: 'i', status: 's' } },
  quote: { text: 'one two three four', highlight: 'two three', attribution: 'a', tag: 't' },
};

test('escaping: every text prop is HTML-escaped, none leaks raw markup', () => {
  for (const [name, props] of Object.entries(TEXT_CASES)) {
    const { html, js } = run(name, props);
    assert.ok(html.includes('&lt;b&gt;'), `${name} html does not escape`);
    assert.ok(!html.includes('<b>'), `${name} html contains raw <b>`);
    assert.ok(!js.includes('<b>'), `${name} js contains raw <b>`);
  }
});

test('q() snapping: every tl position of every text card is frame-snapped (off-grid start)', () => {
  const POS = /,\s*(-?\d+(?:\.\d+)?)\);(?:\}\)\(\);)?$/;
  for (const name of Object.keys(FULL)) {
    const { js } = run(name, FULL[name], { start: 0.01, end: 1.51 });
    const lines = js.split('\n').filter((l) => l.startsWith('tl.') || l.startsWith('(function'));
    assert.ok(lines.length > 0, name);
    for (const l of lines) {
      const m = l.match(POS);
      assert.ok(m, `${name}: no position in ${l.slice(0, 80)}`);
      const t = Number(m[1]);
      assert.equal(t, q(t), `${name}: position ${t} is not frame-snapped in ${l.slice(0, 80)}`);
    }
  }
});

test('stat count-up: the emitted runtime formatter ends on exactly formatNumber(value, locale)', () => {
  for (const [locale, value, prefix, unit, decimals] of [['en-AU', 1234567, '$', 'M', undefined], ['de-DE', 1234567.5, '', ' Mio', undefined], ['en-AU', 0.5, '', '%', 2]]) {
    const { js } = run('stat', { value, prefix, unit, decimals }, { b: brand({ locale }) });
    const el = { textContent: '' };
    const tl = {
      fromTo() {}, exit() {},
      to(o, vars) { if (vars.onUpdate) { o.v = vars.v; vars.onUpdate.call({}); } },
    };
    new Function('tl', 'document', js)(tl, { querySelector: () => el });
    const dec = decimals ?? (String(value).split('.')[1] || '').length;
    assert.equal(el.textContent, `${prefix}${formatNumber(value, dec, locale)}${unit}`);
  }
  assert.equal(formatNumber(1234567, 0, 'en-AU'), '1,234,567');
});

test('jsLiteral escapes <, >, & and line separators so JSON is safe inside a script', () => {
  const s = jsLiteral('</script><!--&\u2028x');
  assert.doesNotMatch(s, /[<>&\u2028\u2029]/);
  assert.equal(JSON.parse(s), '</script><!--&\u2028x');
  const { js } = run('stat', { value: 5, prefix: '</script>', unit: '&' });
  assert.doesNotMatch(js, /<\/script>/);
});

test('stat sourceLabel: hidden when empty, shown when set; no source line without source', () => {
  assert.doesNotMatch(run('stat', { value: 1, source: 'Src' }).html, /Source/);
  assert.match(run('stat', { value: 1, source: 'Src' }).html, />Src</);
  assert.match(run('stat', { value: 1, source: 'Src', sourceLabel: 'Via:' }).html, />Via: Src</);
  assert.doesNotMatch(run('stat', { value: 1 }).html, /stat-src/);
});

test('poll orLabel and versus vsLabel default to OR / VS and can be changed', () => {
  assert.match(run('poll', { choices: ['a', 'b'] }).html, />OR</);
  assert.match(run('poll', { choices: ['a', 'b'], orLabel: 'OTHER' }).html, />OTHER</);
  const v = { left: { name: 'L' }, right: { name: 'R' } };
  assert.match(run('versus', v).html, />VS</);
  assert.match(run('versus', { ...v, vsLabel: 'V' }).html, />V</);
});

test('checklist: late and early ticks are clamped, warnings are returned not printed', () => {
  const orig = console.warn;
  let printed = 0;
  console.warn = () => { printed++; };
  try {
    const r = run('checklist', { items: [{ text: 'early', at: 0 }, { text: 'ok', at: 0.6 }, { text: 'late', at: 5 }] }, { start: 0, end: 2 });
    assert.equal(printed, 0, 'render must not console.warn');
    assert.equal(r.warnings.length, 2);
    assert.match(r.warnings[0], /item 0 \(checklist\).*"early".*clamped to 0\.15s/);
    assert.match(r.warnings[1], /"late".*clamped to 1\.60s/);
    const at = (i) => Number(r.js.split('\n').find((l) => l.includes(`.cl-row-${i}", {opacity`)).match(/, ([\d.]+)\);$/)[1]);
    assert.equal(at(0), q(0.15));
    assert.equal(at(1), q(0.6));
    assert.equal(at(2), q(1.6));
    assert.equal(run('checklist', { items: ['a'] }, { start: 0, end: 2 }).warnings?.length ?? 0, 0);
  } finally { console.warn = orig; }
});

test('checklist validate: at must be a finite number when present', () => {
  const T = (items) => normalizeTimeline({ duration: 5, items: [{ component: 'checklist', start: 0, end: 2, props: { items } }] }, brand());
  assert.match(validateTimeline(T([{ text: 'a', at: 'soon' }]), COMPONENTS).join('\n'), /item 0 \(checklist\).*items\[0\].*at/);
  assert.match(validateTimeline(T([{ text: 'a', at: null }]), COMPONENTS).join('\n') || 'ok', /ok|at/);
  assert.deepEqual(validateTimeline(T([{ text: 'a', at: 1.2 }, 'b']), COMPONENTS), []);
});

test('endcard repeat maths: pulse and arrow repeat counts are odd (yoyo ends at rest) and scale with duration', () => {
  const rep = (js, cls) => Number(js.split('\n').find((l) => l.includes(cls)).match(/repeat:(\d+)/)[1]);
  const seen = [];
  for (const dur of [0.5, 1.0, 1.4, 1.9, 2.3, 2.8, 3.2, 4.0, 6.0]) {
    const { js } = run('endcard', { keyword: 'K' }, { start: 0, end: dur });
    const arrow = rep(js, '.ec-arrow');
    assert.ok(arrow >= 1 && arrow % 2 === 1, `arrow repeat ${arrow} at ${dur}s must be odd`);
    if (dur - 1.0 > 0.9) {
      const pulse = rep(js, '.kw-pulse');
      assert.ok(pulse >= 1 && pulse % 2 === 1, `pulse repeat ${pulse} at ${dur}s must be odd`);
      seen.push(pulse);
    } else assert.doesNotMatch(js, /\.kw-pulse/);
  }
  assert.ok(seen.at(-1) > seen[0], 'longer card pulses more');
  // poll arrow follows the same rule
  for (const dur of [1.0, 1.5, 2.3, 3.4]) {
    const r = rep(run('poll', { choices: ['a', 'b'], cta: 'c' }, { start: 0, end: dur }).js, '.pl-arrow');
    assert.ok(r % 2 === 1, `poll arrow repeat ${r} at ${dur}s`);
  }
});

test('toptitle: instant draws on frame 0 with no entry animation (frame0 proof check)', () => {
  assert.match(run('toptitle', { text: 'A' }).js, /tl\.fromTo\("#it0 \.tt"/);
  assert.doesNotMatch(run('toptitle', { text: 'A', instant: true }).js, /fromTo/);
});
