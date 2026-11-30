// Joins the chapter files a camera writes for one long recording (GoPro GX01/GX02..., DJI split
// files) into one file by stream copy: no re-encode, nothing in the originals is touched.
import { mkdirSync } from 'node:fs';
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

async function gapAt(file, t) {
  const from = Math.max(0, t - WINDOW);
  const length = t - from + WINDOW;
  const { stderr } = await run(['-hide_banner', '-nostdin', '-ss', String(from), '-t', String(length), '-i', file, '-vn',
    '-af', `silencedetect=n=-60dB:d=${MIN_SILENCE}`, '-f', 'null', '-']);
  return Math.round(gapAtJoin(parseSilences(stderr, length), t - from) * 1000);
}

// group.files = chapters in order. Returns { file, gapMs (worst join), gaps, warnings }.
export async function joinGroup(group, outDir) {
  const files = group.files;
  mkdirSync(outDir, { recursive: true });
  const out = join(outDir, `${stem(files[0])}-joined${extname(files[0])}`);
  const list = join(outDir, `.${stem(files[0])}-chapters.txt`);
  await writeFile(list, concatList(files));
  try {
    await run(['-y', '-hide_banner', '-loglevel', 'error', '-nostdin', '-f', 'concat', '-safe', '0', '-i', list,
      '-c', 'copy', '-map', '0:v:0', '-map', '0:a?', out]);
  } finally { await rm(list, { force: true }); }
  const gaps = [];
  const warnings = [];
  if (group.hasAudio !== false) {
    const durations = [];
    for (const f of files) durations.push((await probeAny(f)).duration);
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
export async function joinInventory(inv, outDir, { log = console.log } = {}) {
  let joined = 0;
  const warnings = [];
  for (const e of inv.files) {
    if (e.role !== 'camera' || !Array.isArray(e.files) || e.files.length < 2 || Array.isArray(e.chapters)) continue;
    const r = await joinGroup(e, outDir ?? join(dirname(e.files[0]), 'joined'));
    e.chapters = e.files;
    e.files = [r.file];
    e.file = r.file;
    e.joined = true;
    joined++;
    warnings.push(...r.warnings);
    log(`joined ${e.chapters.length} files into ${r.file}`);
    for (const w of r.warnings) log(`WARNING: ${w}`);
  }
  return { inv, joined, warnings };
}
