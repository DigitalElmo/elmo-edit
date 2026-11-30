// Every landscape card, for two very different looks: lints clean, renders as 3 s apiece into a
// ProRes 4444 alpha clip, and a snapshot of each card (alpha kept) stays inside the title-safe box.
// The end screen instead fills the whole frame with solid pixels.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from './helpers/fixtures.mjs';
import { LOOKS, LF_NAMES, lookBrandFile, allCardsTimeline } from './helpers/landscape.mjs';
import { build } from '../kit/graphics/build.mjs';
import { hf } from '../kit/tools/lib/hf.mjs';
import { probe } from '../kit/tools/lib/ffmpeg.mjs';
import { readRgba, bbox } from '../kit/tools/lib/image.mjs';

const EACH = 3;
const TS = { x0: 96, y0: 54, x1: 96 + 1728 - 1, y1: 54 + 972 - 1 }; // title-safe box at 1920x1080, inclusive

async function snapshots(dir, times) {
  const out = join(dir, 'snaps');
  await hf(['snapshot', dir, '--at', times.join(','), '--no-end', '--describe', 'false', '-o', out]);
  const frameNo = (f) => Number(f.match(/^frame-(\d+)/)[1]);
  const files = readdirSync(out).filter((f) => /^frame-\d+.*\.png$/.test(f)).sort((a, b) => frameNo(a) - frameNo(b));
  assert.equal(files.length, times.length, files.join(', '));
  return times.map((t, i) => join(out, files[i]));
}

const boxes = {};

for (const [key, look] of Object.entries(LOOKS)) {
  test(`every lf card renders a 3 s alpha clip for look ${key} (${look.name}) and stays inside titleSafe`, { timeout: 900_000 }, async () => {
    const dir = join(tmpdir(), `lf look ${key}`);
    mkdirSync(dir, { recursive: true });
    const tl = join(dir, 'timeline.json');
    writeFileSync(tl, JSON.stringify(allCardsTimeline(EACH)));
    const r = await build({ timeline: tl, brand: lookBrandFile(look), bg: 'transparent', out: join(dir, 'index.html') });
    assert.deepEqual(r.errors, []);

    const lint = await hf(['lint', '--json', dir]);
    const findings = JSON.parse(lint.stdout.slice(lint.stdout.indexOf('{')));
    const errors = (findings.findings ?? []).filter((f) => f.severity === 'error');
    assert.deepEqual(errors, [], JSON.stringify(errors, null, 2));

    const out = join(dir, 'renders', 'lf-alpha.mov');
    await hf(['render', dir, '--quiet', '--quality', 'draft', '--format', 'mov', '-o', out]);
    assert.ok(existsSync(out));
    const p = await probe(out);
    assert.equal(p.codec, 'prores');
    assert.match(p.pixFmt, /^yuva/, `alpha kept (${p.pixFmt})`);
    assert.equal(p.width, 1920);
    assert.equal(p.height, 1080);
    assert.ok(Math.abs(p.duration - EACH * LF_NAMES.length) < 0.15, `duration ${p.duration}`);

    // One snapshot in the middle of each card (entries done, exits not started).
    const shots = await snapshots(dir, LF_NAMES.map((_, i) => i * EACH + 1.5));
    boxes[key] = {};
    for (const [i, name] of LF_NAMES.entries()) {
      const img = await readRgba(shots[i]);
      if (name === 'lf-endscreen') {
        let min = 255;
        for (let k = 3; k < img.data.length; k += 4) if (img.data[k] < min) min = img.data[k];
        assert.ok(min >= 250, `lf-endscreen is solid over the whole frame (lowest alpha ${min})`);
        continue;
      }
      const b = bbox(img);
      assert.ok(b, `${name} drew something`);
      boxes[key][name] = b;
      assert.ok(b.x0 >= TS.x0 && b.y0 >= TS.y0 && b.x1 <= TS.x1 && b.y1 <= TS.y1, `${name} ${JSON.stringify(b)} inside titleSafe ${JSON.stringify(TS)}`);
    }
  });
}

test('the two looks really place cards differently (name corner bl vs tr, chapter left vs centre)', () => {
  assert.ok(boxes.a && boxes.b, 'needs both render tests above');
  const mid = (b) => [(b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2];
  const [ax, ay] = mid(boxes.a['lf-name']);
  const [bx, by] = mid(boxes.b['lf-name']);
  assert.ok(ax < 960 && ay > 540, `look a name bottom-left ${ax},${ay}`);
  assert.ok(bx > 960 && by < 540, `look b name top-right ${bx},${by}`);
  assert.ok(boxes.a['lf-chapter'].x0 < 200, 'look a chapter on the left');
  const [cx] = mid(boxes.b['lf-chapter']);
  assert.ok(Math.abs(cx - 960) < 40, `look b chapter centred (${cx})`);
});
