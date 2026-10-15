import { mkdtempSync } from 'node:fs';
import { tmpdir as osTmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

export function tmpdir() {
  return mkdtempSync(join(osTmpdir(), 'elmo-edit-'));
}

export function makeClip(dir, { seconds = 3, width = 1080, height = 1920, fps = 30, name = 'clip with space.mp4', tone = true } = {}) {
  const out = join(dir, name);
  const args = ['-y', '-v', 'error', '-f', 'lavfi', '-i', `testsrc2=size=${width}x${height}:rate=${fps}:duration=${seconds}`];
  if (tone) args.push('-f', 'lavfi', '-i', `sine=frequency=440:sample_rate=48000:duration=${seconds}`);
  args.push('-c:v', 'libx264', '-pix_fmt', 'yuv420p');
  if (tone) args.push('-c:a', 'aac', '-b:a', '128k');
  args.push('-shortest', out);
  const r = spawnSync('ffmpeg', args, { encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`makeClip failed: ${r.stderr}`);
  return out;
}
