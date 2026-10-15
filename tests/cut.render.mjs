import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from './helpers/fixtures.mjs';
import { run, loudness } from '../kit/tools/lib/ffmpeg.mjs';
import { hf } from '../kit/tools/lib/hf.mjs';
import { dispatch } from '../kit/tools/elmo.mjs';

test('speech with a 1.5 s silence: transcribe, plan one cut, render at -14 LUFS', { timeout: 600_000 }, async (t) => {
  const dir = join(tmpdir(), 'reel folder');
  const { mkdirSync } = await import('node:fs');
  mkdirSync(join(dir, 'cut'), { recursive: true });
  const s1 = join(dir, 's1.wav');
  const s2 = join(dir, 's2.wav');
  try {
    await hf(['tts', 'This is the first sentence of the test.', '--output', s1], { cwd: dir });
  } catch (e) {
    // Kokoro needs `pip install kokoro-onnx soundfile` (or HYPERFRAMES_PYTHON pointing at a venv that has them).
    if (/kokoro-onnx/.test(e.message)) return t.skip('Kokoro TTS not installed (pip install kokoro-onnx soundfile)');
    throw e;
  }
  await hf(['tts', 'And here is the second sentence after a long pause.', '--output', s2], { cwd: dir });
  const clip = join(dir, 'speech clip.mp4');
  await run([
    '-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=black:s=320x568:r=30:d=30',
    '-i', s1, '-i', s2, '-f', 'lavfi', '-t', '1.5', '-i', 'anoisesrc=r=24000:a=0.003:c=pink',
    '-filter_complex', '[1:a]aresample=24000,aformat=channel_layouts=mono[a1];[2:a]aresample=24000,aformat=channel_layouts=mono[a2];[3:a]aformat=channel_layouts=mono[sil];[a1][sil][a2]concat=n=3:v=0:a=1[a]',
    '-map', '0:v', '-map', '[a]', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', clip,
  ]);
  const words = join(dir, 'cut', 'words.json');
  assert.equal(await dispatch(['transcribe', clip, '--out', words]), 0);
  assert.ok(JSON.parse(readFileSync(words, 'utf8')).length >= 10);
  const cutlist = join(dir, 'cut', 'cutlist.json');
  assert.equal(await dispatch(['cut', 'plan', clip, '--words', words, '--out', cutlist]), 0);
  const plan = JSON.parse(readFileSync(cutlist, 'utf8'));
  assert.equal(plan.removed.length, 1, JSON.stringify(plan));
  assert.equal(plan.segments.length, 2);
  assert.equal(await dispatch(['cut', 'render', clip, '--cutlist', cutlist]), 0);
  const wav = join(dir, 'cut', 'cut_audio.wav');
  assert.ok(existsSync(wav) && existsSync(join(dir, 'cut', 'words.source.json')));
  const m = await loudness(wav);
  assert.ok(Math.abs(m.I + 14) <= 1, `integrated loudness ${m.I}`);
  const cutWords = JSON.parse(readFileSync(words, 'utf8'));
  const src = JSON.parse(readFileSync(join(dir, 'cut', 'words.source.json'), 'utf8'));
  // Whisper smears some words into the silence; those fall inside the cut and are dropped.
  assert.ok(cutWords.length >= src.length - 4 && cutWords.length <= src.length);
  assert.ok(cutWords.every((w, i) => i === 0 || w.start >= cutWords[i - 1].start));
  const removed = plan.removed[0].to - plan.removed[0].from;
  const lastShift = src.at(-1).start - cutWords.at(-1).start;
  assert.ok(Math.abs(lastShift - (plan.segments[0][0] + removed)) < 0.05, `shift ${lastShift}`);
});
