import test from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { tmpdir } from './helpers/fixtures.mjs';
import { colourMatch } from '../kit/tools/longform.mjs';

const solid = (file, colour, secs = 6, size = '320x180') => {
  const r = spawnSync('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i', `color=c=${colour}:s=${size}:r=25:d=${secs}`, '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-color_range', 'tv', file]);
  assert.equal(r.status, 0, String(r.stderr));
};
const setup = () => {
  const dir = tmpdir();
  solid(join(dir, 'sony cam.mp4'), '0x808080');
  solid(join(dir, 'iphone cam.mp4'), '0x6e8096');
  const editFile = join(dir, 'edit.json');
  const edit = { fps: 25, master: 'sony', cams: { sony: { file: 'sony cam.mp4', offset: 0 }, iphone: { file: 'iphone cam.mp4', offset: 1, grade: 'eq=contrast=1.1' } }, segments: [{ start: 1, end: 3, video: 'sony' }] };
  writeFileSync(editFile, JSON.stringify(edit));
  return { dir, editFile };
};
const logs = () => { const l = []; return { l, log: (m) => l.push(m) }; };

test('colourMatch measures real clips, saves gains apart from grade, and a re-run does not stack', async () => {
  const { editFile } = setup();
  const { l, log } = logs();
  await colourMatch({ edit: editFile, ref: 'sony', box: [0.3, 0.3, 0.4, 0.4], prefs: { colourMatch: 'auto' }, log });
  const e1 = JSON.parse(readFileSync(editFile, 'utf8'));
  const m = /rr=([\d.]+):gg=([\d.]+):bb=([\d.]+)/.exec(e1.cams.iphone.match);
  assert.ok(m, e1.cams.iphone.match);
  assert.ok(+m[1] > 1.1 && +m[1] < 1.25 && Math.abs(+m[2] - 1) < 0.04 && +m[3] < 0.9 && +m[3] >= 0.8, m.join(' '));
  assert.equal(e1.cams.iphone.grade, 'eq=contrast=1.1');
  assert.equal(e1.cams.sony.match, undefined);
  assert.ok(l.some((x) => /iphone looked a bit blue next to the sony/.test(x)), l.join('\n'));
  await colourMatch({ edit: editFile, ref: 'sony', box: [0.3, 0.3, 0.4, 0.4], prefs: { colourMatch: 'auto' }, log });
  assert.equal(JSON.parse(readFileSync(editFile, 'utf8')).cams.iphone.match, e1.cams.iphone.match);
});

