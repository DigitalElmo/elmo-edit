import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, readdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { tmpdir } from './helpers/fixtures.mjs';
import { commands } from '../kit/tools/elmo.mjs';
import { validateBrandPath, useBrand, parseZone, faceFilter } from '../kit/tools/brand.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const ELMO = join(ROOT, 'kit', 'tools', 'elmo.mjs');
const elmo = (args, env = {}) => spawnSync(process.execPath, [ELMO, ...args], { encoding: 'utf8', env: { ...process.env, ...env } });

function brandDir(data, name = 'my brand') {
  const d = join(tmpdir(), name);
  mkdirSync(d, { recursive: true });
  writeFileSync(join(d, 'brand.json'), JSON.stringify(data));
  return d;
}

test('brand is a registered elmo.mjs command', () => {
  assert.ok(Object.hasOwn(commands, 'brand'));
});

test('validate: the shipped example brand is ok', () => {
  const r = elmo(['brand', 'validate', join(ROOT, 'brands', 'digital-elmo')]);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /brand ok/);
});

test('validate: a brand folder with spaces in its path and only overrides is ok', () => {
  const d = brandDir({ id: 'jane-cooks', name: 'Jane', colors: { primary: '#112233' } });
  assert.deepEqual(validateBrandPath(d), []);
  assert.deepEqual(validateBrandPath(join(d, 'brand.json')), []);
});

test('validate: lists every problem and exits 1', () => {
  const d = brandDir({ id: 'Bad Id', colors: { primary: 'red', ink: '#12' }, layout: { faceZone: [900, 100] } });
  const errs = validateBrandPath(d);
  assert.ok(errs.some((e) => /colors\.primary must be a #RRGGBB/.test(e)), errs.join('\n'));
  assert.ok(errs.some((e) => /colors\.ink/.test(e)));
  assert.ok(errs.some((e) => /faceZone/.test(e)));
  const r = elmo(['brand', 'validate', d]);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /problem\(s\)/);
});

test('validate: a missing font file and a bad id are reported', () => {
  const d = brandDir({ id: 'Has Spaces', fonts: { display: { family: 'Mine', weights: [700], file: 'fonts/nope.woff2' } } });
  const errs = validateBrandPath(d);
  assert.ok(errs.some((e) => /font file for Mine 700 not found/.test(e)), errs.join('\n'));
  assert.ok(errs.some((e) => /^id must be/.test(e)), errs.join('\n'));
});

test('validate: a path that does not exist', () => {
  assert.match(validateBrandPath(join(tmpdir(), 'missing'))[0], /not found/);
});

test('use: sets activeBrand and keeps other config keys', () => {
  const home = tmpdir();
  const d = join(home, 'brands', 'jane-cooks');
  mkdirSync(d, { recursive: true });
  writeFileSync(join(d, 'brand.json'), JSON.stringify({ id: 'jane-cooks' }));
  writeFileSync(join(home, 'config.json'), JSON.stringify({ other: 1, activeBrand: 'old' }));
  const cfg = useBrand('jane-cooks', { home });
  assert.deepEqual(JSON.parse(readFileSync(cfg, 'utf8')), { other: 1, activeBrand: 'jane-cooks' });
  const r = elmo(['brand', 'use', 'digital-elmo'], { ELMO_HOME: home });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(JSON.parse(readFileSync(join(home, 'config.json'), 'utf8')).activeBrand, 'digital-elmo');
});

test('use: an unknown brand fails and writes nothing', () => {
  const home = tmpdir();
  const r = elmo(['brand', 'use', 'nobody-here'], { ELMO_HOME: home });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /Brand not found/);
  assert.ok(!existsSync(join(home, 'config.json')));
});

test('use: a broken config.json is not overwritten', () => {
  const home = tmpdir();
  writeFileSync(join(home, 'config.json'), '{nope');
  assert.throws(() => useBrand('digital-elmo', { home }), /not valid JSON/);
  assert.equal(readFileSync(join(home, 'config.json'), 'utf8'), '{nope');
});

test('face: zone parsing and the filter', () => {
  assert.deepEqual(parseZone('600, 1230'), [600, 1230]);
  assert.throws(() => parseZone('1230,600'), /top < bottom/);
  assert.throws(() => parseZone('abc'), /--zone/);
  const f = faceFilter([600, 1230], 1250);
  assert.match(f, /^scale=1080:-2/);
  assert.match(f, /drawbox=x=0:y=600:w=iw:h=630:color=red@0\.28:t=fill/);
  assert.match(f, /y=1247:w=iw:h=6:color=yellow/);
});

test('usage on a bad subcommand', () => {
  const r = elmo(['brand', 'nope']);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /brand validate/);
});

