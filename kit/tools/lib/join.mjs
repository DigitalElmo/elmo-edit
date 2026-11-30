// Joins the chapter files a camera writes for one long recording (GoPro GX01/GX02..., DJI split
// files) into one file by stream copy: no re-encode, nothing in the originals is touched.
import { mkdirSync, existsSync, renameSync } from 'node:fs';
import { writeFile, rm } from 'node:fs/promises';
import { basename, extname, join, dirname } from 'node:path';
import { run, probeAny } from './ffmpeg.mjs';

const WINDOW = 0.5; // seconds either side of a join
const MIN_SILENCE = 0.02;
export const WARN_OVER_MS = 40;

export const concatList = (files) => files.map((f) => `file '${f.replace(/'/g, "'\\''")}'`).join('\n');

export const joinTimes = (durations) => {
  const out = [];
  let t = 0;
  for (const d of durations.slice(0, -1)) out.push((t += d));
  return out;
};

// silencedetect log -> [{start,end}] in seconds from the start of the window.
export function parseSilences(log, windowLength) {
  const out = [];
  let open = null;
  for (const line of String(log).split('\n')) {
    let m = /silence_start:\s*(-?[\d.]+)/.exec(line);
    if (m) { open = Math.max(0, Number(m[1])); continue; }
    m = /silence_end:\s*(-?[\d.]+)/.exec(line);
    if (m && open !== null) { out.push({ start: open, end: Number(m[1]) }); open = null; }
  }
  if (open !== null) out.push({ start: open, end: windowLength });
  return out;
}

// Length (seconds) of the silence that overlaps the join point, 0 if none.
export function gapAtJoin(silences, joinOffset) {
  const eps = 0.005;
  const s = silences.find((x) => x.start <= joinOffset + eps && x.end >= joinOffset - eps);
  return s ? s.end - s.start : 0;
}

export const gapWarning = (a, b, ms) => (ms > WARN_OVER_MS
  ? `There's a ${ms} ms gap in the sound where ${a} and ${b} meet. You may hear a tiny click there.`
  : null);

const stem = (f) => basename(f, extname(f));

export async function gapAt(file, t) {
  const from = Math.max(0, t - WINDOW);
  const length = t - from + WINDOW;
  const { stderr } = await run(['-hide_banner', '-nostdin', '-i', file, '-ss', String(from), '-t', String(length), '-vn', // seek after -i: before it the window can be a second off on OBS .mov files
    '-af', `silencedetect=n=-60dB:d=${MIN_SILENCE}`, '-f', 'null', '-']);
  // after -i, silencedetect reports times on the file's own clock (not from the window start)
  return Math.round(gapAtJoin(parseSilences(stderr, from + length), t) * 1000);
}

// group.files = chapters in order. Returns { file, gapMs (worst join), gaps, warnings }.
// Never reuses a name another group took in this run or that already exists on disk.
export function freeName(outDir, first, taken = new Set()) {
  const ext = extname(first);
  for (let n = 1; ; n++) {
    const out = join(outDir, `${stem(first)}-joined${n > 1 ? `-${n}` : ''}${ext}`);
    if (!taken.has(out) && !existsSync(out)) return out;
  }
}

export async function joinGroup(group, outDir, { taken = new Set() } = {}) {
  const files = group.files;
  mkdirSync(outDir, { recursive: true });
  // ffmpeg's concat quietly stops at a damaged chapter, so check every chapter opens first.
  const durations = [];
  for (const f of files) durations.push((await probeAny(f)).duration);
  const out = freeName(outDir, files[0], taken);
  taken.add(out);
  const part = join(outDir, `${basename(out, extname(out))}.part${extname(out)}`);
  const list = join(outDir, `.${basename(out, extname(out))}-chapters.txt`);
  await writeFile(list, concatList(files));
  try {
    await run(['-y', '-hide_banner', '-loglevel', 'error', '-nostdin', '-f', 'concat', '-safe', '0', '-i', list,
      '-c', 'copy', '-map', '0:v:0', '-map', '0:a?', part]);
    const got = (await probeAny(part)).duration;
    const want = durations.reduce((a, d) => a + d, 0);
    if (Math.abs(got - want) > 0.5) throw new Error(`joined file is ${got.toFixed(1)}s, expected ${want.toFixed(1)}s`);
    renameSync(part, out);
  } catch (e) {
    taken.delete(out);
    throw e;
  } finally { await rm(list, { force: true }); await rm(part, { force: true }); }
  const gaps = [];
  const warnings = [];
  if (group.hasAudio !== false) {
    const times = joinTimes(durations);
    for (let i = 0; i < times.length; i++) {
      const ms = await gapAt(out, times[i]);
      gaps.push({ between: [files[i], files[i + 1]], ms });
      const w = gapWarning(stem(files[i]), stem(files[i + 1]), ms);
      if (w) warnings.push(w);
    }
  }
  return { file: out, gapMs: Math.max(0, ...gaps.map((g) => g.ms)), gaps, warnings };
}

// Joins every chapter group in an inventory object. Mutates and returns it.
export async function joinInventory(inv, outDir, { log = console.log, save } = {}) {
  let joined = 0;
  const warnings = [];
  const failed = [];
  const taken = new Set();
  for (const e of inv.files) {
    if (e.role !== 'camera' || !Array.isArray(e.files) || e.files.length < 2 || Array.isArray(e.chapters)) continue;
    let r;
    try {
      r = await joinGroup(e, outDir ?? join(dirname(e.files[0]), 'joined'), { taken });
    } catch (err) {
      const msg = `I couldn't join ${stem(e.files[0])} and its other ${e.files.length - 1} file(s). One of them may be missing, damaged, or still copying from the card. The originals are untouched and I've left this recording as it was.`;
      failed.push({ name: e.name, message: msg, detail: String(err.message).split('\n')[0].slice(0, 200) });
      log(`ERROR: ${msg}`);
      continue;
    }
    e.chapters = e.files;
    e.files = [r.file];
    e.file = r.file;
    e.joined = true;
    joined++;
    warnings.push(...r.warnings);
    log(`joined ${e.chapters.length} files into ${r.file}`);
    for (const w of r.warnings) log(`WARNING: ${w}`);
    if (save) save(inv);
  }
  return { inv, joined, warnings, failed };
}
