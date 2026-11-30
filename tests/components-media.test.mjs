import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, writeFileSync, statSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeScale } from '../kit/graphics/engine/scale.mjs';
import { makeIcons, esc, jsLiteral, placeholderBox } from '../kit/graphics/engine/html.mjs';
import { colorVar } from '../kit/graphics/engine/colors.mjs';
import { normalizeTimeline } from '../kit/graphics/engine/timeline.mjs';
import { captionY } from '../kit/graphics/engine/captions.mjs';
import { validateTimeline, validateMedia } from '../kit/graphics/engine/validate.mjs';
import { COMPONENTS } from '../kit/graphics/components/index.mjs';
import { DEFAULT_BRAND, safeLeft } from '../kit/tools/lib/brand.mjs';
import { tmpdir, makeClip } from './helpers/fixtures.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const EXAMPLES = join(ROOT, 'kit', 'examples');
const brand = (over = {}) => ({ ...structuredClone(DEFAULT_BRAND), dir: ROOT, ...over });
const HEX = /#[0-9a-fA-F]{3,6}\b/;
const NEW = ['beat', 'receipt', 'chart', 'cutaway', 'appgrid', 'ios', 'igpost', 'wave', 'tap'];

function ctxFor({ b = brand(), width = 1080, T } = {}) {
  const { u, q } = makeScale({ width, fps: 30 });
  const tl = T ?? { fps: 30, split: undefined };
  return {
    u, q, esc, jsLiteral, colorVar, sel: '#it0', idx: 0, id: 'it0', brand: b, T: tl, W: width, H: Math.round(width * 16 / 9),
    SAFE_L: u(safeLeft(b)), SAFE_W: u(b.layout.safeWidth), zones: { top: 220, lower: 1400, center: 220 }, icons: makeIcons(u),
    media: () => '<img src="assets/img/x.png" alt="" />', credit: () => '', placeholder: placeholderBox, asset: (s) => `assets/img/${s}`,
  };
}
const ENV = Array.from({ length: 20 }, (_, i) => (i % 5) / 5);
const run = (name, props, opts = {}) => {
  const c = COMPONENTS[name];
  const item = { component: name, start: 0, end: 3, idx: 0, ...opts.item, props: { ...c.defaults, ...props } };
  return c.render(item, ctxFor(opts));
};

const CASES = {
  beat: { props: { n: 2, total: 5, name: 'Name here', line: 'Line here' }, texts: ['Name here', 'Line here', '02 / 05'] },
  receipt: { props: { image: 'shot.png', title: 'Head', source: 'Src', sourceLabel: 'From:' }, texts: ['Head', 'From: Src', 'shot.png'] },
  chart: { props: { tag: 'Tg', title: 'Ttl', bars: [{ label: 'One', value: 10, unit: 'M' }, { label: 'Two', value: 5 }], source: 'Src' }, texts: ['Tg', 'Ttl', 'One', 'Two', 'Src'] },
  cutaway: { props: {}, texts: ['ct'] },
  appgrid: { props: { title: 'Ttl', tag: 'Tg', sticker: 'Stk', replacesLabel: 'swaps', apps: [{ name: 'Alpha', replaces: 'Old' }, { name: 'Beta' }, { name: 'Gamma' }] }, texts: ['Ttl', 'Tg', 'Stk', 'Alpha', 'swaps', 'Old', 'Beta'] },
  ios: { props: { section: 'Sec', note: { text: 'Nt', at: 1 }, path: [{ text: 'Crumb', at: 0.5 }], rows: [{ label: 'Tog', at: 1 }, { type: 'value', label: 'Val', from: 'Off', to: 'On', at: 1.5 }, { type: 'choice', options: ['A', 'B'], from: 0, to: 1, at: 2 }] }, texts: ['Sec', 'Nt', 'Crumb', 'Tog', 'Val', 'Off', 'On', '>A<', '>B<'] },
  igpost: { props: { handle: 'some_handle', slides: ['a.png', 'b.png'] }, texts: ['some_handle', '1/2', '2/2', 'a.png'] },
  wave: { props: { env: ENV, quote: 'Qt', stamp: 'Stp', tag: 'Tg' }, texts: ['Qt', 'Stp', 'Tg'] },
  tap: { props: { box: [100, 200, 300, 120] }, texts: ['tp-ring', 'left:90px'] },
};

for (const [name, c] of Object.entries(CASES)) {
  test(`${name}: render() contains its prop text and no hex literals`, () => {
    const { html, js } = run(name, c.props);
    for (const t of c.texts) assert.ok(html.includes(t), `${name} html missing "${t}"`);
    assert.doesNotMatch(html + js, HEX);
    assert.match(js, /tl\./);
  });
}

