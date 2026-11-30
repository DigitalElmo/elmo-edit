#!/usr/bin/env node
// Brand helpers for the brand skill.
//
//   node elmo.mjs brand validate <brand folder | brand.json>
//        loads the brand exactly as the kit will (merged onto the defaults) and lists every problem,
//        including font files that are missing
//   node elmo.mjs brand use <id>
//        sets activeBrand in <ELMO_HOME>/config.json (other keys kept) after checking the brand loads
//   node elmo.mjs brand set <key> <value> [--brand <id|path>]
//        saves one setting (a dotted key such as reel.proofLabel or reel.clipSound) in the person's own brand.json,
//        after checking the brand still loads; never writes into the shipped example brand
//   node elmo.mjs brand face <clip> [--zone 600,1230] [--caption-y 1250] [--brand <id|path>] [--at 2] [--out face-check.jpg]
//        one frame of the clip scaled to 1080 wide with the face zone shaded and the caption line drawn,
//        so the creator can confirm where their face sits (zone and caption row in 1080-grid px; default: the brand's)
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { isMain } from '../graphics/engine/args.mjs';
import { elmoHome, REPO_ROOT } from './lib/paths.mjs';
import { loadBrand, fontFiles, brandFilePath } from './lib/brand.mjs';
import { run, probe } from './lib/ffmpeg.mjs';

export const USAGE = [
  'Usage: node elmo.mjs brand validate <brand folder | brand.json>',
  '       node elmo.mjs brand use <id>',
  '       node elmo.mjs brand set <key> <value> [--brand <id|path>]',
  '       node elmo.mjs brand face <clip> [--zone 600,1230] [--caption-y 1250] [--brand <id|path>] [--at 2] [--out face-check.jpg]',
].join('\n');

// A path argument must read as a path (loadBrand treats a bare word as an id).
const asPath = (p) => (/[\\/]/.test(p) || p.toLowerCase().endsWith('.json') ? p : `.${'/'}${p}`);

// Returns a list of problems (empty = the brand is usable).
export function validateBrandPath(p) {
  const target = resolve(p);
  if (!existsSync(target)) return [`not found: ${target}`];
  let brand;
  try { brand = loadBrand(asPath(p)); } catch (e) {
    // "Invalid brand <file>:\n- a\n- b" -> [a, b]; any other error as one line.
    const lines = String(e.message).split('\n');
    return lines.length > 1 ? lines.slice(1).map((l) => l.replace(/^- /, '')) : [e.message];
  }
  const errs = [];
  for (const f of fontFiles(brand, { look: true })) {
    if (!existsSync(f.src)) errs.push(`font file for ${f.family} ${f.weight} not found: ${f.src}`);
  }
  if (!brand.id || !/^[a-z0-9][a-z0-9-]*$/.test(brand.id)) errs.push(`id must be lower-case letters, digits and dashes, got ${JSON.stringify(brand.id)}`);
  return errs;
}

export function useBrand(id, { home = elmoHome() } = {}) {
  if (!/^[a-z0-9][a-z0-9-]*$/.test(String(id))) throw new Error(`Brand id must be lower-case letters, digits and dashes, got "${id}"`);
  // Same lookup as the kit (<home>/brands/<id>, then the shipped brands); throws "Brand not found" or the validation errors.
  const own = join(home, 'brands', id, 'brand.json');
  loadBrand(existsSync(own) ? own : id);
  const cfg = join(home, 'config.json');
  let data = {};
  if (existsSync(cfg)) {
    try { data = JSON.parse(readFileSync(cfg, 'utf8')); } catch (e) { throw new Error(`${cfg} is not valid JSON (${e.message}); fix or remove it first`); }
  }
  mkdirSync(home, { recursive: true });
  writeFileSync(cfg, `${JSON.stringify({ ...data, activeBrand: id }, null, 2)}\n`);
  return cfg;
}

// Settings the reel skill saves from its questions (the last answer is offered first next time).
const REPO_BRANDS = join(REPO_ROOT, 'brands');
const SETTABLE = ['reel.proofLabel', 'reel.clipSound'];

// Writes one setting into the person's own brand.json. `brand` is an id or path; without it the active brand is used.
export function setBrandValue(key, value, { brand, home = elmoHome() } = {}) {
  if (!SETTABLE.includes(key)) throw new Error(`I can only save these settings: ${SETTABLE.join(', ')}. Got "${key}".`);
  let file;
  if (brand) file = brandFilePath(brand);
  else {
    // The brand you chose in setup (not a reel's frozen copy), so the answer is the default for every reel.
    const cfg = join(home, 'config.json');
    let active;
    try { active = JSON.parse(readFileSync(cfg, 'utf8')).activeBrand; } catch { /* no config */ }
    if (!active) throw new Error('You have no brand of your own yet, so there is nowhere to save this. Run /elmo-edit:brand first, or pass --brand <id|path>.');
    file = brandFilePath(active);
  }
  if (resolve(file).startsWith(join(REPO_BRANDS, ''))) throw new Error('That is the shipped example brand, which I will not change. Make your own with /elmo-edit:brand, then save this again.');
  const old = readFileSync(file, 'utf8');
  let raw;
  try { raw = JSON.parse(old); } catch (e) { throw new Error(`Cannot read ${file}: ${e.message}`); }
  const [group, name] = key.split('.');
  raw[group] = { ...(raw[group] ?? {}), [name]: value };
  // Atomic: write a temp file beside it, then rename over the brand, so a crash never leaves half a file.
  const swap = (text) => { const tmp = `${file}.tmp-${process.pid}`; writeFileSync(tmp, text); renameSync(tmp, file); };
  swap(`${JSON.stringify(raw, null, 2)}\n`);
  const errs = validateBrandPath(file);
  if (errs.length) {
    swap(old); // put the brand back exactly as it was
    throw new Error(`Not saved: ${errs.join('; ')}`);
  }
  return file;
}

