// A sound recorder (WAV) used as the voice renders a draft; used as picture it is refused plainly (Task 23).
import test from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { tmpdir } from './helpers/fixtures.mjs';
import { encode } from '../kit/tools/longform.mjs';
import { probe } from '../kit/tools/lib/ffmpeg.mjs';

const ff = (...a) => { const r = spawnSync('ffmpeg', ['-y', '-v', 'error', ...a]); assert.equal(r.status, 0, String(r.stderr)); };

test('a WAV recorder as the voice renders a draft; as picture it is refused', { timeout: 600_000 }, async () => {
  const dir = join(tmpdir(), 'sound only run');
  spawnSync('mkdir', ['-p', dir]);
  ff('-f', 'lavfi', '-i', 'testsrc=size=640x360:rate=25:duration=6', '-f', 'lavfi', '-i', 'sine=frequency=330:sample_rate=48000:duration=6', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', join(dir, 'cam.mp4'));
  ff('-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000:duration=6', join(dir, 'rec.wav'));
  const edit = (seg) => ({ title: 'so', fps: 25, master: 'cam', width: 1920, height: 1080, cams: { cam: { file: 'cam.mp4', offset: 0 }, rec: { file: 'rec.wav', offset: 0 } }, segments: [seg], cards: [] });
  const editPath = join(dir, 'edit.json');
  writeFileSync(editPath, JSON.stringify(edit({ start: 0, end: 4, video: 'cam', audio: 'rec' })));
  const out = join(dir, 'out.mp4');
  const r = await encode({ edit: editPath, draft: true, out, log: () => {} });
  assert.ok(existsSync(out));
  const info = await probe(out);
  assert.ok(Math.abs(info.duration - 4) < 0.2 && r.total > 3.9);
  writeFileSync(editPath, JSON.stringify(edit({ start: 0, end: 4, video: 'rec', audio: 'rec' })));
  await assert.rejects(encode({ edit: editPath, draft: true, out: join(dir, 'x.mp4'), log: () => {} }), /rec is a sound recorder, so it can't be shown as picture/);
});