test('every media component is registered with the contract fields', () => {
  for (const k of NEW) {
    const c = COMPONENTS[k];
    assert.ok(c, k);
    assert.equal(c.name, k);
    assert.ok(Number.isInteger(c.track));
    assert.equal(typeof c.render, 'function');
  }
  assert.equal(COMPONENTS.beat.broll, 'window');
  assert.equal(COMPONENTS.cutaway.broll, 'full');
  assert.equal(COMPONENTS.cutaway.brollRequired, true);
});

const validate = (items, baseDir = EXAMPLES) => {
  const T = normalizeTimeline({ duration: 30, items: items.map((it, i) => ({ start: i, end: i + 1, ...it })) }, brand());
  return validateTimeline(T, COMPONENTS, { baseDir }).join('\n');
};

test('required props are enforced by validateTimeline, naming item and component', () => {
  const all = validate([
    { component: 'beat', props: {} },
    { component: 'receipt', props: {} },
    { component: 'chart', props: {} },
    { component: 'cutaway', props: {} },
    { component: 'appgrid', props: {} },
    { component: 'ios', props: {} },
    { component: 'igpost', props: { slides: ['assets/test-card.png'] } },
    { component: 'igpost', props: { handle: 'h' } },
    { component: 'wave', props: {} },
    { component: 'tap', props: {} },
  ]);
  assert.match(all, /item 0 \(beat\).*"name" or "line"/);
  assert.match(all, /item 1 \(receipt\).*"image"/);
  assert.match(all, /item 2 \(chart\).*"bars"/);
  assert.match(all, /item 3 \(cutaway\).*needs b-roll/);
  assert.match(all, /item 4 \(appgrid\).*"apps"/);
  assert.match(all, /item 5 \(ios\).*"rows"/);
  assert.match(all, /item 6 \(igpost\).*"handle"/);
  assert.match(all, /item 7 \(igpost\).*"slides"/);
  assert.match(all, /item 8 \(wave\).*"env"/);
  assert.match(all, /item 9 \(tap\).*"box"/);
});

test('deeper prop checks: bars, apps colours, ios rows, tap box, wave env', () => {
  const all = validate([
    { component: 'chart', props: { bars: [{ label: 'a', value: 'x' }, { value: 3 }, { label: 'c', value: 1, color: 'teal' }] } },
    { component: 'appgrid', props: { apps: [{ name: 'A', color: '#fff' }, {}] } },
    { component: 'ios', props: { rows: [{ label: 'x' }, { type: 'choice', options: ['a', 'b'], from: 0, to: 5, at: 1 }, { type: 'slider', at: 1 }, { type: 'value', label: 'v', at: 1 }] } },
    { component: 'tap', props: { box: [1, 2, 3] } },
    { component: 'wave', props: { env: [0.1, 2] } },
    { component: 'receipt', props: { image: 'assets/missing.png' } },
    { component: 'receipt', props: { image: 'clip.mp4' } },
    { component: 'igpost', props: { handle: 'h', slides: ['assets/test-card.png'], steps: [{ at: 1, slide: 4 }] } },
  ]);
  assert.match(all, /item 0 \(chart\).*bars\[0\]\.value/);
  assert.match(all, /item 0 \(chart\).*bars\[1\] needs a label/);
  assert.match(all, /item 0 \(chart\).*bars\[2\]\.color "teal"/);
  assert.match(all, /item 1 \(appgrid\).*apps\[0\]\.color "#fff"/);
  assert.match(all, /item 1 \(appgrid\).*apps\[1\] needs a name/);
  assert.match(all, /item 2 \(ios\).*rows\[0\]\.at/);
  assert.match(all, /item 2 \(ios\).*rows\[1\]\.to must be an option index/);
  assert.match(all, /item 2 \(ios\).*rows\[2\]\.type "slider"/);
  assert.match(all, /item 2 \(ios\).*rows\[3\] \(value\) needs from and to/);
  assert.match(all, /item 3 \(tap\).*\[x, y, width, height\]/);
  assert.match(all, /item 4 \(wave\).*env\[1\]/);
  assert.match(all, /item 5 \(receipt\).*file not found: assets\/missing\.png/);
  assert.match(all, /item 6 \(receipt\).*must be a \.png/);
  assert.match(all, /item 7 \(igpost\).*steps\[0\]\.slide/);
});

