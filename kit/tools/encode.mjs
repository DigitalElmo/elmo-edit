#!/usr/bin/env node
// The single final encode: camera original -> cut -> split/ending/mirror/blur -> graphics alpha -> SFX -> one x264 pass.
//
//   node encode.mjs --source <raw> [--cutlist cut/cutlist.json] [--audio cut/cut_audio.wav]
//                   [--alpha graphics/renders/graphics-alpha.mov] [--timeline graphics/timeline.json]
//                   [--sfx sfx_plan.json] [--out "<TITLE> - FINAL.mp4"] [--draft] [--no-graphics] [--allow-approx-hdr]
//   node encode.mjs key-version [--project graphics] [--timeline <file>] [--title <TITLE>] [--out <file>]
//        copies renders/graphics-key.mp4 to "<TITLE> - graphics only (key colour, for CapCut).mp4"
//
// Timeline keys read: split {layout: narrow|full|band, panelH, bands, faceCropY, color}, ending {freeze, grey, at},
// mirror, blur [{start,end,x,y,w,h}], title. Blur boxes, panelH and faceCropY are timeline canvas pixels.
// HDR (iPhone HLG, PQ) is tone-mapped by zscale, else VideoToolbox (macOS), else an approximation
// with a loud warning (PQ refuses the approximation unless --allow-approx-hdr).
// The camera original is decoded once and encoded once (x264 High CRF 8 slow; --draft = veryfast CRF 20,
// written as "<TITLE> - DRAFT.mp4" so it never replaces the FINAL).
import { copyFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { basename, dirname, extname, isAbsolute, join, relative, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { isMain } from '../graphics/engine/args.mjs';
import { resolveBrand } from '../graphics/build.mjs';
import { KIT_ROOT } from './lib/paths.mjs';
import { run, probe, probeAny, writeFilterScript } from './lib/ffmpeg.mjs';
import { buildFinalGraph, encodeArgs, splitSpans, chooseHdrTier, offGrid, safeTitle, fpsValue, num } from './lib/filtergraph.mjs';

export const USAGE = [
  'Usage: node encode.mjs --source <raw> [--cutlist cut/cutlist.json] [--audio cut/cut_audio.wav] [--alpha graphics/renders/graphics-alpha.mov]',
  '                       [--timeline graphics/timeline.json] [--sfx sfx_plan.json] [--out "<TITLE> - FINAL.mp4"] [--draft] [--no-graphics] [--allow-approx-hdr]',
  '       node encode.mjs key-version [--project graphics] [--timeline <file>] [--title <TITLE>] [--out <file>]',
].join('\n');

const readJson = (f, what) => {
  try { return JSON.parse(readFileSync(f, 'utf8')); } catch (e) { throw new Error(`Cannot read ${what} ${f}: ${e.message}`); }
};

export const finalName = (title) => `${safeTitle(title)} - FINAL.mp4`;
export const draftName = (title) => `${safeTitle(title)} - DRAFT.mp4`;

// The file the encode writes. A draft is never written under the FINAL name, so a quick preview cannot
// replace a finished reel: no --out gives "<TITLE> - DRAFT.mp4", and an --out ending in "FINAL.mp4" becomes "DRAFT.mp4".
export function outputName({ title, out, draft = false }) {
  if (out) return draft ? String(out).replace(/FINAL(\.mp4)$/i, 'DRAFT$1') : out;
  if (!title) throw new Error('--out is required (or set "title" in the timeline)');
  return draft ? draftName(title) : finalName(title);
}
export const keyName = (title) => `${safeTitle(title)} - graphics only (key colour, for CapCut).mp4`;

// What this ffmpeg build can do for HDR, detected once per process.
let capsCache;
export async function hdrCaps() {
  if (!capsCache) {
    const [{ stdout: filters }, { stdout: hw }] = await Promise.all([run(['-hide_banner', '-filters']), run(['-hide_banner', '-hwaccels'])]);
    capsCache = { zscale: / zscale /.test(filters), scaleVt: / scale_vt /.test(filters), videotoolbox: /^videotoolbox$/m.test(hw) };
  }
  return capsCache;
}

// SFX file: the plan's own sfx/ folder (then its extras/), then the kit's bundled sfx/ (then extras/).
// Entries may say "pop.wav" or "extras/pop.wav".
export function resolveSfx(file, planDir) {
  const name = String(file ?? '');
  if (!name || isAbsolute(name) || /^[a-zA-Z]:/.test(name) || name.split(/[\\/]/).includes('..')) {
    throw new Error(`Sound effect "${name}" not allowed: use a file name from the sfx folder (no absolute paths or "..")`);
  }
  const bases = [resolve(planDir, 'sfx'), resolve(planDir, 'sfx', 'extras'), join(KIT_ROOT, 'sfx'), join(KIT_ROOT, 'sfx', 'extras')];
  const tries = bases.map((b) => resolve(b, name)).filter((p, i) => {
    const rel = relative(bases[i], p);
    return rel && !rel.startsWith('..') && !isAbsolute(rel);
  });
  const hit = tries.find((p) => existsSync(p));
  if (!hit) throw new Error(`Sound effect "${name}" not found (looked in ${tries.join(', ')})`);
  return hit;
}

// Timeline -> the split/ending/mirror/blur options, in output pixels.
export function timelineOptions(raw, { width: W, tlDir, brand }) {
  const k = W / Number(raw.width ?? W);
  const out = { hflip: Boolean(raw.mirror), ending: null, blur: [], split: null };
  if (raw.ending && Number(raw.ending.freeze) > 0) {
    out.ending = { freeze: Number(raw.ending.freeze), grey: raw.ending.grey !== false, ...(raw.ending.at != null ? { at: Number(raw.ending.at) } : {}) };
  }
  out.blur = (raw.blur ?? []).map((b) => ({ start: b.start, end: b.end, x: b.x * k, y: b.y * k, w: b.w * k, h: b.h * k }));
  const sp = raw.split ?? null;
  const spans = splitSpans(raw.items);
  const panelH = sp?.panelH != null ? Number(sp.panelH) * k : undefined;
  if (sp?.layout === 'band') {
    const named = sp.color && brand?.colors?.[sp.color];
    out.split = {
      layout: 'band',
      color: named || sp.color || brand?.colors?.ink,
      faceCropY: Number(sp.faceCropY ?? 0) * k,
      bands: (sp.bands ?? []).map((b) => ({ ...b, src: resolve(tlDir, b.src) })),
    };
  } else if (spans.length) {
    out.split = { layout: sp?.layout ?? 'narrow', spans, panelH };
  } else if (sp?.layout && sp.layout !== 'band') {
    out.split = { layout: sp.layout, spans: [], panelH };
  }
  return out;
}

export async function encode(o) {
  const cutlistPath = resolve(o.cutlist ?? join('cut', 'cutlist.json'));
  const cutlist = readJson(cutlistPath, 'cut list');
  if (!cutlist.segments?.length) throw new Error(`${cutlistPath} has no segments`);
  const source = resolve(o.source ?? cutlist.source ?? '');
  if (!o.source && !existsSync(source)) throw new Error('--source <camera original> is required');
  if (!existsSync(source)) throw new Error(`Source not found: ${source}`);
  const audio = resolve(o.audio ?? join(dirname(cutlistPath), 'cut_audio.wav'));
  if (!existsSync(audio)) throw new Error(`Cut audio not found: ${audio} (run the cut step first)`);

  const tlPath = resolve(o.timeline ?? join('graphics', 'timeline.json'));
  const hasTl = existsSync(tlPath);
  if (!hasTl && o.timeline) throw new Error(`Timeline not found: ${tlPath}`);
  const raw = hasTl ? readJson(tlPath, 'timeline') : {};
  const tlDir = dirname(tlPath);

  const useGfx = !o.noGraphics;
  const alpha = useGfx ? resolve(o.alpha ?? join('graphics', 'renders', 'graphics-alpha.mov')) : null;
  if (alpha && !existsSync(alpha)) throw new Error(`Graphics overlay not found: ${alpha}\nRender it first (node render.mjs alpha) or pass --no-graphics.`);

  const outFile = resolve(outputName({ title: raw.title, out: o.out, draft: o.draft }));

  const src = await probe(source);
  const alphaInfo = alpha ? await probe(alpha) : null;
  const brand = hasTl ? resolveBrand(o.brand, raw, tlDir) : null;
  const tlo = timelineOptions(raw, { width: src.width, tlDir, brand });

  let sfx = [];
  const planPath = o.sfx ? resolve(o.sfx) : resolve('sfx_plan.json');
  if (o.sfx && !existsSync(planPath)) throw new Error(`SFX plan not found: ${planPath}`);
  if (existsSync(planPath)) {
    sfx = readJson(planPath, 'SFX plan').map((p) => ({ t: Number(p.t), db: p.db ?? -12, file: resolveSfx(p.file, dirname(planPath)) }));
  }

  // Proof clips that keep their sound (props.sound === true). Item times are cut (timeline) time.
  const clipSounds = [];
  const clipWarnings = [];
  for (const it of raw.items ?? []) {
    if (it.component !== 'proofclip' || it.props?.sound !== true || !it.broll) continue;
    const file = resolve(tlDir, it.broll);
    const name = basename(file);
    const when = `the proof clip at ${num(Number(it.start))}s`;
    if (!existsSync(file)) throw new Error(`Cannot keep the sound of ${when}: "${name}" was not found at ${file}. Put the clip back, or set sound to false for it.`);
    let info;
    try { info = await probeAny(file); } catch { throw new Error(`Cannot keep the sound of ${when}: "${name}" could not be read as a video. Replace the file, or set sound to false for it.`); }
    if (!info.hasAudio) { clipWarnings.push(`Proof clip "${name}" has no sound, so there is nothing to keep (the voice stays at full level there).`); continue; }
    if (Array.isArray(it.segments) && it.segments.length) {
      // Several parts of the clip back to back: one sound entry per part, at the part's place in the item.
      let at = Number(it.start);
      it.segments.forEach(([a, b], k) => {
        const end = k === it.segments.length - 1 ? Number(it.end) : at + (b - a);
        clipSounds.push({ file, start: at, end, from: Number(a) });
        at = end;
      });
    } else clipSounds.push({ file, start: Number(it.start), end: Number(it.end), from: Number(it.brollStart ?? 0) });
  }

  const cutLen = cutlist.segments.reduce((t, [a, b]) => t + b - a, 0);
  const freeze = tlo.ending?.freeze ?? 0;
  const duration = Number(raw.duration ?? cutLen + freeze);
  const F = fpsValue(src.fps);
  const caps = src.hdr !== 'none' ? await hdrCaps() : {};
  let { tier } = chooseHdrTier(src.hdr, caps, { allowApprox: o.allowApproxHdr });

  const pre = [];
  const bad = offGrid(cutlist.segments, src.fps, src.duration);
  if (bad.length) {
    pre.push(`${bad.length} cut boundary(ies) are more than 1 ms off the source frame grid (${bad.slice(0, 5).map((t) => `${t}s`).join(', ')}${bad.length > 5 ? ' ...' : ''}); picture and sound can drift apart by up to a frame per cut. Re-plan the cut (node cut.mjs plan) so it snaps to ${F.toFixed(3)} fps.`);
  }

  // The filter script is a working file: keep it under graphics/.work/, not in the reel root.
  const outDir = join(dirname(outFile), 'graphics', '.work');
  mkdirSync(outDir, { recursive: true });
  const attempt = async (hdrTier) => {
    const r = buildFinalGraph({
      source, audio, alpha, alphaSize: alphaInfo && { width: alphaInfo.width, height: alphaInfo.height },
      width: src.width, height: src.height, fps: src.fps, range: src.range, matrix: src.matrix, rotation: src.rotation,
      segments: cutlist.segments, duration, ...tlo, hdr: src.hdr, hdrTier, sfx, clipSounds,
    });
    const script = writeFilterScript(outDir, `${basename(outFile, extname(outFile))}_filter.txt`, r.graph);
    // Test hook: simulate a VideoToolbox failure to exercise the retry.
    if (hdrTier === 'videotoolbox' && process.env.ELMO_TEST_FAIL_VT === '1') throw new Error('simulated VideoToolbox failure');
    await run(encodeArgs({ script, inputs: r.inputs, out: outFile, total: r.total, draft: o.draft }));
    return { ...r, script };
  };

  const warnings = [...pre, ...clipWarnings];
  if (alphaInfo && Math.abs(alphaInfo.duration - (cutLen + freeze)) > Math.max(1.5 / F, 0.1)) {
    warnings.push(`The graphics are ${alphaInfo.duration.toFixed(2)}s but the footage is ${(cutLen + freeze).toFixed(2)}s: check the timeline duration (cut length + freeze) and re-render.`);
  }
  if (src.hdr !== 'none') console.log(`HDR (${src.hdr}) footage: tone mapping with ${tier}`);
  let r;
  try {
    r = await attempt(tier);
  } catch (e) {
    if (tier !== 'videotoolbox') throw e;
    console.warn(`WARNING: VideoToolbox tone mapping failed, retrying without hardware:\n${String(e.message).split('\n').slice(0, 4).join('\n')}`);
    ({ tier } = chooseHdrTier(src.hdr, {}, { allowApprox: o.allowApproxHdr }));
    r = await attempt(tier);
  }
  warnings.push(...r.warnings);
  for (const w of warnings) console.warn(`WARNING: ${w}`);
  const script = r.script;

  const fin = await probe(outFile);
  if (fin.width !== src.width || fin.height !== src.height) throw new Error(`FINAL is ${fin.width}x${fin.height} but the source is ${src.width}x${src.height}`);
  if (Math.abs(fin.duration - r.total) > 0.2) throw new Error(`FINAL is ${fin.duration.toFixed(2)}s, expected ${r.total.toFixed(2)}s`);
  return { out: outFile, script, total: r.total, info: fin, warnings, graphics: Boolean(alpha), hdrTier: tier };
}

export function keyVersion({ project = 'graphics', timeline, title, out } = {}) {
  const dir = resolve(project);
  const key = join(dir, 'renders', 'graphics-key.mp4');
  if (!existsSync(key)) throw new Error(`No key-colour render at ${key} (run: node render.mjs key)`);
  let t = title;
  if (!t && !out) {
    const tl = resolve(timeline ?? join(dir, 'timeline.json'));
    t = existsSync(tl) ? readJson(tl, 'timeline').title : undefined;
    if (!t) throw new Error('--title is required (or set "title" in the timeline)');
  }
  const dest = resolve(out ?? keyName(t));
  copyFileSync(key, dest);
  return dest;
}

export async function main(argv) {
  const [first, ...rest] = argv;
  const sub = first === 'key-version' ? 'key-version' : 'final';
  let parsed;
  try {
    parsed = parseArgs({
      args: sub === 'final' ? argv : rest,
      options: {
        source: { type: 'string' }, cutlist: { type: 'string' }, audio: { type: 'string' }, alpha: { type: 'string' },
        timeline: { type: 'string' }, sfx: { type: 'string' }, out: { type: 'string' }, brand: { type: 'string' },
        project: { type: 'string' }, title: { type: 'string' },
        draft: { type: 'boolean' }, 'no-graphics': { type: 'boolean' }, 'allow-approx-hdr': { type: 'boolean' }, help: { type: 'boolean' },
      },
      allowPositionals: false,
      strict: true,
    });
  } catch (e) { console.error(`${e.message}\n${USAGE}`); return 1; }
  const v = parsed.values;
  if (v.help) { console.log(USAGE); return 0; }
  try {
    if (sub === 'key-version') {
      console.log(`wrote ${keyVersion(v)}`);
      return 0;
    }
    const r = await encode({ ...v, noGraphics: v['no-graphics'], allowApproxHdr: v['allow-approx-hdr'] });
    console.log(`wrote ${r.out} (${r.info.width}x${r.info.height}, ${r.info.duration.toFixed(2)}s, ${r.graphics ? 'graphics on' : 'no graphics'}${v.draft ? ', DRAFT quality' : ''})`);
    return 0;
  } catch (e) {
    console.error(e.message);
    return 1;
  }
}

if (isMain(import.meta.url)) {
  process.exitCode = await main(process.argv.slice(2));
}
