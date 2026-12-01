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

test('proof clip segments: the panel and the window stay up at the join; brollCrop fills the window with the box', { timeout: 300_000 }, async () => {
  const { build } = await import('../kit/graphics/build.mjs');
  const { readRgba } = await import('../kit/tools/lib/image.mjs');
  const { hf } = await import('../kit/tools/lib/hf.mjs');
  const { run } = await import('../kit/tools/lib/ffmpeg.mjs');
  const { readdirSync } = await import('node:fs');
  const dir = reel({
    title: 'SEG', width: 1080, height: 1920, fps: 30, duration: 5,
    items: [
      { component: 'proofclip', start: 0.5, end: 2.5, broll: '../broll/clip.mp4', segments: [[0, 1], [2, 3]], credit: '@someone on X · 24 Nov', props: {} },
      { component: 'proofclip', start: 2.5, end: 4.5, broll: '../broll/halves.mp4', brollCrop: [640, 0, 640, 720], credit: '@else on X · 24 Nov', props: {} },
    ],
  });
  makeClip(join(dir, 'broll'), { seconds: 4, width: 1280, height: 720, tone: false, name: 'clip.mp4' });
  // left half red, right half blue: the crop box is the blue half, so the window must be all blue
  await run(['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=red:s=1280x720:d=3:r=30', '-f', 'lavfi', '-i', 'color=c=blue:s=640x720:d=3:r=30',
    '-filter_complex', '[0][1]overlay=640:0', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', join(dir, 'broll', 'halves.mp4')]);
  const out = join(dir, 'graphics', 'snap');
  mkdirSync(out, { recursive: true });
  const r = await build({ timeline: join(dir, 'graphics', 'timeline.json'), bg: 'transparent', out: join(out, 'index.html'), noCaptions: true, quiet: true });
  assert.deepEqual(r.errors, []);
  const html = readFileSync(join(out, 'index.html'), 'utf8');
  const win = (idx) => html.match(new RegExp(`<div id="it${idx}"[\\s\\S]*?class="pc-win pc-cover" style="top:(\\d+)px;left:(\\d+)px;width:(\\d+)px;height:(\\d+)px"`)).slice(1).map(Number);
  const shot = async (t) => {
    const sd = join(out, `shots-${t}`);
    await hf(['snapshot', out, '--at', String(t), '--no-end', '--describe', 'false', '-o', sd]);
    return readRgba(join(sd, readdirSync(sd).find((f) => f.endsWith('.png'))));
  };
  const px = (img, x, y) => { const i = (y * img.width + x) * 4; return [img.data[i], img.data[i + 1], img.data[i + 2], img.data[i + 3]]; };
  const [top, left, w, h] = win(0);
  for (const t of [1.43, 1.47, 1.5, 1.53, 1.57]) {
    const img = await shot(t);
    assert.equal(px(img, 8, 300)[3], 255, `panel opaque at t=${t}`);
    const [cr, cg, cb, ca] = px(img, left + Math.round(w / 2), top + Math.round(h / 2));
    assert.equal(ca, 255, `window up at t=${t}`);
    assert.ok(cr + cg + cb > 60, `clip showing in the window at t=${t} (${cr},${cg},${cb})`);
  }
  const [t2, l2, w2, h2] = win(1);
  const img = await shot(3.5);
  for (const [fx, fy] of [[0.05, 0.05], [0.5, 0.5], [0.95, 0.95], [0.05, 0.95]]) {
    const [cr, , cb] = px(img, l2 + Math.round(w2 * fx), t2 + Math.round(h2 * fy));
    assert.ok(cb > 150 && cr < 80, `crop shows only the blue half at ${fx},${fy} (${cr}, ${cb})`);
  }
});

test('touching proof clips and receipts cut straight: the join frame already shows the next card, never an empty panel', { timeout: 300_000 }, async () => {
  const { build } = await import('../kit/graphics/build.mjs');
  const { readRgba } = await import('../kit/tools/lib/image.mjs');
  const { hf } = await import('../kit/tools/lib/hf.mjs');
  const { run } = await import('../kit/tools/lib/ffmpeg.mjs');
  const { readdirSync } = await import('node:fs');
  const dir = reel({
    title: 'CUT', width: 1080, height: 1920, fps: 30, duration: 4,
    items: [
      { component: 'receipt', start: 0, end: 1, props: { split: true, image: '../broll/article.png', source: 'example.com' } },
      { component: 'proofclip', start: 1, end: 2, broll: '../broll/red.mp4', credit: '@a, 1 Nov', props: {} },
      { component: 'proofclip', start: 2, end: 3, broll: '../broll/blue.mp4', credit: '@b, 1 Nov', props: {} },
    ],
  });
  for (const c of ['red', 'blue']) await run(['-v', 'error', '-y', '-f', 'lavfi', '-i', `color=c=${c}:s=1280x720:d=2:r=30`, '-c:v', 'libx264', '-pix_fmt', 'yuv420p', join(dir, 'broll', `${c}.mp4`)]);
  const out = join(dir, 'graphics', 'snap');
  mkdirSync(out, { recursive: true });
  const r = await build({ timeline: join(dir, 'graphics', 'timeline.json'), bg: 'transparent', out: join(out, 'index.html'), noCaptions: true, quiet: true });
  assert.deepEqual(r.errors, []);
  const sd = join(out, 'shots');
  await hf(['snapshot', out, '--at', '1,2', '--no-end', '--describe', 'false', '-o', sd]);
  const files = readdirSync(sd).filter((f) => f.endsWith('.png')).sort();
  const px = (img, x, y) => { const i = (y * img.width + x) * 4; return [img.data[i], img.data[i + 1], img.data[i + 2]]; };
  const at1 = await readRgba(join(sd, files[0]));
  const at2 = await readRgba(join(sd, files[1]));
  const [r1, , b1] = px(at1, 540, 500);
  const [r2, , b2] = px(at2, 540, 500);
  assert.ok(r1 > 180 && b1 < 80, `t=1: the red clip is already up on the join frame (${r1}, ${b1})`);
  assert.ok(b2 > 180 && r2 < 80, `t=2: the blue clip is already up on the join frame (${r2}, ${b2})`);
});
