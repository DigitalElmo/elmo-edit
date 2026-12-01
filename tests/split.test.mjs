// Engine-level split panel: any item with props.split gets a panel under it; split items without y are centred in it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdirSync, copyFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tmpdir } from './helpers/fixtures.mjs';
import { build, componentCss } from '../kit/graphics/build.mjs';
import { placeInPanel, panelHeight, PANEL_MARGIN, TOP_SAFE, SPLIT_LINE_H, SPLIT_GAP, SPLIT_BOTTOM } from '../kit/graphics/engine/split.mjs';
import { COMPONENTS } from '../kit/graphics/components/index.mjs';
import { titleLines, SPLIT_TITLE_H, SPLIT_TITLE_GAP } from '../kit/graphics/components/receipt.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const CARD = join(ROOT, 'kit', 'examples', 'assets', 'test-card.png');
const BRAND = join(ROOT, 'brands', 'digital-elmo');

async function buildItems(items, { width = 1080, height = 1920, split, opts = {} } = {}) {
  const dir = tmpdir();
  mkdirSync(join(dir, 'out'), { recursive: true });
  copyFileSync(CARD, join(dir, 'card.png'));
  const tl = { fps: 30, width, height, duration: 4, items, ...(split ? { split } : {}) };
  writeFileSync(join(dir, 'timeline.json'), JSON.stringify(tl));
  const warns = [];
  const orig = console.warn;
  console.warn = (m) => warns.push(String(m));
  try {
    const r = await build({ timeline: join(dir, 'timeline.json'), brand: BRAND, bg: 'transparent', out: join(dir, 'out', 'index.html'), ...opts });
    return { ...r, html: r.errors.length ? '' : readFileSync(r.outPath, 'utf8'), warns };
  } finally { console.warn = orig; }
}
const receipt = (props = {}, extra = {}) => ({ component: 'receipt', start: 1, end: 3, ...extra, props: { image: 'card.png', title: 'What the report found', source: 'example.com', split: true, ...props } });

