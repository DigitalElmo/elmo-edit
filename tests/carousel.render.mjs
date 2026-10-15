import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync, copyFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tmpdir } from './helpers/fixtures.mjs';
import { probe, run } from '../kit/tools/lib/ffmpeg.mjs';
import { readRgba, bbox } from '../kit/tools/lib/image.mjs';
import { build } from '../kit/graphics/build.mjs';
import { hf } from '../kit/tools/lib/hf.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const ELMO = join(ROOT, 'kit', 'tools', 'elmo.mjs');
const BRAND = join(ROOT, 'brands', 'digital-elmo');
const EX = join(ROOT, 'kit', 'examples');

// A two-slide copy of the example (cover + receipt) in a folder with a space in its name.
function setup() {
  const dir = join(tmpdir(), 'carousel folder');
  mkdirSync(join(dir, 'assets'), { recursive: true });
  copyFileSync(join(EX, 'assets', 'test-card.png'), join(dir, 'assets', 'test-card.png'));
  const raw = JSON.parse(readFileSync(join(EX, 'carousel.json'), 'utf8'));
  raw.slides = raw.slides.slice(0, 2);
  raw.slides.forEach((s) => { s.duration = 2; });
  writeFileSync(join(dir, 'carousel.json'), JSON.stringify(raw));
  return { dir, file: join(dir, 'carousel.json') };
}
const elmo = (...a) => spawnSync(process.execPath, [ELMO, 'carousel', ...a, '--brand', BRAND], { encoding: 'utf8' });

test('images mode: 1080x1350 PNG per slide, refuses a non-empty folder without --force', { timeout: 300_000 }, async () => {
  const { dir, file } = setup();
  const out = join(dir, 'out png');
  const r = elmo('images', file, '--out', out);
  assert.equal(r.status, 0, r.stderr + r.stdout);
  assert.deepEqual(readdirSync(out).sort(), ['01-cover.png', '02-the-proof.png']);
  for (const f of readdirSync(out)) {
    const p = await probe(join(out, f));
    assert.equal(`${p.width}x${p.height}`, '1080x1350');
  }
  const again = elmo('images', file, '--out', out);
  assert.equal(again.status, 1);
  assert.match(again.stderr, /not empty.*--force/);
  assert.equal(elmo('images', file, '--out', out, '--force').status, 0);
});

test('video mode: NN-slug.mp4 at 1080x1350, h264 yuv420p bt709, slide length', { timeout: 600_000 }, async () => {
  const { dir, file } = setup();
  const out = join(dir, 'out mp4');
  const r = elmo('video', file, '--out', out);
  assert.equal(r.status, 0, r.stderr + r.stdout);
  assert.deepEqual(readdirSync(out).sort(), ['01-cover.mp4', '02-the-proof.mp4']);
  const p = await probe(join(out, '01-cover.mp4'));
  assert.equal(`${p.width}x${p.height}`, '1080x1350');
  assert.equal(p.codec, 'h264');
  assert.equal(p.pixFmt, 'yuv420p');
  assert.equal(p.matrix, 'bt709');
  assert.ok(Math.abs(p.duration - 2) < 0.15, `duration ${p.duration}`);
  // Frame 0 of slide 1 is the finished cover: dark card pixels well away from the paper background.
  const png = join(dir, 'f0.png');
  await run(['-v', 'error', '-y', '-i', join(out, '01-cover.mp4'), '-frames:v', '1', png]);
  const img = await readRgba(png);
  const px = (x, y) => { const i = (y * img.width + x) * 4; return [img.data[i], img.data[i + 1], img.data[i + 2]]; };
  const [pr, pg, pb] = px(10, 10);
  assert.ok(Math.abs(pr - 0xEE) < 4 && Math.abs(pg - 0xF0) < 4 && Math.abs(pb - 0xFB) < 4, `paper colour survives encode: ${[pr, pg, pb]}`);
  let dark = 0;
  for (let y = 0; y < img.height; y += 4) for (let x = 0; x < img.width; x += 4) if (px(x, y)[0] < 60) dark++;
  assert.ok(dark > 2000, 'cover cards are drawn on frame 0');
});

test('slide 1 is complete at frame 0: bbox matches the settled bbox (instant vs animated)', { timeout: 300_000 }, async () => {
  const dir = join(tmpdir(), 'inst');
  mkdirSync(dir, { recursive: true });
  const tl = join(dir, 't.json');
  writeFileSync(tl, JSON.stringify({ width: 1080, height: 1350, fps: 30, duration: 4, items: [
    { component: 'stat', start: 0, end: 4, props: { value: 1234, tag: 'Tag', sublabel: 'Sub', source: 'Src', y: 200 } },
    { component: 'quote', start: 0, end: 4, props: { text: 'Words reveal in order here', highlight: 'order', tag: 'Q', y: 760 } },
    { component: 'checklist', start: 0, end: 4, props: { title: 'List:', items: ['One', 'Two'], y: 1050 } },
  ] }));
  const shoot = async (name, instantAll, t) => {
    const p = join(dir, name);
    const r = await build({ timeline: tl, brand: BRAND, bg: 'transparent', out: join(p, 'index.html'), instantAll });
    assert.deepEqual(r.errors, []);
    await hf(['snapshot', p, '--at', String(t), '--no-end', '--describe', 'false', '-o', join(p, 's')]);
    const f = readdirSync(join(p, 's')).find((x) => x.endsWith('.png'));
    return bbox(await readRgba(join(p, 's', f)));
  };
  const first = await shoot('inst', true, 0);
  const settled = await shoot('anim', false, 2.5);
  assert.ok(first, 'frame 0 is not blank');
  for (const k of ['x0', 'y0', 'x1', 'y1']) assert.ok(Math.abs(first[k] - settled[k]) <= 4, `${k}: ${first[k]} vs ${settled[k]}`);
});
