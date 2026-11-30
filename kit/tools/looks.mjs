#!/usr/bin/env node
// The long-form look designer. A "look" is how landscape (16:9) cards are drawn: panel shape, colours,
// fonts, motion and positions (brand.longform.look; see validateLook in lib/brand.mjs).
//
//   node elmo.mjs looks preview [--frame <picture>] [--out <folder>] [--brand <id|path>]
//       Draws the six starting looks (name card, chapter card and big numbers) over one of your own frames:
//       <out>/look-a.png ... look-f.png plus contact-sheet.png with every look labelled. Default out: ./looks.
//       With no --frame, a plain generated background is used (and it says so).
//   node elmo.mjs looks save <look-id|look file> [--brand <id|path>] [--set key=value ...]
//       Writes the look (with any tweaks) into the brand's brand.json as longform.look. Without --brand it
//       goes to the active brand, but never into the example brand that ships with the kit.
//   node elmo.mjs looks describe
//       Prints every look setting and its allowed values, for building a look from a description.
import { existsSync, mkdirSync, readFileSync, writeFileSync, renameSync, rmSync, copyFileSync, readdirSync } from 'node:fs';
import { join, resolve, dirname, isAbsolute, relative, sep, basename } from 'node:path';
import { parseArgs } from 'node:util';
import { KIT_ROOT, REPO_ROOT } from './lib/paths.mjs';
import {
  loadBrand, brandFilePath, validateLook, LOOK_SHAPES, LOOK_MOTIONS, LOOK_NAME_POSITIONS, LOOK_CHAPTER_POSITIONS,
} from './lib/brand.mjs';
import { build } from '../graphics/build.mjs';
import { renderPage } from '../graphics/engine/html.mjs';
import { hf } from './lib/hf.mjs';
import { run } from './lib/ffmpeg.mjs';

export const LOOKS_DIR = join(KIT_ROOT, 'presets', 'looks');
export const STARTING_LOOKS = ['look-a', 'look-b', 'look-c', 'look-d', 'look-e', 'look-f'];
export const USAGE = [
  'Usage: node elmo.mjs looks preview [--frame <picture>] [--out <folder>] [--brand <id|path>]',
  '       node elmo.mjs looks save <look-id|look file> [--brand <id|path>] [--set key=value ...]',
  '       node elmo.mjs looks describe',
].join('\n');

const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v);
const W = 1920;
const H = 1080;

export function readStartingLooks() {
  return Object.fromEntries(STARTING_LOOKS.map((id) => [id, JSON.parse(readFileSync(join(LOOKS_DIR, `${id}.json`), 'utf8'))]));
}

const lookList = () => Object.entries(readStartingLooks()).map(([id, l]) => `${id} (${l.name})`).join(', ');

// A starting look by id (look-a ... look-f) or a look file (JSON) by path.
export function loadLook(idOrPath) {
  const s = String(idOrPath ?? '');
  if (STARTING_LOOKS.includes(s)) return readStartingLooks()[s];
  const looksLikePath = /[\\/]/.test(s) || s.toLowerCase().endsWith('.json');
  if (!looksLikePath) throw new Error(`There's no starting look called "${s}". The starting looks are ${lookList()}.`);
  const file = resolve(s);
  if (!existsSync(file)) throw new Error(`I can't find the look file ${file}.`);
  let look;
  try { look = JSON.parse(readFileSync(file, 'utf8')); } catch (e) { throw new Error(`The look file ${file} isn't valid JSON: ${e.message}`); }
  // A whole brand.json is accepted too: its long-form look is used.
  return isObj(look?.longform?.look) ? look.longform.look : look;
}

const FONT_KEYS = ['display', 'body', 'mono'];
export const SET_KEYS = [
  'name', 'panel.shape', 'panel.radius', 'panel.border', 'panel.blur',
  'colours.bg', 'colours.ink', 'colours.accent', 'colours.panelBg',
  ...FONT_KEYS.flatMap((k) => ['family', 'package', 'file', 'weights'].map((f) => `fonts.${k}.${f}`)),
  'motion', 'positions.name', 'positions.chapter',
];
const NUMBER_KEYS = new Set(['panel.radius', 'panel.border', 'panel.blur']);

