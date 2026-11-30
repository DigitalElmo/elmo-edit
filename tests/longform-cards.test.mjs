import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from './helpers/fixtures.mjs';
import { cards } from '../kit/tools/longform.mjs';
import { planCards, canonical } from '../kit/tools/lib/lfcards.mjs';

const FPS = 25;
const LOOK = { name: 'test look', panel: 'box' };
const brandFn = (look = LOOK) => () => ({ longform: look ? { look } : {} });

// A fake renderer: writes a stand-in file and remembers what it was asked to draw.
function fakes({ frames = null, fail = null } = {}) {
  const calls = [];
  return {
    calls,
    renderFn: async (mode, { timeline, out }) => {
      const tl = JSON.parse(readFileSync(timeline, 'utf8'));
      calls.push({ mode, tl });
      if (fail) throw new Error(fail);
      writeFileSync(out, 'fake');
    },
    probeFn: async () => ({ duration: (frames ?? Math.round(calls.at(-1).tl.duration * FPS)) / FPS }),
  };
}

function setup(extra = {}, name = "my edit's folder") {
  const dir = join(tmpdir(), name);
  mkdirSync(dir, { recursive: true });
  const editPath = join(dir, 'edit.json');
  const edit = {
    title: 'T', master: 'a', fps: FPS, cams: { a: { file: 'a.mov' } }, segments: [{ start: 0, end: 20, video: 'a' }],
    cardPlan: [
      { type: 'lf-chapter', start: 8, dur: 3, props: { index: 1, total: 2, title: 'The fold' } },
      { type: 'lf-name', start: 1, dur: 2, props: { text: 'Abdul', sub: 'Host' } },
    ],
    skips: [{ at: 15, label: 'Two hours later' }, { at: 17 }],
    cards: [], ...extra,
  };
  writeFileSync(editPath, JSON.stringify(edit));
  return { dir, editPath, edit };
}
const saved = (p) => JSON.parse(readFileSync(p, 'utf8'));
const run = (p, f, extra = {}) => cards({ edit: p, log: () => {}, brandFn: brandFn(), renderFn: f.renderFn, probeFn: f.probeFn, ...extra });

test('cardPlan and skips become cards entries, sorted by start, with stable hashed names', async () => {
  const { dir, editPath } = setup();
  const f = fakes();
  const r = await run(editPath, f);
  assert.equal(r.rendered, 4);
  const e = saved(editPath);
  assert.deepEqual(e.cards.map((c) => c.start), [1, 8, 15, 17]);
  assert.match(e.cards[0].file, /^cards\/01-lf-name-[0-9a-f]{8}\.mov$/);
  assert.match(e.cards[1].file, /^cards\/02-lf-chapter-[0-9a-f]{8}\.mov$/);
  assert.match(e.cards[2].file, /^cards\/03-lf-skip-[0-9a-f]{8}\.mov$/);
  for (const c of e.cards) assert.ok(existsSync(join(dir, c.file)), c.file);
  // skip: label as written, default "Later", 2.5 s
  const skips = f.calls.filter((c) => c.tl.items[0].component === 'lf-skip');
  assert.deepEqual(skips.map((c) => c.tl.items[0].props.label).sort(), ['Later', 'Two hours later']);
  assert.ok(skips.every((c) => c.tl.duration === 2.5 && c.tl.items[0].start === 0 && c.tl.items[0].end === 2.5 && c.tl.orientation === 'landscape' && c.tl.width === 1920 && c.tl.fps === FPS));
  // same plan again gives the same names
  const names = e.cards.map((c) => c.file);
  await run(editPath, fakes());
  assert.deepEqual(saved(editPath).cards.map((c) => c.file), names);
  assert.equal(readdirSync(join(dir, 'cards')).length, 4);
});

test('an unchanged spec is not re-rendered, and the summary says so plainly', async () => {
  const { editPath } = setup();
  await run(editPath, fakes());
  const f = fakes();
  const lines = [];
  const r = await run(editPath, f, { log: (m) => lines.push(m) });
  assert.equal(r.rendered, 0);
  assert.equal(r.reused, 4);
  assert.equal(f.calls.length, 0);
  assert.match(lines.at(-1), /^Rendered no new cards, reused 4\.$/);
});