test('a split receipt gets a brand panel on its own track, before (under) the item, for its start..end', async () => {
  const r = await buildItems([receipt()]);
  assert.deepEqual(r.errors, []);
  const panel = r.html.match(/<div id="sp0" class="clip layer" data-start="1" data-duration="2" data-track-index="500">\s*<div class="sp-panel" style="height:840px">/);
  assert.ok(panel, 'panel clip with the default 840 px height');
  assert.ok(r.html.indexOf('id="sp0"') < r.html.indexOf('id="it0"'), 'panel comes first in the DOM, so it sits under the card');
  assert.match(r.html, /\.sp-panel\s*\{/, 'split styles are loaded');
  assert.match(r.html, /tl\.fromTo\("#sp0 \.sp-bg"/, 'panel drifts like the igpost panel');
});

test('a split receipt with no y starts just under Instagram\'s top bar: label line at 150, screenshot from 216 to the panel bottom', async () => {
  const r = await buildItems([receipt()]);
  assert.deepEqual(r.errors, []);
  const y = Number(r.html.match(/class="rc-split" style="top:(\d+)px/)[1]);
  assert.equal(y, TOP_SAFE);
  assert.match(r.html, /class="rc-line" style="height:44px;max-width:1000px"><span class="rc-chip">|class="rc-line rc-plain" style="height:44px/);
  assert.match(r.html, /<span class="rc-ltext">example\.com<\/span>/);
  assert.doesNotMatch(r.html, /class="rc-wrap"/, 'no full-screen card in split mode');
  assert.doesNotMatch(r.html, /class="rc-src"/, 'the source sits in the label line, not a row under the image');
  // the screenshot area: room from below the title strip to 34 px above the seam (minus the shadow)
  const stackH = Number(r.html.match(/class="rc-stack" style="margin-top:\d+px;height:(\d+)px/)[1]);
  assert.equal(stackH, 840 - SPLIT_BOTTOM - 8 - (TOP_SAFE + SPLIT_LINE_H + SPLIT_GAP + SPLIT_TITLE_H + SPLIT_TITLE_GAP));
});

test('a split receipt uses most of the panel width: a wide screenshot is up to 1000 px wide (minus its shadow)', async () => {
  const r = await buildItems([receipt({ title: undefined, band: [0, 60] })]);
  const w = Number(r.html.match(/class="rc-crop" style="[^"]*width:(\d+)px/)[1]);
  assert.ok(w >= 980 && w <= 1000, `crop width ${w}`);
  assert.match(componentCss(['receipt'], { split: true, splitReceipt: true }), /\.rc-split/);
  assert.doesNotMatch(componentCss(['receipt'], { split: true }), /\.rc-split/);
});

test('the sourceLabel word becomes the chip (trailing separator dropped); with no label the line is plain', async () => {
  const a = await buildItems([receipt({ sourceLabel: 'Receipts ·', source: 'VGC · 30 Jun 2026' })]);
  assert.match(a.html, /<span class="rc-chip">Receipts<\/span><span class="rc-ltext">VGC · 30 Jun 2026<\/span>/);
  const b = await buildItems([receipt({ sourceLabel: '' })]);
  assert.match(b.html, /class="rc-line rc-plain"/);
});

test('panel height follows timeline.split.panelH and scales with a 2160-wide canvas', async () => {
  const a = await buildItems([receipt()], { split: { panelH: 900 } });
  assert.match(a.html, /class="sp-panel" style="height:900px"/);
  const b = await buildItems([receipt()], { width: 2160, height: 3840 });
  assert.match(b.html, /class="sp-panel" style="height:1680px"/);
  assert.equal(panelHeight({}, 2), 1680);
});

test('a long screenshot in a split receipt keeps its top part and never runs past the panel', async () => {
  const r = await buildItems([receipt({ imageHeight: 900 })]);
  const h = Number(r.html.match(/class="rc-crop" style="[^"]*height:(\d+)px/)[1]);
  const stackH = Number(r.html.match(/class="rc-stack" style="margin-top:\d+px;height:(\d+)px/)[1]);
  assert.ok(h <= stackH, `crop ${h} fits the screenshot area ${stackH}`);
});

test('an explicit y that pushes the card past the panel warns; one that fits does not', async () => {
  const low = await buildItems([receipt({ y: 400 })]);
  assert.ok(low.warns.some((w) => /item 0 \(receipt\): y 400 \+ card height \d+ runs past the split panel/.test(w)), low.warns.join('\n'));
  const ok = await buildItems([receipt({ y: 40 })]);
  assert.ok(!ok.warns.some((w) => /runs past/.test(w)));
  assert.match(ok.html, /class="rc-split" style="top:40px/);
});

test('components without a known height get the top margin; non-split items are untouched', async () => {
  const r = await buildItems([
    { component: 'stat', start: 0, end: 2, props: { value: 42, split: true } },
    { component: 'stat', start: 2, end: 4, props: { value: 7 } },
  ]);
  assert.deepEqual(r.errors, []);
  assert.match(r.html, /id="sp0"/);
  assert.doesNotMatch(r.html, /id="sp1"/);
  const it = placeInPanel({ idx: 0, component: 'stat', props: { value: 1, split: true } }, COMPONENTS.stat, { u: (v) => v, panelH: 840 });
  assert.equal(it.props.y, TOP_SAFE, 'kept under Instagram\'s top bar');
});

test('igpost keeps its own panel: the engine adds none', async () => {
  const r = await buildItems([{ component: 'igpost', start: 0, end: 3, props: { handle: 'h', slides: ['card.png'], split: true } }]);
  assert.deepEqual(r.errors, []);
  assert.equal((r.html.match(/class="sp-panel/g) ?? []).length, 1);
  assert.doesNotMatch(r.html, /id="sp0"/);
});

test('panel "sunset" uses the accent palette; a bad panel name is a validation error', async () => {
  const r = await buildItems([receipt({ panel: 'sunset' })]);
  assert.match(r.html, /class="sp-panel sp-sunset"/);
  assert.match(r.html, /--accent-sunset-1/);
  const bad = await buildItems([receipt({ panel: 'neon' })]);
  assert.ok(bad.errors.some((e) => /item 0 \(receipt\): "panel" must be "brand" or "sunset"/.test(e)), bad.errors.join('\n'));
});

test('noPanels leaves the panel out but keeps the placement', async () => {
  const r = await buildItems([receipt()], { opts: { noPanels: true } });
  assert.doesNotMatch(r.html, /id="sp0"/);
  assert.match(r.html, /class="rc-split" style="top:\d+px/);
});

test('componentCss loads split styles only when needed', () => {
  assert.doesNotMatch(componentCss(['hook']), /\.sp-panel/);
  assert.match(componentCss(['hook'], { split: true }), /\.sp-panel/);
  assert.match(componentCss(['igpost']), /\.sp-panel/);
  assert.doesNotMatch(componentCss(['receipt'], { split: true }), /--accent-sunset-1/);
  assert.match(componentCss(['receipt'], { split: true, sunset: true }), /--accent-sunset-1/);
});

test('receipt height estimate: title lines grow with length', () => {
  assert.equal(titleLines(''), 0);
  assert.equal(titleLines('Short'), 1);
  assert.ok(titleLines('A much longer headline that will certainly wrap onto more than one line') >= 2);
});

test('a split beat with a b-roll window: the window top and the card follow, all inside the panel', async () => {
  const r = await buildItems([{ component: 'beat', start: 0, end: 2, props: { split: true, n: 1, name: 'Mic access', line: 'Twelve apps had it', brollPlaceholder: true } }]);
  assert.deepEqual(r.errors, []);
  const winTop = Number(r.html.match(/class="bt-win" style="top:(-?\d+)px/)[1]);
  const cardTop = Number(r.html.match(/class="bt-wrap" style="top:(\d+)px/)[1]);
  assert.ok(winTop >= PANEL_MARGIN, `window starts inside the panel (${winTop})`);
  assert.equal(cardTop - winTop, Math.round(884 * 9 / 16) + 30, 'card sits under the window');
});

test('panelHeight rounds to even pixels exactly like the encode filtergraph', () => {
  assert.equal(panelHeight({}, 1), 840);
  assert.equal(panelHeight({}, 1081 / 1080), 2 * Math.round((840 * 1081 / 1080) / 2));
  assert.equal(panelHeight({ split: { panelH: 777 } }, 1), 778);
  assert.equal(panelHeight({ split: { panelH: 900 } }, 1), 900);
});

test('every split panel comes before every card in the DOM, so a later panel never covers an earlier card', async () => {
  const r = await buildItems([receipt({}, { start: 0, end: 3 }), receipt({ title: 'Second' }, { start: 1, end: 4 })]);
  assert.deepEqual(r.errors, []);
  const lastPanel = Math.max(r.html.indexOf('id="sp0"'), r.html.indexOf('id="sp1"'));
  const firstCard = Math.min(r.html.indexOf('id="it0"'), r.html.indexOf('id="it1"'));
  assert.ok(lastPanel > 0 && lastPanel < firstCard);
});

test('build warnings come back in the result; quiet builds print none (render and proof build twice but warn once)', async () => {
  const loud = await buildItems([receipt({ y: 400 })]);
  assert.ok(loud.warnings.some((w) => /runs past the split panel/.test(w)));
  assert.equal(loud.warns.filter((w) => /runs past/.test(w)).length, 1, 'printed once');
  const quiet = await buildItems([receipt({ y: 400 })], { opts: { quiet: true } });
  assert.ok(quiet.warnings.some((w) => /runs past the split panel/.test(w)));
  assert.equal(quiet.warns.length, 0);
  const render = readFileSync(join(ROOT, 'kit', 'tools', 'render.mjs'), 'utf8');
  assert.match(render, /bg: 'key', out: index, quiet: true/, 'the preview rebuild after a render is quiet');
});
