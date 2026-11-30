import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeScale } from '../kit/graphics/engine/scale.mjs';
import { makeIcons, esc, jsLiteral, placeholderBox } from '../kit/graphics/engine/html.mjs';
import { colorVar } from '../kit/graphics/engine/colors.mjs';
import { normalizeTimeline } from '../kit/graphics/engine/timeline.mjs';
import { validateTimeline } from '../kit/graphics/engine/validate.mjs';
import { COMPONENTS } from '../kit/graphics/components/index.mjs';
import { DEFAULT_BRAND, safeLeft } from '../kit/tools/lib/brand.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const EXAMPLES = join(ROOT, 'kit', 'examples');
const STYLES = join(ROOT, 'kit', 'graphics', 'styles');
const brand = (over = {}) => ({ ...structuredClone(DEFAULT_BRAND), dir: ROOT, handle: '@some_handle', ...over });
const HEX = /#[0-9a-fA-F]{3,6}\b/;
const NEW = ['gtatitle', 'wanted', 'mission', 'lowerthird', 'timer'];

function ctxFor({ b = brand(), width = 1080 } = {}) {
  const { u, q } = makeScale({ width, fps: 30 });
  return {
    u, q, esc, jsLiteral, colorVar, sel: '#it0', idx: 0, id: 'it0', brand: b, T: { fps: 30 }, W: width, H: Math.round(width * 16 / 9),
    SAFE_L: u(safeLeft(b)), SAFE_W: u(b.layout.safeWidth), zones: { top: 220, lower: 1400, center: 220 }, icons: makeIcons(u),
    media: () => '', credit: () => '', placeholder: placeholderBox, asset: (s) => `assets/img/${s}`,
  };
}
const run = (name, props, opts = {}) => {
  const c = COMPONENTS[name];
  const item = { component: name, start: 0, end: 3, idx: 0, ...opts.item, props: { ...c.defaults, ...props } };
  return c.render(item, ctxFor(opts));
};

const CASES = {
  gtatitle: { props: { lines: ['ONE', 'TWO'], kicker: 'Kick' }, texts: ['ONE', 'TWO', 'Kick', 'gt-f', 'gt-s'] },
  wanted: { props: { label: 'Lab' }, texts: ['Lab', 'wt-s-4'] },
  mission: { props: { title: 'Ttl', sub: 'Subline' }, texts: ['Ttl', 'Subline', 'ms-band'] },
  lowerthird: { props: { text: '@someone', kicker: 'Kk', sub: 'Sb', tag: 'Tg' }, texts: ['@someone', 'Kk', 'Sb', 'Tg', 'Follow'] },
  timer: { props: { seconds: 30, label: 'Lb', sub: 'Sub' }, texts: ['Lb', 'Sub', '30', 'tm-digits'] },
};

for (const [name, c] of Object.entries(CASES)) {
  test(`${name}: render() contains its prop text and no hex literals`, () => {
    const { html, js } = run(name, c.props);
    for (const t of c.texts) assert.ok(html.includes(t), `${name} html missing "${t}"`);
    assert.doesNotMatch(html + js, HEX);
    assert.match(js, /tl\./);
  });
}

test('accent and overlay components are registered with the contract fields', () => {
  for (const k of NEW) {
    const c = COMPONENTS[k];
    assert.ok(c, k);
    assert.equal(c.name, k);
    assert.ok(Number.isInteger(c.track));
    assert.equal(typeof c.render, 'function');
  }
  assert.deepEqual(COMPONENTS.gtatitle.requires, ['lines']);
  assert.deepEqual(COMPONENTS.mission.requires, ['title']);
  assert.deepEqual(COMPONENTS.timer.requires, ['seconds']);
  assert.deepEqual(COMPONENTS.wanted.requires, []);
  assert.deepEqual(COMPONENTS.lowerthird.requires, []);
});

const validate = (items) => {
  const T = normalizeTimeline({ duration: 30, items: items.map((it, i) => ({ start: i, end: i + 1, ...it })) }, brand());
  return validateTimeline(T, COMPONENTS, { baseDir: EXAMPLES }).join('\n');
};

