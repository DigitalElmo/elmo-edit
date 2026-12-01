#!/usr/bin/env node
// Builds a HyperFrames composition (index.html + assets/) from a timeline, optional
// word timings and a brand.
//
//   node build.mjs --timeline <file> [--words <file>] [--brand <id|path>]
//                  [--bg transparent|key|grey|<video file>] [--out index.html]
//
// Every time and every bit of copy lives in the timeline JSON; this script turns it into
// HTML plus one paused GSAP timeline. --out defaults to index.html in this graphics project
// folder (the folder holding build.mjs), whatever the cwd.
// Invalid timelines print every problem and exit 1 without writing anything.
import { existsSync, mkdirSync, copyFileSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve, basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import { KIT_ROOT } from '../tools/lib/paths.mjs';
import { loadBrand, brandCss, fontAssets, safeLeft, NO_LOOK_MESSAGE } from '../tools/lib/brand.mjs';
import { parseArgs, isMain, USAGE } from './engine/args.mjs';
import { makeScale, scaleCss } from './engine/scale.mjs';
import { readJson, normalizeTimeline } from './engine/timeline.mjs';
import { validateTimeline, validateMedia } from './engine/validate.mjs';
import { buildCaptions, wordsFrom } from './engine/captions.mjs';
import { stageMedia, stageItems, stageAssets } from './engine/media.mjs';
import { probe } from '../tools/lib/ffmpeg.mjs';
import { esc, jsLiteral, makeIcons, placeholderBox, mediaHtml, wrapItem, renderPage, instantWrap } from './engine/html.mjs';
import { colorVar } from './engine/colors.mjs';
import { keepCaseList, caseHtml } from './engine/keepcase.mjs';
import { isSplit, panelHeight, panelParts, placeInPanel } from './engine/split.mjs';
import { COMPONENTS } from './components/index.mjs';
import { LF_FIT_JS } from './components/landscape/look.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const SOLID_BG = ['paper', 'primary', 'ink']; // solid brand colours (carousels)
const BG_KEYWORDS = new Set(['transparent', 'key', 'magenta', 'grey', 'gray', ...SOLID_BG]);

// Words file the build uses: the --words flag (relative to cwd), else the timeline's "words"
// (relative to the timeline). Returns an absolute path or null.
export function resolveWordsPath(wordsArg, T, tlDir) {
  return wordsArg ? resolve(wordsArg) : T.words ? resolve(tlDir, T.words) : null;
}

export function resolveBrand(argBrand, raw, tlDir) {
  if (argBrand) return loadBrand(argBrand);
  if (raw.brand) {
    const looksLikePath = /[\\/]/.test(raw.brand) || String(raw.brand).toLowerCase().endsWith('.json');
    return loadBrand(looksLikePath ? resolve(tlDir, raw.brand) : raw.brand);
  }
  return loadBrand();
}

function copyAssets(outDir, brand, { look = false } = {}) {
  const fonts = join(outDir, 'assets', 'fonts');
  const vendor = join(outDir, 'assets', 'vendor');
  mkdirSync(fonts, { recursive: true });
  mkdirSync(vendor, { recursive: true });
  for (const f of fontAssets(brand, { look })) {
    if (!existsSync(f.src)) throw new Error(`Font file not found for ${f.family} ${f.weight}: ${f.src}`);
    copyFileSync(f.src, join(fonts, f.file));
  }
  const gsap = join(KIT_ROOT, 'node_modules', 'gsap', 'dist', 'gsap.min.js');
  if (!existsSync(gsap)) throw new Error('gsap is not installed: run npm install in the kit folder');
  copyFileSync(gsap, join(vendor, 'gsap.min.js'));
  for (const f of ['hyperframes.json', 'meta.json']) {
    if (!existsSync(join(outDir, f))) copyFileSync(join(HERE, f), join(outDir, f));
  }
}

async function background(bg, opts, q, duration) {
  if (bg === 'transparent') return { css: 'transparent', html: '' };
  if (bg === 'key' || bg === 'magenta') return { css: 'var(--key)', html: '<div class="bg-fill bg-key"></div>' };
  if (bg === 'grey' || bg === 'gray') return { css: 'var(--preview-grey)', html: '<div class="bg-fill bg-grey"></div>' };
  if (SOLID_BG.includes(bg)) return { css: `var(--${bg})`, html: `<div class="bg-fill bg-${bg}"></div>` };
  const { rel } = await stageMedia(bg, { ...opts, keepAudio: true });
  return {
    css: 'var(--ink)',
    html: `<video id="bg-video" class="clip" src="${esc(rel)}" playsinline data-has-audio="true" data-start="0" data-duration="${q(duration)}" data-track-index="0" style="position:absolute;inset:0;width:100%;height:100%;object-fit:cover"></video>`,
  };
}

// base.css, then each shared style pack a used component names (`pack`, loaded once), the split panel
// styles (any split item, or igpost), then the per-component stylesheets. `sunset` (a split item with
// panel "sunset") loads the accent pack for its palette.
export function componentCss(used, { split = false, sunset = false, splitReceipt = false } = {}) {
  const parts = [readFileSync(join(HERE, 'styles', 'base.css'), 'utf8')];
  // Landscape (lf-*) cards share one stylesheet, authored on the 1920 grid.
  if (used.some((name) => COMPONENTS[name]?.orientation === 'landscape')) parts.push(readFileSync(join(HERE, 'styles', 'landscape.css'), 'utf8'));
  const packs = [...new Set([...used.map((name) => COMPONENTS[name]?.pack), sunset ? 'accent' : null].filter(Boolean))];
  for (const pack of packs) parts.push(readFileSync(join(HERE, 'styles', 'packs', `${pack}.css`), 'utf8'));
  if (split || used.includes('igpost')) parts.push(readFileSync(join(HERE, 'styles', 'split.css'), 'utf8'));
  if (splitReceipt) parts.push(readFileSync(join(HERE, 'styles', 'split-receipt.css'), 'utf8'));
  for (const name of used) {
    const f = join(HERE, 'styles', 'components', `${name}.css`);
    if (existsSync(f)) parts.push(readFileSync(f, 'utf8'));
  }
  return parts.join('\n');
}

// The context every component gets in render(item, ctx), before the per-item fields (idx, id, sel,
// media, credit, placeholder, asset, assetSize). Vertical timelines get exactly what they always had,
// plus orientation 'vertical', titleSafe null and look (the brand's long-form look, or null).
// (T itself carries no orientation key for vertical; ctx.orientation is the one to read.)
// Landscape (K = width / 1920): titleSafe is the title-safe box in canvas px, SAFE_L / SAFE_W are its
// x and width, and look is brand.longform.look (build() refuses a landscape timeline without one).
export function engineContext(T, brand) {
  const W = T.width;
  const H = T.height;
  const landscape = T.orientation === 'landscape';
  const { K, u, q } = makeScale({ width: W, fps: T.fps, orientation: T.orientation });
  const titleSafe = landscape ? T.zones.titleSafe : null;
  const keepCase = keepCaseList(T, brand);
  return {
    keepCase, kc: (text) => caseHtml(text, keepCase, esc),
    K, u, q, T, brand, W, H,
    SAFE_L: landscape ? titleSafe.x : u(safeLeft(brand)),
    SAFE_W: landscape ? titleSafe.w : u(brand.layout.safeWidth),
    zones: T.zones, esc, icons: makeIcons(u), colorVar, jsLiteral,
    orientation: landscape ? 'landscape' : 'vertical',
    titleSafe,
    look: brand.longform?.look ?? null,
  };
}

// Proof helpers: `only` renders just that item (captions off); `captionsOnly` renders just the
// captions; `noCaptions` renders every item without captions. They exist so proof.mjs can
// snapshot each layer on its own and measure it. `instantAll` draws every item fully on frame 0
// (entry tweens become end-state sets at 0; endless loops are kept): carousel cover slides. `noExit` drops every
// tl.exit tween so items stay to the last frame (carousel slides). `noPanels` leaves out the engine split panels (proof measures each card on its own).
// Build warnings ("  ! item 3 (receipt): ...") are printed unless `quiet`, and always returned as `warnings`, so a
// tool that builds the same timeline more than once prints them once.
export async function build({ timeline, words, brand: brandArg, bg, out, only, captionsOnly, noCaptions, instantAll, noExit, noPanels, quiet = false }) {
  const timelinePath = resolve(timeline);
  const tlDir = dirname(timelinePath);
  const raw = readJson(timelinePath, 'timeline');
  const brand = resolveBrand(brandArg, raw, tlDir);
  const T = normalizeTimeline(raw, brand);
  // A --bg video path is relative to cwd (like --timeline); a timeline "background" to the timeline.
  let BG = String(bg ?? T.background ?? 'key');
  if (!BG_KEYWORDS.has(BG)) BG = bg ? resolve(BG) : resolve(tlDir, BG);

  const errors = validateTimeline(T, COMPONENTS, { baseDir: tlDir });
  if (!BG_KEYWORDS.has(BG) && !existsSync(BG)) errors.push(`background video not found: ${BG}`);
  const wordsPath = resolveWordsPath(words, T, tlDir);
  if (wordsPath && !existsSync(wordsPath)) errors.push(`words file not found: ${wordsPath}`);
  if (!errors.length) errors.push(...await validateMedia(T, COMPONENTS, { baseDir: tlDir }));
  if (only != null && !T.items.some((it) => it.idx === only)) errors.push(`--only ${only}: the timeline has no item ${only} (0 to ${T.items.length - 1})`);
  const landscape = T.orientation === 'landscape';
  if (landscape && !brand.longform?.look) errors.push(NO_LOOK_MESSAGE);
  if (errors.length) return { errors };

  const base = engineContext(T, brand);
  const { W, H, K, u, q } = base;
  const outPath = resolve(out ?? join(HERE, 'index.html'));
  const outDir = dirname(outPath);
  mkdirSync(outDir, { recursive: true });
  copyAssets(outDir, brand, { look: landscape });

  const stageOpts = { baseDir: tlDir, outDir, W, H, fps: T.fps };
  const drawn = captionsOnly ? [] : only != null ? T.items.filter((it) => it.idx === only) : T.items;
  const staged = await stageItems(drawn, COMPONENTS, stageOpts);
  const assets = await stageAssets(drawn, COMPONENTS, stageOpts);
  const sizes = new Map();
  for (const src of assets.keys()) {
    try { const { width, height } = await probe(resolve(tlDir, src)); sizes.set(src, { width, height }); } catch { /* size stays unknown */ }
  }
  // Clip sizes for items that crop their b-roll (proofclip brollCrop): the crop is placed in the clip's own pixels.
  const brollSizes = new Map();
  for (const it of drawn) {
    if (!it.broll || !Array.isArray(it.brollCrop)) continue;
    try { const { width, height } = await probe(resolve(tlDir, it.broll)); brollSizes.set(it.idx, { width, height }); } catch { /* size stays unknown */ }
  }
  const bgParts = await background(BG, stageOpts, q, T.duration);

  const htmlParts = [];
  const jsParts = [];
  const warnings = [];
  const warn = (w) => { warnings.push(w); if (!quiet) console.warn(`  ! ${w}`); };
  const panelH = panelHeight(T, K);
  const panelHtml = []; // every split panel goes before every card, so a later panel never covers an earlier card
  let anySplit = false;
  let anySunset = false;
  let anySplitReceipt = false;
  for (const it of drawn) {
    const comp = COMPONENTS[it.component];
    const item = { ...it, props: { ...comp.defaults, ...(it.props ?? {}) } };
    if (isSplit(item)) {
      anySplit = true;
      if (it.component === 'receipt') anySplitReceipt = true;
      if (item.props.panel === 'sunset') anySunset = true;
      if (!comp.ownsSplitPanel) {
        const placed = placeInPanel(item, comp, { ...base, panelH, asset: (src) => assets.get(src), assetSize: (src) => sizes.get(src), brollSize: brollSizes.get(it.idx) });
        item.props = placed.props;
        for (const w of placed.warnings) warn(w);
        if (!noPanels) {
          const pp = panelParts(item, { q, u, panelH });
          panelHtml.push(pp.html);
          jsParts.push(instantAll ? instantWrap(pp.js) : pp.js);
        }
      }
    }
    const media = staged.get(it.idx);
    const ctx = {
      ...base,
      idx: it.idx,
      id: `it${it.idx}`,
      sel: `#it${it.idx}`,
      media: (opts) => mediaHtml(item, media, q, opts),
      brollSize: () => brollSizes.get(it.idx),
      credit: () => (item.credit ? `<div class="credit">${esc(item.credit)}</div>` : ''),
      placeholder: placeholderBox,
      asset: (src) => assets.get(src),
      assetSize: (src) => sizes.get(src),
    };
    const { html, js, warnings: itemWarnings } = comp.render(item, ctx);
    for (const w of itemWarnings ?? []) warn(w);
    // Only a wrapper whose component actually placed the timed <video> gives up its own timing.
    const ownsVideo = media?.kind === 'video' && html.includes(`id="it${it.idx}-v"`);
    htmlParts.push(wrapItem(item, comp.track, html, { ownsVideo, q }));
    if (js) jsParts.push(instantAll ? instantWrap(js) : js);
  }

  htmlParts.unshift(...panelHtml);
  // Landscape cards: the fit step that shrinks text which would overflow its box (once per page).
  if (drawn.some((it) => COMPONENTS[it.component]?.orientation === 'landscape')) jsParts.unshift(LF_FIT_JS);
  const wordList = wordsPath ? wordsFrom(readJson(wordsPath, 'words')) : [];
  const noCaps = only != null || noCaptions;
  const caps = noCaps ? { html: '', js: '' } : buildCaptions(wordList, T, { q, u, esc, kc: base.kc });
  if (caps.html) htmlParts.push(caps.html);
  if (caps.js) jsParts.push(caps.js);

  const used = [...new Set(drawn.map((it) => it.component))];
  const css = `${brandCss(brand, { K, orientation: T.orientation, titleSafe: base.titleSafe })}${scaleCss(componentCss(used, { split: anySplit, sunset: anySunset, splitReceipt: anySplitReceipt }), u)}`;
  const page = renderPage({
    W, H, fps: T.fps, duration: q(T.duration), css, background: bgParts,
    body: htmlParts.join('\n'), js: jsParts.join('\n'), source: basename(timelinePath), noExit,
  });
  writeFileSync(outPath, page);
  return { errors: [], warnings, outPath, summary: `${W}x${H} (x${K.toFixed(4)}), ${drawn.length} items, ${caps.html ? caps.html.split('\n').length : 0} caption chunks, ${T.duration}s, bg=${BG}` };
}

async function main(argv) {
  let args;
  try { args = parseArgs(argv); } catch (e) {
    console.error(`${e.message}\n${USAGE}`);
    return 1;
  }
  if (args.help || !args.timeline) {
    (args.help ? console.log : console.error)(USAGE);
    return args.help ? 0 : 1;
  }
  try {
    const r = await build(args);
    if (r.errors.length) {
      console.error(`Timeline has ${r.errors.length} problem(s):\n- ${r.errors.join('\n- ')}`);
      return 1;
    }
    console.log(`built ${r.outPath}: ${r.summary}`);
    return 0;
  } catch (e) {
    console.error(e.message);
    return 1;
  }
}

if (isMain(import.meta.url)) {
  process.exitCode = await main(process.argv.slice(2));
}
