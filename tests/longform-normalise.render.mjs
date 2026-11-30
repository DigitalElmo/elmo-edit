import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { makeProxy } from '../kit/tools/lib/normalise.mjs';
import { probe } from '../kit/tools/lib/ffmpeg.mjs';

test('the steady-rate copy of an HLG HDR phone clip is still recognised as HLG, 10-bit, at 30000/1001', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'elmo hdr '));
  const src = join(dir, 'IMG_9.MOV');
  execFileSync('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'testsrc=size=320x180:rate=30:duration=2', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=2',
    '-vf', 'setpts=PTS*(1+0.2*sin(N/5))', '-fps_mode', 'vfr', '-pix_fmt', 'yuv420p10le', '-c:v', 'libx265', '-x265-params', 'log-level=error:colorprim=bt2020:transfer=arib-std-b67:colormatrix=bt2020nc',
    '-color_primaries', 'bt2020', '-color_trc', 'arib-std-b67', '-colorspace', 'bt2020nc', '-c:a', 'aac', src]);
  assert.equal((await probe(src)).hdr, 'hlg');
  const out = await makeProxy({ file: src, name: 'IMG_9.MOV', fps: 29.98 }, join(dir, 'cfr'), () => {});
  assert.ok(existsSync(out));
  const p = await probe(out);
  assert.equal(p.hdr, 'hlg');
  assert.equal(p.codec, 'prores');
  assert.equal(p.bitDepth, 10);
  assert.equal(p.vfr, false);
  assert.equal(execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=r_frame_rate', '-of', 'csv=p=0', out], { encoding: 'utf8' }).trim(), '30000/1001');
});
