import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, chmodSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { dropRepeats, dropOverSilence, modelPath, ACCURATE_MODEL, wordsFromWhisperJson, transcriptText, MODEL_QUESTION, resolveLanguage, transcriptCheck } from '../kit/tools/lib/hallucination.mjs';
import { transcribeAccurate } from '../kit/tools/transcribe.mjs';
import { transcribeMaster, main } from '../kit/tools/longform.mjs';

const say = (text, t0, step = 0.3) => text.split(' ').map((w, i) => ({ w, start: t0 + i * step, end: t0 + i * step + 0.25 }));

test('dropRepeats removes the 14 "So, let\'s go."', () => {
  const words = [...say('Welcome to the show.', 0)];
  for (let i = 0; i < 14; i++) words.push(...say("So, let's go.", 10 + i * 1.5));
  words.push(...say('Right then.', 40));
  const r = dropRepeats(words, { minRun: 3 });
  assert.equal(r.dropped.length, 13);
  assert.equal(r.words.filter((w) => w.w === 'go.').length, 1);
  assert.match(r.dropped[0].reason, /14 times/);
  assert.equal(r.dropped[0].text, "So, let's go.");
  assert.deepEqual(r.words.map((w) => w.w).slice(-2), ['Right', 'then.']);
});

test('dropRepeats keeps short runs and drops all of a run whose first sits in silence', () => {
  const two = [...say('Okay go.', 0), ...say('Okay go.', 2)];
  assert.equal(dropRepeats(two, { minRun: 3 }).dropped.length, 0);
  const three = [...say('Thank you.', 0), ...say('Thank you.', 2), ...say('Thank you.', 4)];
  assert.equal(dropRepeats(three, { silences: [{ start: -1, end: 1 }] }).dropped.length, 3);
  assert.equal(dropRepeats(three, { silences: [] }).dropped.length, 2);
});

test('dropOverSilence drops words inside a silence, by midpoint', () => {
  const words = [{ w: 'a', start: 0, end: 1 }, { w: 'Thank', start: 5, end: 5.5 }, { w: 'you.', start: 5.5, end: 6 }, { w: 'edge', start: 1.0, end: 1.8 }];
  const r = dropOverSilence(words, [{ start: 4, end: 7 }, { start: 1.5, end: 3 }]);
  assert.deepEqual(r.words.map((w) => w.w), ['a', 'edge']);
  assert.deepEqual(r.dropped.map((d) => d.text), ['Thank', 'you.']);
  assert.ok(r.dropped[0].reason);
});

test('modelPath prefers ELMO_WHISPER_MODEL', () => {
  assert.equal(modelPath({ ELMO_WHISPER_MODEL: '/x/m.bin' }, '/h'), '/x/m.bin');
  assert.equal(modelPath({}, '/h'), join('/h', '.cache', 'whisper-cpp', ACCURATE_MODEL));
});

test('missing accurate model gives the download question, not a crash', async () => {
  await assert.rejects(() => transcribeAccurate('x.wav', { model: '/nope.bin', exists: () => false }), (e) => e.code === 'MODEL_MISSING' && e.message === MODEL_QUESTION);
  const prev = process.env.ELMO_WHISPER_MODEL;
  process.env.ELMO_WHISPER_MODEL = '/nope/model.bin';
  const errs = [];
  const orig = console.error;
  console.error = (m) => errs.push(m);
  try {
    const dir = mkdtempSync(join(tmpdir(), 'lft-'));
    const edit = join(dir, 'edit.json');
    writeFileSync(edit, JSON.stringify({ master: 'a', cams: { a: { file: 'a.mov' } }, segments: [] }));
    writeFileSync(join(dir, 'a.mov'), '');
    const code = await main(['transcribe', '--edit', edit]);
    assert.equal(code, 2);
    assert.match(errs.join('\n'), /Want me to download it\?/);
  } finally { console.error = orig; if (prev === undefined) delete process.env.ELMO_WHISPER_MODEL; else process.env.ELMO_WHISPER_MODEL = prev; }
});

