import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { COMPONENTS } from '../kit/graphics/components/index.mjs';

const PRESETS = join(dirname(fileURLToPath(import.meta.url)), '..', 'kit', 'presets');

for (const name of ['full', 'light']) {
  test(`${name} preset parses and only names registered components`, () => {
    const p = JSON.parse(readFileSync(join(PRESETS, `${name}.json`), 'utf8'));
    assert.equal(p.name, name);
    assert.equal(typeof p.description, 'string');
    assert.ok(Array.isArray(p.include) && p.include.length > 0);
    for (const c of p.include) assert.ok(Object.hasOwn(COMPONENTS, c), `${name}: unknown component "${c}"`);
    assert.ok(Number.isFinite(p.sfxDensity) && p.sfxDensity >= 0);
    for (const k of ['hookCard', 'endCard', 'stickers']) assert.equal(typeof p[k], 'boolean', k);
    assert.ok(Array.isArray(p.rules) && p.rules.length > 0 && p.rules.every((r) => typeof r === 'string' && r.trim()));
  });
}

test('full is the Sony style, light the quiet style', () => {
  const full = JSON.parse(readFileSync(join(PRESETS, 'full.json'), 'utf8'));
  const light = JSON.parse(readFileSync(join(PRESETS, 'light.json'), 'utf8'));
  assert.deepEqual([full.hookCard, full.endCard, full.stickers], [true, true, true]);
  assert.deepEqual([light.hookCard, light.endCard, light.stickers], [false, false, false]);
  for (const c of ['hook', 'beat', 'receipt', 'sticker', 'chart', 'endcard']) assert.ok(full.include.includes(c), c);
  for (const c of ['toptitle', 'cutaway']) assert.ok(light.include.includes(c), c);
  for (const c of ['hook', 'sticker', 'endcard']) assert.ok(!light.include.includes(c), c);
  assert.ok(full.sfxDensity > light.sfxDensity);
});