test('required props are enforced by validateTimeline, naming item and component', () => {
  const all = validate([
    { component: 'gtatitle', props: {} },
    { component: 'mission', props: {} },
    { component: 'timer', props: {} },
    { component: 'wanted', props: {} },
    { component: 'lowerthird', props: {} },
  ]);
  assert.match(all, /item 0 \(gtatitle\).*"lines"/);
  assert.match(all, /item 1 \(mission\).*"title"/);
  assert.match(all, /item 2 \(timer\).*"seconds"/);
  assert.doesNotMatch(all, /item 3 \(wanted\)/);
  assert.doesNotMatch(all, /item 4 \(lowerthird\)/);
});

test('deeper prop checks: every number that reaches js or css must be finite and in range', () => {
  const all = validate([
    { component: 'timer', props: { seconds: 0 } },
    { component: 'timer', props: { seconds: 2.5 } },
    { component: 'timer', props: { seconds: 'x' } },
    { component: 'timer', props: { seconds: 5, y: 'a', side: 'middle' } },
    { component: 'wanted', props: { stars: 0 } },
    { component: 'wanted', props: { stars: 11 } },
    { component: 'wanted', props: { stars: 3, fillAt: 'x', stagger: -1, y: NaN } },
    { component: 'gtatitle', props: { lines: [] } },
    { component: 'gtatitle', props: { lines: ['ok', ''] } },
    { component: 'gtatitle', props: { lines: 'ok' } },
    { component: 'gtatitle', props: { lines: ['ok'], size: 'big', y: 'x' } },
    { component: 'mission', props: { title: 'T', color: 'blue' } },
    { component: 'mission', props: { title: 'T', size: -4, y: 'x' } },
    { component: 'lowerthird', props: { followAt: 'x', y: 'x' } },
    { component: 'igpost', props: { handle: 'h', slides: ['assets/test-card.png'], panel: 'neon' } },
    { component: 'timer', props: { seconds: true } },
    { component: 'wanted', props: { stars: true } },
  ]);
  assert.match(all, /item 0 \(timer\).*"seconds".*whole number/);
  assert.match(all, /item 1 \(timer\).*"seconds".*whole number/);
  assert.match(all, /item 2 \(timer\).*"seconds".*whole number/);
  assert.match(all, /item 15 \(timer\).*"seconds"/);
  assert.match(all, /item 16 \(wanted\).*"stars"/);
  assert.match(all, /item 3 \(timer\).*"y"/);
  assert.match(all, /item 3 \(timer\).*"side"/);
  assert.match(all, /item 4 \(wanted\).*"stars"/);
  assert.match(all, /item 5 \(wanted\).*"stars"/);
  assert.match(all, /item 6 \(wanted\).*"fillAt"/);
  assert.match(all, /item 6 \(wanted\).*"stagger"/);
  assert.match(all, /item 6 \(wanted\).*"y"/);
  assert.match(all, /item 7 \(gtatitle\).*"lines"/);
  assert.match(all, /item 8 \(gtatitle\).*lines\[1\]/);
  assert.match(all, /item 9 \(gtatitle\).*"lines"/);
  assert.match(all, /item 10 \(gtatitle\).*"size"/);
  assert.match(all, /item 10 \(gtatitle\).*"y"/);
  assert.match(all, /item 11 \(mission\).*"color"/);
  assert.match(all, /item 12 \(mission\).*"size"/);
  assert.match(all, /item 12 \(mission\).*"y"/);
  assert.match(all, /item 13 \(lowerthird\).*"followAt"/);
  assert.match(all, /item 13 \(lowerthird\).*"y"/);
  assert.match(all, /item 14 \(igpost\).*"panel"/);
  assert.equal(validate([{ component: 'timer', props: { seconds: 30 } }, { component: 'timer', props: { seconds: '12' } }, { component: 'wanted', props: { stars: '3' } }, { component: 'igpost', props: { handle: 'h', slides: ['assets/test-card.png'], panel: 'sunset' } }]), '');
});

