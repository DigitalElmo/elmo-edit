// Normalise sources: steady-rate copies for variable-frame-rate clips, the user's own LUT for log
// footage, and a plain refusal for 360 files. Originals are never touched; copies go in cfr/.
import { existsSync, mkdirSync, renameSync, rmSync } from 'node:fs';
import { basename, extname, join } from 'node:path';
import { run } from './ffmpeg.mjs';
import { EXPORT_FIRST_MESSAGE } from './inventory.mjs';

export const STANDARD_RATES = [['24000/1001', 24000 / 1001], ['24', 24], ['25', 25], ['30000/1001', 30000 / 1001], ['30', 30], ['50', 50], ['60000/1001', 60000 / 1001], ['60', 60]];

export function nearestRate(fps) {
  let best = STANDARD_RATES[0];
  for (const r of STANDARD_RATES) if (Math.abs(r[1] - fps) < Math.abs(best[1] - fps)) best = r;
  return best[0];
}

export function refuse360(entries) {
  const bad = entries.filter((e) => e.flags?.includes('360-export-first'));
  if (bad.length) throw new Error(`${bad.map((e) => e.name).join(', ')}: ${EXPORT_FIRST_MESSAGE}`);
}

export const cfrName = (dir, file) => join(dir, `${basename(file, extname(file))}-cfr.mov`);

export const proxyArgs = (file, out, rate) => ['-y', '-hide_banner', '-loglevel', 'error', '-nostdin', '-i', file,
  '-map', '0:v:0', '-map', '0:a?', '-vf', `fps=${rate}`, '-c:v', 'prores_ks', '-profile:v', '3', '-c:a', 'pcm_s24le', out];

export async function makeProxy(entry, dir, log = console.log) {
  const out = cfrName(dir, entry.file);
  if (existsSync(out)) return out;
  mkdirSync(dir, { recursive: true });
  const part = `${out}.part.mov`;
  const rate = nearestRate(Number(entry.fps));
  log(`${entry.name}: your phone recorded this clip at a changing frame rate. I'm making a steady-rate copy (${rate} fps) to edit from so the sound stays in sync. The original is untouched.`);
  try { await run(proxyArgs(entry.file, part, rate)); renameSync(part, out); } catch (e) { rmSync(part, { force: true }); throw e; }
  return out;
}

// inv: parsed inventory.json (updated in place: entry.cfr). edit: parsed edit.json or null
// (updated in place: cams.<x>.cfr / family / lut). prefs: readPrefs() result, for gear.luts.
export async function normalise(inv, { dir, edit = null, prefs = null, log = console.log } = {}) {
  const cams = inv.files.filter((e) => e.role === 'camera' || e.flags?.includes('360-export-first'));
  refuse360(cams);
  for (const e of cams) if (e.flags?.includes('vfr')) e.cfr = await makeProxy(e, dir, log);
  if (edit) {
    for (const [name, c] of Object.entries(edit.cams)) {
      const e = cams.find((x) => x.file === c.file || x.files?.includes(c.file));
      if (!e) continue;
      if (e.cfr) c.cfr = e.cfr;
      c.family ??= e.family;
      const luts = prefs?.gear?.luts ?? {};
      const lut = luts[e.model] ?? luts[e.family];
      if (lut && !c.lut) { c.lut = lut; log(`${name}: using your colour file ${lut} for its flat 'log' footage.`); }
      else if (e.flags?.includes('log-possible') && !c.lut) log(`${name} might be shot in a flat 'log' look. If it is, tell me where your colour file (LUT) is.`);
    }
  }
  return { inv, edit };
}
