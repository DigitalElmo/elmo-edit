// Starting looks and the look designer (elmo.mjs looks preview | save | describe).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync, existsSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { tmpdir } from './helpers/fixtures.mjs';
import { commands } from '../kit/tools/elmo.mjs';
import { STARTING_LOOKS, readStartingLooks, loadLook, applySets, describeText, SET_KEYS } from '../kit/tools/looks.mjs';
import { validateLook, loadBrand, fontFiles, DEFAULT_BRAND, LOOK_SHAPES, LOOK_MOTIONS, LOOK_NAME_POSITIONS, LOOK_CHAPTER_POSITIONS } from '../kit/tools/lib/brand.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const ELMO = join(ROOT, 'kit', 'tools', 'elmo.mjs');
const EXAMPLE = join(ROOT, 'brands', 'digital-elmo', 'brand.json');
const elmo = (args, env = {}) => spawnSync(process.execPath, [ELMO, ...args], { encoding: 'utf8', env: { ...process.env, ELMO_EXAMPLE_BRAND_OK: '1', ...env } });

const COMBO = {
  name: 'Combo (Schematic Lite + Pinned)',
  panel: { shape: 'box', radius: 0, border: 2, blur: 16 },
  colours: { bg: '#0E1A3A', ink: '#EEF0FB', accent: '#FFE14D', panelBg: '#0E1A3AEB' },
  fonts: {
    display: { family: 'Inter Tight', package: 'inter-tight', weights: [800] },
    body: { family: 'Inter', package: 'inter', weights: [500, 700] },
    mono: { family: 'JetBrains Mono', package: 'jetbrains-mono', weights: [700] },
  },
  motion: 'draw',
  positions: { name: 'bl', chapter: 'left' },
};

// A user brand in a fresh ELMO_HOME: <home>/brands/mine/brand.json.
function home({ active } = {}) {
  const h = tmpdir();
  mkdirSync(join(h, 'brands', 'mine'), { recursive: true });
  writeFileSync(join(h, 'brands', 'mine', 'brand.json'), `${JSON.stringify({ id: 'mine', name: 'Mine', colors: { primary: '#112233' } }, null, 2)}\n`);
  if (active) writeFileSync(join(h, 'config.json'), JSON.stringify({ activeBrand: active }));
  return h;
}
const brandJson = (h) => JSON.parse(readFileSync(join(h, 'brands', 'mine', 'brand.json'), 'utf8'));

test('looks is a registered elmo.mjs command', () => {
  assert.ok(Object.hasOwn(commands, 'looks'));
});

test('six starting looks validate', () => {
  assert.deepEqual(STARTING_LOOKS, ['look-a', 'look-b', 'look-c', 'look-d', 'look-e', 'look-f']);
  const looks = readStartingLooks();
  for (const id of STARTING_LOOKS) {
    assert.deepEqual(validateLook(looks[id]), [], id);
    // Every font the look names is installed, so it bundles into a render.
    const b = { ...structuredClone(DEFAULT_BRAND), dir: ROOT, longform: { look: looks[id] } };
    for (const f of fontFiles(b, { look: true })) assert.ok(existsSync(f.src), `${id}: ${f.family} ${f.weight} at ${f.src}`);
  }
});

test('the six starting looks are genuinely different from each other', () => {
  const looks = Object.values(readStartingLooks());
  const distinct = (pick) => new Set(looks.map(pick)).size;
  assert.equal(distinct((l) => l.name), 6, 'names');
  assert.equal(distinct((l) => l.fonts.display.family), 6, 'display fonts');
  assert.equal(distinct((l) => l.colours.accent), 6, 'accent colours');
  assert.equal(distinct((l) => l.colours.panelBg), 6, 'panel colours');
  assert.equal(distinct((l) => l.panel.shape), LOOK_SHAPES.length, 'every panel shape is used');
  assert.ok(distinct((l) => l.motion) >= 5, 'every motion is used');
  assert.equal(distinct((l) => l.positions.name), LOOK_NAME_POSITIONS.length, 'every name corner is used');
  assert.equal(distinct((l) => l.positions.chapter), LOOK_CHAPTER_POSITIONS.length);
  for (const l of looks) assert.ok(LOOK_MOTIONS.includes(l.motion));
});

test('no starting look equals the digital-elmo combo (panel+colours+fonts differ)', () => {
  for (const [id, l] of Object.entries(readStartingLooks())) {
    assert.notDeepEqual(l.panel, COMBO.panel, `${id} panel`);
    assert.notDeepEqual(l.colours, COMBO.colours, `${id} colours`);
    assert.notDeepEqual(l.fonts, COMBO.fonts, `${id} fonts`);
    assert.notEqual(l.colours.accent.toUpperCase(), COMBO.colours.accent, `${id} accent`);
    assert.notEqual(l.fonts.display.family, COMBO.fonts.display.family, `${id} display font`);
  }
});

test('digital-elmo brand has the combo look', () => {
  const b = loadBrand(EXAMPLE);
  assert.deepEqual(b.longform.look, COMBO);
  assert.deepEqual(validateLook(b.longform.look), []);
});