test('accent font: falls back to the display font with a warning when the brand has none', () => {
  const noAccent = brand();
  delete noAccent.fonts.accent;
  const cases = { gtatitle: { lines: ['A'] }, wanted: { label: 'L' }, mission: { title: 'T' } };
  for (const [name, props] of Object.entries(cases)) {
    const r = run(name, props, { b: noAccent });
    assert.equal(r.warnings.length, 1, name);
    assert.match(r.warnings[0], new RegExp(`^item 0 \\(${name}\\): .*accent font.*display font`));
    assert.match(r.html, /--f-accent:var\(--f-display\)/, `${name} must rebind --f-accent to the display font`);
    const ok = run(name, props);
    assert.deepEqual(ok.warnings ?? [], [], `${name} warns although the brand has an accent font`);
    assert.doesNotMatch(ok.html, /--f-accent:var\(--f-display\)/);
  }
  // an empty family counts as no accent font
  const blank = brand();
  blank.fonts.accent = { family: '  ', weights: [400], package: 'x' };
  assert.equal(run('mission', { title: 'T' }, { b: blank }).warnings.length, 1);
});

test('timer: digits count down seconds .. 1 and then show 0; seek-safe tl.set calls, ring drains over the span', () => {
  const { js, html } = run('timer', { seconds: 3 }, { item: { start: 0, end: 5 } });
  const digits = [...js.matchAll(/tl\.set\("#it0 \.tm-digits", \{textContent:"(\d+)"\}, ([\d.]+)\);/g)].map((m) => [m[1], Number(m[2])]);
  assert.deepEqual(digits, [['3', 0], ['2', 1], ['1', 2], ['0', 3]]);
  assert.match(html, /class="tm-digits">3</, 'frame 0 already reads the starting number');
  assert.match(js, /\.tm-ring", \{attr:\{"stroke-dashoffset":0\}\}, \{attr:\{"stroke-dashoffset":-\d+(\.\d+)?\}, duration:3, ease:"none"\}, 0\)/);
  // off-grid start: every digit position is frame-snapped and one second apart (to the frame)
  const off = run('timer', { seconds: 3 }, { item: { start: 0.01, end: 5 } }).js;
  const times = [...off.matchAll(/textContent:"\d+"\}, ([\d.]+)\)/g)].map((m) => Number(m[1]));
  const { q } = makeScale({ width: 1080, fps: 30 });
  assert.deepEqual(times, [q(0.01), q(1.01), q(2.01), q(3.01)]);
});