test('b-roll file must exist and brollStart must be a sensible number', () => {
  const all = validate([
    { component: 'cutaway', broll: 'assets/nope.mp4' },
    { component: 'cutaway', broll: 'assets/test-card.png', brollStart: -1 },
    { component: 'tap', props: { box: [1, 1, 5, 5] }, broll: 'assets/test-card.png' },
  ]);
  assert.match(all, /item 0 \(cutaway\).*b-roll file not found: assets\/nope\.mp4/);
  assert.match(all, /item 1 \(cutaway\).*brollStart/);
  assert.match(all, /item 2 \(tap\).*does not take b-roll/);
});

test('validateMedia flags b-roll shorter than its slot, naming the file; brollStart counts', async () => {
  const dir = tmpdir();
  makeClip(dir, { seconds: 2, width: 320, height: 180, name: 'short clip.mp4', tone: false });
  makeClip(dir, { seconds: 5, width: 320, height: 180, name: 'long clip.mp4', tone: false });
  const T = (items) => normalizeTimeline({ duration: 20, items }, brand());
  const opts = { baseDir: dir };
  // 2.0 s clip cannot fill a 3 s slot
  const short = await validateMedia(T([{ component: 'cutaway', start: 0, end: 3, broll: 'short clip.mp4' }]), COMPONENTS, opts);
  assert.equal(short.length, 1);
  assert.match(short[0], /item 0 \(cutaway\)/);
  assert.match(short[0], /short clip\.mp4/);
  assert.match(short[0], /2\.0\d?s long but the item needs 3\.00s/);
  // exactly fits
  assert.deepEqual(await validateMedia(T([{ component: 'beat', start: 0, end: 2, broll: 'short clip.mp4', props: { name: 'x' } }]), COMPONENTS, opts), []);
  // brollStart pushes the need past the clip length: 3 s slot + 1.5 s start = 4.5 s on a 5 s clip is fine, 4 s slot is not
  assert.deepEqual(await validateMedia(T([{ component: 'cutaway', start: 0, end: 3, broll: 'long clip.mp4', brollStart: 1.5 }]), COMPONENTS, opts), []);
  const late = await validateMedia(T([{ component: 'cutaway', start: 0, end: 4, broll: 'long clip.mp4', brollStart: 1.5 }]), COMPONENTS, opts);
  assert.equal(late.length, 1);
  assert.match(late[0], /long clip\.mp4.*5\.\d+s long but the item needs 5\.50s.*1\.5s brollStart/);
  // images have no length; a missing file is validateTimeline's job; unreadable files are reported
  const png = join(EXAMPLES, 'assets', 'test-card.png');
  assert.deepEqual(await validateMedia(T([{ component: 'cutaway', start: 0, end: 9, broll: png }]), COMPONENTS, opts), []);
  assert.deepEqual(await validateMedia(T([{ component: 'cutaway', start: 0, end: 3, broll: 'absent.mp4' }]), COMPONENTS, opts), []);
  writeFileSync(join(dir, 'broken.mp4'), 'not a video');
  const bad = await validateMedia(T([{ component: 'cutaway', start: 0, end: 3, broll: 'broken.mp4' }]), COMPONENTS, opts);
  assert.match(bad[0], /item 0 \(cutaway\): cannot read b-roll broken\.mp4/);
  // each file is probed once even when several items share it
  let probes = 0;
  const probeFn = async () => { probes++; return { duration: 10 }; };
  await validateMedia(T([0, 1, 2].map((i) => ({ component: 'cutaway', start: i, end: i + 1, broll: 'long clip.mp4' }))), COMPONENTS, { ...opts, probeFn });
  assert.equal(probes, 1);
});