test('changing one prop re-renders only that card and removes its old file; a look change re-renders all', async () => {
  const { dir, editPath, edit } = setup();
  await run(editPath, fakes());
  const before = readdirSync(join(dir, 'cards')).sort();
  edit.cardPlan[0].props.title = 'The hinge';
  writeFileSync(editPath, JSON.stringify(edit));
  const f = fakes();
  const lines = [];
  const r = await run(editPath, f, { log: (m) => lines.push(m) });
  assert.equal(r.rendered, 1);
  assert.equal(r.reused, 3);
  assert.equal(f.calls[0].tl.items[0].props.title, 'The hinge');
  const after = readdirSync(join(dir, 'cards')).sort();
  assert.equal(after.length, 4);
  assert.equal(before.filter((x) => !after.includes(x)).length, 1);
  assert.match(lines.at(-1), /Rendered 1 new card, reused 3\. Removed 1 old card file\./);
  const g = fakes();
  const r2 = await run(editPath, g, { brandFn: brandFn({ name: 'other look', panel: 'pill' }) });
  assert.equal(r2.rendered, 4);
  assert.equal(readdirSync(join(dir, 'cards')).length, 4);
});

test('adding a card before the others only renames the files that are already drawn', async () => {
  const { dir, editPath, edit } = setup();
  await run(editPath, fakes());
  edit.cardPlan.push({ type: 'lf-price', start: 0.5, dur: 2, props: { value: '$1', source: 'x' } });
  writeFileSync(editPath, JSON.stringify(edit));
  const f = fakes();
  const r = await run(editPath, f);
  assert.equal(r.rendered, 1);
  assert.equal(r.reused, 4);
  const e = saved(editPath);
  assert.match(e.cards[0].file, /^cards\/01-lf-price-/);
  assert.match(e.cards[1].file, /^cards\/02-lf-name-/);
  for (const c of e.cards) assert.ok(existsSync(join(dir, c.file)));
  assert.equal(readdirSync(join(dir, 'cards')).length, 5);
});

test('--only draws just that card and leaves the other files alone; hand-made cards stay in edit.cards', async () => {
  const { dir, editPath } = setup({ cards: [{ start: 19, file: 'endscreen.mov' }] });
  const f = fakes();
  const r = await run(editPath, f, { only: 2 });
  assert.equal(r.rendered, 1);
  assert.equal(f.calls[0].tl.items[0].component, 'lf-chapter');
  const e = saved(editPath);
  assert.deepEqual(e.cards.map((c) => c.start), [8, 19]);
  assert.equal(readdirSync(join(dir, 'cards')).length, 1);
  await assert.rejects(() => run(editPath, fakes(), { only: 9 }), /card number from 1 to 4/);
});