test('timer: done stamp pops at the end of the count only when the item runs past it; warns when cut short', () => {
  const long = run('timer', { seconds: 3 }, { item: { start: 0, end: 5 } });
  assert.match(long.html, /class="tm-done"[^>]*>Done</);
  assert.match(long.js, /\.tm-done", .*, 3\)/);
  assert.deepEqual(long.warnings, []);
  const none = run('timer', { seconds: 3, doneLabel: '' }, { item: { start: 0, end: 5 } });
  assert.doesNotMatch(none.html, /tm-done/);
  const cut = run('timer', { seconds: 30 }, { item: { start: 0, end: 10 } });
  assert.equal(cut.warnings.length, 1);
  assert.match(cut.warnings[0], /^item 0 \(timer\): .*30.*10/);
  assert.doesNotMatch(run('timer', { seconds: 3 }, { item: { start: 0, end: 3 } }).html, /tm-done/, 'no room for the stamp');
});

test('timer: optional texts are absent by default; sub-5s counts still get an alert window', () => {
  const { html } = run('timer', { seconds: 9 });
  assert.doesNotMatch(html, /tm-label|tm-sub/);
  assert.match(run('timer', { seconds: 3 }).js, /\.tm-ring-warn/);
  assert.match(run('timer', { seconds: 60 }).js, /\.tm-ring-warn", \{opacity:0\}, \{opacity:1, duration:0\.3, ease:"none"\}, 55\)/);
});

test('mission: the band is a centred full-width strip computed from the canvas width', () => {
  for (const width of [1080, 1440, 720]) {
    const { html } = run('mission', { title: 'Passed' }, { width });
    assert.match(html, new RegExp(`class="ms" style="top:\\d+px;left:0px;width:${width}px"`), `${width}`);
  }
  assert.doesNotMatch(run('mission', { title: 'T' }).html, /left:-/);
  // title auto-fits long text, never wider than the legacy 150 design px
  const size = (t, width = 1080) => Number(run('mission', { title: t }, { width }).html.match(/ms-title ms-\w+" style="[^"]*font-size:(\d+)px/)[1]);
  assert.equal(size('PASSED'), 150);
  assert.ok(size('A VERY LONG MISSION TITLE INDEED') < 100);
  assert.equal(size('PASSED', 1440), 200);
  assert.match(run('mission', { title: 'T', size: 90 }).html, /font-size:90px/);
  // colour is the pack palette via a class; failed uses the red one
  assert.match(run('mission', { title: 'T' }).html, /ms-title ms-gold/);
  assert.match(run('mission', { title: 'T', color: 'red' }).html, /ms-title ms-red/);
});

test('wanted: star count, size fit and an odd-repeat flash that ends at rest', () => {
  assert.equal((run('wanted', {}).html.match(/class="wt-s /g) ?? []).length, 5);
  assert.equal((run('wanted', { stars: 3 }).html.match(/class="wt-s /g) ?? []).length, 3);
  assert.equal((run('wanted', { stars: 9 }).html.match(/class="wt-s /g) ?? []).length, 9);
  const w = (n) => Number(run('wanted', { stars: n }).html.match(/class="wt-s [^"]*" viewBox="[^"]*" width="(\d+)"/)[1]);
  assert.equal(w(5), 132);
  assert.ok(w(9) < 132 && 9 * w(9) + 8 * 10 <= 884, `nine stars must fit the safe width, got ${w(9)}`);
  const flash = run('wanted', {}, { item: { start: 0, end: 4 } }).js.match(/\.wt-stars", \{opacity:1\}, \{opacity:0\.35, duration:0\.08, ease:"none", yoyo:true, repeat:(\d+)/);
  assert.ok(flash && Number(flash[1]) % 2 === 1, 'flash repeat must be odd');
  // no room to flash: item ends right after the last star fills
  assert.doesNotMatch(run('wanted', {}, { item: { start: 0, end: 1.2 } }).js, /opacity:0\.35/);
  // fillAt is absolute seconds and frame-snapped
  assert.match(run('wanted', { fillAt: 1.03, stagger: 0.1 }).js, /wt-s-0 \.wt-fill", .*, 1\.0333\)/);
});

test('gtatitle: auto-fit, kicker, instant and two-layer outline/fill', () => {
  const { html, js } = run('gtatitle', { lines: ['GRAND', 'THEFT'] });
  assert.equal((html.match(/class="gt-s"/g) ?? []).length, 2);
  assert.equal((html.match(/class="gt-f"/g) ?? []).length, 2);
  assert.doesNotMatch(html, /gt-kick/);
  assert.match(js, /\.gt-l", \{opacity:0, scale:1\.8/);
  const inst = run('gtatitle', { lines: ['A'], instant: true, kicker: 'K' });
  assert.doesNotMatch(inst.js, /\.gt-l", \{opacity:0/);
  assert.match(inst.js, /\.gt", \{opacity:0, scale:0\.9/, 'exit still plays');
  const size = (lines, width = 1080) => Number(run('gtatitle', { lines }, { width }).html.match(/gt-l" style="font-size:(\d+)px"/)[1]);
  assert.equal(size(['A']), 170);
  assert.ok(size(['A MUCH LONGER LINE OF TEXT HERE']) < 60);
  assert.equal(size(['A'], 1440), 227);
  assert.match(run('gtatitle', { lines: ['A'], size: 100 }).html, /font-size:100px/);
});

test('gtatitle: shake steps are frame-long, back to back, and never overlap; mission animates transforms only', () => {
  const { js } = run('gtatitle', { lines: ['A', 'B'] }, { item: { start: 0.01, end: 3 } });
  const steps = [...js.matchAll(/\.gt", \{x:-?\d+, duration:([\d.]+), ease:"none"\}, ([\d.]+)\)/g)].map((m) => [Number(m[2]), Number(m[1])]);
  assert.equal(steps.length, 4);
  steps.slice(1).forEach(([t], i) => assert.ok(steps[i][0] + steps[i][1] <= t + 1e-9, `step ${i} overlaps the next`));
  assert.doesNotMatch(run('mission', { title: 'T' }).js, /letterSpacing/);
});

test('lowerthird: text defaults to the brand handle, errors without either; avatar is an initial or an image', () => {
  const dflt = run('lowerthird', {});
  assert.match(dflt.html, /lt-name">@some_handle</);
  assert.match(dflt.html, /lt-av[^>]*><span class="lt-init">S</);
  assert.throws(() => run('lowerthird', {}, { b: brand({ handle: '' }) }), /item 0 \(lowerthird\).*handle/);
  const img = run('lowerthird', { avatar: 'face.png' });
  assert.match(img.html, /<img src="assets\/img\/face\.png"/);
  assert.deepEqual(COMPONENTS.lowerthird.assets({ avatar: 'face.png' }), ['face.png']);
  assert.deepEqual(COMPONENTS.lowerthird.assets({}), []);
  // generic labels are neutral props: default Follow -> Following, no kicker/sub/tag unless given
  assert.match(dflt.html, /lt-pill-a">[^<]*Follow</);
  assert.match(dflt.html, /lt-pill-b">[^<]*Following</);
  assert.doesNotMatch(dflt.html, /lt-kick|lt-sub|lt-tag/);
  assert.match(run('lowerthird', { label: 'Join', doneLabel: 'Joined' }).html, /Joined/);
});

test('lowerthird: slides in from the left edge, holds, slides out; bar sits in the safe area', () => {
  const { html, js } = run('lowerthird', {}, { item: { start: 0, end: 4 } });
  assert.match(js, /\.lt", \{x:-1080\}, \{x:0, duration:0\.35, ease:"power3\.out"\}, 0\)/);
  assert.match(js, /\.lt", \{x:-1080, duration:0\.3, ease:"power2\.in"\}, 3\.7\)/);
  assert.match(html, /class="lt" style="top:1400px;left:91px;width:884px"/);
  const wide = run('lowerthird', {}, { width: 1440, item: { start: 0, end: 4 } });
  assert.match(wide.js, /x:-1440/);
  assert.match(wide.html, /left:121px;width:1179px/);
  assert.match(run('lowerthird', { y: 333 }).html, /top:333px/);
  // follow flip is a layer swap at followAt (default start + 0.9), frame-snapped
  assert.match(run('lowerthird', {}, { item: { start: 0.01, end: 4 } }).js, /\.lt-pill-b", \{opacity:0\}, \{opacity:1, duration:0\.12, ease:"none"\}, 0\.9\)/);
  assert.match(run('lowerthird', { followAt: 2.5 }).js, /\.lt-pill-b", .*, 2\.5\)/);
});

test('igpost panel: sunset adds the pack palette class to the split panel; brand is the default', () => {
  const props = { handle: 'h', slides: ['a.png'], split: true };
  assert.doesNotMatch(run('igpost', props).html, /sp-sunset/);
  assert.match(run('igpost', { ...props, panel: 'brand' }).html, /class="sp-panel" style/);
  assert.match(run('igpost', { ...props, panel: 'sunset' }).html, /class="sp-panel sp-sunset"/);
  assert.doesNotMatch(run('igpost', { handle: 'h', slides: ['a.png'], panel: 'sunset' }).html, /sp-panel/, 'panel only matters when split is on');
  assert.equal(COMPONENTS.igpost.defaults.panel, 'brand');
  assert.equal(COMPONENTS.igpost.pack, 'accent');
});

const BAD = '<b>"&';
const TEXT_CASES = {
  gtatitle: { lines: [BAD, BAD], kicker: BAD },
  wanted: { label: BAD },
  mission: { title: BAD, sub: BAD },
  lowerthird: { text: BAD, kicker: BAD, sub: BAD, label: BAD, doneLabel: BAD, tag: BAD },
  timer: { seconds: 9, label: BAD, sub: BAD, unit: BAD, doneLabel: BAD },
};

test('escaping: every text prop is HTML-escaped, none leaks raw markup', () => {
  for (const [name, props] of Object.entries(TEXT_CASES)) {
    const { html, js } = run(name, props, { item: { start: 0, end: 12 } });
    assert.ok(html.includes('&lt;b&gt;'), `${name} html does not escape`);
    assert.ok(!html.includes('<b>'), `${name} html contains raw <b>`);
    assert.ok(!js.includes('<b>'), `${name} js contains raw <b>`);
    assert.doesNotMatch(js, /<\/?script/i);
  }
});

const FULL = {
  gtatitle: { lines: ['A', 'B'], kicker: 'K' },
  wanted: { label: 'L', fillAt: 0.37, stagger: 0.11 },
  mission: { title: 'T', sub: 'S' },
  lowerthird: { followAt: 1.37, tag: 'x' },
  timer: { seconds: 12 },
};

test('q() snapping: every tl position of every accent/overlay component is frame-snapped (off-grid start)', () => {
  const POS = /,\s*(-?\d+(?:\.\d+)?)\);(?:\}\)\(\);)?$/;
  const { q } = makeScale({ width: 1080, fps: 30 });
  for (const name of NEW) {
    const { js } = run(name, FULL[name], { item: { start: 0.01, end: 13.51 } });
    const lines = js.split('\n').filter((l) => l.startsWith('tl.') || l.startsWith('(function'));
    assert.ok(lines.length > 0, name);
    assert.equal(lines.length, js.split('\n').length, `${name}: every js line must be one tl statement`);
    for (const l of lines) {
      const m = l.match(POS);
      assert.ok(m, `${name}: no position in ${l.slice(0, 90)}`);
      const t = Number(m[1]);
      assert.equal(t, q(t), `${name}: position ${t} is not frame-snapped in ${l.slice(0, 90)}`);
    }
  }
});

test('unit rule: sizes scale with K, y is canvas px', () => {
  assert.match(run('gtatitle', { lines: ['A'], y: 500 }, { width: 1440 }).html, /class="gt" style="top:500px/);
  assert.match(run('wanted', { y: 321 }, { width: 1440 }).html, /class="wt" style="top:321px/);
  assert.match(run('mission', { title: 'T', y: 444 }, { width: 1440 }).html, /top:444px/);
  assert.match(run('timer', { seconds: 5, y: 555 }, { width: 1440 }).html, /top:555px/);
  // the dial (and its shadow, inside its own box) sits in the safe box: 91..975 at 1080, 121..1300 at 1440
  for (const [width, left, safeW, size] of [[1080, 91, 884, 400], [1440, 121, 1179, 533]]) {
    const r = run('timer', { seconds: 5 }, { width }).html;
    const right = width - left - safeW;
    assert.match(r, new RegExp(`class="tm" style="top:${width === 1080 ? 240 : 320}px;right:${right}px;width:${size}px;height:${size}px"`), `right ${width}`);
    assert.equal(width - right, left + safeW, 'right edge is the safe-box right edge');
    assert.match(run('timer', { seconds: 5, side: 'left' }, { width }).html, new RegExp(`style="top:\\d+px;left:${left}px;width:${size}px`), `left ${width}`);
  }
});

test('no reel copy leaks in when optional text is omitted', () => {
  assert.doesNotMatch(run('gtatitle', { lines: ['A'] }).html, /GRAND|THEFT|AUTO\b/);
  assert.doesNotMatch(run('wanted', {}).html, /wt-lab/);
  assert.doesNotMatch(run('mission', { title: 'T' }).html, /PASSED|FAILED|ms-sub/);
  assert.doesNotMatch(run('timer', { seconds: 5 }).html, /Ultra|in 30s/);
  assert.doesNotMatch(run('lowerthird', {}).html, /TECH|Big tech|YOU.RE IN/i);
  const dir = join(ROOT, 'kit', 'graphics', 'components');
  const src = ['gtatitle', 'wanted', 'mission', 'lowerthird', 'timer'].map((f) => readFileSync(join(dir, `${f}.mjs`), 'utf8')).join('\n');
  for (const bad of ['GRAND THEFT', 'MISSION PASSED', 'Ultra 4', 'digital_elmo', 'Big tech']) assert.ok(!src.includes(bad), `reel copy "${bad}" found`);
});

test('styles: the pack palette is the only place hex colours live; components use it by name', () => {
  const pack = readFileSync(join(STYLES, 'packs', 'accent.css'), 'utf8');
  for (const n of ['--accent-sunset-1', '--accent-sunset-2', '--accent-sunset-3', '--accent-sunset-4', '--accent-sunset-5', '--accent-outline', '--accent-gold', '--accent-red', '--accent-star-ink', '--accent-sunset:']) {
    assert.ok(pack.includes(n), `pack palette missing ${n}`);
  }
  assert.equal((pack.match(/:root\s*\{/g) ?? []).length, 1, 'palette declared once');
  const dir = join(STYLES, 'components');
  for (const name of NEW) {
    const css = readFileSync(join(dir, `${name}.css`), 'utf8');
    assert.doesNotMatch(css, HEX, name);
    assert.doesNotMatch(css, /(?<![-\w])(rgba?|hsla?|white|black)(?![-\w])/i, name);
  }
  for (const name of ['gtatitle', 'wanted', 'mission']) assert.match(readFileSync(join(dir, `${name}.css`), 'utf8'), /var\(--accent-/, name);
  // the same rule over every component source: no hex literal anywhere in components/*.mjs
  const cdir = join(ROOT, 'kit', 'graphics', 'components');
  for (const f of readdirSync(cdir, { recursive: true }).filter((x) => x.endsWith('.mjs'))) assert.doesNotMatch(readFileSync(join(cdir, f), 'utf8').replace(/\/\/.*$/gm, ''), HEX, f);
  // every css file under styles: hex only inside the one declared palette block
  const all = [];
  const walk = (d) => readdirSync(d, { withFileTypes: true }).forEach((e) => (e.isDirectory() ? walk(join(d, e.name)) : e.name.endsWith('.css') && all.push(join(d, e.name))));
  walk(STYLES);
  assert.ok(all.length > 25, 'scanned the whole styles tree');
  for (const f of all) {
    const css = readFileSync(f, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    const without = f === join(STYLES, 'packs', 'accent.css') ? css.replace(/:root\s*\{[^}]*\}/, '') : css;
    assert.doesNotMatch(without, HEX, f);
  }
});

test('the accent pack loads once per page when any of its components is used', async () => {
  const { componentCss } = await import('../kit/graphics/build.mjs');
  const css = componentCss(['gtatitle', 'wanted', 'mission', 'igpost']);
  assert.equal((css.match(/--accent-sunset-1:/g) ?? []).length, 1);
  assert.ok(!componentCss(['hook', 'stat']).includes('--accent-sunset-1'));
  assert.ok(componentCss(['igpost']).includes('--accent-sunset-1'), 'igpost can use the sunset panel');
});

test('the accent and overlay example timelines validate', () => {
  for (const f of ['accent.json', 'overlays.json']) {
    const raw = JSON.parse(readFileSync(join(EXAMPLES, f), 'utf8'));
    const T = normalizeTimeline(raw, brand());
    assert.deepEqual(validateTimeline(T, COMPONENTS, { baseDir: EXAMPLES }), [], f);
    for (const it of T.items) assert.ok(it.start >= 0 && it.end <= T.duration, f);
  }
});
