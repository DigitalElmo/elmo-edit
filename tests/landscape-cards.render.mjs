// Every landscape card, for two very different looks: lints clean, renders as 3 s apiece into a
// ProRes 4444 alpha clip, and a snapshot of each card (alpha kept) stays inside the title-safe box.
// The end screen instead fills the whole frame with solid pixels.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from './helpers/fixtures.mjs';
import { LOOKS, LF_NAMES, lookBrandFile, allCardsTimeline } from './helpers/landscape.mjs';
import { build } from '../kit/graphics/build.mjs';
import { hf } from '../kit/tools/lib/hf.mjs';
import { probe } from '../kit/tools/lib/ffmpeg.mjs';
import { readRgba, bbox } from '../kit/tools/lib/image.mjs';

const EACH = 3;
const TS = { x0: 96, y0: 54, x1: 96 + 1728 - 1, y1: 54 + 972 - 1 }; // title-safe box at 1920x1080, inclusive

async function snapshots(dir, times) {
  const out = join(dir, 'snaps');
  await hf(['snapshot', dir, '--at', times.join(','), '--no-end', '--describe', 'false', '-o', out]);
  const frameNo = (f) => Number(f.match(/^frame-(\d+)/)[1]);
  const files = readdirSync(out).filter((f) => /^frame-\d+.*\.png$/.test(f)).sort((a, b) => frameNo(a) - frameNo(b));
  assert.equal(files.length, times.length, files.join(', '));
  return times.map((t, i) => join(out, files[i]));
}

const boxes = {};

for (const [key, look] of Object.entries(LOOKS)) {
  test(`every lf card renders a 3 s alpha clip for look ${key} (${look.name}) and stays inside titleSafe`, { timeout: 900_000 }, async () => {
    const dir = join(tmpdir(), `lf look ${key}`);
    mkdirSync(dir, { recursive: true });
    const tl = join(dir, 'timeline.json');
    writeFileSync(tl, JSON.stringify(allCardsTimeline(EACH)));
    const r = await build({ timeline: tl, brand: lookBrandFile(look), bg: 'transparent', out: join(dir, 'index.html') });
    assert.deepEqual(r.errors, []);

    const lint = await hf(['lint', '--json', dir]);
    const findings = JSON.parse(lint.stdout.slice(lint.stdout.indexOf('{')));
    const errors = (findings.findings ?? []).filter((f) => f.severity === 'error');
    assert.deepEqual(errors, [], JSON.stringify(errors, null, 2));

    const out = join(dir, 'renders', 'lf-alpha.mov');
    await hf(['render', dir, '--quiet', '--quality', 'draft', '--format', 'mov', '-o', out]);
    assert.ok(existsSync(out));
    const p = await probe(out);
    assert.equal(p.codec, 'prores');
    assert.match(p.pixFmt, /^yuva/, `alpha kept (${p.pixFmt})`);
    assert.equal(p.width, 1920);
    assert.equal(p.height, 1080);
    assert.ok(Math.abs(p.duration - EACH * LF_NAMES.length) < 0.15, `duration ${p.duration}`);

    // One snapshot in the middle of each card (entries done, exits not started).
    const shots = await snapshots(dir, LF_NAMES.map((_, i) => i * EACH + 1.5));
    boxes[key] = {};
    for (const [i, name] of LF_NAMES.entries()) {
      const img = await readRgba(shots[i]);
      if (name === 'lf-endscreen') {
        let min = 255;
        for (let k = 3; k < img.data.length; k += 4) if (img.data[k] < min) min = img.data[k];
        assert.ok(min >= 250, `lf-endscreen is solid over the whole frame (lowest alpha ${min})`);
        continue;
      }
      const b = bbox(img);
      assert.ok(b, `${name} drew something`);
      boxes[key][name] = b;
      assert.ok(b.x0 >= TS.x0 && b.y0 >= TS.y0 && b.x1 <= TS.x1 && b.y1 <= TS.y1, `${name} ${JSON.stringify(b)} inside titleSafe ${JSON.stringify(TS)}`);
    }
  });
}

