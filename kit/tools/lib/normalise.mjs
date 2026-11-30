// Normalise sources: steady-rate copies for variable-frame-rate clips, the user's own LUT for log
// footage, and a plain refusal for 360 files. Originals are never touched; copies go in cfr/.
import { existsSync, mkdirSync, realpathSync, renameSync, rmSync } from 'node:fs';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { basename, extname, join, resolve } from 'node:path';
const execFileAsync = promisify(execFile);
import { run } from './ffmpeg.mjs';
import { EXPORT_FIRST_MESSAGE } from './inventory.mjs';

export const STANDARD_RATES = [['15', 15], ['20', 20], ['24000/1001', 24000 / 1001], ['24', 24], ['25', 25], ['30000/1001', 30000 / 1001], ['30', 30], ['50', 50], ['60000/1001', 60000 / 1001], ['60', 60]];

// A rate within 1 % of a standard rate snaps to it; anything else (a 22 fps webcam) keeps its own rate.
export function nearestRate(fps) {
  let best = STANDARD_RATES[0];
  for (const r of STANDARD_RATES) if (Math.abs(r[1] - fps) < Math.abs(best[1] - fps)) best = r;
  if (Math.abs(best[1] - fps) / best[1] <= 0.01) return best[0];
  return Number.isInteger(fps) ? String(fps) : `${Math.round(fps * 1000)}/1000`;
}

export function refuse360(entries) {
  const bad = entries.filter((e) => e.flags?.includes('360-export-first'));
  if (bad.length) throw new Error(`${bad.map((e) => e.name).join(', ')}: ${EXPORT_FIRST_MESSAGE}`);
}

export const cfrName = (dir, file) => join(dir, `${basename(file, extname(file))}-cfr.mov`);

// tags = the source's colour tags ({ primaries, trc, space, range }), copied so an HDR (HLG) clip stays recognisably HDR.
export const proxyArgs = (file, out, rate, tags = {}) => ['-y', '-hide_banner', '-loglevel', 'error', '-nostdin', '-i', file,
  '-map', '0:v:0', '-map', '0:a?', '-vf', `fps=${rate}`, '-c:v', 'prores_ks', '-profile:v', '3', '-pix_fmt', 'yuv422p10le',
  ...(tags.primaries ? ['-color_primaries', tags.primaries] : []),
  ...(tags.trc ? ['-color_trc', tags.trc] : []),
  ...(tags.space ? ['-colorspace', tags.space] : []),
  ...(tags.range ? ['-color_range', tags.range] : []),
  '-c:a', 'pcm_s24le', out];

const known = (x) => (x && x !== 'unknown' && x !== 'unspecified' ? x : undefined);
export async function colourTags(file) {
  const { stdout } = await execFileAsync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries',
    'stream=color_primaries,color_transfer,color_space,color_range', '-of', 'json', resolve(file)]);
  const v = JSON.parse(stdout).streams?.[0] ?? {};
  return { primaries: known(v.color_primaries), trc: known(v.color_transfer), space: known(v.color_space), range: known(v.color_range) };
}

export async function makeProxy(entry, dir, log = console.log, { runFfmpeg = run, tagsOf = colourTags } = {}) {
  const out = cfrName(dir, entry.file);
  if (existsSync(out)) return out;
  mkdirSync(dir, { recursive: true });
  const part = `${out}.part.mov`;
  const rate = nearestRate(Number(entry.fps));
  log(`${entry.name}: your phone recorded this clip at a changing frame rate. I'm making a steady-rate copy (${rate} fps) to edit from so the sound stays in sync. The original is untouched.`);
  try { await runFfmpeg(proxyArgs(entry.file, part, rate, await tagsOf(entry.file))); renameSync(part, out); } catch (e) { rmSync(part, { force: true }); throw e; }
  return out;
}

// Maker names people use as LUT keys -> the family the inventory records.
const MAKER_FAMILY = { apple: 'iphone', samsung: 'android', google: 'android', pixel: 'android', oneplus: 'android', xiaomi: 'android', motorola: 'android', sony: 'sony', dji: 'dji', gopro: 'gopro' };
export function lutFor(luts, e) {
  if (luts[e.model]) return luts[e.model];
  if (luts[e.family]) return luts[e.family];
  const hit = Object.entries(luts).find(([k]) => (MAKER_FAMILY[k.trim().toLowerCase()] ?? k.trim().toLowerCase()) === e.family);
  return hit?.[1];
}

const same = (a, b) => {
  const r = (p) => { try { return realpathSync(p); } catch { return resolve(p); } };
  return r(a) === r(b);
};

// inv: parsed inventory.json (updated in place: entry.cfr). edit: parsed edit.json or null
// (updated in place: cams.<x>.cfr / family / lut). prefs: readPrefs() result, for gear.luts.
// invDir / editDir: the folders the two json files live in, so relative paths resolve the way the rest of the kit reads them.
export async function normalise(inv, { dir, edit = null, prefs = null, log = console.log, warn = console.warn, invDir = '.', editDir = '.', runFfmpeg, tagsOf } = {}) {
  const cams = inv.files.filter((e) => e.role === 'camera' || e.flags?.includes('360-export-first'));
  refuse360(cams);
  for (const e of cams) {
    e.file = resolve(invDir, e.file);
    e.files = (e.files ?? [e.file]).map((x) => resolve(invDir, x));
  }
  for (const e of cams) if (e.flags?.includes('vfr')) e.cfr = await makeProxy(e, dir, log, { runFfmpeg, tagsOf });
  if (edit) {
    for (const [name, c] of Object.entries(edit.cams)) {
      const file = resolve(editDir, c.file);
      const e = cams.find((x) => x.files.some((f) => same(f, file)));
      if (!e) { warn(`Camera "${name}" (${c.file}) isn't in the inventory, so I couldn't check it for a changing frame rate or a flat 'log' look. Run the inventory step on its folder first.`); continue; }
      if (e.cfr) c.cfr = e.cfr;
      c.family ??= e.family;
      const luts = prefs?.gear?.luts ?? {};
      const lut = lutFor(luts, e);
      if (lut && !c.lut) { c.lut = lut; log(`${name}: using your colour file ${lut} for its flat 'log' footage.`); }
      else if (e.flags?.includes('log-possible') && !c.lut) log(`${name} might be shot in a flat 'log' look. If it is, tell me where your colour file (LUT) is.`);
    }
  }
  return { inv, edit };
}
