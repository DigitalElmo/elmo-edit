// looks preview: the six starting looks drawn over a frame, one still each plus a labelled contact sheet.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { tmpdir } from './helpers/fixtures.mjs';
import { probe } from '../kit/tools/lib/ffmpeg.mjs';
import { readRgba } from '../kit/tools/lib/image.mjs';
import { STARTING_LOOKS } from '../kit/tools/looks.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const ELMO = join(ROOT, 'kit', 'tools', 'elmo.mjs');

// Mean absolute difference per channel (0-255) between two same-sized pictures.
function meanDiff(a, b) {
  let sum = 0;
  for (let i = 0; i < a.data.length; i++) if (i % 4 !== 3) sum += Math.abs(a.data[i] - b.data[i]);
  return sum / (a.data.length * 0.75);
}

test('looks preview draws all six starting looks over a frame, plus a contact sheet', { timeout: 600_000 }, async () => {
  const dir = tmpdir();
  const frame = join(dir, 'my frame.jpg');
  const f = spawnSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=size=1280x720:rate=1:duration=1', '-frames:v', '1', frame], { encoding: 'utf8' });
  assert.equal(f.status, 0, f.stderr);
  const out = join(dir, 'look previews');
  const r = spawnSync(process.execPath, [ELMO, 'looks', 'preview', '--frame', frame, '--out', out], { encoding: 'utf8', env: { ...process.env, ELMO_HOME: tmpdir(), ELMO_EXAMPLE_BRAND_OK: '1' } });
  assert.equal(r.status, 0, r.stderr + r.stdout);
  assert.ok(r.stdout.includes(`Previews are in ${out}`), r.stdout);
  assert.ok(!existsSync(join(out, '.work')), 'the work folder is cleaned up');

  const imgs = [];
  for (const id of STARTING_LOOKS) {
    const file = join(out, `${id}.png`);
    assert.ok(existsSync(file), id);
    const p = await probe(file);
    assert.deepEqual([p.width, p.height], [1920, 1080], id);
    imgs.push(await readRgba(file));
  }
  const sheet = join(out, 'contact-sheet.png');
  assert.ok(existsSync(sheet));
  const ps = await probe(sheet);
  assert.deepEqual([ps.width, ps.height], [1920, 1080]);

  // Each look really looks different: every pair differs by a clear amount, not just a few pixels.
  for (let i = 0; i < imgs.length; i++) {
    for (let j = i + 1; j < imgs.length; j++) {
      const d = meanDiff(imgs[i], imgs[j]);
      assert.ok(d > 3, `${STARTING_LOOKS[i]} vs ${STARTING_LOOKS[j]} differ by only ${d.toFixed(2)}`);
    }
  }
});
