import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LONGFORM_DEFAULTS, CHOICES, readPrefs, writePrefs, setPref, learn } from '../kit/tools/lib/prefs.mjs';
import { main } from '../kit/tools/longform.mjs';

const tmp = () => mkdtempSync(join(tmpdir(), 'elmo-prefs-'));

test('readPrefs fills defaults when the file is missing', () => {
  const p = readPrefs(tmp());
  assert.equal(p.version, 1);
  assert.equal(p.deadTime, 'skip-card');
  assert.equal(p.review, 'plan+draft');
  assert.equal(p.mic, 'auto');
  assert.equal(p.shortForm.count, 5);
  assert.equal(p.separator, null);
  assert.equal(p.asked, false);
  assert.deepEqual(p.gear, { cameras: [], mics: [], luts: {} });
  assert.deepEqual(p.history, []);
  p.gear.cameras.push('x');
  assert.deepEqual(LONGFORM_DEFAULTS.gear.cameras, [], 'defaults are not shared');
});

test('readPrefs keeps unknown keys and fills new ones from an older file', () => {
  const d = tmp();
  writeFileSync(join(d, 'longform.json'), JSON.stringify({ version: 1, review: 'draft', shortForm: {}, mystery: { a: 1 } }));
  const p = readPrefs(d);
  assert.equal(p.review, 'draft');
  assert.equal(p.mystery.a, 1);
  assert.equal(p.deadTime, 'skip-card');
  assert.equal(p.shortForm.count, 5);
});

test('readPrefs treats an empty file as defaults', () => {
  const d = tmp();
  writeFileSync(join(d, 'longform.json'), '  \n');
  assert.equal(readPrefs(d).deadTime, 'skip-card');
});

test('setPref rejects a value outside CHOICES with a plain message naming the allowed values', () => {
  const p = readPrefs(tmp());
  assert.throws(() => setPref(p, 'deadTime', 'explode'), (e) => /deadTime/.test(e.message) && /skip-card, cut, timelapse/.test(e.message));
  assert.throws(() => setPref(p, 'mic', ''), /mic/);
  assert.throws(() => setPref(p, 'shortForm.count', 0), /whole number/);
  assert.equal(setPref(p, 'mic', 'Sony ZV-E10').mic, 'Sony ZV-E10');
  assert.equal(setPref(p, 'shortForm.count', 3).shortForm.count, 3);
  assert.equal(setPref(p, 'asked', true).asked, true);
  assert.deepEqual(CHOICES.deadTime, ['skip-card', 'cut', 'timelapse']);
});

test('learn records from/to/note and caps history at 50', () => {
  let p = readPrefs(tmp());
  p = learn(p, 'deadTime', 'cut', { note: 'too slow', now: '2026-11-30T00:00:00.000Z' });
  assert.equal(p.deadTime, 'cut');
  assert.deepEqual(p.history[0], { key: 'deadTime', from: 'skip-card', to: 'cut', note: 'too slow', at: '2026-11-30T00:00:00.000Z' });
  for (let i = 0; i < 60; i++) p = learn(p, 'movement', i % 2 ? 'subtle' : 'lively', { note: `n${i}` });
  assert.equal(p.history.length, 50);
  assert.equal(p.history.at(-1).note, 'n59');
});

test('prefs CLI round-trip writes longform.json beside brand.json', async () => {
  const d = tmp();
  writeFileSync(join(d, 'brand.json'), JSON.stringify({ name: 'Test' }));
  const logs = [];
  const orig = console.log;
  console.log = (...a) => logs.push(a.join(' '));
  try {
    assert.equal(await main(['prefs', 'set', '--brand', d, 'review', 'plan']), 0);
    assert.equal(await main(['prefs', 'set', '--brand', d, 'shortForm.count', '3']), 0);
    assert.equal(await main(['prefs', 'set', '--brand', d, 'asked', 'true']), 0);
    assert.equal(await main(['prefs', 'learn', '--brand', d, 'deadTime', 'cut', '--note', 'liked it']), 0);
    assert.ok(existsSync(join(d, 'longform.json')));
    const saved = JSON.parse(readFileSync(join(d, 'longform.json'), 'utf8'));
    assert.equal(saved.review, 'plan');
    assert.equal(saved.shortForm.count, 3);
    assert.equal(saved.asked, true);
    assert.equal(saved.history[0].note, 'liked it');
    logs.length = 0;
    assert.equal(await main(['prefs', 'get', '--brand', d, 'review']), 0);
    assert.equal(logs.join('\n'), 'plan');
    logs.length = 0;
    assert.equal(await main(['prefs', 'get', '--brand', d]), 0);
    assert.equal(JSON.parse(logs.join('\n')).deadTime, 'cut');
  } finally { console.log = orig; }
  const err = console.error; console.error = () => {};
  try { assert.equal(await main(['prefs', 'set', '--brand', d, 'review', 'bogus']), 1); } finally { console.error = err; }
});

