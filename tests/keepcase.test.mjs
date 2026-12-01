// Words whose casing survives forced uppercase (captions and hook): "PS5s" must not become "PS5S".
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tmpdir } from './helpers/fixtures.mjs';
import { build } from '../kit/graphics/build.mjs';
import { keepCaseWord, caseHtml, keepCaseList, DEFAULT_KEEP_CASE } from '../kit/graphics/engine/keepcase.mjs';
import { esc } from '../kit/graphics/engine/html.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const BRAND = join(ROOT, 'brands', 'digital-elmo');

test('keepCaseWord: a plural after a number keeps its small s; listed words keep their spelling; others are left alone', () => {
  assert.equal(keepCaseWord('PS5s', []), 'PS5s');
  assert.equal(keepCaseWord('ps5s', []), 'PS5s');
  assert.equal(keepCaseWord('90s', []), '90s');
  assert.equal(keepCaseWord('iphone', DEFAULT_KEEP_CASE), 'iPhone');
  assert.equal(keepCaseWord('IPHONE', DEFAULT_KEEP_CASE), 'iPhone');
  assert.equal(keepCaseWord('GTA', DEFAULT_KEEP_CASE), null);
  assert.equal(keepCaseWord('PS5', DEFAULT_KEEP_CASE), null);
  assert.equal(keepCaseWord('says', DEFAULT_KEEP_CASE), null);
  assert.equal(keepCaseWord('TikToks', ['TikToks']), 'TikToks');
});

test('caseHtml wraps only the kept word (punctuation stays outside) and escapes the rest', () => {
  assert.equal(caseHtml('destroying PS5s.', [], esc), 'destroying <span class="kc" style="text-transform:none">PS5s</span>.');
  assert.equal(caseHtml('my iPhone & <you>', DEFAULT_KEEP_CASE, esc), 'my <span class="kc" style="text-transform:none">iPhone</span> &amp; &lt;you&gt;');
  assert.equal(caseHtml('nothing here', DEFAULT_KEEP_CASE, esc), 'nothing here');
});

test('keepCaseList merges the defaults, the brand list and the timeline list', () => {
  const l = keepCaseList({ keepCase: ['OpenAI'] }, { captions: { keepCase: ['eSports'] } });
  for (const w of ['iPhone', 'OpenAI', 'eSports']) assert.ok(l.includes(w), w);
});

test('built captions and hook keep "PS5s" and timeline keepCase words in their own case', async () => {
  const dir = tmpdir();
  mkdirSync(join(dir, 'out'), { recursive: true });
  writeFileSync(join(dir, 'words.json'), JSON.stringify([
    { w: 'destroying', start: 0.1, end: 0.5 }, { w: 'PS5s', start: 0.5, end: 0.9 }, { w: 'on', start: 1.5, end: 1.6 }, { w: 'TikTok', start: 1.6, end: 2 },
  ]));
  writeFileSync(join(dir, 'timeline.json'), JSON.stringify({
    fps: 30, width: 1080, height: 1920, duration: 3, words: 'words.json', keepCase: ['TikTok'],
    items: [{ component: 'hook', start: 0, end: 2, props: { line1: 'GTA 6 is', line2: 'destroying PS5s', instant: true } }],
  }));
  const r = await build({ timeline: join(dir, 'timeline.json'), brand: BRAND, bg: 'transparent', out: join(dir, 'out', 'index.html'), quiet: true });
  assert.deepEqual(r.errors, []);
  const html = readFileSync(r.outPath, 'utf8');
  assert.match(html, /class="hook-l hook-l2"[^>]*>destroying <span class="kc" style="text-transform:none">PS5s<\/span></);
  assert.match(html, /class="cw"><span class="kc" style="text-transform:none">PS5s<\/span></);
  assert.match(html, /class="cw"><span class="kc" style="text-transform:none">TikTok<\/span></);
});
