import { existsSync, readFileSync, statSync } from 'node:fs';
import { join, resolve, basename, isAbsolute, dirname, extname } from 'node:path';
import { KIT_ROOT, REPO_ROOT, elmoHome, slugify } from './paths.mjs';
import { LANDSCAPE } from '../../graphics/engine/scale.mjs';

export const DEFAULT_BRAND = {
  id: 'default',
  name: 'Default',
  handle: '',
  locale: 'en-AU',
  links: {},
  colors: {
    ink: '#0E1A3A',
    primary: '#2447FF',
    highlight: '#FFE14D',
    alert: '#FF4F2E',
    good: '#3DD68C',
    paper: '#EEF0FB',
    key: '#FF00FF',
    text: '#FFFFFF',
  },
  fonts: {
    display: { family: 'Inter Tight', package: 'inter-tight', weights: [800] },
    body: { family: 'Inter', package: 'inter', weights: [500, 700] },
    mono: { family: 'JetBrains Mono', package: 'jetbrains-mono', weights: [700] },
    accent: { family: 'Anton', package: 'anton', weights: [400] },
  },
  canvas: { width: 1080, height: 1920, fps: 30 },
  layout: {
    safeWidth: 884,
    shadow: 14,
    faceZone: [600, 1230],
    cardZone: { top: 220, lower: 1450, center: 220 },
    captionY: 1250,
    splitCaptionY: 868,
  },
  captions: { maxWords: 3, maxChars: 18, gap: 0.4, case: 'upper', keepCase: [] },
  endcard: { verb: 'COMMENT', sub: '' },
  reel: { proofLabel: 'Receipts', clipSound: 'muted' },
};

const COLOR_KEYS = ['ink', 'primary', 'highlight', 'alert', 'good', 'paper', 'key', 'text'];
const FONT_KEYS = ['display', 'body', 'mono', 'accent'];
const HEX = /^#[0-9a-fA-F]{6}$/;

const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v);

function deepMerge(base, over) {
  const out = structuredClone(base);
  for (const [k, v] of Object.entries(over ?? {})) {
    out[k] = isObj(v) && isObj(out[k]) ? deepMerge(out[k], v) : structuredClone(v);
  }
  return out;
}

// Problems with one font entry ({ family, weights, package | file }); `path` names it in the message.
function fontErrors(f, path) {
  if (!f || typeof f.family !== 'string' || !f.family.trim()) return [`${path} needs a family`];
  if (!Array.isArray(f.weights) || !f.weights.length) return [`${path} needs a weights list`];
  if (!f.package && !f.file) return [`${path} needs a package or a file`];
  return [];
}

// The long-form look (brand.longform.look): how landscape cards are drawn. Each person designs their
// own (look designer); no look ships in DEFAULT_BRAND. Sizes are design px on the 1920 grid.
export const LOOK_SHAPES = ['box', 'pill', 'bar', 'none'];
export const LOOK_MOTIONS = ['slide', 'fade', 'pop', 'wipe', 'draw'];
export const LOOK_NAME_POSITIONS = ['bl', 'br', 'tl', 'tr'];
export const LOOK_CHAPTER_POSITIONS = ['left', 'centre'];
const LOOK_COLOUR_KEYS = ['bg', 'ink', 'accent', 'panelBg'];
const LOOK_FONT_KEYS = ['display', 'body', 'mono'];
const LOOK_HEX = /^#[0-9a-fA-F]{6}([0-9a-fA-F]{2})?$/;

export const NO_LOOK_MESSAGE = "This brand has no long-form look yet, so landscape cards don't know their colours, fonts or shapes. "
  + 'Run the look designer first: `node tools/elmo.mjs looks preview` shows the starting looks on your own footage, '
  + 'then `node tools/elmo.mjs looks save <look>` puts the one you pick into your brand (or ask Claude to design one from a description).';

const oneOf = (list) => {
  const qs = list.map((v) => `"${v}"`);
  return qs.length > 1 ? `${qs.slice(0, -1).join(', ')} or ${qs.at(-1)}` : qs[0];
};