// A copy of `look` with each "key=value" tweak applied. Sizes become numbers, font weights a list
// ("400,700"); everything else is text. validateLook checks the result.
export function applySets(look, sets = []) {
  const out = structuredClone(look);
  for (const s of sets) {
    const i = String(s).indexOf('=');
    if (i <= 0) throw new Error(`--set needs key=value, got "${s}" (for example --set colours.accent=#FF3D7F)`);
    const key = s.slice(0, i).trim();
    const raw = s.slice(i + 1).trim();
    if (!SET_KEYS.includes(key)) throw new Error(`"${key}" isn't a look setting. You can set: ${SET_KEYS.join(', ')}.`);
    let value = raw;
    if (NUMBER_KEYS.has(key) && raw !== '' && Number.isFinite(Number(raw))) value = Number(raw);
    if (key.endsWith('.weights')) value = raw.split(',').map((w) => Number(w.trim()));
    const parts = key.split('.');
    let node = out;
    for (const p of parts.slice(0, -1)) {
      if (!isObj(node[p])) node[p] = {};
      node = node[p];
    }
    const last = parts.at(-1);
    node[last] = value;
    // A new package replaces a font file, so the package is what gets used.
    if (last === 'package') delete node.file;
  }
  return out;
}

// --- save --------------------------------------------------------------------------------------

const inside = (child, parent) => {
  const r = relative(parent, child);
  return r !== '' && !r.startsWith('..') && !isAbsolute(r);
};

export const EXAMPLE_REFUSAL = "Your active brand is the example Digital Elmo brand that ships with the kit, so I won't change it. "
  + 'Make your own brand with /elmo-edit:brand and run this again, or add --brand digital-elmo if you really mean to change the example.';

// Writes the look (tweaks applied) into the brand's brand.json as longform.look, replacing the file in
// one step (a temporary file renamed over it), so a failed write never leaves half a brand behind.
export function saveLook(idOrPath, { brand, sets = [], repoRoot = REPO_ROOT } = {}) {
  const look = applySets(loadLook(idOrPath), sets);
  const errs = validateLook(look);
  if (errs.length) throw new Error(`That look can't be saved:\n- ${errs.join('\n- ')}`);
  const file = brandFilePath(brand);
  if (!brand && inside(resolve(file), join(repoRoot, 'brands'))) throw new Error(EXAMPLE_REFUSAL);
  let raw;
  try { raw = JSON.parse(readFileSync(file, 'utf8')); } catch (e) { throw new Error(`I can't read the brand file ${file}: ${e.message}`); }
  raw.longform = { ...(isObj(raw.longform) ? raw.longform : {}), look };
  const tmp = join(dirname(file), `.${basename(file)}.${process.pid}.tmp`);
  writeFileSync(tmp, `${JSON.stringify(raw, null, 2)}\n`);
  renameSync(tmp, file);
  loadBrand(file); // the saved brand still loads
  return { file, look, warnings: missingFontWarnings(sets) };
}

// A --set font package that isn't installed in the kit: saved anyway (the user may install it next), but
// said plainly, because a render with that look stops at the missing font.
export function missingFontWarnings(sets = []) {
  const installed = new Set(installedFontPackages());
  return sets
    .map((s) => /^fonts\.\w+\.package=(.+)$/.exec(String(s))?.[1]?.trim())
    .filter((pkg) => pkg && !installed.has(pkg))
    .map((pkg) => `Heads up: the font package "${pkg}" isn't installed in the kit, so renders with this look will stop at a missing font. `
      + `Install it in the kit folder with npm install @fontsource/${pkg}, or pick an installed one: ${[...installed].join(', ')}.`);
}

// --- describe ------------------------------------------------------------------------------------

const quoted = (list) => list.map((v) => `"${v}"`).join(', ');

export function installedFontPackages() {
  const dir = join(KIT_ROOT, 'node_modules', '@fontsource');
  return existsSync(dir) ? readdirSync(dir).sort() : [];
}

export function describeText() {
  const looks = readStartingLooks();
  return [
    'A long-form look is saved in the brand as longform.look. Every setting:',
    '',
    'name             A short label, e.g. "Clean editorial".',
    `panel.shape      The card behind the text: ${quoted(LOOK_SHAPES)}.`,
    '                 box = a rectangle, pill = fully rounded, bar = a panel with a thick accent bar on one side, none = text only.',
    'panel.radius     Corner rounding of a box, in px on the 1920-wide frame (0 = square).',
    'panel.border     Accent border width in px (0 = no border).',
    'panel.blur       Soft shadow / glow size in px (0 = crisp). It also keeps cards that far in from the edge.',
    'colours.bg       Background colour (end screen, and the glow behind cards), #RRGGBB.',
    'colours.ink      Text colour, #RRGGBB.',
    'colours.accent   Highlight colour (borders, bars, small headings, units), #RRGGBB.',
    'colours.panelBg  Panel fill, #RRGGBB or #RRGGBBAA (the last two digits make it see-through, e.g. CC).',
    'fonts.display    Big text (names, titles, numbers): { "family", "package", "weights": [..] }.',
    'fonts.body       Ordinary text: same shape.',
    'fonts.mono       Small labels and headings: same shape.',
    '                 "package" is a Fontsource package name; a font file of your own goes in "file" (path from the brand folder).',
    `motion           How cards come in and leave: ${quoted(LOOK_MOTIONS)}.`,
    '                 slide = in from the side, fade = fades, pop = scales up with a bounce, wipe = revealed left to right, draw = revealed top to bottom.',
    `positions.name   Corner for the name card: ${quoted(LOOK_NAME_POSITIONS)} (bottom-left, bottom-right, top-left, top-right).`,
    `positions.chapter Chapter cards: ${quoted(LOOK_CHAPTER_POSITIONS)}.`,
    '',
    `Installed fonts (Fontsource packages ready to use): ${installedFontPackages().join(', ')}.`,
    '',
    'Starting looks:',
    ...Object.entries(looks).map(([id, l]) => `  ${id}  ${l.name}: ${l.panel.shape} panels, ${l.fonts.display.family} titles, ${l.colours.accent} accent, ${l.motion} motion.`),
    '',
    'Save one with: node elmo.mjs looks save <look-id|look file> [--brand <id>] [--set key=value ...]',
  ].join('\n');
}

