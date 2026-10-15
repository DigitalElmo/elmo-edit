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

// Snapshot times: late in each card (after its animation has landed); the timer is sampled mid-count.
const RUNS = [
  { file: 'accent.json', duration: 14, snaps: [2.5, 5.5, 8.5, 11, 13.5] },
  { file: 'overlays.json', duration: 14, snaps: [2.5, 6, 9, 12, 13.2] },
];

for (const r of RUNS) {
  test(`${r.file} lints clean, renders to alpha mov, and snapshots every card`, { timeout: 900_000 }, async () => {
    const example = join(ROOT, 'kit', 'examples', r.file);
    const dir = join(tmpdir(), `accent ${r.file}`);
    const out = join(dir, 'renders', `${r.file}-alpha.mov`);
    const b = spawnSync(process.execPath, [BUILD, '--timeline', example, '--bg', 'transparent', '--out', join(dir, 'index.html')], { encoding: 'utf8' });
    assert.equal(b.status, 0, b.stderr);
    assert.doesNotMatch(b.stderr, /!/, `unexpected warnings: ${b.stderr}`);

    const lint = await hf(['lint', '--json', dir]);
    const findings = JSON.parse(lint.stdout.slice(lint.stdout.indexOf('{')));
    const errors = (findings.findings ?? []).filter((f) => f.severity === 'error');
    assert.deepEqual(errors, [], JSON.stringify(errors, null, 2));

    await hf(['render', dir, '--quiet', '--quality', 'draft', '--format', 'mov', '-o', out]);
    assert.ok(existsSync(out));
    const p = await probe(out);
    assert.equal(p.codec, 'prores');
    assert.ok(Math.abs(p.duration - r.duration) < 0.15, `duration ${p.duration}`);

    const snaps = join(dir, 'snapshots');
    await hf(['snapshot', dir, '--at', r.snaps.join(','), '--no-end', '-o', snaps]);
    const files = readdirSync(snaps);
    assert.equal(files.filter((f) => /\.png$/.test(f)).length, r.snaps.length, files.join(', '));
    assert.ok(files.some((f) => f.startsWith('contact-sheet')), files.join(', '));
    if (process.env.ELMO_KEEP_SNAPSHOTS) console.log(`snapshots: ${snaps}`);
  });
}

test('example timelines are valid JSON with the expected components', () => {
  const kinds = (f) => JSON.parse(readFileSync(join(ROOT, 'kit', 'examples', f), 'utf8')).items.map((i) => i.component);
  assert.deepEqual(kinds('accent.json'), ['gtatitle', 'wanted', 'mission', 'mission', 'igpost']);
  assert.deepEqual(kinds('overlays.json'), ['lowerthird', 'lowerthird', 'timer']);
});
