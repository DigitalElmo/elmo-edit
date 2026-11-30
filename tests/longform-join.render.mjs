import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { joinGroup, joinInventory } from '../kit/tools/lib/join.mjs';
import { probe } from '../kit/tools/lib/ffmpeg.mjs';
import { main } from '../kit/tools/longform.mjs';

const frames = (f) => Number(execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-count_frames', '-show_entries', 'stream=nb_read_frames', '-of', 'csv=p=0', f], { encoding: 'utf8' }).trim());
function chapter(file, af) {
  execFileSync('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'testsrc=size=320x180:rate=25:duration=2', '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000:duration=2',
    ...(af ? ['-af', af] : []), '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-g', '25', '-c:a', 'aac', '-b:a', '128k', file]);
}
const setup = () => {
  const dir = join(mkdtempSync(join(tmpdir(), 'elmo join ')), "Dad's trip");
  mkdirSync(dir);
  return dir;
};
const group = (files) => ({ file: files[0], name: 'GX010042.MP4', files, chapters: files.length, family: 'gopro', role: 'camera', flags: [], duration: 4, hasAudio: true });

test('join two generated 2 s chapters into one 4 s file with frame count 2x, no gap reported', async () => {
  const dir = setup();
  const a = join(dir, 'GX010042.MP4'); const b = join(dir, 'GX020042.MP4');
  chapter(a); chapter(b);
  const r = await joinGroup(group([a, b]), join(dir, 'joined'));
  assert.equal(r.file, join(dir, 'joined', 'GX010042-joined.MP4'));
  assert.equal(frames(r.file), frames(a) + frames(b));
  assert.equal(frames(r.file), 100);
  assert.ok(Math.abs((await probe(r.file)).duration - 4) < 0.1);
  assert.equal(r.warnings.length, 0);
  assert.ok(r.gapMs <= 40, `gap ${r.gapMs}`); // AAC frame padding is ~21 ms, under the warning limit
});

test('a sound gap at the join is reported in plain words', async () => {
  const dir = setup();
  const a = join(dir, 'GX010042.MP4'); const b = join(dir, 'GX020042.MP4');
  chapter(a, "volume=enable='gt(t,1.9)':volume=0"); chapter(b);
  const r = await joinGroup(group([a, b]), join(dir, 'joined'));
  assert.ok(r.gapMs >= 60 && r.gapMs <= 200, `gap ${r.gapMs}`);
  assert.match(r.warnings[0], /gap in the sound where GX010042 and GX020042 meet\. You may hear a tiny click there\./);
});

test('join sub-command rewrites inventory.json, keeps originals, skips single files', async () => {
  const dir = setup();
  const a = join(dir, 'GX010042.MP4'); const b = join(dir, 'GX020042.MP4'); const c = join(dir, 'C0001.MP4');
  chapter(a); chapter(b); chapter(c);
  const before = readFileSync(a);
  const invFile = join(dir, 'inventory.json');
  const single = { ...group([c]), file: c, name: 'C0001.MP4', family: 'sony', chapters: undefined };
  writeFileSync(invFile, JSON.stringify({ files: [group([a, b]), single] }));
  assert.equal(await main(['join', '--inventory', invFile]), 0);
  const inv = JSON.parse(readFileSync(invFile, 'utf8'));
  const joined = join(dir, 'joined', 'GX010042-joined.MP4');
  assert.equal(inv.files[0].file, joined);
  assert.deepEqual(inv.files[0].chapters, [a, b]);
  assert.deepEqual(inv.files[0].files, [joined]);
  assert.equal(inv.files[1].file, c);
  assert.ok(existsSync(a) && existsSync(b));
  assert.deepEqual(readFileSync(a), before);
  assert.equal(await main(['join', '--inventory', invFile]), 0); // already joined: nothing to do
});
