import test from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { tmpdir } from './helpers/fixtures.mjs';
import { encode } from '../kit/tools/longform.mjs';
import { probe } from '../kit/tools/lib/ffmpeg.mjs';

const make = (file, size, secs) => {
  const r = spawnSync('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i', `testsrc=size=${size}:rate=25:duration=${secs}`, '-f', 'lavfi', '-i', `sine=frequency=330:sample_rate=48000:duration=${secs}`,
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', file]);
  assert.equal(r.status, 0, String(r.stderr));
};
const frames = (f) => Number(spawnSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-count_frames', '-show_entries', 'stream=nb_read_frames', '-of', 'csv=p=0', f], { encoding: 'utf8' }).stdout.trim());

test('a draft with a speed-4 time-lapse and a blur-fit portrait segment has the exact frame count and length', async () => {
  const dir = tmpdir();
  make(join(dir, 'wide.mp4'), '640x360', 12);
  make(join(dir, 'phone.mp4'), '360x640', 12);
  const edit = {
    fps: 25, master: 'wide', title: 'feat', width: 1920, height: 1080,
    cams: { wide: { file: 'wide.mp4', offset: 0 }, phone: { file: 'phone.mp4', offset: 0 } },
    // 8 s at speed 4 = 2 s = 50 frames; 3 s of portrait = 75 frames
    segments: [{ start: 0, end: 8, video: 'wide', speed: 4 }, { start: 8, end: 11, video: 'phone', audio: 'wide', fit: 'blur' }],
    skips: [{ at: 1, label: 'later' }],
  };
  writeFileSync(join(dir, 'edit.json'), JSON.stringify(edit));
  const r = await encode({ edit: join(dir, 'edit.json'), draft: true, log() {} });
  assert.equal(frames(r.out), 125);
  assert.ok(Math.abs((await probe(r.out)).duration - 5) < 0.1);
  assert.equal(r.width, 1920);
  // the saved edit keeps its time skips
  assert.deepEqual(JSON.parse(readFileSync(join(dir, 'edit.json'), 'utf8')).skips, [{ at: 1, label: 'later' }]);
});

test('brand, side and track fits all encode to the exact frame count', async () => {
  const dir = tmpdir();
  make(join(dir, 'wide.mp4'), '640x360', 12);
  make(join(dir, 'phone.mp4'), '360x640', 12);
  const trackPoints = [{ t: 0, x: 0.5, y: 0.3 }, { t: 2, x: 0.5, y: 0.7 }, { t: 4, x: 0.5, y: 0.4 }];
  const edit = {
    fps: 25, master: 'wide', title: 'fits', width: 1920, height: 1080,
    cams: { wide: { file: 'wide.mp4', offset: 0 }, phone: { file: 'phone.mp4', offset: 0 } },
    segments: [
      { start: 0, end: 2, video: 'phone', audio: 'wide', fit: 'brand' },
      { start: 2, end: 4, video: 'phone', audio: 'wide', fit: 'side', fitWith: 'wide' },
      { start: 4, end: 6, video: 'phone', audio: 'wide', fit: 'track', trackPoints, zoom: { from: 1, to: 1.05 } },
    ],
  };
  writeFileSync(join(dir, 'edit.json'), JSON.stringify(edit));
  const r = await encode({ edit: join(dir, 'edit.json'), draft: true, brandColour: '#223344', log() {} });
  assert.equal(frames(r.out), 150);
});

test('a cold open (a later moment first, then the story from the start) encodes in that order, frame exact', async () => {
  const dir = tmpdir();
  make(join(dir, 'wide.mp4'), '640x360', 12);
  const edit = {
    fps: 25, master: 'wide', title: 'cold', width: 640, height: 360,
    cams: { wide: { file: 'wide.mp4', offset: 0 } },
    segments: [{ start: 8, end: 10, video: 'wide' }, { start: 0, end: 3, video: 'wide' }, { start: 2, end: 3, video: 'wide' }],
  };
  writeFileSync(join(dir, 'edit.json'), JSON.stringify(edit));
  const r = await encode({ edit: join(dir, 'edit.json'), draft: true, log() {} });
  assert.equal(frames(r.out), 150);
  const grab = (file, t, out) => { spawnSync('ffmpeg', ['-y', '-v', 'error', '-ss', String(t), '-i', file, '-frames:v', '1', '-vf', 'scale=64:36', '-f', 'rawvideo', '-pix_fmt', 'gray', out]); return readFileSync(out); };
  const diff = (a, b) => a.reduce((s, v, i) => s + Math.abs(v - b[i]), 0) / a.length;
  const first = grab(r.out, 0, join(dir, 'f0.raw'));
  const at8 = grab(join(dir, 'wide.mp4'), 8, join(dir, 's8.raw'));
  const at0 = grab(join(dir, 'wide.mp4'), 0, join(dir, 's0.raw'));
  assert.ok(diff(first, at8) < diff(first, at0), `first frame is the 8 s moment (${diff(first, at8)} vs ${diff(first, at0)})`);
  const story = grab(r.out, 2.2, join(dir, 'f22.raw'));
  // the draft is scaled and re-encoded, so compare against the nearby candidates rather than demand a perfect match
  const near = [0.2, 2.2, 8.2].map((t) => diff(story, grab(join(dir, 'wide.mp4'), t, join(dir, `s${t}.raw`))));
  assert.ok(near[0] < near[1] && near[0] < near[2], `2.2 s into the edit is 0.2 s of the recording (${near})`);
});
