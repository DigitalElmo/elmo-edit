#!/usr/bin/env node
// Makes a reel folder next to the clip from a copy of this kit.
//
//   node elmo.mjs new <clip> [--title "..."] [--brand <id|path>] [--out <folder>] [--suffix] [--skip-install]
//
// Creates <clipdir>/<slug>-edit/ (or <folder>/<slug>-edit/ with --out, for a clip whose folder must not be
// written to) (refuses an existing folder unless --suffix, which picks
// <slug>-edit-2, -3 ...), copies the kit into it (no node_modules, renders, built pages, extras,
// lock files), writes reel.json, a brand snapshot in brand/ (so the reel re-renders the same even
// if the brand changes later) and a graphics/timeline.json skeleton sized from the clip, then runs
// npm ci there. The clip is only read (ffprobe); it is never moved, copied or re-encoded.
import { cpSync, existsSync, mkdirSync, copyFileSync, rmSync, writeFileSync, statSync } from 'node:fs';
import { basename, dirname, extname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { spawn } from 'node:child_process';
import { parseArgs } from 'node:util';
import { isMain } from '../graphics/engine/args.mjs';
import { KIT_ROOT, slugify } from './lib/paths.mjs';
import { loadBrand, exampleBrandNotice, warnIfExampleBrand, EXAMPLE_MARKER } from './lib/brand.mjs';
import { probe } from './lib/ffmpeg.mjs';
import { makeManifest, writeManifest, MANIFEST } from './lib/manifest.mjs';
import { npmCliScript } from './lib/hf.mjs';

export const USAGE = 'Usage: node elmo.mjs new <clip> [--title "..."] [--brand <id|path>] [--out <folder>] [--suffix] [--skip-install]\n  --out <folder>  make the reel folder inside <folder> instead of next to the clip (the clip is still only read)';
export const COMPRESSED_WARNING = 'This looks compressed. Ask for the camera original if you have it.';
const MIN_BITRATE = 8_000_000;

// Paths (relative to the kit, '/'-separated) that never go into a reel.
const EXCLUDE = new Set([
  'graphics/renders', 'graphics/index.html', 'graphics/assets', 'graphics/.hyperframes', 'graphics/.render.lock',
  'graphics/proof', 'graphics/timeline.json', 'sfx/extras', 'brand', 'demo', 'cut', 'out', 'reel.json',
  'tools/docs.mjs', // writes the plugin's skill reference; meaningless inside a reel
]);

export function shouldCopy(rel) {
  if (!rel) return true;
  const parts = rel.split(/[\\/]+/);
  if (parts.includes('node_modules') || parts.at(-1) === '.render.lock') return false;
  for (let i = 1; i <= parts.length; i++) if (EXCLUDE.has(parts.slice(0, i).join('/'))) return false;
  return true;
}

// Same no-shell approach as hf.mjs: on Windows run npm's own npm-cli.js with node.
export function npmCommand(args, platform = process.platform, opts = {}) {
  if (platform === 'win32') {
    return { cmd: opts.execPath ?? process.execPath, args: [npmCliScript('npm-cli.js', opts), ...args] };
  }
  return { cmd: 'npm', args };
}

export function npmInstall(dir) {
  const verb = existsSync(join(dir, 'package-lock.json')) ? 'ci' : 'install';
  const { cmd, args } = npmCommand([verb, '--no-audit', '--no-fund']);
  return new Promise((res, rej) => {
    const child = spawn(cmd, args, { cwd: dir, stdio: ['ignore', 'pipe', 'pipe'] });
    let log = '';
    child.stdout.on('data', (d) => (log += d));
    child.stderr.on('data', (d) => (log += d));
    child.on('error', (e) => rej(new Error(`npm could not start: ${e.message}`)));
    child.on('close', (code) => (code === 0 ? res() : rej(new Error(`npm ${verb} failed in ${dir} (exit ${code})\n${log.slice(-2000)}`))));
  });
}

function pickDest(base, suffix) {
  if (!existsSync(base)) return base;
  if (!suffix) throw new Error(`${base} already exists. Pick another --title, remove the folder, or pass --suffix.`);
  for (let n = 2; ; n++) if (!existsSync(`${base}-${n}`)) return `${base}-${n}`;
}

// brand.json (minus the runtime `dir`) plus every font file the brand names, kept brand-relative.
export function snapshotBrand(brand, reelDir) {
  const snap = join(reelDir, 'brand');
  mkdirSync(snap, { recursive: true });
  const { dir, ...data } = structuredClone(brand);
  for (const [role, f] of Object.entries(data.fonts ?? {})) {
    if (!f?.file) continue;
    const src = isAbsolute(f.file) ? f.file : join(dir, f.file);
    if (!existsSync(src)) throw new Error(`Brand font not found: ${src}`);
    // Prefixed by role (fonts/display-x.woff2) so two fonts with the same file name cannot collide.
    const rel = `fonts/${role}-${basename(src)}`;
    const dest = join(snap, ...rel.split('/'));
    mkdirSync(dirname(dest), { recursive: true });
    copyFileSync(src, dest);
    f.file = rel;
  }
  writeFileSync(join(snap, 'brand.json'), `${JSON.stringify(data, null, 2)}\n`);
  return snap;
}

const r3 = (n) => Math.round(n * 1000) / 1000;

// dest = the reel folder itself (the demo); parent = the folder the <slug>-edit folder goes in (--out).
export async function createReel(clipArg, { title, brand: brandArg, suffix = false, skipInstall = false, dest, parent, overwrite = false, quiet = false, kitRoot = KIT_ROOT } = {}) {
  const clip = resolve(clipArg);
  if (!existsSync(clip) || !statSync(clip).isFile()) throw new Error(`Clip not found: ${clip}`);
  const info = await probe(clip);
  const brand = loadBrand(brandArg);
  const name = title?.trim() || basename(clip, extname(clip));
  let dir = dest ? resolve(dest) : join(parent ? resolve(parent) : dirname(clip), `${slugify(name)}-edit`);
  if (dest && overwrite && existsSync(dir)) {
    // Only ever replaces an earlier reel folder (the demo's work folder), never anything else.
    if (!existsSync(join(dir, MANIFEST))) throw new Error(`Refusing to replace ${dir}: it is not a reel folder (no ${MANIFEST})`);
    rmSync(dir, { recursive: true, force: true });
  }
  dir = pickDest(dir, suffix);

  const warnings = [];
  if (Number.isFinite(info.bitRate) && info.bitRate < MIN_BITRATE) {
    warnings.push(`${COMPRESSED_WARNING} (${(info.bitRate / 1e6).toFixed(1)} Mbps)`);
  }

  mkdirSync(dirname(dir), { recursive: true });
  cpSync(kitRoot, dir, { recursive: true, filter: (src) => shouldCopy(relative(kitRoot, src).split(sep).join('/')) });
  const snap = snapshotBrand(brand, dir);
  // Remember that the example brand was only the default, so later renders in this reel keep the notice.
  if (exampleBrandNotice(brandArg, { kitRoot })) writeFileSync(join(snap, EXAMPLE_MARKER), 'example brand reached by default\n');
  const manifest = makeManifest({ clip, title: name, brand: brand.id ?? 'default', kitRoot });
  writeManifest(dir, manifest);
  const timeline = { title: name, width: info.width, height: info.height, fps: info.fps, duration: r3(info.duration), items: [] };
  mkdirSync(join(dir, 'graphics'), { recursive: true });
  writeFileSync(join(dir, 'graphics', 'timeline.json'), `${JSON.stringify(timeline, null, 1)}\n`);

  if (!skipInstall) {
    if (!quiet) console.log('installing the kit packages (npm ci) ...');
    await npmInstall(dir);
  }
  return { dir, manifest, info, warnings };
}

export function nextSteps(r) {
  const q = (p) => `"${p}"`;
  return [
    `Reel folder: ${r.dir}`,
    `Clip: ${r.info.width}x${r.info.height}, ${r.info.fps} fps, ${r.info.duration.toFixed(2)}s${r.info.hdr !== 'none' ? `, HDR ${r.info.hdr}` : ''}`,
    'Next, from inside the reel folder:',
    `  cd ${q(r.dir)}`,
    `  node tools/elmo.mjs transcribe ${q(r.manifest.clip)}`,
    `  node tools/elmo.mjs cut plan ${q(r.manifest.clip)} --words cut/words.json --out cut/cutlist.json`,
    `  node tools/elmo.mjs cut render ${q(r.manifest.clip)} --cutlist cut/cutlist.json`,
    '  then fill in graphics/timeline.json, render alpha, proof and encode.',
  ].join('\n');
}

export async function main(argv) {
  let parsed;
  try {
    parsed = parseArgs({
      args: argv,
      options: {
        title: { type: 'string' }, brand: { type: 'string' }, out: { type: 'string' }, suffix: { type: 'boolean' },
        'skip-install': { type: 'boolean' }, help: { type: 'boolean' },
      },
      allowPositionals: true,
      strict: true,
    });
  } catch (e) { console.error(`${e.message}\n${USAGE}`); return 1; }
  const { values: v, positionals: p } = parsed;
  if (v.help) { console.log(USAGE); return 0; }
  if (p.length !== 1) { console.error(USAGE); return 1; }
  try {
    warnIfExampleBrand(v.brand);
    const r = await createReel(p[0], { title: v.title, brand: v.brand, parent: v.out, suffix: v.suffix, skipInstall: v['skip-install'] });
    for (const w of r.warnings) console.warn(`WARNING: ${w}`);
    console.log(nextSteps(r));
    return 0;
  } catch (e) {
    console.error(e.message);
    return 1;
  }
}

if (isMain(import.meta.url)) process.exitCode = await main(process.argv.slice(2));
