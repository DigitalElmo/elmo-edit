import { existsSync, readFileSync, statSync } from 'node:fs';
import { join, resolve, basename, isAbsolute, dirname, extname } from 'node:path';
import { KIT_ROOT, REPO_ROOT, elmoHome, slugify } from './paths.mjs';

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
  captions: { maxWords: 3, maxChars: 18, gap: 0.4, case: 'upper' },
  endcard: { verb: 'COMMENT', sub: '' },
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

export function validateBrand(b) {
  const errs = [];
  for (const k of COLOR_KEYS) {
    const v = b?.colors?.[k];
    if (v === undefined) errs.push(`colors.${k} is missing`);
    else if (typeof v !== 'string' || !HEX.test(v)) errs.push(`colors.${k} must be a #RRGGBB hex colour, got ${JSON.stringify(v)}`);
  }
  for (const k of FONT_KEYS) {
    const f = b?.fonts?.[k];
    if (!f || typeof f.family !== 'string' || !f.family.trim()) errs.push(`fonts.${k} needs a family`);
    else if (!Array.isArray(f.weights) || !f.weights.length) errs.push(`fonts.${k} needs a weights list`);
    else if (!f.package && !f.file) errs.push(`fonts.${k} needs a package or a file`);
  }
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

export const EXAMPLE_BRAND_NOTICE = "You're using the example Digital Elmo brand \u2014 your videos will show @digital_elmo. Run /elmo-edit:brand to make your own.";
export const EXAMPLE_MARKER = '.example-default';

// The notice text when the brand in use is the shipped example reached only by default, else null.
// Not shown when a brand was named (--brand / "brand" in a carousel file, including digital-elmo),
// when activeBrand is set in <ELMO_HOME>/config.json (`brand use digital-elmo` is a deliberate choice),
// or when ELMO_EXAMPLE_BRAND_OK=1. A reel snapshot carries the answer in brand/.example-default,
// written by `new` when the reel was made from the default example brand.
export function exampleBrandNotice(idOrPath, { kitRoot = KIT_ROOT, repoRoot = REPO_ROOT, env = process.env } = {}) {
  if (env.ELMO_EXAMPLE_BRAND_OK === '1' || idOrPath) return null;
  if (existsSync(join(kitRoot, 'brand', 'brand.json'))) return existsSync(join(kitRoot, 'brand', EXAMPLE_MARKER)) ? EXAMPLE_BRAND_NOTICE : null;
  const cfg = join(elmoHome(), 'config.json');
  if (existsSync(cfg)) {
    try { if (JSON.parse(readFileSync(cfg, 'utf8')).activeBrand) return null; } catch { /* bad config: ignore */ }
  }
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

export function fontFiles(brand) {
  const out = [];
  for (const k of FONT_KEYS) {
    const f = brand.fonts[k];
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
export function fontAssets(brand) {
  const files = fontFiles(brand);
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

export function brandCss(brand, { K = 1 } = {}) {
  const c = brand.colors;
  const q = cssString;
  const px = (n) => `${Math.round(n * K)}px`;
  const root = [
    `--ink:${c.ink}`, `--primary:${c.primary}`, `--highlight:${c.highlight}`, `--alert:${c.alert}`,
    `--good:${c.good}`, `--paper:${c.paper}`, `--key:${c.key}`, `--text:${c.text}`,
    `--f-display:${q(brand.fonts.display.family)}, sans-serif`,
    `--f-body:${q(brand.fonts.body.family)}, sans-serif`,
    `--f-mono:${q(brand.fonts.mono.family)}, monospace`,
    `--f-accent:${q(brand.fonts.accent.family)}, sans-serif`,
    `--safe-l:${px(safeLeft(brand))}`, `--safe-w:${px(brand.layout.safeWidth)}`,
  ].join(';');
  const faces = fontAssets(brand).map((f) => {
    const fmt = FONT_FORMATS[extname(f.file).toLowerCase()] ?? 'woff2';
    return `@font-face{font-family:${q(f.family)};font-weight:${f.weight};font-style:normal;font-display:block;src:url(${q(`assets/fonts/${f.file}`)}) format('${fmt}')}`;
  });
  return `:root{${root}}\n${faces.join('\n')}\n`;
}
