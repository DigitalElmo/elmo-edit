import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readdirSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { proxies, sheets } from '../kit/tools/longform.mjs';

const ff = (...a) => execFileSync('ffmpeg', ['-y', '-v', 'error', '-nostdin', ...a]);
const size = (f) => execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=width,height', '-of', 'csv=p=0', f]).toString().trim();

test('sheets for a 40 s testsrc make 1 sheet with 20 tiles; proxies make a 720p preview', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'elmo sheets '));
  const clip = join(dir, 'cam a.mp4');
  ff('-f', 'lavfi', '-i', 'testsrc=size=1920x1080:rate=25:duration=40', '-f', 'lavfi', '-i', 'sine=d=40', '-c:v', 'libx264', '-c:a', 'aac', '-shortest', clip);
  const editPath = join(dir, 'edit.json');
  writeFileSync(editPath, JSON.stringify({ fps: 25, master: 'a', cams: { a: { file: clip, offset: 0 }, b: { file: clip, offset: 3.5 } }, segments: [] }));
  const logs = [];
  await proxies({ edit: editPath, cam: 'a', log: (l) => logs.push(l) });
  assert.equal(size(join(dir, 'proxy', 'a.mp4')), '1280,720');
  const r = await sheets({ edit: editPath, cam: 'b', every: 2, log: (l) => logs.push(l) });
  assert.deepEqual(readdirSync(join(dir, 'sheets')), ['b-001.jpg']);
  assert.equal(size(join(dir, 'sheets', 'b-001.jpg')), '1920,864');
  assert.equal(r.count, 1);
  assert.ok(logs.some((l) => l.includes(join(dir, 'sheets'))));
  // proxy exists for a, sheets read it
  await sheets({ edit: editPath, cam: 'a', every: 2, log: () => {} });
  assert.ok(existsSync(join(dir, 'sheets', 'a-001.jpg')));
  console.log(logs.join('\n'));
});

import { utimesSync } from 'node:fs';
import { probe } from '../kit/tools/lib/ffmpeg.mjs';

test('cam and cam-2 sheets stay separate; stale proxy is ignored; an HLG proxy probes as SDR', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'elmo sheets2 '));
  const hlg = join(dir, 'hlg.mp4');
  ff('-f', 'lavfi', '-i', 'testsrc=size=640x360:rate=25:duration=10', '-pix_fmt', 'yuv420p10le', '-c:v', 'libx265', '-x265-params', 'log-level=error:colorprim=bt2020:transfer=arib-std-b67:colormatrix=bt2020nc',
    '-color_primaries', 'bt2020', '-color_trc', 'arib-std-b67', '-colorspace', 'bt2020nc', hlg);
  assert.equal((await probe(hlg)).hdr, 'hlg');
  const editPath = join(dir, 'edit.json');
  writeFileSync(editPath, JSON.stringify({ fps: 25, master: 'cam', cams: { cam: { file: hlg }, 'cam-2': { file: hlg } }, segments: [] }));
  await proxies({ edit: editPath, cam: 'cam', log: () => {} });
  assert.equal((await probe(join(dir, 'proxy', 'cam.mp4'))).hdr, 'none');
  await sheets({ edit: editPath, cam: 'cam-2', every: 2, log: () => {} });
  const logs = [];
  await sheets({ edit: editPath, cam: 'cam', every: 2, log: (l) => logs.push(l) });
  assert.deepEqual(readdirSync(join(dir, 'sheets')).sort(), ['cam-001.jpg', 'cam-2-001.jpg']);
  // make the proxy older than the source
  const old = new Date(Date.now() - 3600e3 * 24);
  utimesSync(join(dir, 'proxy', 'cam.mp4'), old, old);
  const logs2 = [];
  await sheets({ edit: editPath, cam: 'cam', every: 2, log: (l) => logs2.push(l) });
  assert.ok(logs2.some((l) => /older than the footage/.test(l)), logs2.join('\n'));
  assert.deepEqual(readdirSync(join(dir, 'sheets')).sort(), ['cam-001.jpg', 'cam-2-001.jpg']);
});

test('8-bit SDR HEVC (an OBS webcam) makes proxies and sheets, and a WAV recorder is skipped with a note (Task 23)', { timeout: 300_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'elmo hevc8 '));
  const cam = join(dir, 'cam.mov');
  ff('-f', 'lavfi', '-i', 'testsrc=size=640x360:rate=20:duration=6', '-f', 'lavfi', '-i', 'sine=d=6', '-pix_fmt', 'yuv420p', '-c:v', 'libx265', '-x265-params', 'log-level=error', '-tag:v', 'hvc1', '-c:a', 'aac', '-shortest', cam);
  const info = await probe(cam);
  assert.equal(info.codec, 'hevc');
  assert.equal(info.bitDepth, 8);
  const wav = join(dir, 'mic.wav');
  ff('-f', 'lavfi', '-i', 'sine=d=6', wav);
  const editPath = join(dir, 'edit.json');
  writeFileSync(editPath, JSON.stringify({ fps: 20, master: 'cam', cams: { cam: { file: cam }, mic: { file: wav } }, segments: [] }));
  const logs = [];
  await proxies({ edit: editPath, log: (l) => logs.push(l) });
  assert.equal(size(join(dir, 'proxy', 'cam.mp4')), '1280,720');
  assert.ok(!existsSync(join(dir, 'proxy', 'mic.mp4')));
  await sheets({ edit: editPath, every: 2, log: (l) => logs.push(l) });
  assert.ok(existsSync(join(dir, 'sheets', 'cam-001.jpg')));
  assert.ok(!existsSync(join(dir, 'sheets', 'mic-001.jpg')));
  assert.equal(logs.filter((l) => /sound recorder/.test(l)).length, 2);
});
