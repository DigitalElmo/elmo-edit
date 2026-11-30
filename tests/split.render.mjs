// Proof renders: a split receipt with no y passes, and the worked example in the reel skill's timeline.md passes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tmpdir, makeClip } from './helpers/fixtures.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const ELMO = join(ROOT, 'kit', 'tools', 'elmo.mjs');
const CARD = join(ROOT, 'kit', 'examples', 'assets', 'test-card.png');

// Words every 0.4 s, so captions are on screen the whole time (the collision check needs them).
function words(duration) {
  const out = [];
  for (let t = 0.1, i = 0; t < duration - 0.3; t += 0.4, i++) out.push({ w: `word${i % 7}`, start: Number(t.toFixed(2)), end: Number((t + 0.32).toFixed(2)) });
  return out;
}

function reel(timeline) {
  const dir = join(tmpdir(), 'split reel');
  for (const d of ['graphics', 'cut', 'broll']) mkdirSync(join(dir, d), { recursive: true });
  writeFileSync(join(dir, 'cut', 'words.json'), JSON.stringify(words(timeline.duration)));
  writeFileSync(join(dir, 'graphics', 'timeline.json'), JSON.stringify({ ...timeline, words: '../cut/words.json' }));
  copyFileSync(CARD, join(dir, 'broll', 'article.png'));
  return dir;
}

function proof(dir, source) {
  const r = spawnSync(process.execPath, [ELMO, 'proof', '--project', join(dir, 'graphics'), '--source', source, '--keep'], { encoding: 'utf8' });
  const rep = JSON.parse(readFileSync(join(dir, 'graphics', 'proof', 'report.json'), 'utf8'));
  return { r, rep, fails: rep.checks.filter((c) => !c.ok).map((c) => `${c.id} item ${c.item} (${c.component}) at ${c.t}: ${c.message}`) };
}

test('a split receipt with the default y passes proof: no face failure, no caption collision', { timeout: 300_000 }, () => {
  const dir = reel({
    title: 'SPLIT', width: 1080, height: 1920, fps: 30, duration: 4,
    items: [
      { component: 'hook', start: 0, end: 1, props: { line1: 'Split', line2: 'receipt', instant: true } },
      { component: 'receipt', start: 1, end: 4, props: { split: true, image: '../broll/article.png', title: 'What the report found', source: 'example.com', sourceLabel: 'Source:' } },
    ],
  });
  const src = makeClip(tmpdir(), { seconds: 5 });
  const { r, rep, fails } = proof(dir, src);
  assert.equal(r.status, 0, `${fails.join('\n')}\n${r.stderr}`);
  const rc = rep.checks.filter((c) => c.item === 1);
  for (const id of ['symmetry', 'face', 'caption']) assert.ok(rc.some((c) => c.id === id && c.ok), `${id} check ran and passed`);
});

test('the worked example in skills/reel/reference/timeline.md passes proof', { timeout: 600_000 }, () => {
  const md = readFileSync(join(ROOT, 'skills', 'reel', 'reference', 'timeline.md'), 'utf8');
  const tl = JSON.parse(md.match(/```json\n([\s\S]*?)\n```/)[1]);
  const dir = reel(tl);
  makeClip(join(dir, 'broll'), { seconds: 6, width: 1920, height: 1080, tone: false, name: 'settings.mp4' });
  const src = makeClip(tmpdir(), { seconds: Math.ceil(tl.duration) + 1 });
  const { r, fails } = proof(dir, src);
  assert.equal(r.status, 0, `${fails.join('\n')}\n${r.stderr}`);
});