test('igpost split makes captionY return the split position during its span only', () => {
  const T = normalizeTimeline({ duration: 20, items: [
    { component: 'igpost', start: 5, end: 9, props: { handle: 'h', slides: ['a.png'], split: true } },
    { component: 'igpost', start: 12, end: 15, props: { handle: 'h', slides: ['a.png'] } },
  ] }, brand());
  const split = T.captions.splitY;
  const base = T.captions.y;
  assert.notEqual(split, base);
  assert.equal(captionY(5, T).y, split);
  assert.equal(captionY(8.9, T).y, split);
  assert.equal(captionY(9, T).y, base);
  assert.equal(captionY(4.9, T).y, base);
  assert.equal(captionY(13, T).y, base, 'an igpost without split does not move captions');
  assert.equal(split, 868);
  // a split panel is drawn only when split is on, and its height comes from timeline.split.panelH (canvas px)
  const on = run('igpost', { handle: 'h', slides: ['a.png'], split: true }, { T: { fps: 30, split: { panelH: 777 } } }).html;
  assert.match(on, /class="sp-panel" style="height:778px"/, "panelH 777 rounds to even 778, like the encode");
  assert.match(run('igpost', { handle: 'h', slides: ['a.png'], split: true }).html, /sp-panel" style="height:840px"/);
  assert.doesNotMatch(run('igpost', { handle: 'h', slides: ['a.png'] }).html, /sp-panel/);
  assert.match(on, /sp-bg/);
  assert.match(run('igpost', { handle: 'h', slides: ['a.png'], split: true }).js, /\.sp-bg/);
});

test('igpost card and its shadow are centred on the canvas, split or not, at any size', () => {
  for (const width of [1080, 1440]) {
    const { u } = makeScale({ width, fps: 30 });
    for (const split of [false, true]) {
      for (const w of [800, 700]) {
        const html = run('igpost', { handle: 'h', slides: ['a.png'], split, width: w }, { width }).html;
        const left = Number(html.match(/class="ig" style="top:\d+px;left:(\d+)px;width:(\d+)px"/)[1]);
        const boxW = Number(html.match(/class="ig" style="top:\d+px;left:\d+px;width:(\d+)px"/)[1]);
        assert.equal(boxW, u(w) + 2 * u(6));
        const right = width - (left + boxW + u(14));
        assert.ok(Math.abs(left - right) <= 1, `${width}px split=${split} w=${w}: left ${left} right ${right}`);
      }
    }
  }
  // at the widest, the card sits exactly on the safe-area edge: SAFE_L at 1080
  const widest = run('igpost', { handle: 'h', slides: ['a.png'], width: 872 }).html;
  assert.match(widest, /left:91px;width:884px/);
});

test('igpost: steps slide the strip and move dots; zoom origin is escaped into js', () => {
  const { js } = run('igpost', { handle: 'h', slides: ['a.png', 'b.png', 'c.png'], steps: [{ at: 0, slide: 0, zoom: 1.2, origin: '10% "x"' }, { at: 1, slide: 2 }] });
  assert.match(js, /\.ig-strip", \{x:-1600,/);
  assert.match(js, /transformOrigin:"10% \\"x\\""/);
  assert.match(js, /\.ig-dot-2 \.ig-df", \{opacity:1\}, 1\.1667/);
});

test('chart bars scale to the largest value', () => {
  const widths = (bars) => [...run('chart', { bars }).js.matchAll(/\.ch-bar-(\d+)", \{width:0\}, \{width:(\d+),/g)].map((m) => Number(m[2]));
  const w = widths([{ label: 'a', value: 100 }, { label: 'b', value: 50 }, { label: 'c', value: 25 }, { label: 'd', value: 0 }]);
  assert.equal(w[0], 560);
  assert.equal(w[1], 280);
  assert.equal(w[2], 140);
  assert.equal(w[3], 0);
  assert.deepEqual(widths([{ label: 'a', value: 7 }]), [560], 'a single bar fills the track');
  assert.deepEqual(widths([{ label: 'a', value: 0 }, { label: 'b', value: 0 }]), [0, 0], 'all zero does not divide by zero');
  // wide value text shrinks the track so the label still fits inside the card
  const wide = widths([{ label: 'a', value: 1234567.5, unit: ' people' }, { label: 'b', value: 1 }]);
  assert.ok(wide[0] < 560 && wide[0] >= 160, `widest bar ${wide[0]}`);
  assert.ok(Math.abs(wide[1] / wide[0] - 1 / 1234567.5) < 0.001);
});

test('chart: colours are brand tokens, default cycle, no default unit or title', () => {
  const html = run('chart', { bars: [{ label: 'a', value: 1 }, { label: 'b', value: 1, color: 'cobalt' }, { label: 'c', value: 1 }] }).html;
  assert.match(html, /ch-bar-0" style="background:var\(--primary\)"/);
  assert.match(html, /ch-bar-1" style="background:var\(--primary\)"/, 'legacy alias cobalt resolves to primary');
  assert.match(html, /ch-bar-2" style="background:var\(--good\)"/);
  assert.doesNotMatch(html, /ch-title|ch-tag|ch-src/);
  assert.match(html, /ch-val-0">0</, 'no default unit');
});

test('chart count-up: the emitted runtime formatter ends on exactly the locale-formatted value + unit', () => {
  for (const [locale, value, unit, decimals] of [['en-AU', 1234567, 'M', undefined], ['de-DE', 1234.5, ' Mio', undefined], ['en-AU', 0.5, '%', 2]]) {
    const { js } = run('chart', { bars: [{ label: 'x', value, unit, decimals }] }, { b: brand({ locale }) });
    const el = { textContent: '' };
    const tl = { fromTo() {}, exit() {}, to(o, vars) { if (vars.onUpdate) { o.v = vars.v; vars.onUpdate.call({}); } } };
    new Function('tl', 'document', js)(tl, { querySelector: () => el });
    const dec = decimals ?? (String(value).split('.')[1] || '').length;
    assert.equal(el.textContent, `${value.toLocaleString(locale, { minimumFractionDigits: dec, maximumFractionDigits: dec })}${unit}`);
  }
});

test('appgrid: tile colours are brand tokens that cycle by default; an explicit colour wins', () => {
  const apps = ['a', 'b', 'c', 'd', 'e', 'f'].map((name) => ({ name }));
  apps[1] = { name: 'b', color: 'good' };
  const html = run('appgrid', { apps }).html;
  const bg = [...html.matchAll(/class="ag-ico" style="background:var\(--(\w+)\);color:var\(--(\w+)\)/g)].map((m) => [m[1], m[2]]);
  assert.deepEqual(bg.map((x) => x[0]), ['primary', 'good', 'good', 'highlight', 'ink', 'primary']);
  assert.equal(bg[1][1], 'ink', 'light tiles get dark lettering');
  assert.equal(bg[0][1], 'text', 'dark tiles get light lettering');
  assert.match(html, />a</);
  assert.doesNotMatch(html, /ag-stk|ag-head|ag-rep/, 'no sticker, head or replaces text unless given');
});

test('appgrid: sticker sits in the head for an even count and in the spare cell for an odd count, rotation flips', () => {
  const mk = (n) => Array.from({ length: n }, (_, i) => ({ name: `n${i}` }));
  const even = run('appgrid', { apps: mk(4), sticker: 'S', title: 'T' });
  assert.match(even.html, /ag-head">.*ag-stk/s);
  assert.doesNotMatch(even.html, /ag-cell/);
  assert.match(even.js, /rotation:6,/);
  const odd = run('appgrid', { apps: mk(3), sticker: 'S', title: 'T' });
  assert.match(odd.html, /ag-cell"><div class="ag-stk"/);
  assert.match(odd.js, /rotation:-6,/);
});

test('ios: toggle green is the --good token; flashes are overlay layers, no colour tweens', () => {
  const { html, js } = run('ios', CASES.ios.props);
  assert.doesNotMatch(js, /backgroundColor|color:/);
  const css = readFileSync(join(ROOT, 'kit', 'graphics', 'styles', 'components', 'ios.css'), 'utf8');
  assert.match(css, /\.ios-tg-on \{[^}]*background: var\(--good\)/);
  assert.match(html, /ios-tg-on/);
  // starts on: green layer visible, knob right; flips off at `at`
  assert.match(js, /\.row-0 \.ios-tg-on", \{opacity:1\}, 0/);
  assert.match(js, /\.row-0 \.ios-tg-on", \{opacity:0, duration:0\.18, ease:"power1\.out"\}, 1\)/);
  const off = run('ios', { rows: [{ label: 'x', from: false, at: 1 }] }).js;
  assert.match(off, /\.ios-tg-on", \{opacity:0\}, 0/);
  assert.match(off, /\.ios-tg-on", \{opacity:1, duration:0\.18/);
});

test('ios: warns (not throws) when a row changes outside the item; y defaults to the lower zone', () => {
  const r = run('ios', { rows: [{ label: 'x', at: 9 }] });
  assert.match(r.warnings[0], /item 0 \(ios\): rows\[0\] changes at 9s, outside the item/);
  assert.match(r.html, /ios-wrap" style="top:1400px"/);
  const tall = run('ios', { rows: Array.from({ length: 8 }, (_, i) => ({ label: 'r' + i, at: 1 })) });
  assert.ok(Number(tall.html.match(/top:(\d+)px/)[1]) < 1400, 'a tall panel is pulled up off the bottom margin');
  assert.match(run('ios', { rows: Array.from({ length: 8 }, (_, i) => ({ label: 'r' + i, at: 1 })), y: 1600 }).warnings.join(), /bottom margin/);
  assert.match(run('ios', { rows: [{ label: 'x', at: 1 }], y: 800 }).html, /top:800px/);
});

test('tap: pulses count follows the time before the tap and always ends at rest (odd repeat)', () => {
  const rep = (js) => js.match(/scale:1\.04.*repeat:(\d+)/)?.[1];
  assert.equal(rep(run('tap', { box: [0, 0, 10, 10], tap: 0.5 }).js), undefined, 'no pulses on a short card');
  for (const [tap, want] of [[1.3, 3], [2.4, 7], [3.5, 11]]) {
    const r = Number(rep(run('tap', { box: [0, 0, 10, 10], tap }, { item: { end: 4 } }).js));
    assert.equal(r % 2, 1);
    assert.equal(r, want);
  }
  // default tap time is a quarter second before the end
  assert.match(run('tap', { box: [0, 0, 10, 10] }, { item: { end: 3 } }).js, /\.tp-dot", \{opacity:0\.7[^\n]*, 2\.7667\);/);
  assert.match(run('tap', { box: [0, 0, 10, 10], tap: 8 }).warnings[0], /item 0 \(tap\): tap time 8s is outside/);
  // box is canvas px (exact), pad and radius are design px (scaled)
  const html = run('tap', { box: [100, 200, 300, 120], pad: 10, radius: 22 }, { width: 1440 }).html;
  assert.match(html, /left:87px;top:187px;width:326px;height:146px;border-radius:29px/);
});

test('wave: bar shape and env are baked into the page script; warns when env is shorter than the item', () => {
  const r = run('wave', { env: ENV, bars: 8 }, { item: { end: 3 } });
  assert.equal((r.html.match(/class="wv-bar"/g) || []).length, 8);
  assert.match(r.js, /const env=\[0,0\.2,0\.4/);
  assert.match(r.warnings[0], /item 0 \(wave\): env covers 0\.67s but the item runs 3\.00s/);
  assert.equal(run('wave', { env: ENV }, { item: { end: 0.5 } }).warnings.length, 0);
  assert.doesNotMatch(run('wave', { env: ENV }).html, /wv-tag|wv-quote|wv-stamp/, 'no default tag, quote or stamp');
  assert.doesNotMatch(run('wave', { env: ENV, instant: true }).js, /fromTo\("#it0 \.wv"/);
});

test('beat: window only with b-roll or brollPlaceholder; tag only from tag or total; warns when the window leaves the canvas', () => {
  const none = run('beat', { name: 'N' });
  assert.doesNotMatch(none.html, /bt-win|bt-tag/);
  assert.match(run('beat', { name: 'N' }, { item: { broll: 'c.mp4' } }).html, /bt-win/);
  assert.match(run('beat', { name: 'N', brollPlaceholder: true }).html, /bt-win/);
  assert.match(run('beat', { name: 'N', tag: 'Custom' }).html, />Custom</);
  assert.match(run('beat', { name: 'N', total: 12, n: 3 }).html, />03 \/ 12</);
  assert.doesNotMatch(run('beat', { line: 'only a line' }).html, /bt-name/);
  const tooHigh = run('beat', { name: 'N', y: 300, brollPlaceholder: true });
  assert.match(tooHigh.warnings[0], /item 0 \(beat\): the b-roll window starts at y/);
  assert.equal(run('beat', { name: 'N', brollPlaceholder: true }).warnings.length, 0);
});

test('receipt and cutaway: placeholder when the image is not staged; credit chip only with a credit', () => {
  const c = ctxFor();
  const noAsset = COMPONENTS.receipt.render({ start: 0, end: 2, idx: 0, props: { ...COMPONENTS.receipt.defaults, image: 'x.png' } }, { ...c, asset: undefined });
  assert.match(noAsset.html, /class="ph"/);
  assert.doesNotMatch(run('receipt', { image: 'x.png' }).html, /rc-head|rc-src/);
  assert.doesNotMatch(run('cutaway', {}).js, /\.credit/);
  assert.match(run('cutaway', {}, { item: { credit: 'c' } }).js, /\.credit/);
  assert.deepEqual(COMPONENTS.receipt.assets({ image: 'a.png' }), ['a.png']);
  assert.deepEqual(COMPONENTS.igpost.assets({ slides: ['a.png', 'b.png'] }), ['a.png', 'b.png']);
});

const BAD = '<b>"&';
const TEXT_CASES = {
  beat: { name: BAD, line: BAD, tag: BAD },
  receipt: { image: 'x.png', title: BAD, source: BAD, sourceLabel: BAD, imagePosition: BAD },
  chart: { bars: [{ label: BAD, value: 1, unit: BAD }], tag: BAD, title: BAD, source: BAD, sourceLabel: BAD },
  appgrid: { apps: [{ name: BAD, replaces: BAD, abbr: BAD }], title: BAD, tag: BAD, sticker: BAD, replacesLabel: BAD },
  ios: { section: BAD, n: BAD, note: { text: BAD, at: 1 }, path: [{ text: BAD, at: 1 }], rows: [{ label: BAD, at: 1 }, { type: 'value', label: BAD, from: BAD, to: BAD, at: 1 }, { type: 'choice', options: [BAD, BAD], from: 0, to: 1, at: 1 }] },
  igpost: { handle: BAD, slides: ['x.png'] },
  wave: { env: ENV, quote: BAD, stamp: BAD, tag: BAD },
};

test('escaping: every text prop is HTML-escaped, none leaks raw markup', () => {
  for (const [name, props] of Object.entries(TEXT_CASES)) {
    const { html, js } = run(name, props);
    assert.ok(html.includes('&lt;b&gt;'), `${name} html does not escape`);
    assert.ok(!html.includes('<b>'), `${name} html contains raw <b>`);
    assert.ok(!js.includes('<b>'), `${name} js contains raw <b>`);
    assert.doesNotMatch(js, /<\/?script/i);
  }
});

const FULL = {
  beat: { name: 'N', line: 'L', total: 3 },
  receipt: { image: 'x.png', title: 'T', source: 'S' },
  chart: { bars: [{ label: 'a', value: 3 }, { label: 'b', value: 1.5 }], source: 'S' },
  cutaway: {},
  appgrid: { apps: [{ name: 'a' }, { name: 'b' }, { name: 'c' }], sticker: 'S' },
  ios: { path: [{ text: 'a', at: 0.33 }], note: { text: 'n', at: 1.01 }, rows: [{ label: 't', at: 0.77 }, { type: 'value', label: 'v', from: 'a', to: 'b', at: 1.13 }, { type: 'choice', options: ['a', 'b'], from: 0, to: 1, at: 1.21 }] },
  igpost: { handle: 'h', slides: ['a.png', 'b.png'], split: true, steps: [{ at: 0.01, slide: 0, zoom: 1.1 }, { at: 0.97, slide: 1, zoom: 1.2 }] },
  wave: { env: ENV, stamp: 'S' },
  tap: { box: [10, 10, 100, 100], tap: 1.37 },
};

test('q() snapping: every tl position of every media component is frame-snapped (off-grid start)', () => {
  const POS = /,\s*(-?\d+(?:\.\d+)?)\);(?:\}\)\(\);)?$/;
  const { q } = makeScale({ width: 1080, fps: 30 });
  for (const name of NEW) {
    const { js } = run(name, FULL[name], { item: { start: 0.01, end: 2.51 } });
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

test('unit rule: sizes scale with K, y and box are canvas px', () => {
  const c = run('receipt', { image: 'x.png', y: 500, imageHeight: 300 }, { width: 1440 }).html;
  assert.match(c, /top:500px/);
  assert.match(c, /rc-img" style="height:400px"/); // u(300) at 1440
  assert.match(run('igpost', { handle: 'h', slides: ['a.png'], y: 321 }, { width: 1440 }).html, /top:321px/);
  assert.match(run('igpost', { handle: 'h', slides: ['a.png'], width: 600 }, { width: 1440 }).html, /ig-view" style="height:800px"/);
});

test('no reel copy leaks in when optional text is omitted; none in the component sources', () => {
  assert.doesNotMatch(run('receipt', { image: 'x.png' }).html, /Source|SCREENSHOT/);
  assert.doesNotMatch(run('appgrid', { apps: [{ name: 'A' }] }).html, /replaces|Free|Adobe/i);
  assert.doesNotMatch(run('wave', { env: ENV }).html, /Takeout|Audio file/);
  assert.doesNotMatch(run('beat', { name: 'N' }).html, /Name|0\d \/ 0\d/);
  const dir = join(ROOT, 'kit', 'graphics', 'components');
  const src = readdirSync(dir, { recursive: true }).filter((f) => f.endsWith('.mjs')).map((f) => readFileSync(join(dir, f), 'utf8')).join('\n');
  for (const bad of ['fairworkgovau', 'Takeout', 'PhotoCraft', 'Photoshop', 'Replace all of Adobe', 'FREE · OPEN SOURCE', 'Free alternatives', 'Tag"', 'Title"']) {
    assert.ok(!src.includes(bad), `reel copy "${bad}" found in components`);
  }
});

test('media component styles use tokens only (no hex, no rgb literals)', () => {
  const dir = join(ROOT, 'kit', 'graphics', 'styles', 'components');
  for (const name of NEW) {
    const css = readFileSync(join(dir, `${name}.css`), 'utf8');
    assert.doesNotMatch(css, HEX, name);
    assert.doesNotMatch(css, /(?<![-\w])(rgba?|white|black)(?![-\w])/i, name);
  }
});

test('the example timeline validates; its only committed asset is one small PNG', () => {
  const T = normalizeTimeline(JSON.parse(readFileSync(join(EXAMPLES, 'media-cards.json'), 'utf8')), brand());
  assert.deepEqual(validateTimeline(T, COMPONENTS, { baseDir: EXAMPLES }), []);
  assert.deepEqual(T.items.map((i) => i.component), NEW);
  const assets = readdirSync(join(EXAMPLES, 'assets'));
  assert.deepEqual(assets, ['test-card.png']);
  assert.ok(statSync(join(EXAMPLES, 'assets', 'test-card.png')).size <= 50 * 1024);
});

test('igpost validates step zoom, zoomDur and slide; hostile values never reach the js', () => {
  const mk = (steps) => validate([{ component: 'igpost', props: { handle: 'h', slides: ['assets/test-card.png'], steps } }]);
  const all = mk([{ at: 1, slide: 0, zoom: NaN }, { at: 1, slide: 0, zoom: 1.2, zoomDur: '1);alert(1);//' }, { at: 1, slide: 0, zoom: 0 }, { at: 1, slide: 0, zoom: 1.1, zoomDur: -2 }, { at: 1, slide: 1.5 }]);
  assert.match(all, /item 0 \(igpost\).*steps\[0\]\.zoom/);
  assert.match(all, /steps\[1\]\.zoomDur/);
  assert.match(all, /steps\[2\]\.zoom/);
  assert.match(all, /steps\[3\]\.zoomDur/);
  assert.match(all, /steps\[4\]\.slide/);
  assert.equal(mk([{ at: 1, slide: 0, zoom: 1.2, zoomDur: 2 }]), '');
  const { js } = run('igpost', { handle: 'h', slides: ['a.png'], steps: [{ at: 0, slide: 0, zoom: '1.5', zoomDur: '3' }] });
  assert.match(js, /scale:1\.5, transformOrigin:"50% 50%", duration:3,/);
});

test('tap pad/radius and ios rowsIn/path.at/note.at must be finite numbers', () => {
  const all = validate([
    { component: 'tap', props: { box: [1, 1, 5, 5], pad: 'x', radius: NaN } },
    { component: 'ios', props: { rowsIn: 'soon', path: [{ text: 'a', at: 'x' }], rows: [{ label: 'r', at: 1 }] } },
  ]);
  assert.match(all, /item 0 \(tap\).*"pad"/);
  assert.match(all, /item 0 \(tap\).*"radius"/);
  assert.match(all, /item 1 \(ios\).*"rowsIn"/);
  assert.match(all, /item 1 \(ios\).*path\[0\]\.at/);
});

test('validateMedia: a non-finite probed duration is an error naming the file', async () => {
  const dir = tmpdir();
  makeClip(dir, { seconds: 1, width: 160, height: 90, name: 'odd.mp4', tone: false });
  const T = normalizeTimeline({ duration: 9, items: [{ component: 'cutaway', start: 0, end: 1, broll: 'odd.mp4' }] }, brand());
  for (const duration of [NaN, undefined, Infinity]) {
    const errs = await validateMedia(T, COMPONENTS, { baseDir: dir, probeFn: async () => ({ duration }) });
    assert.equal(errs.length, 1);
    assert.match(errs[0], /item 0 \(cutaway\): cannot read duration of odd\.mp4/);
  }
});

test('stageAssets stages each image once with a hashed name; asset-missing is caught by validateTimeline', async () => {
  const { stageAssets } = await import('../kit/graphics/engine/media.mjs');
  const src = tmpdir();
  const out = join(tmpdir(), 'out dir');
  writeFileSync(join(src, 'shot.png'), readFileSync(join(EXAMPLES, 'assets', 'test-card.png')));
  const items = [
    { component: 'receipt', props: { image: 'shot.png' } },
    { component: 'igpost', props: { handle: 'h', slides: ['shot.png', 'shot.png'] } },
    { component: 'hook', props: { line1: 'x' } },
  ];
  const staged = await stageAssets(items, COMPONENTS, { baseDir: src, outDir: out, W: 1080, H: 1920, fps: 30 });
  assert.equal(staged.size, 1);
  assert.match(staged.get('shot.png'), /^assets\/img\/shot-[0-9a-f]{8}\.png$/);
  assert.equal(readdirSync(join(out, 'assets', 'img')).length, 1);
  const T = normalizeTimeline({ duration: 9, items: [{ component: 'igpost', start: 0, end: 1, props: { handle: 'h', slides: ['nope.png'] } }] }, brand());
  assert.match(validateTimeline(T, COMPONENTS, { baseDir: src }).join('\n'), /item 0 \(igpost\): file not found: nope\.png/);
});
