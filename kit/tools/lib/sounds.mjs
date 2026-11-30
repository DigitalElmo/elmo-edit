// Decoded camera sound, shared by the long video's voice, short clips and the ASMR reel: each camera's sound is
// decoded once, from the start (seeking some OBS .mov audio on the input misreads it), to a 48 kHz float wav on the
// master's clock (the recorder's clock fix applied), and kept in <edit folder>/.work/sound/ so a draft, the final and
// every clip reuse it. Reading a stretch of a wav with -ss is exact to the sample and costs nothing.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, renameSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { run, probeAny } from './ffmpeg.mjs';
import { camSpeed, soundDecodeArgs } from './longform.mjs';

// The cache file for one camera: named after the camera plus a hash of the source file, its size and date, and the
// clock fix, so a changed recording or a new fix makes a fresh one.
export function soundCacheName(edit, cam) {
  const c = edit.cams[cam];
  const src = c.audio ?? c.file;
  const st = existsSync(src) ? statSync(src) : { size: 0, mtimeMs: 0 };
  const h = createHash('sha1').update(JSON.stringify([src, st.size, Math.round(st.mtimeMs), camSpeed(edit, cam)])).digest('hex').slice(0, 12);
  return `${cam.replace(/[^\w.-]+/g, '_')}-${h}.wav`;
}

// Plain words for a failed decode: a full disk says so with the space needed; anything else quotes ffmpeg's last lines.
export function decodeFailure(edit, cam, e, dir, durationSeconds = null) {
  const src = edit.cams[cam].audio ?? edit.cams[cam].file;
  const text = `${e?.message ?? e}\n${e?.stderr ?? ''}`;
  if (/No space left on device|ENOSPC/i.test(text)) {
    const need = durationSeconds ? ` (this one needs about ${Math.max(0.1, Math.round((durationSeconds / 3600) * 1.4 * 10) / 10)} GB)` : '';
    return `The disk is full, so I couldn't read the sound of camera "${cam}". Reading a camera's sound needs about 1.4 GB of free space per hour of recording${need}, in ${dir}. Free some space and run it again.`;
  }
  const tail = text.split('\n').map((l) => l.trim()).filter(Boolean).slice(-4).join(' | ').slice(-400);
  return `I couldn't read the sound of camera "${cam}" (${src}). ffmpeg said: ${tail}`;
}

// Decodes (or reuses) each camera's sound. edit.cams paths must already be absolute. Returns { <cam>: wav path }.
export async function decodedSounds(edit, cams, dir, { runFn = run, probeFn = probeAny, log = () => {} } = {}) {
  mkdirSync(dir, { recursive: true });
  const out = {};
  for (const cam of cams) {
    const name = soundCacheName(edit, cam);
    const file = join(dir, name);
    if (!existsSync(file)) {
      const prefix = name.slice(0, name.lastIndexOf('-') + 1);
      // an older copy of this camera's sound (the recording or its fix changed) is no use any more
      for (const f of readdirSync(dir)) if (f.startsWith(prefix) && f !== name && /^[0-9a-f]{12}\.wav$/.test(f.slice(prefix.length))) rmSync(join(dir, f), { force: true });
      // the process id keeps two runs decoding the same camera at once from writing into one file
      const part = `${file}.${process.pid}.part.wav`;
      log(`Reading the ${cam} sound...`);
      try { await runFn(soundDecodeArgs(edit, cam, part)); renameSync(part, file); } catch (e) {
        rmSync(part, { force: true });
        let secs = null;
        if (/No space left on device|ENOSPC/i.test(String(e?.message))) secs = await probeFn(edit.cams[cam].audio ?? edit.cams[cam].file).then((i) => i.duration).catch(() => null);
        throw new Error(decodeFailure(edit, cam, e, dir, secs));
      }
    }
    out[cam] = file;
  }
  return out;
}
