// brand face needs ffmpeg: render suite only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { tmpdir, makeClip } from './helpers/fixtures.mjs';
import { probe } from '../kit/tools/lib/ffmpeg.mjs';

const ELMO = join(dirname(fileURLToPath(import.meta.url)), '..', 'kit', 'tools', 'elmo.mjs');

test('brand face writes a 1080-wide frame of a clip whose path has spaces', async () => {
  const dir = tmpdir();
  const clip = makeClip(dir, { width: 720, height: 1280, tone: false });
  const out = join(dir, 'proof dir', 'face check.jpg');
  const r = spawnSync(process.execPath, [ELMO, 'brand', 'face', clip, '--zone', '500,1100', '--caption-y', '1150', '--at', '1', '--out', out], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /face zone y 500 to 1100/);
  assert.ok(existsSync(out));
  const info = await probe(out);
  assert.equal(info.width, 1080);
  assert.equal(info.height, 1920);
});

test('brand face: a missing clip fails cleanly', () => {
  const r = spawnSync(process.execPath, [ELMO, 'brand', 'face', join(tmpdir(), 'none.mp4')], { encoding: 'utf8' });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /Clip not found/);
});

test('brand face warns on a landscape clip and a zone below the frame', () => {
  const dir = tmpdir();
  const clip = makeClip(dir, { width: 1280, height: 720, tone: false, name: 'wide clip.mp4' });
  const r = spawnSync(process.execPath, [ELMO, 'brand', 'face', clip, '--zone', '600,1230', '--out', join(dir, 'f.jpg')], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stderr, /WARNING: this clip is landscape \(1280x720\)/);
  assert.match(r.stderr, /zone bottom \(1230\) is below the frame, which is 608 rows tall/);
});