function enumError(v, list, path) {
  if (v === undefined) return [`${path} is missing: choose one of ${oneOf(list)}`];
  return list.includes(v) ? [] : [`${path} must be one of ${oneOf(list)}, got ${JSON.stringify(v)}`];
}

// Plain-English problems with a look; empty means it can be used. Every message names the field.
export function validateLook(look) {
  const P = 'longform.look';
  if (!isObj(look)) return [`${P} must be a set of settings (name, panel, colours, fonts, motion, positions), got ${JSON.stringify(look)}`];
  const errs = [];
  if (typeof look.name !== 'string' || !look.name.trim()) errs.push(`${P}.name needs a name (a short label such as "Clean editorial")`);
  const panel = look.panel;
  if (!isObj(panel)) errs.push(`${P}.panel is missing (shape, radius, border, blur)`);
  else {
    errs.push(...enumError(panel.shape, LOOK_SHAPES, `${P}.panel.shape`));
    for (const k of ['radius', 'border', 'blur']) {
      const v = panel[k];
      if (!(typeof v === 'number' && Number.isFinite(v) && v >= 0)) errs.push(`${P}.panel.${k} must be a number, 0 or more (px on the 1920-wide design), got ${JSON.stringify(v)}`);
    }
  }
  const colours = look.colours;
  if (!isObj(colours)) errs.push(`${P}.colours is missing (${LOOK_COLOUR_KEYS.join(', ')})`);
  else {
    for (const k of LOOK_COLOUR_KEYS) {
      const v = colours[k];
      if (v === undefined) errs.push(`${P}.colours.${k} is missing`);
      else if (typeof v !== 'string' || !LOOK_HEX.test(v)) errs.push(`${P}.colours.${k} must be a hex colour like #1A2B3C (or #1A2B3CCC to make it see-through), got ${JSON.stringify(v)}`);
    }
  }
  const fonts = look.fonts;
  if (!isObj(fonts)) errs.push(`${P}.fonts is missing (${LOOK_FONT_KEYS.join(', ')})`);
  else for (const k of LOOK_FONT_KEYS) errs.push(...fontErrors(fonts[k], `${P}.fonts.${k}`));
  errs.push(...enumError(look.motion, LOOK_MOTIONS, `${P}.motion`));
  const pos = look.positions;
  if (!isObj(pos)) errs.push(`${P}.positions is missing (name, chapter)`);
  else {
    errs.push(...enumError(pos.name, LOOK_NAME_POSITIONS, `${P}.positions.name`));
    errs.push(...enumError(pos.chapter, LOOK_CHAPTER_POSITIONS, `${P}.positions.chapter`));
  }
  return errs;
}

export function validateBrand(b) {
  const errs = [];
  for (const k of COLOR_KEYS) {
    const v = b?.colors?.[k];
    if (v === undefined) errs.push(`colors.${k} is missing`);
    else if (typeof v !== 'string' || !HEX.test(v)) errs.push(`colors.${k} must be a #RRGGBB hex colour, got ${JSON.stringify(v)}`);
  }
  for (const k of FONT_KEYS) errs.push(...fontErrors(b?.fonts?.[k], `fonts.${k}`));
  const h = b?.canvas?.height;
  const fz = b?.layout?.faceZone;
  if (!Array.isArray(fz) || fz.length !== 2 || !fz.every(Number.isFinite) || !(fz[0] < fz[1]) || fz[0] < 0 || fz[1] > h) {
    errs.push(`layout.faceZone must be [a, b] with 0 <= a < b <= canvas.height (${h}), got ${JSON.stringify(fz)}`);
  }
  for (const k of ['width', 'height', 'fps']) {
    if (!(b?.canvas?.[k] > 0)) errs.push(`canvas.${k} must be a positive number`);
  }
  for (const k of ['safeWidth', 'shadow']) {
    if (!Number.isFinite(b?.layout?.[k])) errs.push(`layout.${k} must be a number`);
  }
  // A look is optional (vertical reels never need one); when present it must be complete.
  if (b?.longform != null) {
    if (!isObj(b.longform)) errs.push(`longform must be a set of settings, got ${JSON.stringify(b.longform)}`);
    else if (b.longform.look != null) errs.push(...validateLook(b.longform.look));
  }
  // The last answers given while making a reel (saved by `brand set`, offered first next time).
  if (b?.reel != null) {
    if (!isObj(b.reel)) errs.push(`reel must be a set of settings, got ${JSON.stringify(b.reel)}`);
    else {
      const { proofLabel: pl, clipSound: cs } = b.reel;
      if (pl != null && (typeof pl !== 'string' || !pl.trim() || pl.length > 24)) errs.push(`reel.proofLabel must be a short word or two (up to 24 letters), got ${JSON.stringify(pl)}`);
      if (cs != null && cs !== 'muted' && cs !== 'keep') errs.push(`reel.clipSound must be "muted" or "keep", got ${JSON.stringify(cs)}`);
    }
  }
  return errs;
}

