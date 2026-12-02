// Decoded camera sound (lib/sounds.mjs): plain errors and safe temporary names.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, basename } from 'node:path';
import { decodedSounds, decodeFailure } from '../kit/tools/lib/sounds.mjs';

const setup = () => {
  const dir = mkdtempSync(join(tmpdir(), 'elmo sounds '));
  writeFileSync(join(dir, 'rec.wav'), 'x');
  return { dir, edit: { cams: { rec: { file: join(dir, 'rec.wav'), offset: 0 } } } };
};

test('a full disk says so plainly, with the space a decode needs', async () => {
  const { dir, edit } = setup();
  const runFn = async () => { throw new Error('ffmpeg exited 1\n[out#0/wav] Error writing trailer: No space left on device\nConversion failed!'); };
  await assert.rejects(decodedSounds(edit, ['rec'], join(dir, 'sound'), { runFn, probeFn: async () => ({ duration: 7200 }) }),
    /The disk is full, so I couldn't read the sound of camera "rec"\. .*about 1\.4 GB of free space per hour of recording \(this one needs about 2\.8 GB\)/);
  assert.match(decodeFailure(edit, 'rec', { message: 'write failed: ENOSPC' }, '/x'), /The disk is full/);
});

test('any other failure quotes ffmpeg\'s last lines instead of blaming the recording', async () => {
  const { dir, edit } = setup();
  const runFn = async () => { throw new Error('ffmpeg exited 1\nline one\nline two\n[aist#0:0] Decoding error: Invalid data found\nConversion failed!'); };
  const err = await decodedSounds(edit, ['rec'], join(dir, 'sound'), { runFn }).catch((e) => e);
  assert.match(err.message, /I couldn't read the sound of camera "rec" \(.*rec\.wav\)\. ffmpeg said: .*Decoding error: Invalid data found \| Conversion failed!/);
  assert.doesNotMatch(err.message, /damaged or have no sound/);
});

test('the temporary file carries the process id, so two runs on the same camera never share one', async () => {
  const { dir, edit } = setup();
  const seen = [];
  const runFn = async (args) => { seen.push(args.at(-1)); writeFileSync(args.at(-1), 'wav'); };
  const out = await decodedSounds(edit, ['rec'], join(dir, 'sound'), { runFn });
  assert.match(seen[0], new RegExp(`\\.${process.pid}\\.part\\.wav$`));
  assert.deepEqual(readdirSync(join(dir, 'sound')), [basename(out.rec)]);
});
