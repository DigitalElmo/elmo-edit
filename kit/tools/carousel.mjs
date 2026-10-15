#!/usr/bin/env node
// Instagram carousels (1080x1350 slides) built from the same graphics engine as the reels.
//
//   node carousel.mjs video  <carousel.json> --out <dir> [--brand <id|path>] [--force] [--keep]
//        one MP4 per slide: NN-<slug>.mp4 (HyperFrames ProRes alpha overlay, composited on the solid
//        brand colour and encoded once, x264 CRF 12)
//   node carousel.mjs images <carousel.json> --out <dir> [--brand <id|path>] [--force] [--keep]
//        one PNG per slide: NN-<slug>.png (snapshot at the slide's settle time, 2.5 s; slide 1 at 0)
//
// carousel.json: {width:1080, height:1350, fps:30, background:'paper'|'primary'|'ink', brand?,
//   duration:6, settle:2.5, slides:[{title, duration?, settle?, items:[{component, start?, end?, props}]}]}
// An item without start/end is on screen for the whole slide. Slide 1 is drawn complete on frame 0 (it is
// the cover in the feed) however its items would animate. Asset paths in props are relative to carousel.json.
// The output folder must not exist or be empty unless --force. One render at a time (lock in the work folder).
import { existsSync, mkdirSync, readdirSync, rmSync, writeFileSync, copyFileSync, statSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { dirname, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { isMain } from '../graphics/engine/args.mjs';
import { readJson } from '../graphics/engine/timeline.mjs';
import { COMPONENTS } from '../graphics/components/index.mjs';
import { build } from '../graphics/build.mjs';
import { render } from './render.mjs';
import { hf } from './lib/hf.mjs';
import { run, probe } from './lib/ffmpeg.mjs';
import { withLock } from './lib/lock.mjs';
import { loadBrand, warnIfExampleBrand } from './lib/brand.mjs';
import { BT709_TAGS } from './lib/filtergraph.mjs';

export const USAGE = [
  'Usage: node carousel.mjs video  <carousel.json> --out <dir> [--brand <id|path>] [--force] [--keep]',
  '       node carousel.mjs images <carousel.json> --out <dir> [--brand <id|path>] [--force] [--keep]',
].join('\n');

export const BACKGROUNDS = ['paper', 'primary', 'ink'];
const DEFAULTS = { width: 1080, height: 1350, fps: 30, background: 'paper', duration: 6, settle: 2.5 };

export function slugify(title, n) {
  const s = String(title ?? '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40).replace(/-+$/, '');
  return s || `slide-${n}`;
}

// The output folder must be new or empty unless force.
export function checkOutDir(out, force) {
  if (!existsSync(out)) return;
  if (!statSync(out).isDirectory()) throw new Error(`Output path ${out} is a file, not a folder. Pass a folder name with --out.`);
  if (!readdirSync(out).length || force) return;
  throw new Error(`Output folder ${out} is not empty. Choose a new folder or pass --force to write into it.`);
}

// Validates carousel.json (shape only; components are validated by the engine at build time).
// Returns {errors, carousel} with defaults filled in.
export function parseCarousel(raw) {
  const errors = [];
  const c = { ...DEFAULTS, ...(raw ?? {}) };
  if (!Array.isArray(c.slides) || !c.slides.length) { errors.push('carousel: "slides" must be a non-empty list'); c.slides = []; }
  if (!BACKGROUNDS.includes(c.background)) errors.push(`carousel: background must be one of ${BACKGROUNDS.join(', ')}, got "${c.background}"`);
  for (const k of ['width', 'height', 'fps', 'duration', 'settle']) {
    if (!(Number(c[k]) > 0)) errors.push(`carousel: ${k} must be a positive number`);
  }
  c.slides.forEach((s, i) => {
    const label = `slide ${i + 1}`;
    if (!s || typeof s !== 'object') { errors.push(`${label}: must be an object`); return; }
    if (!Array.isArray(s.items) || !s.items.length) { errors.push(`${label}: "items" must be a non-empty list`); return; }
    if (s.duration != null && !(Number(s.duration) > 0)) errors.push(`${label}: duration must be a positive number of seconds`);
    if (s.settle != null && !(Number(s.settle) >= 0)) errors.push(`${label}: settle must be a number of seconds`);
    s.items.forEach((it, j) => {
      if (!it || typeof it.component !== 'string' || !it.component) errors.push(`${label}, item ${j}: missing "component"`);
      else if (!Object.hasOwn(COMPONENTS, it.component)) errors.push(`${label}, item ${j}: unknown component "${it.component}" (known: ${Object.keys(COMPONENTS).join(', ')})`);
    });
  });
  return { errors, carousel: c };
}

// The engine timeline for one slide. Items default to the whole slide. Built with noExit, so nothing
// animates out and every item stays to the last frame. Asset files named by the items (receipt image,
// igpost slides, b-roll) are made absolute against baseDir (the carousel.json folder), because the
// timeline file itself lives in a private work folder.
export function slideTimeline(c, slide, idx, { baseDir } = {}) {
  const dur = Number(slide.duration ?? c.duration);
  const abs = (p) => (baseDir && typeof p === 'string' ? resolve(baseDir, p) : p);
  return {
    width: c.width, height: c.height, fps: c.fps, duration: dur, background: c.background,
    items: slide.items.map((it) => {
      const comp = COMPONENTS[it.component];
      const files = new Set(typeof comp?.assets === 'function' ? (comp.assets({ ...comp.defaults, ...(it.props ?? {}) }) ?? []).filter((x) => typeof x === 'string') : []);
      const swap = (v) => (typeof v === 'string' ? (files.has(v) ? abs(v) : v) : Array.isArray(v) ? v.map(swap) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, swap(x)])) : v);
      return { ...it, ...(it.broll ? { broll: abs(it.broll) } : {}), props: swap(it.props ?? {}), start: it.start ?? 0, end: it.end ?? dur };
    }),
  };
}

