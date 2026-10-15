#!/usr/bin/env node
// Gentle pause removal.
//   node cut.mjs plan <clip> --words cut/words.json --out cut/cutlist.json [--min-pause 0.5 --pre 0.15 --post 0.25] [--trim-only]
//        --trim-only: keep the whole take, removing only the silence before the first word and after the last
//   node cut.mjs render <clip> --cutlist cut/cutlist.json     (writes cut_audio.wav, words.json, words.source.json beside the cutlist)
//   node cut.mjs show cut/cutlist.json
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { isMain } from '../graphics/engine/args.mjs';
import { run, probe, writeFilterScript, loudness, audioDuration } from './lib/ffmpeg.mjs';
import { fpsValue } from './lib/filtergraph.mjs';
import { planSegments, trimSegment, remapWords, droppedWords, cutContext, DEFAULTS } from './lib/words.mjs';

export const USAGE = [
  'Usage: node cut.mjs plan <clip> --words <words.json> --out <cutlist.json> [--min-pause 0.5 --pre 0.15 --post 0.25] [--trim-only]',
  '       node cut.mjs render <clip> --cutlist <cutlist.json>',
  '       node cut.mjs show <cutlist.json>',
].join('\n');

const r3 = (n) => Math.round(n * 1000) / 1000;
const readJson = (f) => JSON.parse(readFileSync(f, 'utf8'));
const FADE = 0.012;

// Silent stretches measured from the audio itself (word times from whisper smear across pauses).
export async function detectSilences(clip, { minPause = DEFAULTS.minPause, noise = -40 } = {}) {
  const { stderr } = await run([
    '-hide_banner', '-nostats', '-i', resolve(clip), '-vn',
    '-af', `silencedetect=n=${noise}dB:d=${minPause}`, '-f', 'null', '-',
  ]);
  const out = [];
  let from = null;
  for (const m of stderr.matchAll(/silence_(start|end): (-?[\d.]+)/g)) {
    if (m[1] === 'start') from = Math.max(0, Number(m[2]));
    else if (from !== null) { out.push([from, Number(m[2])]); from = null; }
  }
  if (from !== null) out.push([from, Infinity]); // silence runs to the end of the clip
  return out;
}

// Cuts shorter than 0.15 s are not made (planSegments joins the stretches back together).
export async function plan(clip, wordsFile, outFile, opts = {}) {
  // After a render, words.json holds cut-time words; the untouched copy sits beside it.
  const sourceCopy = join(dirname(resolve(wordsFile)), 'words.source.json');
  const words = readJson(existsSync(sourceCopy) ? sourceCopy : wordsFile);
  const info = await probe(clip);
  const silences = info.hasAudio ? (await detectSilences(clip, opts)).map(([a, b]) => [a, Math.min(b, info.duration)]) : undefined;
  const segments = opts.trimOnly
    ? trimSegment(words, info.duration, { ...opts, fps: fpsValue(info.fps), silences, warn: (m) => console.warn(`WARNING: ${m}`) })
    : planSegments(words, info.duration, { ...opts, fps: fpsValue(info.fps), silences });
  const removed = [];
  for (let i = 1; i < segments.length; i++) {
    const from = segments[i - 1][1];
    const to = segments[i][0];
    const droppedWords = words.filter((w) => { const m = (w.start + w.end) / 2; return m >= from && m < to; });
    removed.push({ from, to, reason: 'pause', context: cutContext(words, from, to), droppedWords });
  }
  const cutlist = { source: basename(clip), segments, removed };
  mkdirSync(dirname(resolve(outFile)), { recursive: true });
  writeFileSync(outFile, JSON.stringify(cutlist, null, 1));
  return cutlist;
}

export function cutGraph(segments) {
  const g = segments.map(([a, b], i) => {
    const d = b - a;
    const f = Math.min(FADE, d / 2);
    return `[0:a]atrim=start=${a}:end=${b},asetpts=PTS-STARTPTS,afade=t=in:d=${f},afade=t=out:st=${r3(d - f)}:d=${f}[a${i}]`;
  });
  g.push(`${segments.map((_, i) => `[a${i}]`).join('')}concat=n=${segments.length}:v=0:a=1,aresample=48000,highpass=f=75[c]`);
  return g;
}

