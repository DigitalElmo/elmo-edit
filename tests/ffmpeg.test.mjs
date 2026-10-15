import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { run, probe, writeFilterScript, loudness } from '../kit/tools/lib/ffmpeg.mjs';
import { HF_VERSION, hfCommand, npmCliScript } from '../kit/tools/lib/hf.mjs';
import { slugify, elmoHome, KIT_ROOT, REPO_ROOT } from '../kit/tools/lib/paths.mjs';
import { makeClip, tmpdir } from './helpers/fixtures.mjs';

test('probe reads a clip whose filename contains a space', async () => {
  const dir = tmpdir();
  const clip = makeClip(dir, { seconds: 3 });
  const p = await probe(clip);
  assert.equal(p.width, 1080);
  assert.equal(p.height, 1920);
  assert.equal(p.fps, 30);
  assert.ok(Math.abs(p.duration - 3) < 0.2, `duration ${p.duration}`);
  assert.equal(p.hasAudio, true);
  assert.equal(p.hdr, 'none');
  assert.equal(p.codec, 'h264');
  assert.equal(p.range, 'tv');
  assert.equal(p.pixFmt, 'yuv420p');
  assert.equal(typeof p.matrix, 'string');
});

test('probe reports full range for a full-range (camera style) clip', async () => {
  const dir = tmpdir();
  const clip = join(dir, 'full range.mp4');
  await run(['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=s=320x568:r=30:d=1', '-c:v', 'libx264', '-pix_fmt', 'yuvj420p', '-color_range', 'pc', clip]);
  assert.equal((await probe(clip)).range, 'pc');
});

test('probe reports no audio for a silent clip', async () => {
  const clip = makeClip(tmpdir(), { tone: false, name: 'silent.mp4' });
  assert.equal((await probe(clip)).hasAudio, false);
});

test('run rejects with ffmpeg stderr on bad args', async () => {
  await assert.rejects(run(['-i', 'does-not-exist.mp4', '-f', 'null', '-']), /ffmpeg[\s\S]*does-not-exist/);
});

test('writeFilterScript round-trips', () => {
  const dir = tmpdir();
  const path = writeFilterScript(dir, 'g.txt', ['[0:v]scale=100:100[a]', '[a]null[out]']);
  assert.equal(readFileSync(path, 'utf8'), '[0:v]scale=100:100[a];\n[a]null[out]');
});

test('loudness measures a tone', async () => {
  const l = await loudness(makeClip(tmpdir(), { name: 'tone.mp4' }));
  for (const k of ['I', 'TP', 'LRA', 'thresh', 'offset']) assert.ok(Number.isFinite(l[k]), k);
  assert.ok(l.I < 0 && l.I > -70, `I ${l.I}`);
});

test('paths helpers', () => {
  assert.equal(slugify('Hello, World! Reel #1'), 'hello-world-reel-1');
  assert.ok(elmoHome().endsWith('.elmo-edit'));
  assert.ok(KIT_ROOT.endsWith('kit'));
  assert.ok(REPO_ROOT.length > 0);
  assert.equal(HF_VERSION, '0.8.159');
});

test('slugify falls back to reel for empty results', () => {
  assert.equal(slugify('!!!'), 'reel');
  assert.equal(slugify(''), 'reel');
});

test('probe reports rotation and swaps width/height', async () => {
  const dir = tmpdir();
  const src = makeClip(dir, { width: 320, height: 240, name: 'src.mp4' });
  const out = join(dir, 'rot.mp4');
  const r = spawnSync('ffmpeg', ['-y', '-v', 'error', '-display_rotation', '90', '-i', src, '-c', 'copy', out]);
  assert.equal(r.status, 0);
  const p = await probe(out);
  assert.equal(Math.abs(p.rotation), 90);
  assert.equal(p.width, 240);
  assert.equal(p.height, 320);
  assert.equal((await probe(src)).rotation, 0);
});

test('loudness throws a clear error on silent input', async () => {
  const dir = tmpdir();
  const out = join(dir, 'silent audio.mp4');
  const r = spawnSync('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=mono', '-t', '1', '-c:a', 'aac', out]);
  assert.equal(r.status, 0);
  await assert.rejects(loudness(out), /silent/i);
});

test('hfCommand keeps a path with spaces as one argument', () => {
  const arg = 'C:\\My Reels\\clip with space.mp4';
  const win = hfCommand(['render', arg], 'win32', { exists: () => true });
  assert.equal(win.cmd, process.execPath);
  assert.match(win.args[0], /npx-cli\.js$/);
  assert.deepEqual(win.args.slice(1), ['--yes', `hyperframes@${HF_VERSION}`, 'render', arg]);
  const mac = hfCommand(['render', arg], 'darwin');
  assert.equal(mac.cmd, 'npx');
  assert.deepEqual(mac.args, ['--yes', `hyperframes@${HF_VERSION}`, 'render', arg]);
});

test('npmCliScript: next to node first, then beside npm_execpath, else a clear error', () => {
  const execPath = join('C:', 'node', 'node.exe');
  const nextToNode = join('C:', 'node', 'node_modules', 'npm', 'bin', 'npx-cli.js');
  const viaEnv = join('D:', 'npm', 'bin', 'npx-cli.js');
  const env = { npm_execpath: join('D:', 'npm', 'bin', 'npm-cli.js') };
  assert.equal(npmCliScript('npx-cli.js', { execPath, env, exists: (p) => p === nextToNode || p === viaEnv }), nextToNode);
  assert.equal(npmCliScript('npx-cli.js', { execPath, env, exists: (p) => p === viaEnv }), viaEnv);
  assert.throws(() => npmCliScript('npx-cli.js', { execPath, env: {}, exists: () => false }), /npx-cli\.js/);
  assert.throws(() => hfCommand(['x'], 'win32', { execPath, env: {}, exists: () => false }), /Cannot find npm's npx-cli\.js/);
});
