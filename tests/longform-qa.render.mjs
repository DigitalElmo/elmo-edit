import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { musicLevel, qa } from '../kit/tools/longform.mjs';

const ff = (...a) => execFileSync('ffmpeg', ['-y', '-v', 'error', ...a]);
const card = (file, src) => ff('-f', 'lavfi', '-i', `${src},format=rgba`, '-c:v', 'prores_ks', '-profile:v', '4444', '-pix_fmt', 'yuva444p10le', '-frames:v', '25', '-r', '25', file);

test('musicLevel measures a real track: a sine with RMS about -12 dB gets a bed of -19.5 dB', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'elmo qa '));
  ff('-f', 'lavfi', '-i', 'sine=frequency=220:duration=12:sample_rate=48000', '-af', 'volume=2.84', join(dir, 'bed.wav'));
  const editPath = join(dir, 'edit.json');
  writeFileSync(editPath, JSON.stringify({ master: 'a', cams: {}, segments: [], music: [{ file: 'bed.wav', start: 0, end: 10, from: 2 }] }));
  const [r] = await musicLevel({ edit: editPath, log: () => {} });
  assert.ok(Math.abs(r.rms - -12) < 0.6, `measured ${r.rms}`);
  assert.equal(JSON.parse(readFileSync(editPath, 'utf8')).music[0].db, -19.5);
  // a file that is not audio gives a plain error
  writeFileSync(join(dir, 'bad.wav'), 'not audio');
  writeFileSync(editPath, JSON.stringify({ master: 'a', cams: {}, segments: [], music: [{ file: 'bad.wav', start: 0, end: 10 }] }));
  await assert.rejects(() => musicLevel({ edit: editPath, log: () => {} }), /couldn't read the music file/);
});

test('qa checks a real end-screen card: solid passes, see-through middle fails, and a draft with no sound is refused', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'elmo qa '));
  card(join(dir, 'solid.mov'), 'color=c=white:s=64x64:d=1:r=25');
  card(join(dir, 'hole.mov'), 'color=c=white:s=64x64:d=1:r=25,format=rgba,drawbox=x=16:y=16:w=32:h=32:color=black@0:t=fill:replace=1');
  ff('-f', 'lavfi', '-i', 'color=c=black:s=64x64:d=2:r=25', '-f', 'lavfi', '-i', 'sine=frequency=300:duration=2', '-shortest', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', join(dir, 'T - DRAFT.mp4'));
  ff('-f', 'lavfi', '-i', 'color=c=black:s=64x64:d=2:r=25', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', join(dir, 'mute.mp4'));
  const editPath = join(dir, 'edit.json');
  const write = (file) => writeFileSync(editPath, JSON.stringify({ title: 'T', master: 'a', fps: 25, cams: { a: { file: 'a.mov' } }, segments: [{ start: 0, end: 2, video: 'a' }], cards: [{ start: 1, file }] }));
  const words = async () => [{ w: 'one', start: 0.1, end: 0.4 }, { w: 'two', start: 0.5, end: 0.8 }, { w: 'three', start: 0.9, end: 1.2 }, { w: 'four', start: 1.3, end: 1.6 }];
  const run = (extra = {}) => qa({ edit: editPath, log: () => {}, transcribeFn: words, silenceFn: async () => [], ...extra });
  write('solid.mov');
  assert.equal((await run()).endScreen.opaque, true);
  write('hole.mov');
  const bad = await run();
  assert.equal(bad.endScreen.found, true);
  assert.equal(bad.endScreen.opaque, false);
  assert.ok(bad.endScreen.minAlpha < 250);
  ff('-f', 'lavfi', '-i', 'color=c=white:s=64x64:d=1:r=25', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', join(dir, 'plain.mp4'));
  write('plain.mp4');
  const plain = await run();
  assert.equal(plain.endScreen.opaque, true);
  assert.equal(plain.endScreen.noAlpha, true);
  await assert.rejects(() => qa({ edit: editPath, file: join(dir, 'mute.mp4'), log: () => {}, exists: () => true, hasAudioFn: async (f) => (await import('../kit/tools/lib/ffmpeg.mjs')).probeAny(f).then((i) => i.hasAudio) }), /no sound/);
});
