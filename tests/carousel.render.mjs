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

// Instant frame 0 versus the animated timeline once it has settled: same pixels (mean absolute difference
// over all RGBA samples of the 1080x1350 frame). Threshold 0.35 of 255: anything visibly different (a missing
// card, a count-up stuck mid-way, a hidden highlight) is at least ~0.5% of the frame fully changed, which is
// well above 0.35 once spread over the frame; antialiasing noise measured below 0.05.
const MAD_MAX = 0.35;
const CASES = {
  hook: { settle: 2.5, props: { line1: 'Three quick', line2: 'things to know', tag: 'Swipe', y: 300 } },
  stat: { settle: 2.5, props: { value: 1234567, prefix: '$', tag: 'Tag', sublabel: 'Sub', source: 'Src', y: 300 } },
  quote: { settle: 3, props: { text: 'Words reveal in order here', highlight: 'order', tag: 'Q', y: 300 } },
  checklist: { settle: 3, props: { title: 'List:', items: ['One', 'Two', 'Three'], y: 300 } },
  versus: { settle: 3, props: { title: 'Same', left: { name: 'A', item: 'Feat', status: 'off' }, right: { name: 'B', item: 'Feat', status: 'on' }, y: 300 } },
  lowerthird: { settle: 3, props: { text: 'Some handle', kicker: 'Kick', sub: 'Sub', tag: 'New', y: 700 } },
  timer: { settle: 4, props: { seconds: 2, label: 'Time', sub: 'left', y: 300 } },
};

async function shoot(dir, name, tl, t, opts) {
  const p = join(dir, name);
  const r = await build({ timeline: tl, brand: BRAND, bg: 'transparent', out: join(p, 'index.html'), noExit: true, ...opts });
  assert.deepEqual(r.errors, []);
  const snap = ['snapshot', p, '--at', String(t), '--no-end', '--describe', 'false', '-o', join(p, 's')];
  // HyperFrames' page load has a fixed 10 s limit; the Windows CI runner (software rendering) sometimes
  // misses it on a cold start. Retry that one failure once; any other error still fails the test.
  await hf(snap).catch((e) => { if (/Navigation timeout/.test(e.message)) return hf(snap); throw e; });
  return readRgba(join(p, 's', readdirSync(join(p, 's')).find((x) => x.endsWith('.png'))));
}
const mad = (a, b) => { let t = 0; for (let i = 0; i < a.data.length; i++) t += Math.abs(a.data[i] - b.data[i]); return t / a.data.length; };

for (const [name, c] of Object.entries(CASES)) {
  test(`slide 1 instant frame 0 equals the settled animated frame: ${name}`, { timeout: 300_000 }, async () => {
    const dir = join(tmpdir(), `inst-${name}`);
    mkdirSync(dir, { recursive: true });
    const tl = join(dir, 't.json');
    writeFileSync(tl, JSON.stringify({ width: 1080, height: 1350, fps: 30, duration: 6, items: [{ component: name, start: 0, end: 6, props: c.props }] }));
    const first = await shoot(dir, 'inst', tl, 0, { instantAll: true });
    const settled = await shoot(dir, 'anim', tl, c.settle, {});
    const b0 = bbox(first);
    assert.ok(b0, 'frame 0 is not blank');
    const bs = bbox(settled);
    for (const k of ['x0', 'y0', 'x1', 'y1']) assert.ok(Math.abs(b0[k] - bs[k]) <= 4, `${k}: ${b0[k]} vs ${bs[k]}`);
    const d = mad(first, settled);
    console.log(`  ${name}: mean abs diff ${d.toFixed(4)}`);
    assert.ok(d < MAD_MAX, `${name}: frame 0 differs from the settled frame (mean abs diff ${d.toFixed(3)})`);
  });
}

// Colour accuracy: the primary brand colour (#2447FF, snapshot pixel 36,71,255) must survive each final
// encode (carousel slide, reel FINAL) within 4 levels per channel. Measured when written: carousel 35,69,252
// and reel 33,69,252 (worst error 3); the first carousel version (default swscale flags) was 6 off on paper.
test('colour accuracy: primary card pixel through the carousel encode and the reel encode', { timeout: 600_000 }, async () => {
  const { encodeSlideArgs } = await import('../kit/tools/carousel.mjs');
  const { encode } = await import('../kit/tools/encode.mjs');
  const { render } = await import('../kit/tools/render.mjs');
  const dir = join(tmpdir(), 'colour');
  mkdirSync(dir, { recursive: true });
  const tl = join(dir, 'timeline.json');
  writeFileSync(tl, JSON.stringify({ width: 1080, height: 1350, fps: 30, duration: 2, items: [{ component: 'sticker', start: 0, end: 2, props: { text: 'WWWW', color: 'primary', y: 500, rotate: 0, size: 200 } }] }));
  const snap = await shoot(dir, 'snap', tl, 1, {});
  const b = bbox(snap);
  const X = b.x0 + 20;
  const Y = Math.round((b.y0 + b.y1) / 2);
  const at = (im, x, y) => { const i = (y * im.width + x) * 4; return [im.data[i], im.data[i + 1], im.data[i + 2]]; };
  const want = at(snap, X, Y);
  assert.deepEqual(want, [0x24, 0x47, 0xFF]);
  const decode = async (f) => { const png = join(dir, 'd.png'); await run(['-v', 'error', '-y', '-ss', '1', '-i', f, '-frames:v', '1', '-vf', 'format=rgb24,format=rgba', png]); return at(await readRgba(png), X, Y); };
  const near = (got, label) => got.forEach((v, k) => assert.ok(Math.abs(v - want[k]) <= 4, `${label}: ${got} vs ${want}`));

  const mov = join(dir, 'a.mov');
  await render('alpha', { project: join(dir, 'proj'), timeline: tl, brand: BRAND, out: mov });
  const car = join(dir, 'c.mp4');
  await run(encodeSlideArgs({ mov, out: car, seconds: 2, color: '#EEF0FB', width: 1080, height: 1350, fps: 30 }));
  near(await decode(car), 'carousel encode');

  const src = join(dir, 'src.mp4');
  await run(['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=size=1080x1350:rate=30:duration=2', '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000:duration=2', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', src]);
  await run(['-v', 'error', '-y', '-i', src, '-vn', '-ar', '48000', join(dir, 'cut_audio.wav')]);
  writeFileSync(join(dir, 'cutlist.json'), JSON.stringify({ source: src, segments: [[0, 2]] }));
  const fin = join(dir, 'r.mp4');
  await encode({ source: src, cutlist: join(dir, 'cutlist.json'), audio: join(dir, 'cut_audio.wav'), alpha: mov, timeline: tl, out: fin });
  near(await decode(fin), 'reel encode');
});
