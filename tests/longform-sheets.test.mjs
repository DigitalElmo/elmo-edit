import test from 'node:test';
import assert from 'node:assert/strict';
import { proxyArgs, sheetTimes, sheetEvery, widenNote } from '../kit/tools/lib/sheets.mjs';

test('proxyArgs uses software decode for 10-bit 4:2:2', () => {
  const a = proxyArgs({ codec: 'h264', chroma: '422', bitDepth: 10, hdr: 'none', rotation: 0 }, 'in.mp4', 'out.mp4', { platform: 'darwin' });
  assert.ok(!a.includes('-hwaccel'));
  assert.match(a[a.indexOf('-vf') + 1], /scale=-2:720/);
});

test('proxyArgs uses VideoToolbox for HEVC on a Mac and software elsewhere', () => {
  const info = { codec: 'hevc', chroma: '420', bitDepth: 10, hdr: 'hlg', rotation: 0 };
  assert.ok(proxyArgs(info, 'i', 'o', { platform: 'darwin' }).includes('-hwaccel'));
  const sw = proxyArgs(info, 'i', 'o', { platform: 'linux' });
  assert.ok(!sw.includes('-hwaccel'));
  assert.match(sw[sw.indexOf('-vf') + 1], /zscale/);
});

test('proxyArgs rotates -180 with hflip,vflip after hwdownload', () => {
  const a = proxyArgs({ codec: 'hevc', chroma: '420', bitDepth: 10, hdr: 'hlg', rotation: -180 }, 'i', 'o', { platform: 'darwin' });
  assert.match(a[a.indexOf('-vf') + 1], /hwdownload.*hflip,vflip.*scale=-2:720/);
});

test('sheetTimes caps at 2000 and widens every for a 3 h clip', () => {
  const t = sheetTimes(3 * 3600, 2);
  assert.ok(t.length <= 2000);
  assert.equal(sheetEvery(3 * 3600, 2), 6);
  assert.match(widenNote(3 * 3600, 2), /every 6 seconds instead of every 2/);
  assert.equal(sheetTimes(40, 2).length, 20);
  assert.equal(widenNote(40, 2), null);
});

import { clock, labelPpm } from '../kit/tools/lib/sheets.mjs';
test('clock formats mm:ss and hours, and labels are valid PPM', () => {
  assert.equal(clock(83), '01:23');
  assert.equal(clock(3725, true), '1:02:05');
  assert.equal(clock(-3), '--:--');
  const img = labelPpm([{ text: '01:23', color: [255, 255, 255] }], 120);
  assert.equal(img.data.subarray(0, 2).toString(), 'P6');
});