test('wordsFromWhisperJson joins punctuation and skips special tokens', () => {
  const tok = (text, from, to) => ({ text, offsets: { from, to } });
  const j = { transcription: [{ tokens: [tok('[_BEG_]', 0, 0), tok('[_TT_142]', 0, 0), tok(' Hello', 100, 350), tok(' there', 380, 680), tok('.', 970, 1000), tok(' Hi', 1000, 1200)] }] };
  assert.deepEqual(wordsFromWhisperJson(j), [{ w: 'Hello', start: 0.1, end: 0.35 }, { w: 'there.', start: 0.38, end: 1 }, { w: 'Hi', start: 1, end: 1.2 }]);
  assert.equal(transcriptText(wordsFromWhisperJson(j)), '[00:00] Hello there.\n[00:01] Hi\n');
});

test('transcribeMaster writes words, transcript and dropped beside edit.json, using cleaned audio and relative paths', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'lft-'));
  const edit = join(dir, 'edit.json');
  writeFileSync(edit, JSON.stringify({ master: 'a', cams: { a: { file: 'a.mov', audio: 'clean/a.wav' } }, segments: [] }));
  mkdirSync(join(dir, 'clean'));
  writeFileSync(join(dir, 'clean', 'a.wav'), '');
  let seen;
  const raw = [...say('Hello there.', 0), ...say('Thank you.', 5)];
  const r = await transcribeMaster({ edit, log: () => {}, transcribeFn: async (f) => { seen = f; return raw; }, silenceFn: async () => [{ start: 4, end: 8 }] });
  assert.equal(seen, join(dir, 'clean', 'a.wav'));
  assert.deepEqual(JSON.parse(readFileSync(join(dir, 'words.json'), 'utf8')).map((w) => w.w), ['Hello', 'there.']);
  assert.match(readFileSync(join(dir, 'transcript.txt'), 'utf8'), /^\[00:00\] Hello there\./);
  assert.deepEqual(JSON.parse(readFileSync(join(dir, 'dropped.json'), 'utf8')).map((d) => d.text), ['Thank', 'you.']);
  assert.equal(r.words.length, 2);
});

// A stub whisper-cli: records its argv, writes a canned -ojf JSON.
function stub(canned) {
  const dir = mkdtempSync(join(tmpdir(), 'lft-stub-'));
  const bin = join(dir, 'whisper-cli');
  writeFileSync(join(dir, 'canned.json'), JSON.stringify(canned));
  writeFileSync(bin, `#!/usr/bin/env node
const fs = require('fs');
const a = process.argv.slice(2);
fs.writeFileSync(${JSON.stringify(join(dir, 'argv.json'))}, JSON.stringify(a));
fs.copyFileSync(${JSON.stringify(join(dir, 'canned.json'))}, a[a.indexOf('-of') + 1] + '.json');
`);
  chmodSync(bin, 0o755);
  const wav = join(dir, 'in.wav');
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'sine=frequency=300:duration=1', wav]);
  const model = join(dir, 'm.bin');
  writeFileSync(model, 'x');
  return { dir, bin, wav, model, argv: () => JSON.parse(readFileSync(join(dir, 'argv.json'), 'utf8')) };
}
const tok = (text, from, to) => ({ text, offsets: { from, to } });
const ENGLISH = { transcription: [{ tokens: [tok(' Hi', 0, 200), tok(' there', 200, 500), tok('.', 500, 520)] }] };

test('language comes from brand.locale, --language overrides, auto when neither', { skip: process.platform === 'win32' && 'the stand-in whisper-cli is a shebang script, which Windows cannot run' }, async () => {
  const st = stub(ENGLISH);
  process.env.ELMO_WHISPER_CLI = st.bin;
  try {
    const lang = async (opts) => { await transcribeAccurate(st.wav, { model: st.model, ...opts }); return st.argv(); };
    let a = await lang({ brand: { locale: 'en-AU' } });
    assert.equal(a[a.indexOf('-l') + 1], 'en');
    assert.deepEqual([a[0], a[1], a[2], a[4], a[5], a[7]], ['-m', st.model, '-f', '-ojf', '-of', '-l']);
    assert.ok(a.includes('-np') && a[3].endsWith('in.wav'));
    a = await lang({ brand: { locale: 'en-AU' }, language: 'fr' });
    assert.equal(a[a.indexOf('-l') + 1], 'fr');
    a = await lang({ brand: {} });
    assert.equal(a[a.indexOf('-l') + 1], 'auto');
    a = await lang({ language: 'auto', brand: { locale: 'ja-JP' } });
    assert.equal(a[a.indexOf('-l') + 1], 'auto');
    assert.equal(resolveLanguage({ brand: { locale: 'pt_BR' } }), 'pt');
  } finally { delete process.env.ELMO_WHISPER_CLI; }
});

