import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, existsSync, writeFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { main } from '../kit/tools/longform.mjs';
import { probe, audioDuration } from '../kit/tools/lib/ffmpeg.mjs';
import { readManifest } from '../kit/tools/lib/manifest.mjs';

const cam = (file, pattern, freq) => execFileSync('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i', `${pattern}=size=640x360:rate=25:duration=12`,
  '-f', 'lavfi', '-i', `sine=frequency=${freq}:sample_rate=48000:duration=12`, '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', file]);

test('clip across a cut: 1080x1920, exact length, master sound, reel.json valid', async () => {
  const dir = join(mkdtempSync(join(tmpdir(), 'elmo clip ')), "Abdul's talk");
  mkdirSync(dir);
  cam(join(dir, 'face.mp4'), 'testsrc', 440);
  cam(join(dir, 'top.mp4'), 'testsrc2', 880);
  const editPath = join(dir, 'edit.json');
  writeFileSync(editPath, JSON.stringify({
    master: 'face', fps: 25, title: 'Talk',
    cams: { face: { file: 'face.mp4', offset: 0 }, top: { file: 'top.mp4', offset: 1 } },
    segments: [{ start: 1, end: 5, video: 'face' }, { start: 5, end: 9, video: 'top', audio: 'top' }],
  }));
  const code = await main(['clip', '--edit', editPath, '--from', '2', '--to', '6.2', '--name', 'Big Moment!', '--mode', 'center']);
  assert.equal(code, 0);
  const out = join(dir, 'shorts', 'big-moment');
  const info = await probe(join(out, 'source.mkv'));
  assert.equal(info.width, 1080);
  assert.equal(info.height, 1920);
  assert.ok(Math.abs(info.duration - 4.2) <= 0.05, `duration ${info.duration}`);
  const a = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'a:0', '-show_entries', 'stream=codec_name,duration', '-of', 'json', join(out, 'source.mkv')], { encoding: 'utf8' }));
  assert.match(a.streams[0].codec_name, /pcm/);
  const wav = join(dir, 'check.wav');
  execFileSync('ffmpeg', ['-y', '-v', 'error', '-i', join(out, 'source.mkv'), '-vn', wav]);
  assert.ok(Math.abs((await audioDuration(wav)) - 4.2) <= 0.03, 'audio length matches the picture');
  const m = readManifest(out);
  assert.equal(m.clip, join(out, 'source.mkv'));
  assert.equal(m.title, 'big-moment');
  assert.ok(m.brand && m.kitVersion && m.createdAt);
  assert.deepEqual(readdirSync(out).sort(), ['reel.json', 'source.mkv']);
  assert.equal(await main(['clip', '--edit', editPath, '--from', '2', '--to', '3', '--name', 'big-moment', '--mode', 'center']), 1);
  assert.equal(await main(['clip', '--edit', editPath, '--from', '2', '--to', '3', '--name', 'big-moment', '--mode', 'center', '--force']), 0);
  assert.ok(Math.abs((await probe(join(out, 'source.mkv'))).duration - 1) <= 0.05);
  assert.equal(await main(['clip', '--edit', editPath, '--from', '2', '--to', '99', '--name', 'late', '--mode', 'center']), 1);
  assert.ok(!existsSync(join(dir, 'shorts', 'late')));
});
