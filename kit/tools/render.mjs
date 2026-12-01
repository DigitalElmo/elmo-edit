#!/usr/bin/env node
// Builds the graphics composition and renders it with HyperFrames.
//
//   node render.mjs alpha  [--project graphics] [--timeline <file>] [--words <file>] [--brand <id|path>] [--workers N] [--out <file>]
//        THE DELIVERABLE: transparent ProRes 4444 overlay -> <project>/renders/graphics-alpha.mov
//   node render.mjs key    [...same flags]
//        graphics on the brand key colour (for CapCut chroma key), CRF 8 -> <project>/renders/graphics-key.mp4
//   node render.mjs sample [...same flags] [--seconds 6]
//        the first few seconds as alpha, composited on grey with ffmpeg -> renders/sample-alpha.mov + sample-grey.mp4
//
// The footage never goes through HyperFrames: finals are made by encode.mjs (alpha over the camera original).
// One render at a time per reel: <project>/.render.lock holds the rendering pid.
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { isMain } from '../graphics/engine/args.mjs';
import { readJson } from '../graphics/engine/timeline.mjs';
import { build } from '../graphics/build.mjs';
import { hf } from './lib/hf.mjs';
import { run, probe } from './lib/ffmpeg.mjs';
import { withLock } from './lib/lock.mjs';
import { warnIfExampleBrand } from './lib/brand.mjs';

export const USAGE = 'Usage: node render.mjs alpha|key|sample [--project graphics] [--timeline <file>] [--words <file>] [--brand <id|path>] [--workers N] [--out <file>] [--seconds 6] [--instant]';

// Highest quality HyperFrames offers for the overlay: delivery quality, b-roll frames extracted
// as lossless PNG; MOV output is always ProRes 4444 with alpha.
export const ALPHA_FLAGS = ['--quiet', '--quality', 'delivery', '--video-frame-format', 'png', '--format', 'mov'];
export const KEY_FLAGS = ['--quiet', '--video-frame-format', 'png', '--crf', '8'];
const PREVIEW_GREY = '0x7A7F8C'; // same as --preview-grey in styles/base.css

export function renderArgs(mode, { project, out, workers }) {
  const flags = mode === 'key' ? KEY_FLAGS : ALPHA_FLAGS;
  return ['render', project, ...flags, ...(workers ? ['--workers', String(workers)] : []), '-o', out];
}

async function buildOrThrow(opts) {
  const r = await build(opts);
  if (r.errors.length) throw new Error(`Timeline has ${r.errors.length} problem(s):\n- ${r.errors.join('\n- ')}`);
  return r;
}

// A shortened copy of the timeline beside the original (so relative paths still resolve).
function sampleTimeline(timeline, seconds) {
  const raw = readJson(timeline, 'timeline');
  const d = Math.min(Number(raw.duration), seconds);
  const items = (raw.items ?? []).filter((it) => it.start < d).map((it) => ({ ...it, end: Math.min(it.end, d) }));
  const file = join(dirname(timeline), `.${basename(timeline, '.json')}-sample.json`);
  writeFileSync(file, JSON.stringify({ ...raw, duration: d, items }, null, 1));
  return { file, duration: d, width: raw.width ?? 1080, height: raw.height ?? 1920, fps: raw.fps ?? 30 };
}

export async function render(mode, { project = 'graphics', timeline, words, brand, workers, out, seconds = 6, instant = false, noExit = false } = {}) {
  if (!['alpha', 'key', 'sample'].includes(mode)) throw new Error(`Unknown mode "${mode}"\n${USAGE}`);
  const dir = resolve(project);
  let tl = resolve(timeline ?? join(dir, 'timeline.json'));
  if (!existsSync(tl)) throw new Error(`Timeline not found: ${tl}`);
  const renders = join(dir, 'renders');
  mkdirSync(renders, { recursive: true });
  const index = join(dir, 'index.html');

  return withLock(dir, async () => {
    let sample = null;
    try {
      if (mode === 'sample') {
        sample = sampleTimeline(tl, Number(seconds));
        tl = sample.file;
      }
      const bg = mode === 'key' ? 'key' : 'transparent';
      const b = await buildOrThrow({ timeline: tl, words, brand, bg, out: index, instantAll: instant, noExit });
      console.log(`built ${b.outPath}: ${b.summary}`);
      const file = resolve(out ?? join(renders, mode === 'alpha' ? 'graphics-alpha.mov' : mode === 'key' ? 'graphics-key.mp4' : 'sample-alpha.mov'));
      mkdirSync(dirname(file), { recursive: true });
      await hf(renderArgs(mode, { project: dir, out: file, workers }), { cwd: dir });
      if (!existsSync(file)) throw new Error(`HyperFrames finished but wrote no file at ${file}`);
      const info = await probe(file);
      if (mode !== 'key' && (info.codec !== 'prores' || info.pixFmt !== 'yuva444p12le')) {
        throw new Error(`Expected a ProRes 4444 alpha .mov (yuva444p12le), got ${info.codec} ${info.pixFmt}: ${file}`);
      }
      const outputs = [file];
      if (mode === 'sample') {
        const grey = join(renders, 'sample-grey.mp4');
        await run([
          '-v', 'error', '-y', '-f', 'lavfi', '-i', `color=c=${PREVIEW_GREY}:s=${info.width}x${info.height}:r=${sample.fps}:d=${sample.duration}`,
          '-i', file, '-filter_complex', '[0:v][1:v]overlay=0:0:format=auto:shortest=1,format=yuv420p[v]',
          '-map', '[v]', '-c:v', 'libx264', '-crf', '12', '-preset', 'slow', grey,
        ]);
        outputs.push(grey);
      }
      return { outputs, info };
    } finally {
      if (sample) rmSync(sample.file, { force: true });
      // Leave index.html on the key-colour build so Studio preview shows the normal state.
      if (mode !== 'key') {
        try { await build({ timeline: resolve(timeline ?? join(dir, 'timeline.json')), words, brand, bg: 'key', out: index, quiet: true }); } catch { /* preview only */ }
      }
    }
  });
}

export async function main(argv) {
  let parsed;
  try {
    parsed = parseArgs({
      args: argv,
      options: {
        project: { type: 'string' }, timeline: { type: 'string' }, words: { type: 'string' }, brand: { type: 'string' },
        workers: { type: 'string' }, out: { type: 'string' }, seconds: { type: 'string' }, instant: { type: 'boolean' }, help: { type: 'boolean' },
      },
      allowPositionals: true,
      strict: true,
    });
  } catch (e) { console.error(`${e.message}\n${USAGE}`); return 1; }
  const { values: v, positionals: p } = parsed;
  if (v.help) { console.log(USAGE); return 0; }
  if (p.length !== 1) { console.error(USAGE); return 1; }
  if (v.workers !== undefined && !/^(\d+|auto)$/.test(v.workers)) { console.error('--workers needs a number or auto'); return 1; }
  if (v.seconds !== undefined && !(Number(v.seconds) > 0)) { console.error('--seconds needs a positive number'); return 1; }
  try {
    warnIfExampleBrand(v.brand);
    const r = await render(p[0], { ...v, seconds: v.seconds === undefined ? 6 : Number(v.seconds) });
    console.log(`rendered ${r.outputs.join(' and ')} (${r.info.width}x${r.info.height}, ${r.info.duration.toFixed(2)}s)`);
    return 0;
  } catch (e) {
    console.error(e.message);
    return 1;
  }
}

if (isMain(import.meta.url)) {
  process.exitCode = await main(process.argv.slice(2));
}
