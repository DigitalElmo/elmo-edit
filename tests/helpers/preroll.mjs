// A camera file like an OBS recording: the audio track has an edit list that hides about a second of pre-roll
// (its first packets sit at a negative time). `-ss` before `-i` puts the sound ~1 s off on such a file;
// reading from the start (or seeking after `-i`) is right. Built by patching the edit-list entry of a plain file.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

export const PREROLL = 48024; // 1.0005 s at 48 kHz: what the real OBS webcam file had

const ff = (...a) => { const r = spawnSync('ffmpeg', ['-y', '-v', 'error', '-nostdin', ...a], { encoding: 'utf8' }); if (r.status !== 0) throw new Error(r.stderr); };

// source = a lavfi audio expression, e.g. 'anoisesrc=d=30:c=pink:a=0.3:r=48000'
export function makePrerollMov(dir, { name = 'obs.mov', seconds = 30, audioFilter = '', video = false } = {}) {
  const out = join(dir, name);
  const tmp = join(dir, `plain-${name}`);
  const a = ['-f', 'lavfi', '-i', `anoisesrc=d=${seconds + 2}:c=pink:a=0.3:r=48000`];
  const af = audioFilter ? ['-af', audioFilter] : [];
  if (video) ff('-f', 'lavfi', '-i', `testsrc=size=320x180:rate=20:duration=${seconds + 2}`, ...a, ...af, '-c:v', 'libx264', '-g', '400', '-pix_fmt', 'yuv420p', '-c:a', 'aac', tmp);
  else ff(...a, ...af, '-c:a', 'aac', tmp);
  const d = Buffer.from(readFileSync(tmp));
  const at = [];
  for (let i = d.indexOf('elst'); i >= 0; i = d.indexOf('elst', i + 4)) at.push(i);
  if (!at.length) throw new Error('fixture: no edit list to patch');
  d.writeInt32BE(PREROLL, at.at(-1) + 16); // the audio track is the last one
  writeFileSync(out, d);
  return out;
}

// Lag (seconds) at which y best matches x, searched within +-1.5 s, on 16 kHz mono reads.
export function lagBetween(x, y) {
  const R = 16000;
  const rd = (f) => { const r = spawnSync('ffmpeg', ['-v', 'error', '-nostdin', '-i', f, '-vn', '-ac', '1', '-ar', String(R), '-f', 's16le', '-'], { maxBuffer: 1 << 28 }); const b = r.stdout; return Int16Array.from({ length: b.length >> 1 }, (_, i) => b.readInt16LE(i * 2)); };
  const a = rd(x), b = rd(y);
  const max = Math.round(1.5 * R);
  const N = Math.min(a.length, b.length) - 2 * max;
  let best = -Infinity, bl = 0;
  for (let l = -max; l <= max; l++) { let s = 0; for (let i = 0; i < N; i += 4) s += a[i + max] * b[i + max + l]; if (s > best) { best = s; bl = l; } }
  return bl / R;
}

export const readAudio = (file, { from, to, mode }) => {
  const out = `${file}.${mode}.${from}.wav`;
  const args = mode === 'input' ? ['-ss', String(from), '-t', String(to - from), '-i', file] : ['-i', file, '-ss', String(from), '-t', String(to - from)];
  ff(...args, '-vn', '-ac', '1', '-ar', '16000', out);
  return out;
};
