import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readdirSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { proxies, sheets } from '../kit/tools/longform.mjs';

const ff = (...a) => execFileSync('ffmpeg', ['-y', '-v', 'error', '-nostdin', ...a]);
const size = (f) => execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=width,height', '-of', 'csv=p=0', f]).toString().trim();

test('sheets for a 40 s testsrc make 1 sheet with 20 tiles; proxies make a 720p preview', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'elmo sheets '));
  const clip = join(dir, 'cam a.mp4');
  ff('-f', 'lavfi', '-i', 'testsrc=size=1920x1080:rate=25:duration=40', '-f', 'lavfi', '-i', 'sine=d=40', '-c:v', 'libx264', '-c:a', 'aac', '-shortest', clip);
  const editPath = join(dir, 'edit.json');
  writeFileSync(editPath, JSON.stringify({ fps: 25, master: 'a', cams: { a: { file: clip, offset: 0 }, b: { file: clip, offset: 3.5 } }, segments: [] }));
  const logs = [];
  await proxies({ edit: editPath, cam: 'a', log: (l) => logs.push(l) });
  assert.equal(size(join(dir, 'proxy', 'a.mp4')), '1280,720');
  const r = await sheets({ edit: editPath, cam: 'b', every: 2, log: (l) => logs.push(l) });
  assert.deepEqual(readdirSync(join(dir, 'sheets')), ['b-001.jpg']);
  assert.equal(size(join(dir, 'sheets', 'b-001.jpg')), '1920,864');
  assert.equal(r.count, 1);
  assert.ok(logs.some((l) => l.includes(join(dir, 'sheets'))));
  // proxy exists for a, sheets read it
  await sheets({ edit: editPath, cam: 'a', every: 2, log: () => {} });
  assert.ok(existsSync(join(dir, 'sheets', 'a-001.jpg')));
  console.log(logs.join('\n'));
});
