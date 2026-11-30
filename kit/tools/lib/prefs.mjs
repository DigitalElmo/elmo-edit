// Long-form settings: asked once in setup, saved in <brand folder>/longform.json, learned from overrides.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve, relative, isAbsolute } from 'node:path';
import { REPO_ROOT } from './paths.mjs';

export const FILE = 'longform.json';
const HISTORY_MAX = 50;

export const LONGFORM_DEFAULTS = {
  version: 1,
  deadTime: 'skip-card',
  review: 'plan+draft',
  mic: 'auto',
  movement: 'subtle',
  uprightFit: 'blur',
  shortForm: { count: 5 },
  asmr: 'when-quiet',
  talkOver: 'separate',
  separator: null,
  music: 'own',
  colourMatch: 'auto',
  gear: { cameras: [], mics: [], luts: {} },
  asked: false,
  history: [],
};

// Allowed values (first = recommended default). Keys not listed here are validated by setPref itself.
export const CHOICES = {
  deadTime: ['skip-card', 'cut', 'timelapse'],
  review: ['plan+draft', 'plan', 'draft', 'none'],
  movement: ['subtle', 'lively', 'none'],
  uprightFit: ['blur', 'side', 'track', 'brand'],
  asmr: ['when-quiet', 'ask', 'never'],
  talkOver: ['separate', 'skip'],
  music: ['own', 'none'],
  colourMatch: ['auto', 'off'],
};

const clone = (v) => JSON.parse(JSON.stringify(v));
const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v);

function merge(base, over) {
  const out = clone(base);
  if (!isObj(over)) return out;
  for (const [k, v] of Object.entries(over)) out[k] = isObj(v) && isObj(out[k]) ? merge(out[k], v) : clone(v);
  return out;
}

export function readPrefs(brandDir) {
  const file = join(brandDir, FILE);
  let saved = {};
  if (existsSync(file)) {
    const text = readFileSync(file, 'utf8');
    if (text.trim()) {
      try { saved = JSON.parse(text); } catch { throw new Error(`Your long-form settings file is damaged and can't be read: ${file}. Fix it or delete it to start again.`); }
    }
  }
  const p = merge(LONGFORM_DEFAULTS, saved);
  p.version = 1;
  if (!Array.isArray(p.history)) p.history = [];
  return p;
}

export function writePrefs(brandDir, prefs) {
  writeFileSync(join(brandDir, FILE), `${JSON.stringify(prefs, null, 1)}\n`);
}

export function get(obj, path) {
  return path.split('.').reduce((o, k) => (o != null && Object.hasOwn(Object(o), k) ? o[k] : undefined), obj);
}

const BAD_SEGMENTS = ['__proto__', 'constructor', 'prototype'];
const kind = (v) => (Array.isArray(v) ? 'a list' : isObj(v) ? 'an object' : null);

export function setPref(prefs, key, value) {
  if (key === 'version' || key === 'history') throw new Error(`"${key}" is kept by the kit and can't be set by hand.`);
  if (CHOICES[key] && !CHOICES[key].includes(value)) {
    throw new Error(`"${value}" isn't a choice for ${key}. Pick one of: ${CHOICES[key].join(', ')}.`);
  }
  if (key === 'mic' && (typeof value !== 'string' || !value.trim())) {
    throw new Error('mic needs either "auto" or the name of your camera, e.g. mic "Sony ZV-E10".');
  }
  if (key === 'shortForm.count' && !(Number.isInteger(value) && value > 0)) {
    throw new Error(`shortForm.count must be a whole number of 1 or more, got ${JSON.stringify(value)}.`);
  }
  if (key === 'asked' && typeof value !== 'boolean') throw new Error('asked must be true or false.');
  const parts = String(key).split('.');
  if (parts.some((k) => !k || BAD_SEGMENTS.includes(k))) throw new Error(`"${key}" isn't a valid setting name.`);
  if (!Object.hasOwn(LONGFORM_DEFAULTS, parts[0])) {
    throw new Error(`There's no long-form setting called "${parts[0]}". Known settings: ${Object.keys(LONGFORM_DEFAULTS).filter((k) => k !== 'version' && k !== 'history').join(', ')}.`);
  }
  const want = kind(get(LONGFORM_DEFAULTS, key));
  if (want && kind(value) !== want) throw new Error(`${key} needs ${want}, got ${JSON.stringify(value)}.`);
  const out = clone(prefs);
  let o = out;
  for (const k of parts.slice(0, -1)) {
    if (!Object.hasOwn(o, k) || !isObj(o[k])) throw new Error(`"${key}" doesn't exist: "${k}" is not a group of settings.`);
    o = o[k];
  }
  o[parts.at(-1)] = value;
  return out;
}

export function learn(prefs, key, value, { note = '', now = new Date().toISOString() } = {}) {
  const from = get(prefs, key) ?? null;
  const out = setPref(prefs, key, value);
  out.history = [...(out.history ?? []), { key, from, to: value, note, at: now }].slice(-HISTORY_MAX);
  return out;
}

// CLI strings -> the type the key wants.
export function parseValue(key, raw) {
  if (key === 'shortForm.count') return /^\d+$/.test(raw) ? Number(raw) : raw;
  if (key === 'asked') return raw === 'true' ? true : raw === 'false' ? false : raw;
  if (key === 'separator' && raw === 'null') return null;
  if (/^\s*[[{]/.test(raw)) {
    try { return JSON.parse(raw); } catch { throw new Error(`Couldn't read ${raw} as a list or object; check the brackets and quotes.`); }
  }
  return raw;
}

export const EXAMPLE_REFUSAL = "Your active brand is the example Digital Elmo brand that ships with the kit, so I won't change its settings. "
  + 'Make your own brand with /elmo-edit:brand and run this again, or add --brand digital-elmo if you really mean to change the example.';

// Same rule as `looks save`: settings are never written into a brand folder inside the kit's own brands/
// unless the user named that brand with --brand.
export function assertWritableBrand(dir, brandNamed, { repoRoot = REPO_ROOT } = {}) {
  if (brandNamed) return;
  const r = relative(join(repoRoot, 'brands'), resolve(dir));
  if (r !== '' && !r.startsWith('..') && !isAbsolute(r)) throw new Error(EXAMPLE_REFUSAL);
}
