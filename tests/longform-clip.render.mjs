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

// One frame of a video as raw pixels (gray or rgb24).
const frameAt = (file, t, fmt, w = 1080, h = 1920) => {
  const buf = execFileSync('ffmpeg', ['-v', 'error', '-ss', String(t), '-i', file, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', fmt, '-'], { maxBuffer: 64 << 20 });
  assert.equal(buf.length, w * h * (fmt === 'gray' ? 1 : 3));
  return buf;
};
const regionStats = (buf, w, [x0, y0, x1, y1], ch = 1, c = 0) => {
  let n = 0, sum = 0, sq = 0;
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) { const v = buf[(y * w + x) * ch + c]; n++; sum += v; sq += v * v; }
  const mean = sum / n;
  return { mean, std: Math.sqrt(sq / n - mean * mean) };
};

test('C1: a privacy blur in the long video is in the short too, and the grade, LUT and colour match apply', { timeout: 120_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'elmo clip blur '));
  // pure noise: any blur flattens it, so the blurred box is easy to measure
  execFileSync('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i', "nullsrc=s=640x360:r=25:d=6,geq=lum='random(1)*255':cb=128:cr=128",
    '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000:duration=6', '-c:v', 'libx264', '-qp', '0', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', join(dir, 'face.mp4')]);
  const editPath = join(dir, 'edit.json');
  const base = { master: 'face', fps: 25, title: 'Talk', segments: [{ start: 0, end: 6, video: 'face' }] };
  // a serial number on screen from 1 s to 5 s, in the middle of the picture (x 256-384, y 90-270 of 640x360)
  writeFileSync(editPath, JSON.stringify({ ...base, cams: { face: { file: 'face.mp4', offset: 0, grade: 'eq=brightness=-0.3' } }, blurs: [{ cam: 'face', from: 1, to: 5, box: [0.4, 0.25, 0.2, 0.5] }] }));
  assert.equal(await main(['clip', '--edit', editPath, '--from', '2', '--to', '4', '--name', 'blurred', '--mode', 'center']), 0);
  const f = frameAt(join(dir, 'shorts', 'blurred', 'source.mkv'), 1, 'gray');
  // the centre crop (source x 219-421) scaled to 1080 wide: the box's solid middle is about x 320-760, y 600-1320
  const inside = regionStats(f, 1080, [400, 700, 680, 1220]);
  const outside = regionStats(f, 1080, [20, 700, 150, 1220]);
  console.log('inside', inside, 'outside', outside);
  assert.ok(inside.std < outside.std * 0.25, `the box is blurred in the short (std ${inside.std.toFixed(1)} vs ${outside.std.toFixed(1)} around it)`);
  assert.ok(outside.mean < 90, `the grade (darker) applies in the short: mean ${outside.mean.toFixed(1)} (about 128 without it)`);

  // a LUT that turns everything red, then a colour match that halves the red
  writeFileSync(join(dir, 'red.cube'), `LUT_3D_SIZE 2\n${Array(8).fill('1 0 0').join('\n')}\n`);
  writeFileSync(editPath, JSON.stringify({ ...base, cams: { face: { file: 'face.mp4', offset: 0, lut: 'red.cube', match: 'colorchannelmixer=rr=0.5' } } }));
  assert.equal(await main(['clip', '--edit', editPath, '--from', '2', '--to', '4', '--name', 'red', '--mode', 'center']), 0);
  const rgb = frameAt(join(dir, 'shorts', 'red', 'source.mkv'), 1, 'rgb24');
  const r = regionStats(rgb, 1080, [100, 100, 980, 1820], 3, 0);
  const g = regionStats(rgb, 1080, [100, 100, 980, 1820], 3, 1);
  console.log('red', r, 'green', g);
  assert.ok(r.mean > 100 && r.mean < 160, `LUT then match: red about half (${r.mean.toFixed(1)})`);
  assert.ok(g.mean < 40, `LUT applied: no green (${g.mean.toFixed(1)})`);
});

test('an HLG phone clip: the short is tone mapped and tagged bt709 (not left with the source\'s bt2020 tags)', { timeout: 120_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'elmo clip hlg '));
  execFileSync('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=640x360:r=25:d=4', '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000:duration=4',
    '-pix_fmt', 'yuv420p10le', '-c:v', 'libx265', '-x265-params', 'log-level=error:colorprim=bt2020:transfer=arib-std-b67:colormatrix=bt2020nc',
    '-color_primaries', 'bt2020', '-color_trc', 'arib-std-b67', '-colorspace', 'bt2020nc', '-c:a', 'aac', '-shortest', join(dir, 'phone.mov')]);
  const editPath = join(dir, 'edit.json');
  writeFileSync(editPath, JSON.stringify({ master: 'phone', fps: 25, title: 'HLG', cams: { phone: { file: 'phone.mov', offset: 0 } }, segments: [{ start: 0, end: 4, video: 'phone' }] }));
  assert.equal(await main(['clip', '--edit', editPath, '--from', '1', '--to', '3', '--name', 'hlg', '--mode', 'center']), 0);
  const s = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=color_primaries,color_transfer,color_space,color_range', '-of', 'json', join(dir, 'shorts', 'hlg', 'source.mkv')], { encoding: 'utf8' })).streams[0];
  assert.deepEqual([s.color_primaries, s.color_transfer, s.color_space, s.color_range], ['bt709', 'bt709', 'bt709', 'tv']);
});