// --- preview -------------------------------------------------------------------------------------

// A brand file holding `look`, with any font files made absolute so it can live in another folder.
function brandFileWithLook(base, look, file) {
  const b = structuredClone(base);
  for (const f of Object.values(b.fonts ?? {})) if (f?.file && !isAbsolute(f.file)) f.file = join(base.dir, f.file);
  delete b.dir;
  b.longform = { ...(b.longform ?? {}), look };
  writeFileSync(file, JSON.stringify(b));
  return file;
}

// The preview timeline: the name card in its corner, the chapter card in the middle, the big numbers in
// the band the name card leaves free.
export function previewTimeline(look, brand) {
  const numbersAt = look.positions.name.startsWith('t') ? 'bottom' : 'top';
  return {
    orientation: 'landscape', width: W, height: H, fps: 30, duration: 3,
    items: [
      { component: 'lf-name', start: 0, end: 3, props: { text: 'Your Name', sub: brand.handle || 'Host' } },
      { component: 'lf-chapter', start: 0, end: 3, props: { index: 2, total: 5, title: 'First impressions' } },
      { component: 'lf-bignum', start: 0, end: 3, props: { at: numbersAt, items: [{ value: 11.3, unit: 'mm', label: 'Thickness' }, { value: 4400, unit: 'mAh', label: 'Battery' }] } },
    ],
  };
}

async function snapshotAt(dir, t) {
  const out = join(dir, 'snap');
  await hf(['snapshot', dir, '--at', String(t), '--no-end', '--describe', 'false', '-o', out]);
  const png = readdirSync(out).find((f) => /^frame-\d+.*\.png$/.test(f));
  if (!png) throw new Error(`HyperFrames made no picture in ${out}`);
  return join(out, png);
}

const COVER = `scale=${W}:${H}:force_original_aspect_ratio=increase,crop=${W}:${H}`;

// The contact sheet: a small HyperFrames page with the six stills in a 3 x 2 grid, each labelled.
async function contactSheet(work, stills, looks, outFile) {
  const dir = join(work, 'sheet');
  mkdirSync(join(dir, 'assets', 'vendor'), { recursive: true });
  mkdirSync(join(dir, 'assets', 'fonts'), { recursive: true });
  copyFileSync(join(KIT_ROOT, 'node_modules', 'gsap', 'dist', 'gsap.min.js'), join(dir, 'assets', 'vendor', 'gsap.min.js'));
  for (const f of ['hyperframes.json', 'meta.json']) copyFileSync(join(KIT_ROOT, 'graphics', f), join(dir, f));
  const font = join(KIT_ROOT, 'node_modules', '@fontsource', 'inter', 'files', 'inter-latin-700-normal.woff2');
  copyFileSync(font, join(dir, 'assets', 'fonts', 'inter-700.woff2'));
  const tiles = stills.map((s, i) => {
    copyFileSync(s.file, join(dir, `${s.id}.png`));
    const l = looks[s.id];
    return `<figure class="tile"><img src="${s.id}.png" alt="" /><figcaption><b>${l.name}</b><span>${s.id}</span></figcaption></figure>`;
  });
  const css = `@font-face{font-family:'Sheet';font-weight:700;src:url('assets/fonts/inter-700.woff2') format('woff2')}
*{margin:0;padding:0;box-sizing:border-box}
#root{position:relative;width:${W}px;height:${H}px;overflow:hidden}
.grid{position:absolute;inset:0;padding:48px 60px;display:grid;grid-template-columns:repeat(3,1fr);gap:28px 36px;align-content:center;font-family:'Sheet',sans-serif}
.tile img{display:block;width:100%;aspect-ratio:16/9;border-radius:10px}
figcaption{display:flex;justify-content:space-between;align-items:baseline;margin-top:12px;color:rgb(238 240 245);font-size:28px}
figcaption span{font-size:20px;letter-spacing:.12em;text-transform:uppercase;color:rgb(150 156 170)}`;
  const page = renderPage({
    W, H, fps: 30, duration: 1, css, background: { css: 'rgb(18 20 26)', html: '' },
    body: `<div class="grid">${tiles.join('')}</div>`, js: '', source: 'looks preview',
  });
  writeFileSync(join(dir, 'index.html'), page);
  copyFileSync(await snapshotAt(dir, 0.5), outFile);
}

