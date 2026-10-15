import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync, existsSync, readFileSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tmpdir } from './helpers/fixtures.mjs';
import { main, findLibrary } from '../kit/tools/sfx.mjs';
import { resolveSfx } from '../kit/tools/encode.mjs';
import { audioDuration } from '../kit/tools/lib/ffmpeg.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const OWN = ['whoosh_soft', 'scratch', 'riser_drop', 'boom', 'cash', 'alarm', 'shutter', 'swoosh_big', 'suspense'];

async function capture(fn) {
  const lines = [];
  const orig = console.log;
  console.log = (...a) => lines.push(a.join(' '));
  try { return { code: await fn(), out: lines.join('\n') }; } finally { console.log = orig; }
}

test('sfx list prints the 9 own-work files with length and source', async () => {
  const { code, out } = await capture(() => main(['list']));
  assert.equal(code, 0);
  for (const n of OWN) assert.match(out, new RegExp(`^${n}\\s+\\d+\\.\\d+\\s+own$`, 'm'));
});

test('shipped files are 48 kHz stereo 16-bit with no metadata tags', () => {
  for (const n of OWN) {
    const r = spawnSync('ffprobe', ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', join(ROOT, 'kit', 'sfx', `${n}.wav`)], { encoding: 'utf8' });
    const j = JSON.parse(r.stdout);
    assert.equal(j.streams[0].sample_rate, '48000');
    assert.equal(j.streams[0].channels, 2);
    assert.equal(j.streams[0].codec_name, 'pcm_s16le');
    assert.deepEqual(Object.keys(j.format.tags ?? {}), []);
  }
});

test('LICENCES.md lists all 9 shipped files as own work, MIT', () => {
  const t = readFileSync(join(ROOT, 'kit', 'sfx', 'LICENCES.md'), 'utf8');
  for (const n of OWN) assert.match(t, new RegExp(`${n}\\.wav`));
  assert.match(t, /MIT/);
  assert.match(t, /Pixabay Content License/);
});

test('extras with a missing library prints unavailable and exits 0', async () => {
  const dir = tmpdir();
  const { code, out } = await capture(() => main(['extras', '--library', join(dir, 'nope'), '--out', join(dir, 'x')]));
  assert.equal(code, 0);
  assert.match(out, /unavailable/i);
  assert.equal(existsSync(join(dir, 'x', 'pop.wav')), false);
});

test('extras builds pop.wav <= 0.15 s at -3 dBFS from a fake library', async () => {
  const dir = tmpdir();
  const lib = join(dir, 'lib with space');
  mkdirSync(lib);
  // 0.3 s of silence then a 0.6 s quiet tone: exercises silence trim, trim length and normalise.
  const g = spawnSync('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'anullsrc=r=44100:cl=mono:d=0.3', '-f', 'lavfi', '-i', 'sine=frequency=880:sample_rate=44100:duration=0.6', '-filter_complex', '[1]volume=0.2[t];[0][t]concat=n=2:v=0:a=1', join(lib, 'pop.mp3')], { encoding: 'utf8' });
  assert.equal(g.status, 0, g.stderr);
  const out = join(dir, 'extras');
  const { code } = await capture(() => main(['extras', '--library', lib, '--out', out]));
  assert.equal(code, 0);
  const wav = join(out, 'pop.wav');
  assert.ok(existsSync(wav));
  assert.ok((await audioDuration(wav)) <= 0.1501);
  const v = spawnSync('ffmpeg', ['-hide_banner', '-nostats', '-i', wav, '-af', 'volumedetect', '-f', 'null', '-'], { encoding: 'utf8' });
  const peak = Number(v.stderr.match(/max_volume: (-?[\d.]+) dB/)[1]);
  assert.ok(Math.abs(peak - -3) < 0.3, `peak ${peak}`);
  assert.ok(!existsSync(join(out, 'click.wav')), 'only sources present are built');
  const { out: listed } = await capture(() => main(['list', '--out', out]));
  assert.match(listed, /^pop\s+0\.\d+\s+extra$/m);
});

test('findLibrary honours the search order and returns null when absent', () => {
  const dir = tmpdir();
  const a = join(dir, 'home', '.claude', 'skills', 'media-use', 'audio', 'assets', 'sfx');
  const b = join(dir, 'home', '.claude', 'plugins', 'cache', 'mk', 'plug', '1.0', 'skills', 'media-use', 'audio', 'assets', 'sfx');
  assert.equal(findLibrary(join(dir, 'home')), null);
  mkdirSync(b, { recursive: true });
  assert.equal(findLibrary(join(dir, 'home')), b);
  mkdirSync(a, { recursive: true });
  assert.equal(findLibrary(join(dir, 'home')), a);
});

test('resolveSfx finds plan sfx, extras with or without prefix, and kit files', () => {
  const dir = tmpdir();
  mkdirSync(join(dir, 'sfx', 'extras'), { recursive: true });
  writeFileSync(join(dir, 'sfx', 'own.wav'), '');
  writeFileSync(join(dir, 'sfx', 'extras', 'pop.wav'), '');
  assert.equal(resolveSfx('own.wav', dir), join(dir, 'sfx', 'own.wav'));
  assert.equal(resolveSfx('pop.wav', dir), join(dir, 'sfx', 'extras', 'pop.wav'));
  assert.equal(resolveSfx('extras/pop.wav', dir), join(dir, 'sfx', 'extras', 'pop.wav'));
  assert.equal(resolveSfx('boom.wav', dir), join(ROOT, 'kit', 'sfx', 'boom.wav'));
  assert.throws(() => resolveSfx('nothing.wav', dir), /not found/);
});

test('resolveSfx rejects traversal and absolute paths, and confines to the sfx folders', () => {
  const dir = tmpdir();
  mkdirSync(join(dir, 'sfx'), { recursive: true });
  writeFileSync(join(dir, 'x.wav'), '');
  writeFileSync(join(dir, 'sfx', 'ok.wav'), '');
  assert.throws(() => resolveSfx('../x.wav', dir), /not allowed|not found/);
  assert.throws(() => resolveSfx('../../x.wav', dir), /not allowed/);
  assert.throws(() => resolveSfx('sub/../../x.wav', dir), /not allowed/);
  assert.throws(() => resolveSfx(join(dir, 'x.wav'), dir), /not allowed/);
  assert.throws(() => resolveSfx('x.wav', dir), /not found/); // no bare planDir fallback
  assert.equal(resolveSfx('ok.wav', dir), join(dir, 'sfx', 'ok.wav'));
});

test('resolveSfx resolves extras/ prefix against the kit dir', () => {
  const dir = tmpdir();
  const kitExtras = join(ROOT, 'kit', 'sfx', 'extras');
  mkdirSync(kitExtras, { recursive: true });
  const f = join(kitExtras, 'zz_test_pop.wav');
  writeFileSync(f, '');
  try {
    assert.equal(resolveSfx('extras/zz_test_pop.wav', dir), f);
    assert.equal(resolveSfx('zz_test_pop.wav', dir), f);
  } finally { rmSync(f, { force: true }); }
});

test('findLibrary walk skips node_modules and .git', () => {
  const dir = tmpdir();
  const hit = join(dir, 'home', '.claude', 'plugins', 'cache', 'node_modules', 'media-use', 'audio', 'assets', 'sfx');
  mkdirSync(hit, { recursive: true });
  assert.equal(findLibrary(join(dir, 'home')), null);
});