test('a camera that cannot be compared loses its old match, and the person is told', async () => {
  const { editFile } = setup();
  const e = JSON.parse(readFileSync(editFile, 'utf8'));
  e.cams.iphone.match = 'colorchannelmixer=rr=1.100:gg=1.000:bb=0.900';
  e.cams.iphone.offset = 500;
  writeFileSync(editFile, JSON.stringify(e));
  const { l, log } = logs();
  await assert.rejects(colourMatch({ edit: editFile, ref: 'sony', box: [0, 0, 1, 1], prefs: { colourMatch: 'auto' }, log }), /same time/);
  // with a second, overlapping camera the run succeeds and the stale fix on the first is removed
  e.cams.third = { file: 'sony cam.mp4', offset: 0 };
  writeFileSync(editFile, JSON.stringify(e));
  await colourMatch({ edit: editFile, ref: 'sony', box: [0, 0, 1, 1], prefs: { colourMatch: 'auto' }, log });
  assert.equal(JSON.parse(readFileSync(editFile, 'utf8')).cams.iphone.match, undefined);
  assert.ok(l.some((x) => /couldn't compare the iphone with the sony, so I took off its old colour fix/.test(x)), l.join('\n'));
});

test('colourMatch does nothing when the setting is off', async () => {
  const { editFile } = setup();
  const before = readFileSync(editFile, 'utf8');
  const { l, log } = logs();
  assert.equal(await colourMatch({ edit: editFile, ref: 'sony', box: [0, 0, 1, 1], prefs: { colourMatch: 'off' }, log }), null);
  assert.equal(readFileSync(editFile, 'utf8'), before);
  assert.match(l[0], /switched off/);
});

test('colourMatch gives plain errors for a missing file and an unreadable clip, without hanging', async () => {
  const { dir, editFile } = setup();
  const e = JSON.parse(readFileSync(editFile, 'utf8'));
  e.cams.iphone.file = 'gone.mp4';
  writeFileSync(editFile, JSON.stringify(e));
  await assert.rejects(colourMatch({ edit: editFile, ref: 'sony', box: [0, 0, 1, 1], prefs: { colourMatch: 'auto' }, log() {} }), /iphone.*not found/);
  writeFileSync(join(dir, 'bad.mp4'), 'not a video');
  e.cams.iphone.file = 'bad.mp4';
  writeFileSync(editFile, JSON.stringify(e));
  await assert.rejects(colourMatch({ edit: editFile, ref: 'sony', box: [0, 0, 1, 1], prefs: { colourMatch: 'auto' }, log() {} }), Error);
});

import { readRawFrame, preGradeChain, meanRgb } from '../kit/tools/lib/colourmatch.mjs';
import { probe } from '../kit/tools/lib/ffmpeg.mjs';
import { hdrCaps } from '../kit/tools/encode.mjs';

test('readRawFrame gives a plain error past the end of a clip and for a broken file', async () => {
  const { dir } = setup();
  const pipe = preGradeChain({ hdr: 'none', range: 'tv', rotation: 0, matrix: 'bt709' });
  await assert.rejects(readRawFrame(join(dir, 'sony cam.mp4'), 500, pipe), /couldn't read a picture/);
  writeFileSync(join(dir, 'bad.mp4'), 'nope');
  await assert.rejects(readRawFrame(join(dir, 'bad.mp4'), 0, pipe), /couldn't read a picture/);
});

test('an HLG phone clip is tone mapped before it is measured (sane, not blown out)', async () => {
  const dir = tmpdir();
  const f = join(dir, 'hlg cam.mov');
  const r = spawnSync('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'color=c=0x808080:s=320x180:r=25:d=3', '-pix_fmt', 'yuv420p10le', '-c:v', 'libx265', '-x265-params', 'log-level=error:colorprim=bt2020:transfer=arib-std-b67:colormatrix=bt2020nc',
    '-color_primaries', 'bt2020', '-color_trc', 'arib-std-b67', '-colorspace', 'bt2020nc', f]);
  assert.equal(r.status, 0, String(r.stderr));
  const info = await probe(f);
  assert.equal(info.hdr, 'hlg');
  const raw = await readRawFrame(f, 1, preGradeChain(info, { caps: await hdrCaps() }));
  const [a, b, c] = meanRgb(raw, [0, 0, 1, 1]);
  assert.ok(a > 20 && a < 240 && Math.abs(a - b) < 12 && Math.abs(b - c) < 12, [a, b, c].join());
});

test('I5: a sound-only recorder in the edit is left out of the match; as --ref it is a plain error', async () => {
  const { dir, editFile } = setup();
  const r = spawnSync('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000:duration=6', join(dir, 'mic.wav')]);
  assert.equal(r.status, 0, String(r.stderr));
  const e = JSON.parse(readFileSync(editFile, 'utf8'));
  e.cams.mic = { file: 'mic.wav', offset: 0 };
  e.mic = 'mic';
  writeFileSync(editFile, JSON.stringify(e));
  const { log } = logs();
  await colourMatch({ edit: editFile, ref: 'sony', box: [0.3, 0.3, 0.4, 0.4], prefs: { colourMatch: 'auto' }, log });
  const saved = JSON.parse(readFileSync(editFile, 'utf8'));
  assert.match(saved.cams.iphone.match, /^colorchannelmixer=/);
  assert.equal(saved.cams.mic.match, undefined);
  assert.equal(saved.mic, 'mic');
  await assert.rejects(colourMatch({ edit: editFile, ref: 'mic', box: [0.3, 0.3, 0.4, 0.4], prefs: { colourMatch: 'auto' }, log }), /The mic is a sound recorder with no picture.*--ref \(sony, iphone\)/);
});
