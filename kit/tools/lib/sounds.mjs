// Decoded camera sound, shared by the long video's voice, short clips and the ASMR reel: each camera's sound is
// decoded once, from the start (seeking some OBS .mov audio on the input misreads it), to a 48 kHz float wav on the
// master's clock (the recorder's clock fix applied), and kept in <edit folder>/.work/sound/ so a draft, the final and
// every clip reuse it. Reading a stretch of a wav with -ss is exact to the sample and costs nothing.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, renameSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { run } from './ffmpeg.mjs';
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

// Decodes (or reuses) each camera's sound. edit.cams paths must already be absolute. Returns { <cam>: wav path }.
export async function decodedSounds(edit, cams, dir, { runFn = run, log = () => {} } = {}) {
  mkdirSync(dir, { recursive: true });
  const out = {};
  for (const cam of cams) {
    const name = soundCacheName(edit, cam);
    const file = join(dir, name);
    if (!existsSync(file)) {
      const prefix = name.slice(0, name.lastIndexOf('-') + 1);
      // an older copy of this camera's sound (the recording or its fix changed) is no use any more
      for (const f of readdirSync(dir)) if (f.startsWith(prefix) && f !== name && /^[0-9a-f]{12}\.wav$/.test(f.slice(prefix.length))) rmSync(join(dir, f), { force: true });
      const part = `${file}.part.wav`;
      log(`Reading the ${cam} sound...`);
      try { await runFn(soundDecodeArgs(edit, cam, part)); renameSync(part, file); } catch (e) {
        rmSync(part, { force: true });
        throw new Error(`I couldn't read the sound of camera "${cam}" (${edit.cams[cam].audio ?? edit.cams[cam].file}). It may be damaged or have no sound. (${String(e.message).split('\n')[0].slice(0, 200)})`);
      }
    }
    out[cam] = file;
  }
  return out;
}