export async function render(clip, cutlistFile) {
  const cutlist = readJson(cutlistFile);
  if (!cutlist.segments?.length) throw new Error(`${cutlistFile} has no segments`);
  const dir = dirname(resolve(cutlistFile));
  const work = mkdtempSync(join(tmpdir(), 'elmo-cut-'));
  try {
    const script = writeFilterScript(work, 'cut.filter', cutGraph(cutlist.segments));
    const raw = join(work, 'cut_raw.wav');
    await run(['-v', 'error', '-y', '-i', resolve(clip), '-/filter_complex', script, '-map', '[c]', raw]);
    const m = await loudness(raw);
    const af = `loudnorm=I=-14:TP=-1.5:LRA=11:measured_I=${m.I}:measured_TP=${m.TP}:measured_LRA=${m.LRA}:measured_thresh=${m.thresh}:offset=${m.offset}:linear=true`;
    await run(['-v', 'error', '-y', '-i', raw, '-af', af, '-ar', '48000', join(dir, 'cut_audio.wav')]);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
  const expected = cutlist.segments.reduce((t, [a, b]) => t + b - a, 0);
  const actual = await audioDuration(join(dir, 'cut_audio.wav'));
  if (Math.abs(actual - expected) > 0.05) {
    throw new Error(`cut_audio.wav is ${actual.toFixed(3)}s but the segments add up to ${expected.toFixed(3)}s`);
  }
  // words.source.json is the untouched original; words.json is always rebuilt from it.
  const wordsFile = join(dir, 'words.json');
  const sourceFile = join(dir, 'words.source.json');
  if (!existsSync(sourceFile)) {
    if (!existsSync(wordsFile)) return { words: null, dropped: [] };
    copyFileSync(wordsFile, sourceFile);
  }
  const source = readJson(sourceFile);
  const words = remapWords(source, cutlist.segments);
  writeFileSync(wordsFile, JSON.stringify(words, null, 1));
  return { words, dropped: droppedWords(source, cutlist.segments) };
}

export function show(cutlist) {
  const lines = ['time (source)     removed  words either side'];
  for (const r of cutlist.removed ?? []) {
    lines.push(`${r.from.toFixed(2)}-${r.to.toFixed(2)}s`.padEnd(18) + `${(r.to - r.from).toFixed(2)}s`.padEnd(9) + `${r.context ?? ''}  [${r.reason}]`);
  }
  const kept = cutlist.segments.reduce((s, [a, b]) => s + b - a, 0);
  lines.push(`${cutlist.removed?.length ?? 0} cuts, ${kept.toFixed(2)}s kept in ${cutlist.segments.length} segments`);
  return lines.join('\n');
}

export async function main(argv) {
  const [sub, ...rest] = argv;
  let parsed;
  try {
    parsed = parseArgs({
      args: rest,
      options: {
        words: { type: 'string' }, out: { type: 'string' }, cutlist: { type: 'string' },
        'min-pause': { type: 'string' }, noise: { type: 'string' }, pre: { type: 'string' }, post: { type: 'string' },
        'trim-only': { type: 'boolean' },
      },
      allowPositionals: true,
    });
  } catch (e) { console.error(`${e.message}\n${USAGE}`); return 1; }
  const { values: v, positionals: p } = parsed;
  try {
    if (sub === 'plan' && p.length === 1) {
      if (!v.words || !v.out) { console.error(USAGE); return 1; }
      const num = (s, d) => (s === undefined ? d : Number(s));
      const opts = { minPause: num(v['min-pause'], DEFAULTS.minPause), pre: num(v.pre, DEFAULTS.pre), post: num(v.post, DEFAULTS.post) };
      const noise = num(v.noise, -40);
      if (!Number.isFinite(noise) || Object.values(opts).some((n) => !Number.isFinite(n) || n < 0)) { console.error('Pause and padding values must be non-negative numbers'); return 1; }
      const c = await plan(p[0], v.words, v.out, { ...opts, noise, trimOnly: Boolean(v['trim-only']) });
      console.log(show(c));
      return 0;
    }
    if (sub === 'render' && p.length === 1) {
      if (!v.cutlist) { console.error(USAGE); return 1; }
      const { words, dropped } = await render(p[0], v.cutlist);
      if (dropped?.length) console.warn(`WARNING: ${dropped.length} word(s) sat inside a cut and were snapped to the nearest kept edge: ${dropped.map((w) => w.w).join(' ')}`);
      console.log(`cut_audio.wav written${words ? `, ${words.length} words remapped` : ' (no words.json beside the cutlist)'}`);
      return 0;
    }
    if (sub === 'show' && p.length === 1) { console.log(show(readJson(p[0]))); return 0; }
  } catch (e) { console.error(e.message); return 1; }
  console.error(USAGE);
  return 1;
}

if (isMain(import.meta.url)) process.exitCode = await main(process.argv.slice(2));