export async function previewLooks({ frame, out = 'looks', brand: brandArg, keep = false } = {}) {
  const dir = resolve(out);
  const work = join(dir, '.work');
  rmSync(work, { recursive: true, force: true });
  mkdirSync(work, { recursive: true });
  try {
    // The background: the user's frame, filled to 1920x1080, or a generated one.
    let generated = false;
    const bg = join(work, 'background.png');
    if (frame) {
      const src = resolve(frame);
      if (!existsSync(src)) throw new Error(`I can't find the frame ${src}.`);
      await run(['-v', 'error', '-y', '-i', src, '-frames:v', '1', '-vf', COVER, bg]);
    } else {
      generated = true;
      await run(['-v', 'error', '-y', '-f', 'lavfi', '-i', `gradients=s=${W}x${H}:c0=0x2d3340:c1=0x6b5a48:x0=0:y0=0:x1=${W}:y1=${H}:d=1`, '-frames:v', '1', '-vf', 'noise=alls=6:allf=u', bg]);
    }
    const base = loadBrand(brandArg);
    const looks = readStartingLooks();
    const stills = [];
    for (const id of STARTING_LOOKS) {
      const d = join(work, id);
      mkdirSync(d, { recursive: true });
      const brandFile = brandFileWithLook(base, looks[id], join(d, 'brand.json'));
      const tl = join(d, 'timeline.json');
      writeFileSync(tl, JSON.stringify(previewTimeline(looks[id], base)));
      const r = await build({ timeline: tl, brand: brandFile, bg: 'transparent', out: join(d, 'index.html') });
      if (r.errors.length) throw new Error(`The ${id} preview didn't build:\n- ${r.errors.join('\n- ')}`);
      const cards = await snapshotAt(d, 1.8);
      const file = join(dir, `${id}.png`);
      await run(['-v', 'error', '-y', '-i', bg, '-i', cards, '-filter_complex', '[0:v][1:v]overlay=0:0:format=auto', '-frames:v', '1', file]);
      stills.push({ id, name: looks[id].name, file });
    }
    const sheet = join(dir, 'contact-sheet.png');
    await contactSheet(work, stills, looks, sheet);
    return { dir, stills, sheet, generated };
  } finally {
    if (!keep) rmSync(work, { recursive: true, force: true });
  }
}

// --- CLI -----------------------------------------------------------------------------------------

export async function main(argv) {
  let v;
  let pos;
  try {
    ({ values: v, positionals: pos } = parseArgs({
      args: argv,
      options: {
        frame: { type: 'string' }, out: { type: 'string' }, brand: { type: 'string' },
        set: { type: 'string', multiple: true }, keep: { type: 'boolean' }, help: { type: 'boolean' },
      },
      allowPositionals: true,
      strict: true,
    }));
  } catch (e) {
    console.error(`${e.message}\n${USAGE}`);
    return 1;
  }
  const [sub, target] = pos;
  if (v.help) { console.log(USAGE); return 0; }
  try {
    if (sub === 'describe') {
      console.log(describeText());
      return 0;
    }
    if (sub === 'save') {
      if (!target) { console.error(`Which look? The starting looks are ${lookList()}.\n${USAGE}`); return 1; }
      const { file, look, warnings } = saveLook(target, { brand: v.brand, sets: v.set ?? [] });
      console.log(`Saved the "${look.name}" look into ${file}`);
      for (const w of warnings) console.error(`! ${w}`);
      return 0;
    }
    if (sub === 'preview') {
      if (!v.frame) console.log('No --frame given, so the looks are drawn over a plain generated background. Pass --frame <a still from your own video> to see them on your footage.');
      const r = await previewLooks({ frame: v.frame, out: v.out, brand: v.brand, keep: v.keep });
      for (const s of r.stills) console.log(`  ${s.id}  ${s.name}`);
      console.log(`Previews are in ${r.dir} (one picture per look, plus contact-sheet.png).`);
      return 0;
    }
    console.error(USAGE);
    return 1;
  } catch (e) {
    console.error(e.message);
    return 1;
  }
}
