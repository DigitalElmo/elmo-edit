import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tmpdir } from './helpers/fixtures.mjs';
import { sha256File, fitTimeline, demoPaths, download, preflightProblem, demo } from '../kit/tools/demo.mjs';
import { COMPONENTS } from '../kit/graphics/components/index.mjs';
import { validateTimeline } from '../kit/graphics/engine/validate.mjs';
import { normalizeTimeline } from '../kit/graphics/engine/timeline.mjs';
import { loadBrand } from '../kit/tools/lib/brand.mjs';

const DEMO = join(dirname(fileURLToPath(import.meta.url)), '..', 'kit', 'demo');
const read = (f) => JSON.parse(readFileSync(join(DEMO, f), 'utf8'));

test('source.json records where the clip comes from and its licence', () => {
  const s = read('source.json');
  for (const k of ['pageUrl', 'fileUrl', 'licence', 'licenceUrl', 'credit']) assert.equal(typeof s[k], 'string', k);
  assert.match(s.pageUrl, /^https:\/\//);
  assert.match(s.fileUrl, /^https:\/\//);
  assert.match(s.licenceUrl, /^https:\/\//);
  assert.ok(s.width >= 1080 && s.height >= 1920 && s.height > s.width);
  assert.match(s.sha256, /^[0-9a-f]{64}$/);
  assert.ok(s.duration > 0);
});

test('sha256File hashes a file', async () => {
  const f = join(tmpdir(), 'x.bin');
  writeFileSync(f, 'hello');
  assert.equal(await sha256File(f), createHash('sha256').update('hello').digest('hex'));
});

test('fitTimeline sets the duration, stretches pinned items, clamps ends, drops late starters', () => {
  const tl = { duration: 20, items: [
    { component: 'toptitle', start: 0, end: 20, props: { text: 'A' } },
    { component: 'step', start: 10, end: 14, props: { n: 1, text: 'B' } },
    { component: 'step', start: 15.9, end: 18, props: { n: 2, text: 'C' } },
  ] };
  const out = fitTimeline(tl, 16);
  assert.equal(out.duration, 16);
  assert.equal(out.items.length, 2);
  assert.equal(out.items[0].end, 16);
  assert.equal(out.items[1].end, 14);
  assert.equal(tl.duration, 20); // input untouched
  assert.equal(fitTimeline(tl, 22).items[0].end, 22); // pinned to the end
  assert.equal(fitTimeline(tl, 22).items[2].end, 18);
});

test('timeline-light.json is a valid Light edit: pinned toptitle, small cards, no hook/stickers/end card', () => {
  const tl = read('timeline-light.json');
  const T = normalizeTimeline(tl, loadBrand('digital-elmo'));
  assert.deepEqual(validateTimeline(T, COMPONENTS, { baseDir: DEMO }), []);
  const top = tl.items.find((it) => it.component === 'toptitle');
  assert.ok(top && top.start === 0 && top.end === tl.duration);
  const cards = tl.items.filter((it) => it.component !== 'toptitle');
  assert.ok(cards.length >= 3 && cards.length <= 4, `cards: ${cards.length}`);
  for (const c of ['hook', 'sticker', 'endcard']) assert.ok(!tl.items.some((it) => it.component === c), c);
  assert.equal(tl.words, '../cut/words.json');
});

test('demoPaths: work under ELMO_HOME, download cache overridable', () => {
  const p = demoPaths({ home: join('h', 'home'), env: {} });
  assert.equal(p.cache, join('h', 'home', 'demo'));
  assert.equal(p.work, join('h', 'home', 'demo', 'work'));
  assert.equal(demoPaths({ home: 'h', env: { ELMO_DEMO_CACHE: join('c', 'd') } }).cache, join('c', 'd'));
});

test('download removes the partial file on a broken stream and explains timeouts', async () => {
  const dest = join(tmpdir(), 'clip.ogv');
  const broken = async () => new Response(new ReadableStream({
    start(c) { c.enqueue(new TextEncoder().encode('partial')); c.error(new Error('connection reset')); },
  }));
  await assert.rejects(download('https://example.invalid/x', dest, { fetchFn: broken }), /download failed \(connection reset\)/);
  assert.equal(existsSync(`${dest}.part`), false);
  assert.equal(existsSync(dest), false);
  const slow = async () => { const e = new Error('timed out'); e.name = 'TimeoutError'; throw e; };
  await assert.rejects(download('https://example.invalid/x', dest, { fetchFn: slow, timeoutMs: 60_000 }), /within 1 min/);
  const ok = async () => new Response('whole file');
  await download('https://example.invalid/x', dest, { fetchFn: ok });
  assert.equal(readFileSync(dest, 'utf8'), 'whole file');
});

test('demo preflight: no transcription engine or kit packages fails early naming the fix', async () => {
  const ok = { ok: true, detail: 'fine' };
  assert.equal(preflightProblem({ transcribe: ok, kit: ok }), null);
  const mac = preflightProblem({ transcribe: { ok: false, detail: 'no transcription engine found' }, kit: ok }, 'darwin');
  assert.match(mac, /no transcription engine found/);
  assert.match(mac, /brew install whisper-cpp/);
  const win = preflightProblem({ transcribe: { ok: false, detail: 'no engine' }, kit: ok }, 'win32');
  assert.match(win, /whisper-bin-x64\.zip/);
  assert.match(preflightProblem({ transcribe: ok, kit: { ok: false, detail: 'kit missing' } }, 'darwin'), /npm ci/);
  const logs = [];
  await assert.rejects(demo({ log: (m) => logs.push(m), checks: async () => ({ transcribe: { ok: false, detail: 'no transcription engine found' }, kit: ok }) }), /demo failed at step "preflight".*whisper/s);
  assert.ok(!logs.some((l) => /downloading/.test(l)));
});
