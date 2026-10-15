import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { run, probe, writeFilterScript, loudness } from '../kit/tools/lib/ffmpeg.mjs';
import { HF_VERSION } from '../kit/tools/lib/hf.mjs';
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
  for (const k of ['I', 'TP', 'LRA', 'thresh', 'offset']) assert.equal(typeof l[k], 'number', k);
});

test('paths helpers', () => {
  assert.equal(slugify('Hello, World! Reel #1'), 'hello-world-reel-1');
  assert.ok(elmoHome().endsWith('.elmo-edit'));
  assert.ok(KIT_ROOT.endsWith('kit'));
  assert.ok(REPO_ROOT.length > 0);
  assert.equal(HF_VERSION, '0.8.159');
});