export function parseZone(s) {
  const m = String(s).split(',').map((x) => Number(x.trim()));
  if (m.length !== 2 || !m.every(Number.isFinite) || !(m[0] >= 0 && m[0] < m[1])) throw new Error(`--zone must be two numbers top,bottom with top < bottom, got "${s}"`);
  return m;
}

// ffmpeg filter for the face-check frame: 1080 wide, zone shaded, zone edges and caption line drawn.
export function faceFilter(zone, captionY) {
  const [a, b] = zone.map((n) => Math.round(n));
  return [
    'scale=1080:-2:flags=lanczos',
    `drawbox=x=0:y=${a}:w=iw:h=${b - a}:color=red@0.28:t=fill`,
    `drawbox=x=0:y=${a}:w=iw:h=${b - a}:color=red@0.9:t=6`,
    `drawbox=x=0:y=${Math.round(captionY) - 3}:w=iw:h=6:color=yellow@0.9:t=fill`,
  ].join(',');
}

export async function faceCheck(clip, { zone, captionY, brand: brandArg, at, out = 'face-check.jpg' } = {}) {
  const src = resolve(clip);
  if (!existsSync(src)) throw new Error(`Clip not found: ${src}`);
  const brand = loadBrand(brandArg);
  const z = zone ? parseZone(zone) : brand.layout.faceZone;
  const capY = captionY != null ? Number(captionY) : brand.layout.captionY;
  if (!Number.isFinite(capY) || capY < 0) throw new Error('--caption-y must be a row number, 0 or more');
  const info = await probe(src);
  const t = at != null ? Number(at) : Math.min(2, Math.max(0, info.duration / 2));
  if (!(t >= 0)) throw new Error('--at must be a number of seconds, 0 or more');
  const warnings = [];
  const { width: w, height: h } = info; // display size: probe already accounts for rotation
  if (w > h) warnings.push(`this clip is landscape (${w}x${h}); the face zone is for vertical 9:16 reels, so use a clip filmed the usual vertical way`);
  const frameH = Math.round((1080 * h) / w);
  if (z[1] > frameH) warnings.push(`the zone bottom (${z[1]}) is below the frame, which is ${frameH} rows tall at 1080 wide`);
  if (capY > frameH) warnings.push(`the caption row (${capY}) is below the frame, which is ${frameH} rows tall at 1080 wide`);
  const dest = resolve(out);
  mkdirSync(dirname(dest), { recursive: true });
  await run(['-v', 'error', '-y', '-ss', String(t), '-i', src, '-frames:v', '1', '-vf', faceFilter(z, capY), '-q:v', '3', dest]);
  return { out: dest, zone: z, captionY: capY, at: t, warnings };
}

export async function main(argv) {
  const [sub, ...rest] = argv;
  let parsed;
  try {
    parsed = parseArgs({
      args: rest,
      options: { zone: { type: 'string' }, 'caption-y': { type: 'string' }, brand: { type: 'string' }, at: { type: 'string' }, out: { type: 'string' }, help: { type: 'boolean' } },
      allowPositionals: true,
      strict: true,
    });
  } catch (e) { console.error(`${e.message}\n${USAGE}`); return 1; }
  const { values: v, positionals: p } = parsed;
  if (v.help || sub === '--help') { console.log(USAGE); return 0; }
  try {
    if (sub === 'validate' && p.length === 1) {
      const errs = validateBrandPath(p[0]);
      if (errs.length) { console.error(`Brand has ${errs.length} problem(s):\n- ${errs.join('\n- ')}`); return 1; }
      console.log(`brand ok: ${resolve(p[0])}`);
      return 0;
    }
    if (sub === 'use' && p.length === 1) {
      const cfg = useBrand(p[0]);
      console.log(`active brand is now ${p[0]} (${cfg})`);
      return 0;
    }
    if (sub === 'set' && p.length === 2) {
      const file = setBrandValue(p[0], p[1], { brand: v.brand });
      console.log(`saved ${p[0]} = ${p[1]} in ${file}`);
      return 0;
    }
    if (sub === 'face' && p.length === 1) {
      const r = await faceCheck(p[0], { zone: v.zone, captionY: v['caption-y'], brand: v.brand, at: v.at, out: v.out });
      for (const w of r.warnings) console.warn(`WARNING: ${w}`);
      console.log(`wrote ${r.out} (frame at ${r.at}s; face zone y ${r.zone.join(' to ')} on the 1080-wide grid shaded red; caption row ${r.captionY} yellow)`);
      return 0;
    }
  } catch (e) { console.error(e.message); return 1; }
  console.error(USAGE);
  return 1;
}

if (isMain(import.meta.url)) process.exitCode = await main(process.argv.slice(2));
