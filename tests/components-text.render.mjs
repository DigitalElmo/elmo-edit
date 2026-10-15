import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tmpdir } from './helpers/fixtures.mjs';
import { hf } from '../kit/tools/lib/hf.mjs';
import { probe } from '../kit/tools/lib/ffmpeg.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const BUILD = join(ROOT, 'kit', 'graphics', 'build.mjs');
const EXAMPLE = join(ROOT, 'kit', 'examples', 'text-cards.json');
const CARDS = JSON.parse(readFileSync(EXAMPLE, 'utf8')).items;
const MIDPOINTS = CARDS.map((c) => (c.start + c.end) / 2);

test('text cards example lints clean, renders to alpha mov, and snapshots every card', { timeout: 900_000 }, async () => {
  const dir = join(tmpdir(), 'text cards');
  const out = join(dir, 'renders', 'text-cards-alpha.mov');
  const b = spawnSync(process.execPath, [BUILD, '--timeline', EXAMPLE, '--bg', 'transparent', '--out', join(dir, 'index.html')], { encoding: 'utf8' });
  assert.equal(b.status, 0, b.stderr);

  const lint = await hf(['lint', '--json', dir]);
  const findings = JSON.parse(lint.stdout.slice(lint.stdout.indexOf('{')));
  const errors = (findings.findings ?? []).filter((f) => f.severity === 'error');
  assert.deepEqual(errors, [], JSON.stringify(errors, null, 2));

  await hf(['render', dir, '--quiet', '--quality', 'draft', '--format', 'mov', '-o', out]);
  assert.ok(existsSync(out));
  const p = await probe(out);
  assert.equal(p.codec, 'prores');
  assert.ok(Math.abs(p.duration - 13.5) < 0.15, `duration ${p.duration}`);

  // Snapshot the midpoint of each card; each must produce a still, plus the contact sheet.
  const snaps = join(dir, 'snapshots');
  await hf(['snapshot', dir, '--at', MIDPOINTS.join(','), '--no-end', '-o', snaps]);
  const files = readdirSync(snaps);
  assert.equal(files.filter((f) => /\.png$/.test(f)).length, CARDS.length, files.join(', '));
  assert.ok(files.some((f) => f.startsWith('contact-sheet')), files.join(', '));
  if (process.env.ELMO_KEEP_SNAPSHOTS) console.log(`snapshots: ${snaps}`);
});
