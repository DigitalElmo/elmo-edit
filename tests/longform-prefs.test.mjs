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