test('the two looks really place cards differently (name corner bl vs tr, chapter left vs centre)', () => {
  assert.ok(boxes.a && boxes.b, 'needs both render tests above');
  const mid = (b) => [(b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2];
  const [ax, ay] = mid(boxes.a['lf-name']);
  const [bx, by] = mid(boxes.b['lf-name']);
  assert.ok(ax < 960 && ay > 540, `look a name bottom-left ${ax},${ay}`);
  assert.ok(bx > 960 && by < 540, `look b name top-right ${bx},${by}`);
  assert.ok(boxes.a['lf-chapter'].x0 < 200, 'look a chapter on the left');
  const [cx] = mid(boxes.b['lf-chapter']);
  assert.ok(Math.abs(cx - 960) < 40, `look b chapter centred (${cx})`);
});

// Text at (or near) every length cap, on a look with no panel (shape "none" does not clip, so any text
// the fit step failed to shrink would spill out of the title-safe box and show in the bounding box).
const LONG = [
  { component: 'lf-chapter', props: { index: 12, total: 12, title: 'Why the hinge on this phone matters more than the camera bum' } },
  { component: 'lf-callout', props: { points: [
    { x: 1780, y: 110, label: 'Hinge strength under daily use x', value: '0.4 mm each way' },
    { x: 140, y: 980, label: 'The crease you can feel at night', value: '1,234,567 g' },
  ] } },
  { component: 'lf-spec', props: { title: 'Everything we measured on the bench ok', rows: Array.from({ length: 6 }, (_, i) => ({ k: `Measured thing number ${i + 1}`, v: 'A very long value text here' })) } },
  { component: 'lf-name', props: { text: 'Abdul El Mir from Western Sydney Reviews', sub: 'Tech reviewer and long-suffering phone collector in Sydney' } },
  { component: 'lf-correction', props: { text: 'It weighs two hundred and thirty nine grams, not two hundred and ninety three', note: 'I misread the number on the side of the box during the first unboxing take' } },
  { component: 'lf-compare', props: {
    left: { title: 'Last year phone with a name', rows: Array.from({ length: 6 }, () => 'A row of comparison text that is long ok') },
    right: { title: 'This year phone with a name', rows: Array.from({ length: 6 }, () => 'A row of comparison text that is long ok') },
  } },
  { component: 'lf-bignum', props: { items: [{ value: 1234567.89, unit: 'kilowatt', label: 'A label that is thirty chars x' }, { value: 9876543.21, unit: 'kilowatt', label: 'A label that is thirty chars x' }] } },
  { component: 'lf-price', props: { value: '$12,345,678.99 A', source: 'A source name that is forty characters x', label: 'Price heading twenty' } },
  { component: 'lf-skip', props: { label: 'Twenty seven very long minutes later ok' } },
];

test('long text shrinks to fit: every card stays inside titleSafe on a no-panel look', { timeout: 600_000 }, async () => {
  const look = { ...LOOKS.b, panel: { shape: 'none', radius: 0, border: 0, blur: 12 }, motion: 'fade', positions: { name: 'br', chapter: 'left' } };
  const dir = join(tmpdir(), 'lf long text');
  mkdirSync(dir, { recursive: true });
  const tl = join(dir, 'timeline.json');
  const items = LONG.map((it, i) => ({ ...it, start: i * EACH, end: (i + 1) * EACH }));
  writeFileSync(tl, JSON.stringify({ orientation: 'landscape', duration: items.length * EACH, items }));
  const r = await build({ timeline: tl, brand: lookBrandFile(look), bg: 'transparent', out: join(dir, 'index.html') });
  assert.deepEqual(r.errors, []);
  const shots = await snapshots(dir, items.map((_, i) => i * EACH + 1.5));
  for (const [i, it] of items.entries()) {
    const b = bbox(await readRgba(shots[i]));
    assert.ok(b, `${it.component} drew something`);
    assert.ok(b.x0 >= TS.x0 && b.y0 >= TS.y0 && b.x1 <= TS.x1 && b.y1 <= TS.y1, `${it.component} ${JSON.stringify(b)} inside titleSafe ${JSON.stringify(TS)}`);
  }
});

test('lf-bignum: the box does not grow while the number counts up', { timeout: 300_000 }, async () => {
  const dir = join(tmpdir(), 'lf bignum count');
  mkdirSync(dir, { recursive: true });
  const tl = join(dir, 'timeline.json');
  writeFileSync(tl, JSON.stringify({ orientation: 'landscape', duration: 3, items: [{ component: 'lf-bignum', start: 0, end: 3, props: { items: [{ value: 88888, unit: 'mAh', label: 'Battery' }] } }] }));
  const r = await build({ timeline: tl, brand: lookBrandFile(LOOKS.a), bg: 'transparent', out: join(dir, 'index.html') });
  assert.deepEqual(r.errors, []);
  // 0.5 s: the card is in and the count is part way; 2.4 s: the count is done, the exit not started.
  const [early, done] = await snapshots(dir, [0.5, 2.4]);
  const a = bbox(await readRgba(early));
  const b = bbox(await readRgba(done));
  assert.ok(a && b);
  for (const k of ['x0', 'y0', 'x1', 'y1']) assert.ok(Math.abs(a[k] - b[k]) <= 1, `${k}: ${JSON.stringify(a)} vs ${JSON.stringify(b)}`);
});

test('I4: lf-bignum side left / right stays inside titleSafe and off the centre third (where a centred face sits)', { timeout: 300_000 }, async () => {
  const items = [
    { side: 'left' }, { side: 'right' }, { side: 'left', at: 'top' }, { side: 'right', at: 'bottom' },
  ].map((o, i) => ({ component: 'lf-bignum', start: i * EACH, end: (i + 1) * EACH, props: { ...o, items: [{ value: 1234567.89, unit: 'kilowatt', label: 'A label that is thirty chars x' }, { value: 4400, unit: 'mAh', label: 'Battery' }] } }));
  for (const [key, look] of Object.entries(LOOKS)) {
    const dir = join(tmpdir(), `lf bignum side ${key}`);
    mkdirSync(dir, { recursive: true });
    const tl = join(dir, 'timeline.json');
    writeFileSync(tl, JSON.stringify({ orientation: 'landscape', duration: items.length * EACH, items }));
    const r = await build({ timeline: tl, brand: lookBrandFile(look), bg: 'transparent', out: join(dir, 'index.html') });
    assert.deepEqual(r.errors, []);
    const shots = await snapshots(dir, items.map((_, i) => i * EACH + 1.5));
    for (const [i, it] of items.entries()) {
      const b = bbox(await readRgba(shots[i]));
      const what = `look ${key} ${JSON.stringify(it.props.side)} ${it.props.at ?? ''} ${JSON.stringify(b)}`;
      assert.ok(b, what);
      assert.ok(b.x0 >= TS.x0 && b.y0 >= TS.y0 && b.x1 <= TS.x1 && b.y1 <= TS.y1, `${what} inside titleSafe`);
      if (it.props.side === 'left') assert.ok(b.x1 < 640, `${what} stays left of the centre third (x < 640)`);
      else assert.ok(b.x0 > 1280, `${what} stays right of the centre third (x > 1280)`);
    }
  }
});
