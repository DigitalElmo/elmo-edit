import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { bedDb, joinLeftovers, joinsFromLaid, issueMessage, parseRms, parsePgm, alphaCheck, endScreenCard } from '../kit/tools/lib/qa.mjs';
import { musicLevel, qa, main, musicResolver } from '../kit/tools/longform.mjs';
import { layout, mixGraph } from '../kit/tools/lib/longform.mjs';

const w = (text, start, end) => ({ w: text, start, end });
const quiet = () => {};

test('bedDb(-12) = -19.5 and rounds to half a dB', () => {
  assert.equal(bedDb(-12), -19.5);
  assert.equal(bedDb(-20), -11.5);
  assert.equal(bedDb(-12.2), -19.5);
  assert.equal(bedDb(-12.3), -19);
  assert.equal(bedDb(-12, -30), -18);
  assert.throws(() => bedDb(-Infinity), /silent/);
  assert.throws(() => bedDb(NaN), /measure/);
});

test('joinLeftovers finds the 0.7 s "...ian gets you" fragment right after a cut', () => {
  const words = [w('so', 8.0, 8.2), w('that', 8.2, 8.5), w('ian', 10.05, 10.4), w('gets', 10.4, 10.55), w('you', 10.55, 10.75), w('Right', 11.8, 12.1), w('then', 12.1, 12.4), w('we', 12.4, 12.6), w('go', 12.6, 12.9)];
  const issues = joinLeftovers(words, [10]);
  assert.equal(issues.length, 1);
  assert.equal(issues[0].type, 'fragment');
  assert.equal(issues[0].side, 'after');
  assert.equal(issues[0].text, 'ian gets you');
  assert.match(issueMessage(issues[0]), /At 0:10 there's a leftover '\.\.\.ian gets you' right after a cut — trim it\?/);
});

test('joinLeftovers finds a fragment just before a cut, and ignores whole phrases and far words', () => {
  const before = [w('well', 4, 4.4), w('the', 4.9, 5.1), w('bi', 5.1, 5.4)];
  const b = joinLeftovers(before, [5.45]);
  assert.equal(b.length, 1);
  assert.equal(b[0].side, 'before');
  assert.match(issueMessage(b[0]), /just before a cut/);
  const long = [w('This', 10.0, 10.3), w('is', 10.3, 10.5), w('a', 10.5, 10.6), w('full', 10.6, 10.9), w('sentence', 10.9, 11.4)];
  assert.deepEqual(joinLeftovers(long, [10]), []);
  const far = [w('hmm', 12.0, 12.3), w('okay', 14, 14.4), w('sure', 14.4, 14.8), w('then', 14.8, 15.2)];
  assert.deepEqual(joinLeftovers(far, [10]), []);
  assert.deepEqual(joinLeftovers([], [10]), []);
  assert.deepEqual(joinLeftovers(long, []), []);
});

test('a run of 2 words lasting a second or more is not a leftover', () => {
  const slow = [w('hello', 10.0, 10.9), w('there', 10.9, 11.6)];
  assert.deepEqual(joinLeftovers(slow, [10]), []);
});

test('the same word on both sides of a join is flagged', () => {
  const words = [w('this', 7.0, 7.2), w('is', 7.2, 7.4), w('the', 7.4, 7.6), w('plan,', 7.6, 8.0), w('Plan', 8.05, 8.4), w('is', 8.4, 8.6), w('simple', 8.6, 9.1), w('really', 9.1, 9.5), w('very', 9.5, 9.9)];
  const issues = joinLeftovers(words, [8.02]);
  const rep = issues.find((i) => i.type === 'repeat');
  assert.ok(rep);
  assert.equal(rep.text, 'plan');
  assert.match(issueMessage(rep), /says 'plan' on both sides of a cut/);
});

test('joinsFromLaid: contiguous segments are not joins, jumps and other audio are', () => {
  const edit = { master: 'a', fps: 25, cams: { a: { file: 'a' }, b: { file: 'b' } }, segments: [
    { start: 0, end: 4, video: 'a' }, { start: 4, end: 6, video: 'b', audio: 'a' }, { start: 7, end: 9, video: 'a' },
    { start: 9, end: 10, video: 'a', audio: 'b' }, { start: 10, end: 12, video: 'a', audio: 'b' }, { start: 12, end: 14, video: 'a', speed: 2 },
  ] };
  const laid = layout(edit, 25);
  const js = joinsFromLaid(laid, edit);
  assert.deepEqual(js.map((x) => Math.round(x * 100) / 100), [6, 8, 11]);
});

test('endScreenCard picks the latest card that runs to the end, else null', () => {
  const cards = [{ start: 10, duration: 3, file: 'a' }, { start: 95, duration: 5, file: 'end' }];
  assert.equal(endScreenCard(cards, 100).file, 'end');
  assert.equal(endScreenCard(cards, 120), null);
  assert.equal(endScreenCard([], 100), null);
  assert.equal(endScreenCard(undefined, 100), null);
});

test('parseRms reads the overall RMS level, and says plainly when silent', () => {
  const err = '[Parsed_astats_0 @ 0x1] Channel: 1\n[Parsed_astats_0 @ 0x1] RMS level dB: -13.0\n[Parsed_astats_0 @ 0x1] Overall\n[Parsed_astats_0 @ 0x1] RMS level dB: -12.4\n';
  assert.equal(parseRms(err), -12.4);
  assert.equal(parseRms('Overall\n RMS level dB: -inf\n'), -Infinity);
  assert.throws(() => parseRms('nothing here'), /measure/);
});

test('alphaCheck: opaque centre passes, a hole in the centre fails, a clear border is fine', () => {
  const px = (v) => Buffer.from(`P5\n10 10\n255\n`, 'latin1');
  const make = (f) => {
    const body = Buffer.alloc(100);
    for (let y = 0; y < 10; y++) for (let x = 0; x < 10; x++) body[y * 10 + x] = f(x, y);
    return Buffer.concat([px(), body]);
  };
  assert.deepEqual(alphaCheck(parsePgm(make(() => 255))), { opaque: true, minAlpha: 255 });
  const holey = alphaCheck(parsePgm(make((x, y) => (x === 5 && y === 5 ? 0 : 255))));
  assert.equal(holey.opaque, false);
  assert.equal(holey.minAlpha, 0);
  assert.equal(alphaCheck(parsePgm(make((x, y) => (x === 0 || y === 0 || x === 9 || y === 9 ? 0 : 255)))).opaque, true);
  assert.throws(() => parsePgm(Buffer.from('junk')), /picture/);
});

const fixture = (extra = {}) => {
  const dir = mkdtempSync(join(tmpdir(), 'lfqa-'));
  const edit = { title: 'T', master: 'a', fps: 25, cams: { a: { file: 'a.mov' } }, segments: [{ start: 0, end: 5, video: 'a' }, { start: 8, end: 13, video: 'a' }], cards: [], music: [], ...extra };
  const editPath = join(dir, 'edit.json');
  writeFileSync(editPath, JSON.stringify(edit));
  writeFileSync(join(dir, 'T - DRAFT.mp4'), 'x');
  return { dir, editPath };
};

test('musicLevel sets db from each bed\'s own level, prints a line per bed, skips lockDb', async () => {
  const { dir, editPath } = fixture({ music: [{ file: 'one.mp3', start: 0, end: 5, from: 12, db: -99 }, { file: 'two.mp3', start: 5, end: 10, lockDb: true, db: -25 }, { file: 'three.mp3', start: 1, end: 3, from: 0 }] });
  for (const f of ['one.mp3', 'two.mp3', 'three.mp3']) writeFileSync(join(dir, f), 'x');
  const lines = [];
  const seen = [];
  const r = await musicLevel({ edit: editPath, log: (l) => lines.push(l), measureFn: async (file, from) => { seen.push([file, from]); return file.endsWith('one.mp3') ? -12 : -20; } });
  const saved = JSON.parse(readFileSync(editPath, 'utf8'));
  assert.equal(saved.music[0].db, -19.5);
  assert.equal(saved.music[1].db, -25);
  assert.equal(saved.music[2].db, -11.5);
  assert.deepEqual(seen, [[join(dir, 'one.mp3'), 12], [join(dir, 'three.mp3'), 0]]);
  assert.equal(lines.length, 3);
  assert.match(lines[0], /one\.mp3.*-12.*-19\.5/);
  assert.match(lines[1], /two\.mp3.*locked/i);
  assert.equal(r.length, 3);
});

test('musicLevel: no music, missing file, silent track, failing ffmpeg give plain errors and leave edit.json alone', async () => {
  const none = fixture();
  assert.deepEqual(await musicLevel({ edit: none.editPath, log: quiet, measureFn: async () => 0 }), []);
  const miss = fixture({ music: [{ file: 'gone.mp3', start: 0, end: 5 }] });
  const before = readFileSync(miss.editPath, 'utf8');
  await assert.rejects(() => musicLevel({ edit: miss.editPath, log: quiet }), /music file.*gone\.mp3.*isn't there/i);
  writeFileSync(join(miss.dir, 'gone.mp3'), 'x');
  await assert.rejects(() => musicLevel({ edit: miss.editPath, log: quiet, measureFn: async () => -Infinity }), /silent/);
  await assert.rejects(() => musicLevel({ edit: miss.editPath, log: quiet }), /couldn't read|measure|music/i);
  assert.equal(readFileSync(miss.editPath, 'utf8'), before);
});

const wordsAt = [w('hello', 1, 1.4), w('there', 1.4, 1.8), w('ian', 8.0, 8.3), w('gets', 8.3, 8.6)];
// the cut is at edit time 5 (second segment starts there)

test('qa: finds leftovers at edit time, writes qa.json and words.final.json, no end screen is not an error', async () => {
  const { dir, editPath } = fixture();
  const lines = [];
  const r = await qa({ edit: editPath, log: (l) => lines.push(l), transcribeFn: async () => [w('hello', 1, 1.4), w('there', 1.4, 1.8), w('we', 2, 2.2), w('go', 2.2, 2.4), w('ahead', 2.6, 3), w('now', 3, 3.3), w('ian', 5.05, 5.35), w('gets', 5.35, 5.7), w('Next', 7, 7.3), w('up', 7.3, 7.5), w('is', 7.5, 7.7), w('this', 7.7, 8)], silenceFn: async () => [], alphaFn: async () => { throw new Error('should not run'); } });
  const out = lines.join('\n');
  assert.match(out, /At 0:05 there's a leftover '\.\.\.ian gets' right after a cut — trim it\?/);
  assert.match(out, /no end screen/i);
  assert.match(out, /words\.final\.json/);
  const q = JSON.parse(readFileSync(join(dir, 'qa.json'), 'utf8'));
  assert.equal(q.issues.length, 1);
  assert.equal(q.endScreen.found, false);
  assert.deepEqual(q.joins, [5]);
  assert.equal(JSON.parse(readFileSync(join(dir, 'words.final.json'), 'utf8')).length, 12);
  assert.equal(r.issues.length, 1);
});

test('qa: reports an end screen with a hole and one that is solid', async () => {
  const card = { start: 8, file: 'end.mov' };
  const { dir, editPath } = fixture({ cards: [card] });
  writeFileSync(join(dir, 'end.mov'), 'x');
  const mk = (opaque) => async () => ({ opaque, minAlpha: opaque ? 255 : 12 });
  const tr = async () => [w('a', 1, 1.5), w('b', 1.5, 2), w('c', 2, 2.5), w('d', 2.5, 3), w('e', 3, 3.5), w('f', 3.5, 4)];
  const bad = [];
  const r1 = await qa({ edit: editPath, log: (l) => bad.push(l), transcribeFn: tr, silenceFn: async () => [], alphaFn: mk(false), cardInfoFn: async () => ({ duration: 5 }) });
  assert.match(bad.join('\n'), /end screen.*see-through|transparent/i);
  assert.equal(r1.endScreen.opaque, false);
  const good = [];
  const r2 = await qa({ edit: editPath, log: (l) => good.push(l), transcribeFn: tr, silenceFn: async () => [], alphaFn: mk(true), cardInfoFn: async () => ({ duration: 5 }) });
  assert.match(good.join('\n'), /end screen is solid/i);
  assert.equal(r2.endScreen.opaque, true);
});

test('qa: the end screen is the lf-endscreen card even when a later-starting skip card overlaps it', async () => {
  // the real run: end screen 9.2-13 (to the end), a 2.5 s skip card starting later at 9.7
  const cards = [{ start: 0.3, file: 'cards/01-lf-chapter-b5be19b5.mov' }, { start: 9.2, file: 'cards/02-lf-endscreen-429b763e.mov' }, { start: 9.7, file: 'cards/03-lf-skip-d8b5d831.mov' }];
  const { dir, editPath } = fixture({ cards });
  for (const c of cards) { mkdirSync(join(dir, 'cards'), { recursive: true }); writeFileSync(join(dir, c.file), 'x'); }
  const len = { chapter: 3, endscreen: 0.8, skip: 2.5 };
  const lines = [];
  const seen = [];
  const r = await qa({ edit: editPath, log: (l) => lines.push(l), transcribeFn: async () => [w('a', 1, 1.5), w('b', 1.5, 2), w('c', 2, 2.5), w('d', 2.5, 3), w('e', 3, 3.5), w('f', 3.5, 4)], silenceFn: async () => [],
    cardInfoFn: async (f) => ({ duration: len[/lf-([a-z]+)/.exec(f)[1]] }), alphaFn: async (f) => { seen.push(f); return { opaque: true, minAlpha: 255 }; } });
  assert.equal(r.endScreen.found, true, lines.join('\n'));
  assert.equal(r.endScreen.file, 'cards/02-lf-endscreen-429b763e.mov');
  assert.deepEqual(seen, [join(dir, 'cards/02-lf-endscreen-429b763e.mov')]);
  assert.match(lines.join('\n'), /end screen is solid/);
});

test('endScreenCard: lf-endscreen by file name or cardPlan, else a card that runs to the end, never just the latest', () => {
  const total = 100;
  const end = { start: 90, duration: 10, file: 'cards/04-lf-endscreen-aaaaaaaa.mov' };
  const skip = { start: 97, duration: 2.5, file: 'cards/05-lf-skip-bbbbbbbb.mov' };
  assert.equal(endScreenCard([end, skip], total), end);
  // named by cardPlan (a hand-made file)
  const own = { start: 92, duration: 8, file: 'my-end.mov' };
  assert.equal(endScreenCard([own, skip], total, { cardPlan: [{ type: 'lf-endscreen', start: 92, dur: 8 }] }), own);
  // no type anywhere: the card that runs to the end, even if another starts later
  const tail = { start: 85, duration: 15, file: 'outro.mov' };
  assert.equal(endScreenCard([tail, skip], total), tail);
  // a skip card running to the end is not an end screen when a plain card also does
  const skipEnd = { start: 98, duration: 2, file: 'cards/06-lf-skip-cccccccc.mov' };
  assert.equal(endScreenCard([tail, skipEnd], total), tail);
  assert.equal(endScreenCard([skip], total), null);
});

test('qa error paths: missing draft, draft with no sound, missing model, transcription failure', async () => {
  const { dir, editPath } = fixture();
  await assert.rejects(() => qa({ edit: editPath, file: join(dir, 'nope.mp4'), log: quiet, transcribeFn: async () => [] }), /draft.*isn't there|can't find the draft/i);
  await assert.rejects(() => qa({ edit: editPath, log: quiet, hasAudioFn: async () => false, transcribeFn: async () => [] }), /no sound/i);
  await assert.rejects(() => qa({ edit: join(dir, 'missing.json'), log: quiet }), /edit\.json/);
  await assert.rejects(() => qa({ edit: editPath, log: quiet, exists: () => false }), (e) => e.code === 'MODEL_MISSING');
  await assert.rejects(() => qa({ edit: editPath, log: quiet, transcribeFn: async () => { throw new Error('whisper-cli exited 1'); }, silenceFn: async () => [] }), /whisper-cli exited 1/);
  await assert.rejects(() => qa({ edit: editPath, log: quiet, transcribeFn: async () => [], silenceFn: async () => [] }), /didn't hear any speech/);
  assert.equal(existsSync(join(dir, 'qa.json')), false);
});

test('CLI: qa with the model missing prints the download question and exits 2; music-level works through main', async () => {
  const { dir, editPath } = fixture();
  const prev = process.env.ELMO_WHISPER_MODEL;
  process.env.ELMO_WHISPER_MODEL = '/nope/model.bin';
  const errs = [];
  const orig = console.error;
  console.error = (m) => errs.push(m);
  try {
    writeFileSync(join(dir, 'a.mov'), '');
    assert.equal(await main(['qa', '--edit', editPath]), 2);
    assert.match(errs.join('\n'), /Want me to download it\?/);
    errs.length = 0;
    assert.equal(await main(['qa', '--edit', editPath, '--file', join(dir, 'zzz.mp4')]), 1);
    assert.equal(await main(['music-level', '--edit', editPath]), 0);
  } finally {
    console.error = orig;
    if (prev === undefined) delete process.env.ELMO_WHISPER_MODEL; else process.env.ELMO_WHISPER_MODEL = prev;
  }
});

test('sfx bare names still go through resolveSfx even when a same-named file sits beside edit.json; music prefers the beside file', () => {
  const { dir } = fixture();
  writeFileSync(join(dir, 'whoosh.wav'), 'x');
  writeFileSync(join(dir, 'bed.mp3'), 'x');
  const edit = { master: 'a', cams: {}, segments: [], music: [{ file: 'bed.mp3', start: 0, end: 5 }], sfx: [{ t: 1, file: 'whoosh.wav' }] };
  const calls = [];
  const { inputs } = mixGraph(edit, { voice: 'v.wav', norm: null, total: 5, resolveFile: (f) => { calls.push(f); return `sfx:${f}`; }, resolveMusic: musicResolver(dir) });
  assert.deepEqual(calls, ['whoosh.wav']);
  assert.ok(inputs.flat().includes(join(dir, 'bed.mp3')));
  assert.ok(inputs.flat().includes('sfx:whoosh.wav'));
});

test('subs --final reads edit-time words as they are', async () => {
  const { dir, editPath } = fixture();
  writeFileSync(join(dir, 'final.json'), JSON.stringify([w('hello', 1, 1.4), w('world', 1.4, 1.9)]));
  assert.equal(await main(['subs', '--edit', editPath, '--words', join(dir, 'final.json'), '--final']), 0);
  assert.match(readFileSync(join(dir, 'T.srt'), 'utf8'), /hello world/);
});
