#!/usr/bin/env node
// Automatic proof checks run before a reel is delivered.
//
//   node proof.mjs --project <reel>/graphics [--source <raw>] [--cutlist <cut/cutlist.json>] [--brand <id|path>] [--keep]
//
// The project folder holds timeline.json. Each layer is built on a transparent background and
// snapshotted on its own so a bounding box measures only that layer:
//   - one build per item (build.mjs --only <idx>) at its midpoint, and at 0 if it starts at 0
//   - one build with every item and no captions (contact sheet tiles)
//   - one captions-only build (build.mjs --captions-only): the caption box is measured from real
//     pixels rather than estimated from text width
// Snapshots use --bg transparent and keep their alpha (checked in the render test).
// Writes <project>/proof/report.json and proof/contact.jpg; returns 1 when any check fails.
import { existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { parseArgs as nodeParseArgs } from 'node:util';
import { build, resolveBrand, resolveWordsPath } from '../graphics/build.mjs';
import { readJson, normalizeTimeline } from '../graphics/engine/timeline.mjs';
import { splitItem } from '../graphics/engine/split.mjs';
import { isMain } from '../graphics/engine/args.mjs';
import { COMPONENTS } from '../graphics/components/index.mjs';
import { run, writeFilterScript } from './lib/ffmpeg.mjs';
import { hf } from './lib/hf.mjs';
import { readRgba, bbox } from './lib/image.mjs';
import {
  needsSymmetry, checkSymmetry, checkFace, checkTopBar, checkCaptionCollision, checkFrame0, checkMediaLengths, cutToSourceTime,
} from './lib/checks.mjs';

export const USAGE = 'Usage: node proof.mjs --project <reel>/graphics [--source <raw>] [--cutlist <cut/cutlist.json>] [--brand <id|path>] [--keep]';
const TILE = { w: 360, h: 640, perRow: 6 };
const r3 = (n) => Number(n.toFixed(3));

function parseArgs(argv) {
  const { values } = nodeParseArgs({
    args: argv,
    options: {
      project: { type: 'string' }, source: { type: 'string' }, cutlist: { type: 'string' },
      brand: { type: 'string' }, keep: { type: 'boolean' }, help: { type: 'boolean' },
    },
    strict: true,
    allowPositionals: false,
  });
  return values;
}

// Snapshots `times` (seconds, ascending) of the composition in dir; returns Map time -> png path.
async function snapshots(dir, times, outName) {
  const out = join(dir, outName);
  await hf(['snapshot', dir, '--at', times.join(','), '--no-end', '--describe', 'false', '-o', out]);
  const frameNo = (f) => Number(f.match(/^frame-(\d+)/)[1]);
  const files = readdirSync(out).filter((f) => /^frame-\d+.*\.png$/.test(f)).sort((a, b) => frameNo(a) - frameNo(b));
  if (files.length !== times.length) throw new Error(`expected ${times.length} snapshots in ${out}, found ${files.length}`);
  return new Map(times.map((t, i) => [t, join(out, files[i])]));
}

// Every variant builds quietly; the whole-composition build prints its warnings once (main).
async function buildVariant(base, dir, extra) {
  const r = await build({ ...base, bg: 'transparent', out: join(dir, 'index.html'), quiet: true, ...extra });
  if (r.errors.length) throw new Error(`build failed:\n- ${r.errors.join('\n- ')}`);
  return r;
}

async function contactSheet({ fps, times, itemShots, capShots, source, segments, outFile, workDir }) {
  const inputs = [];
  const graph = [];
  let n = 0;
  const next = (...args) => { inputs.push(...args); return n++; };
  const tiles = [];
  times.forEach((t, i) => {
    const b = source
      ? next('-ss', String(r3(cutToSourceTime(t, segments, fps))), '-i', source)
      : next('-f', 'lavfi', '-i', `color=c=gray:s=${TILE.w}x${TILE.h}:d=1`);
    graph.push(`[${b}:v]scale=${TILE.w}:${TILE.h}:force_original_aspect_ratio=increase,crop=${TILE.w}:${TILE.h},setsar=1,format=rgba[b${i}]`);
    let cur = `b${i}`;
    const layers = [itemShots.get(t), capShots?.get(t)].filter(Boolean);
    layers.forEach((png, k) => {
      const li = next('-i', png);
      graph.push(`[${li}:v]scale=${TILE.w}:${TILE.h},format=rgba[l${i}_${k}]`);
      graph.push(`[${cur}][l${i}_${k}]overlay=format=auto[t${i}_${k}]`);
      cur = `t${i}_${k}`;
    });
    tiles.push(cur);
  });
  if (tiles.length === 1) graph.push(`[${tiles[0]}]format=yuvj420p[out]`);
  else {
    const layout = tiles.map((_, i) => `${(i % TILE.perRow) * TILE.w}_${Math.floor(i / TILE.perRow) * TILE.h}`).join('|');
    graph.push(`${tiles.map((x) => `[${x}]`).join('')}xstack=inputs=${tiles.length}:layout=${layout}:fill=black,format=yuvj420p[out]`);
  }
  const script = writeFilterScript(workDir, 'contact-filter.txt', graph);
  await run(['-y', '-v', 'error', ...inputs, '-/filter_complex', script, '-map', '[out]', '-frames:v', '1', '-q:v', '3', outFile]);
}

export async function main(argv) {
  let args;
  try { args = parseArgs(argv); } catch (e) { console.error(`${e.message}\n${USAGE}`); return 1; }
  if (args.help || !args.project) { (args.help ? console.log : console.error)(USAGE); return args.help ? 0 : 1; }

  const project = resolve(args.project);
  const timeline = join(project, 'timeline.json');
  if (!existsSync(timeline)) { console.error(`No timeline.json in ${project}`); return 1; }
  const proofDir = join(project, 'proof');
  const workDir = join(proofDir, 'work');
  rmSync(proofDir, { recursive: true, force: true });
  mkdirSync(workDir, { recursive: true });

  try {
    const raw = readJson(timeline, 'timeline');
    const brand = resolveBrand(args.brand, raw, project);
    const T = normalizeTimeline(raw, brand);
    const W = T.width;
    const faceZone = brand.layout.faceZone.map((y) => y * (W / 1080));
    const fallbackWords = join(project, '..', 'cut', 'words.json');
    const words = resolveWordsPath(undefined, T, project) ?? (existsSync(fallbackWords) ? fallbackWords : undefined);
    const cutlistFile = args.cutlist ? resolve(args.cutlist) : join(project, '..', 'cut', 'cutlist.json');
    const segments = existsSync(cutlistFile) ? readJson(cutlistFile, 'cutlist').segments : null;
    const source = args.source ? resolve(args.source) : null;
    if (source && !existsSync(source)) throw new Error(`source file not found: ${source}`);
    const base = { timeline, brand: args.brand, words };

    // Media lengths first: build() refuses a timeline with short b-roll, so report it here and stop.
    const mediaChecks = (await checkMediaLengths(T, { COMPONENTS, baseDir: project }))
      .map((c) => ({ id: 'media', item: c.item, component: c.component, t: null, ok: c.ok, message: c.message }));
    if (mediaChecks.some((c) => !c.ok)) {
      writeFileSync(join(proofDir, 'report.json'), JSON.stringify({ ok: false, checks: mediaChecks.filter((c) => !c.ok), contact: null }, null, 2));
      for (const c of mediaChecks.filter((x) => !x.ok)) console.error(`FAIL media${c.item != null ? ` item ${c.item} (${c.component})` : ''}: ${c.message}`);
      console.error('proof FAILED: b-roll too short; snapshots skipped');
      return 1;
    }

    const mids = new Map(T.items.map((it) => [it.idx, r3(Math.min((it.start + it.end) / 2, T.duration - 0.05))]));
    const atZero = (it) => it.start <= 0.05;
    const times = [...new Set([0, ...mids.values()])].sort((a, b) => a - b);

    // Per-item layer.
    const itemBox = new Map(); // `${idx}@${t}` -> box
    for (const it of T.items) {
      const dir = join(workDir, `item-${it.idx}`);
      mkdirSync(dir, { recursive: true });
      // The engine split panel is left out so the box measures the card itself (the panel is full width by design).
      await buildVariant(base, dir, { only: it.idx, noPanels: true });
      const ts = [...new Set([...(atZero(it) ? [0] : []), mids.get(it.idx)])].sort((a, b) => a - b);
      const shots = await snapshots(dir, ts, 'snaps');
      for (const [t, png] of shots) itemBox.set(`${it.idx}@${t}`, bbox(await readRgba(png)));
    }

    // Whole composition without captions (contact tiles), and captions alone (collision + tiles).
    const allDir = join(workDir, 'all');
    mkdirSync(allDir, { recursive: true });
    const all = await buildVariant(base, allDir, { noCaptions: true });
    for (const w of all.warnings) console.warn(`  ! ${w}`);
    const itemShots = await snapshots(allDir, times, 'snaps');
    let capShots = null;
    const capBox = new Map();
    if (words) {
      const capDir = join(workDir, 'captions');
      mkdirSync(capDir, { recursive: true });
      await buildVariant(base, capDir, { captionsOnly: true });
      capShots = await snapshots(capDir, times, 'snaps');
      for (const [t, png] of capShots) capBox.set(t, bbox(await readRgba(png)));
    }

    const checks = [];
    const add = (id, it, t, r) => checks.push({ id, item: it ? it.idx : null, component: it ? it.component : null, t, ok: r.ok, message: r.message, ...(r.warn ? { warn: true } : {}) });
    for (const it of T.items) {
      const comp = COMPONENTS[it.component];
      const props = { ...comp.defaults, ...(it.props ?? {}) };
      const t = mids.get(it.idx);
      const box = itemBox.get(`${it.idx}@${t}`);
      if (needsSymmetry({ component: it.component, props: it.props })) add('symmetry', it, t, checkSymmetry(box, W));
      // A cutaway is meant to cover the whole frame, so it counts like a split layout.
      add('face', it, t, checkFace(box, faceZone, W, { split: Boolean(props.split || splitItem(it) || comp.brollRequired) }));
      if (props.split || splitItem(it)) add('topbar', it, t, checkTopBar(box, W, { split: true }));
      if (!it.hideCaptions) add('caption', it, t, checkCaptionCollision(box, capBox.get(t) ?? null));
    }
    const zeroItems = T.items.filter(atZero);
    add('frame0', null, 0, checkFrame0(zeroItems.map((it) => itemBox.get(`${it.idx}@0`) ?? null), W));
    checks.push(...mediaChecks);

    const contactFile = join(proofDir, 'contact.jpg');
    await contactSheet({ fps: T.fps, times, itemShots, capShots, source, segments, outFile: contactFile, workDir });

    // Warning checks (the top bar) are reported but do not fail proof.
    const ok = checks.every((c) => c.ok || c.warn);
    writeFileSync(join(proofDir, 'report.json'), JSON.stringify({ ok, checks, contact: 'proof/contact.jpg' }, null, 2));
    const where = (c) => `${c.id}${c.item != null ? ` item ${c.item} (${c.component})` : ''}${c.t != null ? ` at ${c.t}s` : ''}`;
    for (const c of checks.filter((x) => !x.ok && !x.warn)) console.error(`FAIL ${where(c)}: ${c.message}`);
    const warned = checks.filter((x) => !x.ok && x.warn);
    for (const c of warned) console.warn(`WARNING ${where(c)}: ${c.message}`);
    console.log(`proof ${ok ? 'passed' : 'FAILED'}: ${checks.filter((c) => c.ok).length}/${checks.length} checks ok${warned.length ? `, ${warned.length} warning(s)` : ''}. ${join(proofDir, 'report.json')}, ${contactFile}`);
    return ok ? 0 : 1;
  } catch (e) {
    console.error(`proof could not run: ${e.message}`);
    return 1;
  } finally {
    if (!args.keep) rmSync(workDir, { recursive: true, force: true });
  }
}

if (isMain(import.meta.url)) {
  process.exitCode = await main(process.argv.slice(2));
}
