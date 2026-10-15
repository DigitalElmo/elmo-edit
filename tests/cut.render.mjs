import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from './helpers/fixtures.mjs';
import { run, loudness, audioDuration } from '../kit/tools/lib/ffmpeg.mjs';
import { dispatch } from '../kit/tools/elmo.mjs';

// 2 s tone, 1.5 s low room noise, 2 s tone (no TTS, no HyperFrames).
async function fixture() {
  const dir = join(tmpdir(), 'reel folder');
  mkdirSync(join(dir, 'cut'), { recursive: true });
  const clip = join(dir, 'tone clip.mp4');
  await run([
    '-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=black:s=320x568:r=30:d=5.5',
    '-f', 'lavfi', '-i', 'sine=frequency=300:sample_rate=48000:duration=2',
    '-f', 'lavfi', '-i', 'anoisesrc=r=48000:a=0.003:c=pink:d=1.5',
    '-f', 'lavfi', '-i', 'sine=frequency=500:sample_rate=48000:duration=2',
    '-filter_complex', '[1:a]aformat=channel_layouts=mono[a];[2:a]aformat=channel_layouts=mono[b];[3:a]aformat=channel_layouts=mono[c];[a][b][c]concat=n=3:v=0:a=1[o]',
    '-map', '0:v', '-map', '[o]', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', clip,
  ]);
  const words = join(dir, 'cut', 'words.json');
  const w = (t, s, e) => ({ w: t, start: s, end: e });
  writeFileSync(words, JSON.stringify([w('one', 0.2, 0.9), w('two', 1.0, 1.9), w('three', 3.6, 4.4), w('four', 4.5, 5.3)]));
  return { dir, clip, words, cutlist: join(dir, 'cut', 'cutlist.json') };
}

test('plan finds one cut, render makes -14 LUFS audio of the right length, no word is lost', { timeout: 120_000 }, async () => {
  const { dir, clip, words, cutlist } = await fixture();
  assert.equal(await dispatch(['cut', 'plan', clip, '--words', words, '--out', cutlist]), 0);
  const plan = JSON.parse(readFileSync(cutlist, 'utf8'));
  assert.equal(plan.removed.length, 1, JSON.stringify(plan));
  assert.equal(plan.segments.length, 2);
  assert.deepEqual(plan.removed[0].droppedWords, []);
  assert.equal(await dispatch(['cut', 'render', clip, '--cutlist', cutlist]), 0);
  const wav = join(dir, 'cut', 'cut_audio.wav');
  assert.ok(existsSync(wav) && existsSync(join(dir, 'cut', 'words.source.json')));
  const m = await loudness(wav);
  assert.ok(Math.abs(m.I + 14) <= 1, `integrated loudness ${m.I}`);
  const kept = plan.segments.reduce((t, [a, b]) => t + b - a, 0);
  assert.ok(Math.abs((await audioDuration(wav)) - kept) <= 0.05);
  const cutWords = JSON.parse(readFileSync(words, 'utf8'));
  const src = JSON.parse(readFileSync(join(dir, 'cut', 'words.source.json'), 'utf8'));
  assert.equal(cutWords.length, src.length);
  const shift = src.at(-1).start - cutWords.at(-1).start;
  const removed = plan.removed[0].to - plan.removed[0].from;
  assert.ok(Math.abs(shift - (plan.segments[0][0] + removed)) < 0.01, `shift ${shift}`);
});

test('re-running plan after render reads source times, not cut times', { timeout: 120_000 }, async () => {
  const { clip, words, cutlist } = await fixture();
  await dispatch(['cut', 'plan', clip, '--words', words, '--out', cutlist]);
  const first = JSON.parse(readFileSync(cutlist, 'utf8'));
  await dispatch(['cut', 'render', clip, '--cutlist', cutlist]);
  await dispatch(['cut', 'plan', clip, '--words', words, '--out', cutlist]);
  assert.deepEqual(JSON.parse(readFileSync(cutlist, 'utf8')), first);
});