test('two overlapping split items: both cards stay visible over both panels', { timeout: 300_000 }, async () => {
  const { build } = await import('../kit/graphics/build.mjs');
  const { readRgba } = await import('../kit/tools/lib/image.mjs');
  const { hf } = await import('../kit/tools/lib/hf.mjs');
  const { readdirSync } = await import('node:fs');
  const dir = reel({
    title: 'TWO', width: 1080, height: 1920, fps: 30, duration: 3,
    items: [
      { component: 'stat', start: 0, end: 3, props: { split: true, value: 42, y: 60 } },
      { component: 'stat', start: 1, end: 3, props: { split: true, text: 'LATER', y: 420 } },
    ],
  });
  const out = join(dir, 'graphics', 'snap');
  mkdirSync(out, { recursive: true });
  const r = await build({ timeline: join(dir, 'graphics', 'timeline.json'), bg: 'transparent', out: join(out, 'index.html'), noCaptions: true });
  assert.deepEqual(r.errors, []);
  await hf(['snapshot', out, '--at', '2', '--no-end', '--describe', 'false', '-o', join(out, 'shots')]);
  const png = readdirSync(join(out, 'shots')).find((f) => f.endsWith('.png'));
  const img = await readRgba(join(out, 'shots', png));
  // Both stat cards are white (--text); the panels are a coloured gradient with no pure white. The first card
  // (y 60..) must not be painted over by the second item's panel, which starts later and covers the same rows.
  const white = (x0, y0, y1) => {
    let n = 0;
    for (let y = y0; y < y1; y += 2) for (let x = x0; x < x0 + 40; x += 4) {
      const i = (y * img.width + x) * 4;
      if (img.data[i] > 245 && img.data[i + 1] > 245 && img.data[i + 2] > 245) n++;
    }
    return n;
  };
  assert.ok(white(150, 80, 380) > 200, `first card visible (${white(150, 80, 380)} white px)`);
  assert.ok(white(150, 440, 740) > 200, `second card visible (${white(150, 440, 740)} white px)`);
});

test('back-to-back split items (receipt, receipt, proof clip): the panel never blinks; a short clip holds its last frame', { timeout: 300_000 }, async () => {
  const { build } = await import('../kit/graphics/build.mjs');
  const { readRgba } = await import('../kit/tools/lib/image.mjs');
  const { hf } = await import('../kit/tools/lib/hf.mjs');
  const { readdirSync } = await import('node:fs');
  const rc = (start, end) => ({ component: 'receipt', start, end, props: { split: true, image: '../broll/article.png', title: 'A receipt', source: 'example.com' } });
  const dir = reel({
    title: 'RUN', width: 1080, height: 1920, fps: 30, duration: 5,
    items: [rc(0.5, 1.5), rc(1.5, 2.5), { component: 'proofclip', start: 2.5, end: 4.5, broll: '../broll/short.mp4', credit: '@someone on X · 24 Nov 2026', props: { label: 'Receipts' } }],
  });
  makeClip(join(dir, 'broll'), { seconds: 1, width: 1280, height: 720, tone: false, name: 'short.mp4' });
  const out = join(dir, 'graphics', 'snap');
  mkdirSync(out, { recursive: true });
  const r = await build({ timeline: join(dir, 'graphics', 'timeline.json'), bg: 'transparent', out: join(out, 'index.html'), noCaptions: true });
  assert.deepEqual(r.errors, []);
  const shot = async (t) => {
    const sd = join(out, `shots-${t}`);
    await hf(['snapshot', out, '--at', String(t), '--no-end', '--describe', 'false', '-o', sd]);
    return readRgba(join(sd, readdirSync(sd).find((f) => f.endsWith('.png'))));
  };
  const px = (img, x, y) => { const i = (y * img.width + x) * 4; return [img.data[i], img.data[i + 1], img.data[i + 2], img.data[i + 3]]; };
  for (const t of [1.47, 1.5, 1.53, 2.47, 2.5, 2.53]) {
    const img = await shot(t);
    for (const y of [20, 300, 820]) assert.equal(px(img, 8, y)[3], 255, `panel opaque at t=${t}, y=${y}`);
  }
  // Clip is 1 s long, the item runs 2 s: at 4.0 the window still shows the last frame (testsrc2 is bright), not black.
  const held = await shot(4.0);
  const [pr, pg, pb] = px(held, 540, 350);
  assert.ok(pr + pg + pb > 150, `held frame is not black (${pr},${pg},${pb})`);
});
