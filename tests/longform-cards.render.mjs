// Real HyperFrames run: two planned cards (a chapter card, and a time skip) in a 6 s draft.
import test from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync, readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { tmpdir } from './helpers/fixtures.mjs';
import { LOOKS, lookBrandFile } from './helpers/landscape.mjs';
import { cards, encode } from '../kit/tools/longform.mjs';
import { probe } from '../kit/tools/lib/ffmpeg.mjs';
import { readRgba } from '../kit/tools/lib/image.mjs';

const ff = (...a) => { const r = spawnSync('ffmpeg', ['-y', '-v', 'error', ...a]); assert.equal(r.status, 0, String(r.stderr)); };
const frameCount = (f) => Number(spawnSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-count_frames', '-show_entries', 'stream=nb_read_frames', '-of', 'csv=p=0', f], { encoding: 'utf8' }).stdout.trim());
const FPS = 25;

async function frameAt(file, t, png) {
  ff('-ss', String(t), '-i', file, '-frames:v', '1', png);
  return readRgba(png);
}
function diffShare(a, b) {
  let n = 0;
  for (let i = 0; i < a.data.length; i += 4) if (Math.abs(a.data[i] - b.data[i]) + Math.abs(a.data[i + 1] - b.data[i + 1]) + Math.abs(a.data[i + 2] - b.data[i + 2]) > 60) n++;
  return n / (a.data.length / 4);
}

test('two planned cards land at their start times in a 6 s draft, and a second run draws nothing', { timeout: 600_000, skip: process.platform === 'win32' && 'long-form is Mac-only for now; this check fails on Windows (CI, 2 Dec 2026)' }, async () => {
  const dir = join(tmpdir(), "cards run's folder");
  spawnSync('mkdir', ['-p', dir]);
  ff('-f', 'lavfi', '-i', `testsrc=size=640x360:rate=${FPS}:duration=8`, '-f', 'lavfi', '-i', 'sine=frequency=330:sample_rate=48000:duration=8', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', join(dir, 'cam.mp4'));
  const editPath = join(dir, 'edit.json');
  writeFileSync(editPath, JSON.stringify({
    title: 'cards', fps: FPS, master: 'cam', width: 1920, height: 1080, cams: { cam: { file: 'cam.mp4', offset: 0 } },
    segments: [{ start: 0, end: 6, video: 'cam' }],
    cardPlan: [{ type: 'lf-chapter', start: 1, dur: 2, props: { index: 1, total: 2, title: 'The fold' } }],
    skips: [{ at: 3.5, label: 'Later that day' }], cards: [],
  }));
  const brand = lookBrandFile(LOOKS.a);
  const lines = [];
  const r = await cards({ edit: editPath, brand, log: (m) => lines.push(m) });
  assert.equal(r.rendered, 2);
  assert.match(lines.at(-1), /^Rendered 2 new cards, reused 0\.$/);
  const saved = JSON.parse(readFileSync(editPath, 'utf8'));
  assert.deepEqual(saved.cards.map((c) => c.start), [1, 3.5]);
  const want = [50, 63]; // 2 s, and the 2.5 s skip card at 25 fps
  for (const [i, c] of saved.cards.entries()) {
    const info = await probe(join(dir, c.file));
    assert.equal(info.codec, 'prores');
    assert.match(info.pixFmt, /^yuva/);
    assert.equal(info.width, 1920);
    assert.equal(frameCount(join(dir, c.file)), want[i], c.file);
  }
  assert.equal(existsSync(join(dir, '.work', 'cards')), false, 'scratch projects are cleaned up');

  const again = await cards({ edit: editPath, brand, log: () => {} });
  assert.equal(again.rendered, 0);
  assert.equal(again.reused, 2);

  const draft = await encode({ edit: editPath, draft: true, log() {} });
  assert.equal(draft.width, 1920);
  const bare = join(dir, 'bare.mp4');
  ff('-i', join(dir, 'cam.mp4'), '-vf', 'scale=1920:1080', '-t', '6', bare);
  const cardNow = await frameAt(draft.out, 2, join(dir, 'd2.png'));
  const bareNow = await frameAt(bare, 2, join(dir, 'b2.png'));
  const before = await frameAt(draft.out, 0.5, join(dir, 'd05.png'));
  const bareBefore = await frameAt(bare, 0.5, join(dir, 'b05.png'));
  assert.ok(diffShare(cardNow, bareNow) > 0.005, `card visible at 2 s (${diffShare(cardNow, bareNow)})`);
  assert.ok(diffShare(before, bareBefore) < 0.001, `no card at 0.5 s (${diffShare(before, bareBefore)})`);
  const skipNow = await frameAt(draft.out, 4.5, join(dir, 'd5.png'));
  const bareSkip = await frameAt(bare, 4.5, join(dir, 'b5.png'));
  assert.ok(diffShare(skipNow, bareSkip) > 0.005, `skip card visible at 4.5 s`);
});

test('fps 30000/1001: cards draw (they used to come out one frame long and be refused) and land at their times', { timeout: 600_000, skip: process.platform === 'win32' && 'long-form is Mac-only for now; this check fails on Windows (CI, 2 Dec 2026)' }, async () => {
  const dir = join(tmpdir(), 'cards 2997 folder');
  spawnSync('mkdir', ['-p', dir]);
  ff('-f', 'lavfi', '-i', 'testsrc=size=640x360:rate=30000/1001:duration=8', '-f', 'lavfi', '-i', 'sine=frequency=330:sample_rate=48000:duration=8', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', join(dir, 'cam.mp4'));
  const editPath = join(dir, 'edit.json');
  writeFileSync(editPath, JSON.stringify({
    title: 'cards2997', fps: '30000/1001', master: 'cam', width: 1920, height: 1080, cams: { cam: { file: 'cam.mp4', offset: 0 } },
    segments: [{ start: 0, end: 6, video: 'cam' }],
    cardPlan: [{ type: 'lf-chapter', start: 1, dur: 3, props: { index: 1, total: 2, title: 'The fold' } }, { type: 'lf-name', start: 4.5, dur: 1.1, props: { text: 'Sam', sub: 'Host' } }],
    skips: [{ at: 3.5, label: 'Later that day' }], cards: [],
  }));
  const r = await cards({ edit: editPath, brand: lookBrandFile(LOOKS.a), log: () => {} });
  assert.equal(r.rendered, 3);
  const saved = JSON.parse(readFileSync(editPath, 'utf8'));
  assert.deepEqual(saved.cards.map((c) => c.start), [1, 3.5, 4.5]);
  const want = [90, 75, 33]; // drawn at 30 fps: 3 s, the 2.5 s skip card, 1.1 s
  for (const [i, c] of saved.cards.entries()) assert.equal(frameCount(join(dir, c.file)), want[i], c.file);
  const draft = await encode({ edit: editPath, draft: true, log() {} });
  assert.equal(frameCount(draft.out), Math.round(6 * 30000 / 1001));
  const bare = join(dir, 'bare.mp4');
  ff('-i', join(dir, 'cam.mp4'), '-vf', 'scale=1920:1080', '-t', '6', bare);
  const cardNow = await frameAt(draft.out, 2, join(dir, 'd2.png'));
  const bareNow = await frameAt(bare, 2, join(dir, 'b2.png'));
  assert.ok(diffShare(cardNow, bareNow) > 0.005, `card visible at 2 s (${diffShare(cardNow, bareNow)})`);
  const before = await frameAt(draft.out, 0.5, join(dir, 'd05.png'));
  const bareBefore = await frameAt(bare, 0.5, join(dir, 'b05.png'));
  assert.ok(diffShare(before, bareBefore) < 0.001, `no card at 0.5 s (${diffShare(before, bareBefore)})`);
});
