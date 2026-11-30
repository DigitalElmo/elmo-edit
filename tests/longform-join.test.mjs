import test from 'node:test';
import assert from 'node:assert/strict';
import { concatList, parseSilences, gapAtJoin, gapWarning, joinTimes } from '../kit/tools/lib/join.mjs';

test('concatList escapes apostrophes and keeps spaces', () => {
  const out = concatList(["/Volumes/GoPro card/Dad's trip/GX010042.MP4", '/a b/GX020042.MP4']);
  assert.equal(out, "file '/Volumes/GoPro card/Dad'\\''s trip/GX010042.MP4'\nfile '/a b/GX020042.MP4'");
});

test('parseSilences reads silencedetect output, closing an open silence at the window end', () => {
  const s = parseSilences('[silencedetect @ 0x1] silence_start: 0.45\n[silencedetect @ 0x1] silence_end: 0.51 | silence_duration: 0.06\n[silencedetect @ 0x1] silence_start: 0.9', 1);
  assert.deepEqual(s, [{ start: 0.45, end: 0.51 }, { start: 0.9, end: 1 }]);
});

test('gapAtJoin counts only silence that overlaps the join', () => {
  const s = [{ start: 0.1, end: 0.15 }, { start: 0.45, end: 0.52 }];
  assert.equal(Math.round(gapAtJoin(s, 0.5) * 1000), 70);
  assert.equal(gapAtJoin([{ start: 0.1, end: 0.15 }], 0.5), 0);
});

test('gapWarning is plain English and only above 40 ms', () => {
  assert.equal(gapWarning('GX010042', 'GX020042', 60), "There's a 60 ms gap in the sound where GX010042 and GX020042 meet. You may hear a tiny click there.");
  assert.equal(gapWarning('a', 'b', 40), null);
});

test('joinTimes are running totals of chapter lengths', () => {
  assert.deepEqual(joinTimes([2, 3, 1.5]), [2, 5]);
});
