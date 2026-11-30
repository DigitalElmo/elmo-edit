import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { dropRepeats, dropOverSilence, modelPath, ACCURATE_MODEL, wordsFromWhisperJson, transcriptText, MODEL_QUESTION } from '../kit/tools/lib/hallucination.mjs';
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
  assert.equal(modelPath({}, '/h'), `/h/.cache/whisper-cpp/${ACCURATE_MODEL}`);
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
