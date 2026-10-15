import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tmpdir, makeClip } from './helpers/fixtures.mjs';
import { hf } from '../kit/tools/lib/hf.mjs';
import { probe } from '../kit/tools/lib/ffmpeg.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const BUILD = join(ROOT, 'kit', 'graphics', 'build.mjs');
const EXAMPLES = join(ROOT, 'kit', 'examples');

// Alpha plane of one frame as raw 8-bit grey bytes.
function alphaAt(file, t, w, h) {
  const r = spawnSync('ffmpeg', ['-v', 'error', '-ss', String(t), '-i', file, '-frames:v', '1',
    '-vf', 'alphaextract,format=gray', '-f', 'rawvideo', '-'], { maxBuffer: w * h * 2 });
  assert.equal(r.status, 0, String(r.stderr));
  return r.stdout;
}

test('example hook timeline renders to ProRes 4444 with alpha', { timeout: 600_000 }, async () => {
  const dir = join(tmpdir(), 'reel graphics');
  const out = join(dir, 'renders', 'hook-alpha.mov');
  const b = spawnSync(process.execPath, [BUILD, '--timeline', join(EXAMPLES, 'hook.json'),
    '--words', join(EXAMPLES, 'captions-words.json'), '--bg', 'transparent', '--out', join(dir, 'index.html')], { encoding: 'utf8' });
  assert.equal(b.status, 0, b.stderr);

  const lint = await hf(['lint', '--json', dir]);
  const findings = JSON.parse(lint.stdout.slice(lint.stdout.indexOf('{')));
  const errors = (findings.findings ?? []).filter((f) => f.severity === 'error');
  assert.deepEqual(errors, [], JSON.stringify(errors, null, 2));

  await hf(['render', dir, '--quiet', '--quality', 'draft', '--format', 'mov', '-o', out]);
  assert.ok(existsSync(out));
  const p = await probe(out);
  assert.equal(p.codec, 'prores');
  assert.equal(p.width, 1080);
  assert.equal(p.height, 1920);
  assert.ok(Math.abs(p.duration - 2) < 0.1, `duration ${p.duration}`);

  const pix = spawnSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=pix_fmt',
    '-of', 'default=nw=1:nk=1', out], { encoding: 'utf8' }).stdout.trim();
  assert.match(pix, /^yuva444p/);

  // Mid-render: graphics are drawn (opaque pixels) over a transparent background.
  const a = alphaAt(out, 1.0, 1080, 1920);
  let opaque = 0;
  for (const v of a) if (v > 200) opaque++;
  const share = opaque / a.length;
  assert.ok(share > 0.02 && share < 0.6, `opaque share ${share}`);
  assert.equal(a[a.length - 1], 0, 'bottom-right corner should be transparent');
});

test('stageMedia makes a seekable silent proxy and copies images, paths with spaces', { timeout: 120_000 }, async () => {
  const { stageMedia } = await import('../kit/graphics/engine/media.mjs');
  const { writeFileSync, statSync } = await import('node:fs');
  const src = tmpdir();
  const out = join(tmpdir(), 'comp dir');
  const clip = makeClip(src, { seconds: 2, width: 640, height: 360 });
  const opts = { baseDir: src, outDir: out, W: 1080, H: 1920, fps: 30 };
  const win = await stageMedia('clip with space.mp4', opts);
  assert.equal(win.kind, 'video');
  assert.match(win.rel, /^assets\/media\/clip_with_space-[0-9a-f]{8}-win-30fps-silent\.mp4$/);
  const p = await probe(join(out, ...win.rel.split('/')));
  assert.equal(p.hasAudio, false);
  assert.equal(p.width, 640);
  const full = await stageMedia(clip, { ...opts, fitPortrait: true });
  const pf = await probe(join(out, ...full.rel.split('/')));
  assert.deepEqual([pf.width, pf.height], [1080, 1920]);
  const before = statSync(join(out, ...full.rel.split('/'))).mtimeMs;
  await stageMedia(clip, { ...opts, fitPortrait: true }); // cached: not re-encoded
  assert.equal(statSync(join(out, ...full.rel.split('/'))).mtimeMs, before);
  writeFileSync(join(src, 'shot one.png'), Buffer.from('89504e470d0a1a0a', 'hex'));
  const img = await stageMedia('shot one.png', opts);
  assert.equal(img.kind, 'image');
  assert.match(img.rel, /^assets\/img\/shot one-[0-9a-f]{8}\.png$/);
  await assert.rejects(stageMedia('nope.mp4', opts), /Media not found: nope\.mp4/);
});

test('staged names carry a source-path hash, so same basenames in different folders never collide', { timeout: 120_000 }, async () => {
  const { stageMedia } = await import('../kit/graphics/engine/media.mjs');
  const { writeFileSync, mkdirSync } = await import('node:fs');
  const root = tmpdir();
  const out = join(tmpdir(), 'comp');
  mkdirSync(join(root, 'a'));
  mkdirSync(join(root, 'b'));
  makeClip(join(root, 'a'), { seconds: 1, width: 320, height: 240, name: 'clip.mp4', tone: false });
  makeClip(join(root, 'b'), { seconds: 1, width: 640, height: 480, name: 'clip.mp4', tone: false });
  const opts = { baseDir: root, outDir: out, W: 1080, H: 1920, fps: 30 };
  const va = await stageMedia(join('a', 'clip.mp4'), opts);
  const vb = await stageMedia(join('b', 'clip.mp4'), opts);
  assert.notEqual(va.rel, vb.rel);
  assert.equal((await probe(join(out, ...va.rel.split('/')))).width, 320);
  assert.equal((await probe(join(out, ...vb.rel.split('/')))).width, 640);
  writeFileSync(join(root, 'a', 'shot.png'), Buffer.from('a'));
  writeFileSync(join(root, 'b', 'shot.png'), Buffer.from('b'));
  const ia = await stageMedia(join('a', 'shot.png'), opts);
  const ib = await stageMedia(join('b', 'shot.png'), opts);
  assert.notEqual(ia.rel, ib.rel);
  assert.match(ia.rel, /^assets\/img\/shot-[0-9a-f]{8}\.png$/);
});