function readBrandFile(file) {
  let raw;
  try { raw = JSON.parse(readFileSync(file, 'utf8')); } catch (e) {
    throw new Error(`Cannot read brand file ${file}: ${e.message}`);
  }
  return raw;
}

// Resolution order:
//   1. explicit argument: a path (has a separator or ends in .json) or an id looked up in
//      <ELMO_HOME>/brands/<id> then <repo>/brands/<id>
//   2. reel snapshot <kitRoot>/brand/brand.json (written when a reel copy of the kit is made)
//   3. activeBrand in <ELMO_HOME>/config.json (as an id, same lookup as 1)
//   4. the shipped example brand <repo>/brands/digital-elmo
// kitRoot / repoRoot are injectable for tests.
function resolveBrandFile(idOrPath, { kitRoot = KIT_ROOT, repoRoot = REPO_ROOT } = {}) {
  const home = elmoHome();
  const asFile = (p) => {
    if (!existsSync(p)) return null;
    return statSync(p).isDirectory() ? join(p, 'brand.json') : p;
  };
  const shipped = (id) => join(repoRoot, 'brands', id, 'brand.json');
  const fromId = (id) => {
    for (const p of [join(home, 'brands', id, 'brand.json'), shipped(id)]) if (existsSync(p)) return p;
    return null;
  };
  if (idOrPath) {
    // A bare word is always an id; only something that looks like a path is read as one.
    const looksLikePath = /[\\/]/.test(idOrPath) || idOrPath.toLowerCase().endsWith('.json');
    const found = looksLikePath ? asFile(resolve(idOrPath)) : fromId(idOrPath);
    if (found && existsSync(found)) return found;
    throw new Error(`Brand not found: ${idOrPath}`);
  }
  const snapshot = join(kitRoot, 'brand', 'brand.json');
  if (existsSync(snapshot)) return snapshot;
  const cfg = join(home, 'config.json');
  if (existsSync(cfg)) {
    let active;
    try { active = JSON.parse(readFileSync(cfg, 'utf8')).activeBrand; } catch { /* ignore bad config */ }
    if (active) {
      const p = fromId(active);
      if (!p) throw new Error(`Brand not found: ${active}`);
      return p;
    }
  }
  const fallback = shipped('digital-elmo');
  if (existsSync(fallback)) return fallback;
  throw new Error([
    'No brand found. Tried:',
    `- reel snapshot ${snapshot}`,
    `- activeBrand in ${cfg}`,
    `- shipped brand ${fallback}`,
    'Pass --brand <id|path> or set activeBrand in config.json.',
  ].join('\n'));
}

// The brand.json file the kit would use for idOrPath (same lookup as loadBrand), without loading it.
export const brandFilePath = (idOrPath, opts) => resolveBrandFile(idOrPath, opts);

export const EXAMPLE_BRAND_NOTICE = "You're using the example Digital Elmo brand \u2014 your videos will show @digital_elmo. Run /elmo-edit:brand to make your own.";
export const EXAMPLE_MARKER = '.example-default';