test('error: an unknown card type is refused in plain words and nothing is drawn', async () => {
  const { dir, editPath } = setup({ cardPlan: [{ type: 'lf-sparkle', start: 1, dur: 2, props: {} }] });
  const f = fakes();
  await assert.rejects(() => run(editPath, f), /"lf-sparkle" isn't a card I know\. The cards are: lf-name/);
  assert.equal(f.calls.length, 0);
  assert.equal(existsSync(join(dir, 'cards', 'x')), false);
});

test('error: a card that starts outside the edit is refused, and one that runs past the end is trimmed', async () => {
  const a = setup({ cardPlan: [{ type: 'lf-name', start: 25, dur: 2, props: { text: 'A' } }], skips: [] });
  await assert.rejects(() => run(a.editPath, fakes()), /starts at 25s but the edit is only 20s long/);
  const b = setup({ cardPlan: [{ type: 'lf-name', start: 19, dur: 4, props: { text: 'A' } }], skips: [] });
  const f = fakes();
  await run(b.editPath, f);
  assert.equal(f.calls[0].tl.duration, 1);
});

test('error: bad start, bad length', async () => {
  const a = setup({ cardPlan: [{ type: 'lf-name', start: 'soon', dur: 2, props: {} }], skips: [] });
  await assert.rejects(() => run(a.editPath, fakes()), /needs a start time in seconds/);
  const b = setup({ cardPlan: [{ type: 'lf-name', start: 1, dur: 0, props: {} }], skips: [] });
  await assert.rejects(() => run(b.editPath, fakes()), /needs a length in seconds above 0/);
});

test('error: a brand with no look gets the run-the-look-designer message', async () => {
  const { editPath } = setup();
  await assert.rejects(() => run(editPath, fakes(), { brandFn: brandFn(null) }), /Run the look designer first/);
});

test('error: a failed render gives a plain message and leaves no card file or edit.cards behind', async () => {
  const { dir, editPath } = setup();
  const f = fakes({ fail: 'HyperFrames crashed' });
  await assert.rejects(() => run(editPath, f), /I couldn't draw card 1 \(lf-name at 1s\): HyperFrames crashed/);
  assert.deepEqual(readdirSync(join(dir, 'cards')), []);
  assert.deepEqual(saved(editPath).cards, []);
  assert.equal(existsSync(join(dir, '.work', 'cards', '01')), false);
});

test('error: a clip with the wrong number of frames is never given a final name', async () => {
  const { dir, editPath } = setup();
  const f = fakes({ frames: 7 });
  await assert.rejects(() => run(editPath, f), /came out 7 frames long but should be 50/);
  assert.deepEqual(readdirSync(join(dir, 'cards')), []);
});

test('planCards: hash ignores key order, changes with fps and kit version', () => {
  assert.equal(canonical({ b: 1, a: { d: 2, c: 3 } }), canonical({ a: { c: 3, d: 2 }, b: 1 }));
  const e = { cardPlan: [{ type: 'lf-name', start: 1, dur: 2, props: { text: 'A', sub: 'B' } }] };
  const a = planCards(e, { fps: 25, look: LOOK, version: '1' })[0].hash;
  assert.equal(planCards({ cardPlan: [{ type: 'lf-name', start: 5, dur: 2, props: { sub: 'B', text: 'A' } }] }, { fps: 25, look: LOOK, version: '1' })[0].hash, a, 'start does not change the picture');
  assert.notEqual(planCards(e, { fps: 30, look: LOOK, version: '1' })[0].hash, a);
  assert.notEqual(planCards(e, { fps: 25, look: LOOK, version: '2' })[0].hash, a);
});

test('a render that fails on a re-run leaves old card files, their names and edit.json exactly as they were', async () => {
  const { dir, editPath, edit } = setup();
  await run(editPath, fakes());
  const files = readdirSync(join(dir, 'cards')).sort();
  const editBefore = readFileSync(editPath, 'utf8');
  // change card 1 (renders new), drop another (would be stale), add an early card (would renumber), and make the last render fail
  edit.cardPlan[0].props.title = 'Changed';
  edit.cardPlan.push({ type: 'lf-price', start: 0.5, dur: 2, props: { value: '$1', source: 'x' } });
  edit.skips = [];
  writeFileSync(editPath, JSON.stringify(edit));
  const editChanged = readFileSync(editPath, 'utf8');
  let n = 0;
  const f = fakes();
  const flaky = async (...a) => { if (++n === 2) throw new Error('boom'); return f.renderFn(...a); };
  await assert.rejects(() => run(editPath, f, { renderFn: flaky }), /I couldn't draw card/);
  assert.deepEqual(readdirSync(join(dir, 'cards')).sort(), files);
  assert.equal(readFileSync(editPath, 'utf8'), editChanged);
  assert.notEqual(editBefore, editChanged);
  for (const c of saved(editPath).cards) assert.ok(existsSync(join(dir, c.file)), c.file);
  assert.equal(existsSync(join(dir, '.work', 'cards')), false);
});

test('a folder with accents and non-Latin letters works, and --only says the others were left alone', async () => {
  const { dir, editPath } = setup({}, 'café 動画');
  const f = fakes();
  await run(editPath, f);
  for (const c of saved(editPath).cards) assert.ok(existsSync(join(dir, c.file)));
  const lines = [];
  await run(editPath, fakes(), { only: 1, log: (m) => lines.push(m) });
  assert.match(lines.at(-1), /The other cards were left as they were\.$/);
});

test('fps 30000/1001: cards are drawn at the whole rate HyperFrames renders (30) and their length checks out', async () => {
  // HyperFrames renders a whole number of frames per second: given 29.97 it writes a 30 fps clip and rounds the
  // length up, so a 3 s card came out 91 frames long. This fake does the same.
  const calls = [];
  const renderFn = async (_mode, { timeline, out }) => { calls.push(JSON.parse(readFileSync(timeline, 'utf8'))); writeFileSync(out, 'fake'); };
  const probeFn = async () => {
    const tl = calls.at(-1);
    const rate = Math.round(tl.fps);
    const q = Number((Math.round(tl.duration * tl.fps) / tl.fps).toFixed(4));
    return { duration: Math.ceil(q * rate - 1e-6) / rate };
  };
  const { editPath } = setup({ fps: '30000/1001' });
  const r = await cards({ edit: editPath, log: () => {}, brandFn: brandFn(), renderFn, probeFn });
  assert.equal(r.rendered, 4);
  for (const tl of calls) assert.equal(tl.fps, 30);
  // the hash still follows the edit's own rate
  const plan25 = planCards(saved(editPath), { fps: 25, look: LOOK });
  const plan2997 = planCards(saved(editPath), { fps: 30000 / 1001, look: LOOK });
  assert.notEqual(plan25[0].hash, plan2997[0].hash);
});