test('unspaced languages: each token is a word with its own timestamps', () => {
  const j = { transcription: [{ tokens: [tok('[_BEG_]', 0, 0), tok('你', 0, 300), tok('好', 300, 600), tok('，', 600, 650), tok('世界', 700, 1200)] }] };
  assert.deepEqual(wordsFromWhisperJson(j, { language: 'zh' }).map((w) => [w.w, w.start, w.end]), [['你', 0, 0.3], ['好', 0.3, 0.6], ['，', 0.6, 0.65], ['世界', 0.7, 1.2]]);
  // no leading spaces anywhere: same treatment even if the language is auto
  assert.equal(wordsFromWhisperJson(j, { language: 'auto' }).length, 4);
  // spaced languages still join
  assert.equal(wordsFromWhisperJson(ENGLISH, { language: 'en' }).length, 2);
});

test('non-speech markers are skipped', () => {
  const j = { transcription: [{ tokens: [tok(' [', 0, 10), tok('BLANK', 10, 20), tok('_', 20, 30), tok('AUDIO', 30, 40), tok(']', 40, 50), tok(' (', 50, 60), tok('music', 60, 70), tok(')', 70, 80), tok(' [Applause]', 80, 90), tok(' Hi', 100, 200)] }] };
  assert.deepEqual(wordsFromWhisperJson(j).map((w) => w.w), ['Hi']);
});

test('transcriptCheck: fatal on nothing, warning when over half dropped', () => {
  assert.match(transcriptCheck(0, 0, 'en').fatal, /language setting.*silent.*wrong file/);
  assert.ok(transcriptCheck(10, 0).fatal);
  assert.match(transcriptCheck(10, 4, 'en').warning, /more than half/);
  assert.deepEqual(transcriptCheck(10, 6), {});
});

test('transcribeMaster: no words throws and writes nothing; mostly-dropped warns but writes', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'lft-'));
  const edit = join(dir, 'edit.json');
  writeFileSync(edit, JSON.stringify({ master: 'a', cams: { a: { file: 'a.wav' } }, segments: [] }));
  writeFileSync(join(dir, 'a.wav'), '');
  await assert.rejects(() => transcribeMaster({ edit, log: () => {}, transcribeFn: async () => [], silenceFn: async () => [] }), /didn't hear any speech/);
  assert.throws(() => readFileSync(join(dir, 'words.json')));
  const logs = [];
  const raw = [...say('Hello there.', 0), ...say('Thank you.', 5), ...say('Bye now.', 7)];
  await transcribeMaster({ edit, log: (m) => logs.push(m), transcribeFn: async () => raw, silenceFn: async () => [{ start: 4, end: 9 }] });
  assert.ok(logs.some((l) => /WARNING.*more than half/.test(l)));
  assert.equal(JSON.parse(readFileSync(join(dir, 'words.json'), 'utf8')).length, 2);
});

test('missing model is reported before "Listening"', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'lft-'));
  const edit = join(dir, 'edit.json');
  writeFileSync(edit, JSON.stringify({ master: 'a', cams: { a: { file: 'a.wav' } }, segments: [] }));
  writeFileSync(join(dir, 'a.wav'), '');
  const logs = [];
  await assert.rejects(() => transcribeMaster({ edit, log: (m) => logs.push(m), exists: () => false }), (e) => e.code === 'MODEL_MISSING');
  assert.deepEqual(logs, []);
});