// The notice text when the brand in use is the shipped example reached only by default, else null.
// Not shown when a brand was named (--brand / "brand" in a carousel file, including digital-elmo),
// when activeBrand is set in <ELMO_HOME>/config.json (`brand use digital-elmo` is a deliberate choice),
// or when ELMO_EXAMPLE_BRAND_OK=1. A reel snapshot carries the answer in brand/.example-default,
// written by `new` when the reel was made from the default example brand. Running `brand use <that brand>`
// afterwards (activeBrand = the snapshot's id) makes it a deliberate choice and silences the notice in that
// reel too; choosing a different brand later leaves the notice on, because the reel still shows the example.
export function exampleBrandNotice(idOrPath, { kitRoot = KIT_ROOT, repoRoot = REPO_ROOT, env = process.env } = {}) {
  if (env.ELMO_EXAMPLE_BRAND_OK === '1' || idOrPath) return null;
  let active;
  try { active = JSON.parse(readFileSync(join(elmoHome(), 'config.json'), 'utf8')).activeBrand; } catch { /* no or bad config: ignore */ }
  const snapFile = join(kitRoot, 'brand', 'brand.json');
  if (existsSync(snapFile)) {
    if (!existsSync(join(kitRoot, 'brand', EXAMPLE_MARKER))) return null;
    let snapId = 'digital-elmo';
    try { snapId = JSON.parse(readFileSync(snapFile, 'utf8')).id ?? snapId; } catch { /* keep the example id */ }
    return active && active === snapId ? null : EXAMPLE_BRAND_NOTICE;
  }
  if (active) return null;
  return existsSync(join(repoRoot, 'brands', 'digital-elmo', 'brand.json')) ? EXAMPLE_BRAND_NOTICE : null;
}

export function warnIfExampleBrand(idOrPath, opts) {
  const n = exampleBrandNotice(idOrPath, opts);
  if (n) console.warn(`NOTICE: ${n}`);
  return n;
}

export function loadBrand(idOrPath, opts) {
  const file = resolveBrandFile(idOrPath, opts);
  const brand = deepMerge(DEFAULT_BRAND, readBrandFile(file));
  brand.dir = resolve(dirname(file));
  const errs = validateBrand(brand);
  if (errs.length) throw new Error(`Invalid brand ${file}:\n- ${errs.join('\n- ')}`);
  return brand;
}

export function safeLeft(brand) {
  return Math.round((brand.canvas.width - brand.layout.safeWidth - brand.layout.shadow) / 2);
}

// The brand's font files. With { look: true } (landscape renders) the long-form look's fonts are
// added after the brand's, so a look's fonts get bundled into the render the same way.
export function fontFiles(brand, { look = false } = {}) {
  const out = [];
  const entries = FONT_KEYS.map((k) => brand.fonts[k]);
  const lookFonts = look ? brand.longform?.look?.fonts : null;
  if (lookFonts) entries.push(...LOOK_FONT_KEYS.map((k) => lookFonts[k]).filter(Boolean));
  for (const f of entries) {
    for (const weight of f.weights) {
      let src;
      if (f.file) {
        src = isAbsolute(f.file) ? f.file : join(brand.dir, f.file);
      } else {
        src = join(KIT_ROOT, 'node_modules', '@fontsource', f.package, 'files', `${f.package}-latin-${weight}-normal.woff2`);
      }
      if (!out.some((o) => o.family === f.family && o.weight === weight)) out.push({ family: f.family, weight, src });
    }
  }
  return out;
}

// fontFiles plus a unique file name for each font inside the composition's assets/fonts/.
// Two different files with the same basename get the family slug as a prefix.
export function fontAssets(brand, opts) {
  const files = fontFiles(brand, opts);
  const count = new Map();
  for (const src of new Set(files.map((f) => f.src))) count.set(basename(src), (count.get(basename(src)) ?? 0) + 1);
  const seen = new Map();
  return files.map((f) => {
    const base = basename(f.src);
    let file = base;
    if (count.get(base) > 1) {
      const first = seen.get(base);
      if (first === undefined) seen.set(base, f.src);
      else if (first !== f.src) file = `${slugify(f.family)}-${base}`;
    }
    return { ...f, file };
  });
}