test('setPref refuses prototype-pollution paths, non-group descent and unknown settings', () => {
  const p = readPrefs(tmp());
  for (const k of ['__proto__.x', 'constructor.prototype.x', 'gear.__proto__.x', 'gear.prototype']) assert.throws(() => setPref(p, k, 1), /valid setting name/);
  assert.equal({}.x, undefined);
  assert.throws(() => setPref(p, 'deadTime.foo', 1), /not a group/);
  assert.throws(() => setPref(p, 'deadtime', 'cut'), (e) => /no long-form setting called "deadtime"/.test(e.message) && /deadTime/.test(e.message));
  assert.throws(() => setPref(p, 'gear.nope.x', 1), /not a group/);
  assert.equal(setPref(p, 'gear.luts.sony', '/a.cube').gear.luts.sony, '/a.cube');
});

test('structured keys are type-checked and the CLI parses JSON values', async () => {
  const p = readPrefs(tmp());
  assert.deepEqual(setPref(p, 'gear.cameras', ['sony']).gear.cameras, ['sony']);
  assert.throws(() => setPref(p, 'gear.cameras', 'foo'), /gear\.cameras needs a list/);
  assert.throws(() => setPref(p, 'gear', ['x']), /needs an object/);
  assert.throws(() => setPref(p, 'gear.luts', 'x'), /needs an object/);
  const d = tmp();
  writeFileSync(join(d, 'brand.json'), JSON.stringify({ name: 'Test' }));
  const log = console.log; const err = console.error; console.log = () => {}; console.error = () => {};
  try {
    assert.equal(await main(['prefs', 'set', '--brand', d, 'gear.cameras', '["sony"]']), 0);
    assert.deepEqual(JSON.parse(readFileSync(join(d, 'longform.json'), 'utf8')).gear.cameras, ['sony']);
    assert.equal(await main(['prefs', 'set', '--brand', d, 'gear.cameras', 'foo']), 1);
    assert.equal(await main(['prefs', 'set', '--brand', d, 'gear.cameras', '[oops']), 1);
  } finally { console.log = log; console.error = err; }
});

import { assertWritableBrand, EXAMPLE_REFUSAL } from '../kit/tools/lib/prefs.mjs';
import { REPO_ROOT } from '../kit/tools/lib/paths.mjs';
test('prefs set/learn refuse the shipped example brand unless --brand names it (Task 23)', async () => {
  const ex = join(REPO_ROOT, 'brands', 'digital-elmo');
  assert.throws(() => assertWritableBrand(ex, undefined), (e) => e.message === EXAMPLE_REFUSAL);
  assert.doesNotThrow(() => assertWritableBrand(ex, 'digital-elmo'));
  assert.doesNotThrow(() => assertWritableBrand(tmp(), undefined));
  // end to end: the default brand here is the example, so nothing may be written
  const file = join(ex, 'longform.json');
  const before = existsSync(file) ? readFileSync(file, 'utf8') : null;
  const errs = [];
  const orig = console.error; console.error = (m) => errs.push(m);
  try { assert.equal(await main(['prefs', 'set', 'review', 'draft']), 1); assert.equal(await main(['prefs', 'learn', 'review', 'draft']), 1); } finally { console.error = orig; }
  assert.match(errs[0], /example Digital Elmo brand/);
  assert.equal(existsSync(file) ? readFileSync(file, 'utf8') : null, before);
});