test('set: saves the reel answers in the active brand and keeps the rest', () => {
  const home = tmpdir();
  const d = join(home, 'brands', 'jane');
  mkdirSync(d, { recursive: true });
  writeFileSync(join(d, 'brand.json'), JSON.stringify({ id: 'jane', name: 'Jane', colors: { primary: '#112233' } }));
  writeFileSync(join(home, 'config.json'), JSON.stringify({ activeBrand: 'jane' }));
  const env = { ELMO_HOME: home };
  assert.equal(elmo(['brand', 'set', 'reel.proofLabel', 'Proof'], env).status, 0);
  assert.equal(elmo(['brand', 'set', 'reel.clipSound', 'keep'], env).status, 0);
  const saved = JSON.parse(readFileSync(join(d, 'brand.json'), 'utf8'));
  assert.deepEqual(saved.reel, { proofLabel: 'Proof', clipSound: 'keep' });
  assert.equal(saved.colors.primary, '#112233');
  assert.deepEqual(readdirSync(d), ['brand.json'], 'no temp file left behind');
});

test('set: refuses a bad value, an unknown key and the shipped example brand', () => {
  const home = tmpdir();
  const d = join(home, 'brands', 'jane');
  mkdirSync(d, { recursive: true });
  const before = JSON.stringify({ id: 'jane', name: 'Jane' });
  writeFileSync(join(d, 'brand.json'), before);
  writeFileSync(join(home, 'config.json'), JSON.stringify({ activeBrand: 'jane' }));
  const env = { ELMO_HOME: home };
  const bad = elmo(['brand', 'set', 'reel.clipSound', 'loud'], env);
  assert.equal(bad.status, 1);
  assert.match(bad.stderr, /muted|keep/);
  assert.equal(readFileSync(join(d, 'brand.json'), 'utf8'), before);
  assert.equal(elmo(['brand', 'set', 'colors.ink', '#000000'], env).status, 1);
  // a bad value on a shipped brand leaves no copy behind
  assert.equal(elmo(['brand', 'set', 'reel.clipSound', 'loud', '--brand', 'digital-elmo'], env).status, 1);
  assert.equal(existsSync(join(home, 'brands', 'digital-elmo')), false);
});

test('set: shipped active brand is copied into ELMO_HOME, then saved there; later saves hit the copy; repo untouched', () => {
  const home = tmpdir(); // temp ELMO_HOME: never the real ~/.elmo-edit
  writeFileSync(join(home, 'config.json'), JSON.stringify({ activeBrand: 'digital-elmo' }));
  const env = { ELMO_HOME: home };
  const repoFile = join(ROOT, 'brands', 'digital-elmo', 'brand.json');
  const repoBefore = readFileSync(repoFile, 'utf8');
  const r1 = elmo(['brand', 'set', 'reel.proofLabel', 'Proof'], env);
  assert.equal(r1.status, 0, r1.stderr);
  assert.match(r1.stdout, /now lives in your own folder/);
  const copy = join(home, 'brands', 'digital-elmo');
  assert.ok(existsSync(join(copy, 'brand.json')));
  assert.equal(JSON.parse(readFileSync(join(copy, 'brand.json'), 'utf8')).reel.proofLabel, 'Proof');
  // second save writes the copy and does not announce a copy again
  const r2 = elmo(['brand', 'set', 'reel.clipSound', 'keep'], env);
  assert.equal(r2.status, 0, r2.stderr);
  assert.doesNotMatch(r2.stdout, /now lives/);
  const saved = JSON.parse(readFileSync(join(copy, 'brand.json'), 'utf8'));
  assert.deepEqual(saved.reel, { proofLabel: 'Proof', clipSound: 'keep' });
  assert.equal(readFileSync(repoFile, 'utf8'), repoBefore, 'shipped brand file unchanged');
  // brand get reads from the brand the kit resolves (the copy now)
  assert.equal(elmo(['brand', 'get', 'reel.proofLabel'], env).stdout.trim(), 'Proof');
  assert.equal(elmo(['brand', 'get', 'reel.nothing'], env).stdout.trim(), '');
});

test('get: reads the shipped brand when nothing is copied yet; refuses to write through a symlink into the repo', async () => {
  const { symlinkSync } = await import('node:fs');
  const home = tmpdir();
  writeFileSync(join(home, 'config.json'), JSON.stringify({ activeBrand: 'digital-elmo' }));
  const env = { ELMO_HOME: home };
  assert.equal(elmo(['brand', 'get', 'reel.proofLabel'], env).status, 0);
  const link = join(home, 'link');
  symlinkSync(join(ROOT, 'brands', 'digital-elmo'), link);
  const repoBefore = readFileSync(join(ROOT, 'brands', 'digital-elmo', 'brand.json'), 'utf8');
  const r = elmo(['brand', 'set', 'reel.proofLabel', 'Sneaky', '--brand', link], env);
  assert.equal(readFileSync(join(ROOT, 'brands', 'digital-elmo', 'brand.json'), 'utf8'), repoBefore);
  assert.equal(r.status, 0, r.stderr); // symlinked shipped brand is copied, not written through
});