function load(file, brandArg) {
  const path = resolve(file);
  if (!existsSync(path)) throw new Error(`carousel file not found: ${path}`);
  const { errors, carousel } = parseCarousel(readJson(path, 'carousel'));
  if (errors.length) throw new Error(`carousel has ${errors.length} problem(s):\n- ${errors.join('\n- ')}`);
  const dir = dirname(path);
  // --brand is relative to the shell's folder; "brand" inside the file is relative to the file.
  let brand = brandArg;
  if (!brand && carousel.brand) brand = /[\\/]/.test(carousel.brand) || String(carousel.brand).toLowerCase().endsWith('.json') ? resolve(dir, carousel.brand) : carousel.brand;
  warnIfExampleBrand(brand);
  const color = loadBrand(brand).colors[carousel.background];
  if (!/^#[0-9a-fA-F]{6}$/.test(String(color))) throw new Error(`brand colour "${carousel.background}" must be a 6-digit hex like #EEF0FB, got "${color}"`);
  return { path, dir, carousel, brand, color };
}

const nn = (i) => String(i + 1).padStart(2, '0');
const workName = () => `.work-${process.pid}-${randomBytes(3).toString('hex')}`;

// Overlay (ProRes alpha) over the solid background colour, then one x264 CRF 12 pass with a silent track.
export function encodeSlideArgs({ mov, out, seconds, color, width, height, fps }) {
  const graph = `[0:v]format=yuva444p12le[fg];[1:v][fg]overlay=0:0:format=auto:shortest=1,scale=out_color_matrix=bt709:out_range=tv:flags=accurate_rnd+full_chroma_int,format=yuv420p,${BT709_TAGS}[v]`;
  return [
    '-v', 'error', '-y', '-i', mov, '-f', 'lavfi', '-i', `color=c=${String(color).replace('#', '0x')}:s=${width}x${height}:r=${fps}:d=${seconds}`,
    '-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo', '-filter_complex', graph, '-map', '[v]', '-map', '2:a', '-t', String(seconds),
    '-c:v', 'libx264', '-preset', 'slow', '-crf', '12', '-profile:v', 'high', '-pix_fmt', 'yuv420p',
    '-color_primaries', 'bt709', '-color_trc', 'bt709', '-colorspace', 'bt709', '-color_range', 'tv',
    '-c:a', 'aac', '-b:a', '320k', '-ar', '48000', '-movflags', '+faststart', out,
  ];
}

// Temporary slide timeline in the private work folder; asset paths are already absolute.
async function withSlideFile(work, idx, tl, fn) {
  const file = join(work, `slide-${idx + 1}.json`);
  writeFileSync(file, JSON.stringify(tl, null, 1));
  try { return await fn(file); } finally { rmSync(file, { force: true }); }
}

export async function carouselVideo(file, { out, brand, force = false, keep = false } = {}) {
  const { dir, carousel: c, brand: brandId, color } = load(file, brand);
  const outDir = resolve(out);
  checkOutDir(outDir, force);
  mkdirSync(outDir, { recursive: true });
  const work = join(outDir, workName());
  mkdirSync(work, { recursive: true });
  const written = [];
  try {
    for (const [i, slide] of c.slides.entries()) {
      const secs = Number(slide.duration ?? c.duration);
      const dest = join(outDir, `${nn(i)}-${slugify(slide.title, i + 1)}.mp4`);
      console.log(`slide ${i + 1}/${c.slides.length}: ${slide.title ?? ''}`);
      await withSlideFile(work, i, slideTimeline(c, slide, i, { baseDir: dir }), async (tl) => {
        const mov = join(work, `s${i + 1}.mov`);
        await render('alpha', { project: work, timeline: tl, brand: brandId, instant: i === 0, noExit: true, out: mov });
        await run(encodeSlideArgs({ mov, out: dest, seconds: secs, color, width: c.width, height: c.height, fps: c.fps }));
      });
      const info = await probe(dest);
      if (info.width !== c.width || info.height !== c.height) throw new Error(`${dest} is ${info.width}x${info.height}, expected ${c.width}x${c.height}`);
      written.push(dest);
    }
  } finally {
    if (!keep) rmSync(work, { recursive: true, force: true });
  }
  return written;
}

// Snapshots `t` seconds of the composition in dir; returns the PNG path.
async function snapshot(dir, t) {
  const shots = join(dir, 'snaps');
  rmSync(shots, { recursive: true, force: true });
  await hf(['snapshot', dir, '--at', String(t), '--no-end', '--describe', 'false', '-o', shots], { cwd: dir });
  const f = readdirSync(shots).filter((x) => /^frame-\d+.*\.png$/.test(x)).sort()[0];
  if (!f) throw new Error(`HyperFrames wrote no snapshot in ${shots}`);
  return join(shots, f);
}

export async function carouselImages(file, { out, brand, force = false, keep = false } = {}) {
  const { dir, carousel: c, brand: brandId, color } = load(file, brand);
  const outDir = resolve(out);
  checkOutDir(outDir, force);
  mkdirSync(outDir, { recursive: true });
  const work = join(outDir, workName());
  mkdirSync(work, { recursive: true });
  const written = [];
  try {
    await withLock(work, async () => {
      for (const [i, slide] of c.slides.entries()) {
        const dur = Number(slide.duration ?? c.duration);
        const t = i === 0 ? 0 : Math.min(Number(slide.settle ?? c.settle), dur);
        const dest = join(outDir, `${nn(i)}-${slugify(slide.title, i + 1)}.png`);
        console.log(`slide ${i + 1}/${c.slides.length}: ${slide.title ?? ''}`);
        await withSlideFile(work, i, slideTimeline(c, slide, i, { baseDir: dir }), async (tl) => {
          const r = await build({ timeline: tl, brand: brandId, bg: c.background, out: join(work, 'index.html'), instantAll: i === 0, noExit: true });
          if (r.errors.length) throw new Error(`slide ${i + 1}: timeline has ${r.errors.length} problem(s):\n- ${r.errors.join('\n- ')}`);
          copyFileSync(await snapshot(work, t), dest);
        });
        const info = await probe(dest);
        if (info.width !== c.width || info.height !== c.height) throw new Error(`${dest} is ${info.width}x${info.height}, expected ${c.width}x${c.height}`);
        written.push(dest);
      }
    });
  } finally {
    if (!keep) rmSync(work, { recursive: true, force: true });
  }
  return written;
}

export async function main(argv) {
  let parsed;
  try {
    parsed = parseArgs({
      args: argv,
      options: { out: { type: 'string' }, brand: { type: 'string' }, force: { type: 'boolean' }, keep: { type: 'boolean' }, help: { type: 'boolean' } },
      allowPositionals: true, strict: true,
    });
  } catch (e) { console.error(`${e.message}\n${USAGE}`); return 1; }
  const { values: v, positionals: p } = parsed;
  if (v.help) { console.log(USAGE); return 0; }
  if (p.length !== 2 || !['video', 'images'].includes(p[0]) || !v.out) { console.error(USAGE); return 1; }
  try {
    const files = await (p[0] === 'video' ? carouselVideo : carouselImages)(p[1], v);
    console.log(`wrote ${files.length} ${p[0] === 'video' ? 'videos' : 'images'} to ${resolve(v.out)}:\n${files.map((f) => `  ${f}`).join('\n')}`);
    return 0;
  } catch (e) {
    console.error(e.message);
    return 1;
  }
}

if (isMain(import.meta.url)) {
  process.exitCode = await main(process.argv.slice(2));
}
