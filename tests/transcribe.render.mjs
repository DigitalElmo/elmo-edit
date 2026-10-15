import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tmpdir } from './helpers/fixtures.mjs';
import { dispatch } from '../kit/tools/elmo.mjs';

const SPEECH = join(dirname(fileURLToPath(import.meta.url)), 'fixtures', 'speech.m4a');

test('transcribe turns the committed speech fixture into words and clears a stale words.source.json', { timeout: 300_000 }, async () => {
  const dir = join(tmpdir(), 'reel folder');
  mkdirSync(join(dir, 'cut'), { recursive: true });
  const out = join(dir, 'cut', 'words.json');
  const stale = join(dir, 'cut', 'words.source.json');
  writeFileSync(stale, '[]');
  assert.equal(await dispatch(['transcribe', SPEECH, '--out', out]), 0);
  assert.equal(existsSync(stale), false);
  const words = JSON.parse(readFileSync(out, 'utf8'));
  const text = words.map((w) => w.w.toLowerCase().replace(/[^a-z]/g, '')).join(' ');
  assert.match(text, /first sentence/);
  assert.match(text, /second sentence/);
  assert.ok(words.every((w) => typeof w.w === 'string' && w.end >= w.start));
});