const FONT_FORMATS = { '.woff2': 'woff2', '.woff': 'woff', '.ttf': 'truetype', '.otf': 'opentype' };
const cssString = (s) => `'${String(s).replace(/[\\']/g, '\\$&')}'`;

// CSS custom properties and @font-face rules for a page. K scales design px to canvas px.
// orientation 'landscape' (K = width / 1920) also emits the long-form look as --lf-* variables (plus
// --lf-bg-solid, the bg without any see-through part, and --lf-weight-*), sets
// --safe-l / --safe-w to the title-safe box (titleSafe: the timeline's box in canvas px, used as written;
// default LANDSCAPE.titleSafe scaled by K) and bundles the look's fonts; it throws NO_LOOK_MESSAGE
// when the brand has no look. Any other orientation is the vertical output, unchanged.
export function brandCss(brand, { K = 1, orientation, titleSafe } = {}) {
  const landscape = orientation === 'landscape';
  const look = brand.longform?.look;
  if (landscape && !look) throw new Error(NO_LOOK_MESSAGE);
  const c = brand.colors;
  const q = cssString;
  const px = (n) => `${Math.round(n * K)}px`;
  const safe = landscape
    ? (titleSafe
      ? [`--safe-l:${Math.round(titleSafe.x)}px`, `--safe-w:${Math.round(titleSafe.w)}px`]
      : [`--safe-l:${px(LANDSCAPE.titleSafe.x)}`, `--safe-w:${px(LANDSCAPE.titleSafe.w)}`])
    : [`--safe-l:${px(safeLeft(brand))}`, `--safe-w:${px(brand.layout.safeWidth)}`];
  const lf = landscape
    ? [
      `--lf-bg:${look.colours.bg}`, `--lf-bg-solid:${look.colours.bg.slice(0, 7)}`, `--lf-ink:${look.colours.ink}`, `--lf-accent:${look.colours.accent}`, `--lf-panel-bg:${look.colours.panelBg}`,
      `--lf-font-display:${q(look.fonts.display.family)}, sans-serif`,
      `--lf-font-body:${q(look.fonts.body.family)}, sans-serif`,
      `--lf-font-mono:${q(look.fonts.mono.family)}, monospace`,
      `--lf-radius:${px(look.panel.radius)}`, `--lf-border:${px(look.panel.border)}`, `--lf-blur:${px(look.panel.blur)}`,
      // Weights the look actually bundles: display and mono at their heaviest, body text at its lightest
      // (body-strong at its heaviest), so the browser never fakes a bold.
      `--lf-weight-display:${Math.max(...look.fonts.display.weights)}`, `--lf-weight-body:${Math.min(...look.fonts.body.weights)}`,
      `--lf-weight-body-strong:${Math.max(...look.fonts.body.weights)}`, `--lf-weight-mono:${Math.max(...look.fonts.mono.weights)}`,
    ]
    : [];
  const root = [
    `--ink:${c.ink}`, `--primary:${c.primary}`, `--highlight:${c.highlight}`, `--alert:${c.alert}`,
    `--good:${c.good}`, `--paper:${c.paper}`, `--key:${c.key}`, `--text:${c.text}`,
    `--f-display:${q(brand.fonts.display.family)}, sans-serif`,
    `--f-body:${q(brand.fonts.body.family)}, sans-serif`,
    `--f-mono:${q(brand.fonts.mono.family)}, monospace`,
    `--f-accent:${q(brand.fonts.accent.family)}, sans-serif`,
    ...safe,
    ...lf,
  ].join(';');
  const faces = fontAssets(brand, { look: landscape }).map((f) => {
    const fmt = FONT_FORMATS[extname(f.file).toLowerCase()] ?? 'woff2';
    return `@font-face{font-family:${q(f.family)};font-weight:${f.weight};font-style:normal;font-display:block;src:url(${q(`assets/fonts/${f.file}`)}) format('${fmt}')}`;
  });
  return `:root{${root}}\n${faces.join('\n')}\n`;
}