test('loadLook: a starting look by id or a look file by path; plain errors otherwise', () => {
  assert.equal(loadLook('look-c').name, 'Soft');
  const f = join(tmpdir(), 'my look.json');
  writeFileSync(f, JSON.stringify(COMBO));
  assert.equal(loadLook(f).name, COMBO.name);
  assert.throws(() => loadLook('look-z'), /There's no starting look called "look-z"\. The starting looks are look-a \(Broadcast\), look-b \(Editorial\)/);
  assert.throws(() => loadLook(join(tmpdir(), 'missing.json')), /I can't find the look file/);
});

test('applySets: dotted keys change the look; numbers, lists and plain text are understood', () => {
  const l = applySets(loadLook('look-b'), ['colours.accent=#123456', 'panel.radius=8', 'fonts.body.weights=400,700', 'name=My editorial', 'positions.name=tl']);
  assert.equal(l.colours.accent, '#123456');
  assert.equal(l.panel.radius, 8);
  assert.deepEqual(l.fonts.body.weights, [400, 700]);
  assert.equal(l.name, 'My editorial');
  assert.equal(l.positions.name, 'tl');
  assert.equal(loadLook('look-b').panel.radius, 2, 'the starting look file is untouched');
  assert.throws(() => applySets(loadLook('look-b'), ['panel.colour=red']), /"panel\.colour" isn't a look setting\. You can set: name, panel\.shape/);
  assert.throws(() => applySets(loadLook('look-b'), ['panel.radius']), /--set needs key=value, got "panel\.radius"/);
  assert.ok(SET_KEYS.includes('fonts.display.family'));
});

test('save applies tweaks and validates', () => {
  const h = home();
  const r = elmo(['looks', 'save', 'look-b', '--brand', 'mine', '--set', 'colours.accent=#123456', '--set', 'panel.radius=8'], { ELMO_HOME: h });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /Saved the "Editorial" look into .*brand\.json/);
  const b = brandJson(h);
  assert.equal(b.longform.look.colours.accent, '#123456');
  assert.equal(b.longform.look.panel.radius, 8);
  assert.equal(b.longform.look.fonts.display.family, 'Playfair Display');
  assert.equal(b.colors.primary, '#112233', 'the rest of the brand is kept');
  assert.equal(loadBrand(join(h, 'brands', 'mine')).longform.look.name, 'Editorial');
  assert.deepEqual(readdirSync(join(h, 'brands', 'mine')), ['brand.json'], 'no temporary file left behind');

  // A tweak that breaks the look: plain error, brand file unchanged.
  const before = readFileSync(join(h, 'brands', 'mine', 'brand.json'), 'utf8');
  const bad = elmo(['looks', 'save', 'look-a', '--brand', 'mine', '--set', 'panel.shape=circle'], { ELMO_HOME: h });
  assert.equal(bad.status, 1);
  assert.match(bad.stderr, /longform\.look\.panel\.shape must be one of "box", "pill", "bar" or "none", got "circle"/);
  assert.equal(readFileSync(join(h, 'brands', 'mine', 'brand.json'), 'utf8'), before);
});

test('save warns (but still saves) when a --set font package is not installed in the kit', () => {
  const h = home();
  const r = elmo(['looks', 'save', 'look-a', '--brand', 'mine', '--set', 'fonts.body.package=not-a-real-font', '--set', 'fonts.body.family=Nope'], { ELMO_HOME: h });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stderr, /the font package "not-a-real-font" isn't installed in the kit/);
  assert.match(r.stderr, /npm install @fontsource\/not-a-real-font/);
  assert.equal(brandJson(h).longform.look.fonts.body.package, 'not-a-real-font');
  const ok = elmo(['looks', 'save', 'look-a', '--brand', 'mine', '--set', 'fonts.body.package=manrope', '--set', 'fonts.body.family=Manrope'], { ELMO_HOME: h });
  assert.equal(ok.status, 0);
  assert.doesNotMatch(ok.stderr, /isn't installed/);
});

test('save goes to the active brand when --brand is left out, and to a brand file by path', () => {
  const h = home({ active: 'mine' });
  assert.equal(elmo(['looks', 'save', 'look-d'], { ELMO_HOME: h }).status, 0);
  assert.equal(brandJson(h).longform.look.name, 'Tech');
  const h2 = home();
  const r = elmo(['looks', 'save', 'look-e', '--brand', join(h2, 'brands', 'mine', 'brand.json')], { ELMO_HOME: tmpdir() });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(brandJson(h2).longform.look.name, 'Cinema');
});

test('save never changes the shipped example brand unless --brand names it', () => {
  const before = readFileSync(EXAMPLE, 'utf8');
  const r = elmo(['looks', 'save', 'look-a'], { ELMO_HOME: tmpdir() });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /example Digital Elmo brand that ships with the kit/);
  assert.match(r.stderr, /\/elmo-edit:brand/);
  assert.match(r.stderr, /--brand digital-elmo/);
  assert.equal(readFileSync(EXAMPLE, 'utf8'), before);
});

test('describe prints the schema in plain words with every allowed value and the starting looks', () => {
  const text = describeText();
  for (const v of [...LOOK_SHAPES, ...LOOK_MOTIONS, ...LOOK_NAME_POSITIONS, ...LOOK_CHAPTER_POSITIONS]) assert.ok(text.includes(`"${v}"`), v);
  for (const k of ['name', 'panel.shape', 'panel.radius', 'panel.border', 'panel.blur', 'colours.bg', 'colours.ink', 'colours.accent', 'colours.panelBg', 'fonts.display', 'fonts.body', 'fonts.mono', 'motion', 'positions.name', 'positions.chapter']) {
    assert.ok(text.includes(k), k);
  }
  for (const l of Object.values(readStartingLooks())) assert.ok(text.includes(l.name), l.name);
  assert.match(text, /installed fonts/i);
  const r = elmo(['looks', 'describe']);
  assert.equal(r.status, 0);
  assert.equal(r.stdout.trim(), text.trim());
});

test('unknown sub-command and missing look id: usage and exit 1', () => {
  const r = elmo(['looks', 'paint']);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /Usage: node elmo\.mjs looks preview/);
  assert.equal(elmo(['looks', 'save'], { ELMO_HOME: home() }).status, 1);
});
