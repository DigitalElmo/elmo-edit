import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, chmodSync, existsSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { commands } from '../kit/tools/elmo.mjs';
import { separate, separatorStatus, fillCommand, loadSeparators, NONE_CHOSEN } from '../kit/tools/separate.mjs';

const base = mkdtempSync(join(tmpdir(), "sep tést it's "));
process.on('exit', () => rmSync(base, { recursive: true, force: true }));
const home = join(base, 'seps');
const env = { ...process.env, ELMO_SEPARATORS_HOME: home };

const sine = (f, secs, out, hz = 440) => spawnSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', `sine=frequency=${hz}:duration=${secs}:sample_rate=44100`, '-ac', '2', out]);
const input = join(base, 'clip é it\'s.wav');
sine(0, 2, input);

// A tiny node script standing in for the real tool. FAKE_MODE: ok | fail | hang | none
function install(id, bin, body) {
  const dir = join(home, id, 'venv', 'bin');
  mkdirSync(dir, { recursive: true });
  const f = join(dir, bin);
  writeFileSync(f, `#!${process.execPath}\n${body}`);
  chmodSync(f, 0o755);
}
const gen = `const {spawnSync}=require('child_process');const {mkdirSync}=require('fs');
const sine=(o,hz)=>spawnSync('ffmpeg',['-y','-loglevel','error','-f','lavfi','-i','sine=frequency='+hz+':duration=2:sample_rate=44100','-ac','2',o]);
const mode=process.env.FAKE_MODE||'ok';
if(mode==='fail'){console.error('line1\\nboom: model not found');process.exit(3);}
if(mode==='hang'){setInterval(()=>{},1000);}
else if(mode!=='none'){`;
const demucs = `${gen}
const a=process.argv; const out=a[a.indexOf('-o')+1]; const inp=a.at(-1);
const stem=require('path').basename(inp).replace(/\\.[^.]+$/,'');
const d=require('path').join(out,'htdemucs_ft',stem); mkdirSync(d,{recursive:true});
sine(d+'/drums.wav',200);sine(d+'/bass.wav',300);sine(d+'/other.wav',400);sine(d+'/vocals.wav',1000);}`;
const asep = `${gen}
const a=process.argv; const out=a[a.indexOf('--output_dir')+1];
const names=JSON.parse(a[a.indexOf('--custom_output_names')+1]);
sine(out+'/'+names.Instrumental+'.wav',500);}`;
install('demucs-mlx', 'demucs-mlx', demucs);
install('audio-separator', 'audio-separator', asep);

const probe = (f) => JSON.parse(spawnSync('ffprobe', ['-v', 'error', '-show_streams', '-of', 'json', f]).stdout).streams[0];

test('separate with no separator chosen says how to choose one', async () => {
  await assert.rejects(separate(input, { outDir: join(base, 'o1'), prefs: { separator: null }, env }), (e) => e.message === NONE_CHOSEN);
  assert.equal(NONE_CHOSEN, "Removing your voice needs a helper tool that isn't set up yet. Run /elmo-edit:setup and choose one.");
});

test('command template fills {in} and {outDir} with quoted paths (argv, no shell)', () => {
  const t = loadSeparators().find((s) => s.id === 'demucs-mlx').command;
  const argv = fillCommand(t, { bin: '/b i/n', in: "/a b/it's é.wav", outDir: '/o u/t', modelDir: '/m', stem: 's' });
  assert.deepEqual(argv, ['/b i/n', '-n', 'htdemucs_ft', '-o', '/o u/t', "/a b/it's é.wav"]);
  const as = loadSeparators().find((s) => s.id === 'audio-separator').command;
  assert.ok(fillCommand(as, { bin: 'x', in: 'i', outDir: 'o', modelDir: 'm', stem: 'ab' }).includes('{"Instrumental":"ab-instrumental"}'));
});

test('presets are well formed', () => {
  for (const s of loadSeparators()) {
    assert.ok(s.id && s.name && s.bin && Array.isArray(s.platforms) && s.install.length && s.command.includes('{in}') && s.outputs && s.speed);
    assert.ok(['boolean', 'string'].includes(typeof s.licence.shareable));
    assert.ok(s.install.every((i) => i.say));
  }
});

test('demucs-mlx: stems summed to a 48 kHz 24-bit wav, work folder removed, odd paths ok', async () => {
  process.env.FAKE_MODE = 'ok';
  const out = join(base, 'out é it\'s');
  const f = await separate(input, { outDir: out, prefs: { separator: 'demucs-mlx' }, env });
  assert.equal(f, join(out, "clip é it's-novoice.wav"));
  const s = probe(f);
  assert.equal(s.sample_rate, '48000');
  assert.equal(s.bits_per_raw_sample, '24');
  assert.deepEqual(readdirSync(out), ["clip é it's-novoice.wav"]);
});

test('audio-separator: single file result used; --separator overrides prefs', async () => {
  process.env.FAKE_MODE = 'ok';
  const f = await separate(input, { outDir: join(base, 'o3'), prefs: { separator: 'demucs-mlx' }, separator: 'audio-separator', env });
  assert.equal(probe(f).sample_rate, '48000');
});

test('not installed: plain message naming the tool', async () => {
  const e2 = { ...env, ELMO_SEPARATORS_HOME: join(base, 'empty') };
  await assert.rejects(separate(input, { outDir: join(base, 'o4'), prefs: { separator: 'demucs-mlx' }, env: e2 }), /Demucs.*isn't installed.*\/elmo-edit:setup/);
});

test('wrong platform and unknown id: plain messages', async () => {
  await assert.rejects(separate(input, { outDir: join(base, 'o5'), separator: 'demucs-mlx', env, platform: 'win32' }), /doesn't work on this computer.*setup/);
  await assert.rejects(separate(input, { outDir: join(base, 'o5'), separator: 'nope', env }), /isn't a voice-removal tool I know/);
});

test('tool fails: plain error with last stderr lines, nothing left behind', async () => {
  process.env.FAKE_MODE = 'fail';
  const out = join(base, 'o6');
  await assert.rejects(separate(input, { outDir: out, separator: 'demucs-mlx', env }), /stopped with a problem.*boom: model not found/);
  assert.deepEqual(readdirSync(out), []);
});

test('tool times out: killed, plain error, no hang', async () => {
  process.env.FAKE_MODE = 'hang';
  const out = join(base, 'o7');
  await assert.rejects(separate(input, { outDir: out, separator: 'demucs-mlx', env, timeoutMs: 400 }), /took too long/);
  assert.deepEqual(readdirSync(out), []);
});

test('tool exits fine but output is missing: plain error', async () => {
  process.env.FAKE_MODE = 'none';
  await assert.rejects(separate(input, { outDir: join(base, 'o8'), separator: 'demucs-mlx', env }), /incomplete|couldn't find/);
  await assert.rejects(separate(input, { outDir: join(base, 'o8'), separator: 'audio-separator', env }), /couldn't find the voice-free sound/);
  assert.deepEqual(readdirSync(join(base, 'o8')), []);
});

test('missing input file is a plain error', async () => {
  await assert.rejects(separate(join(base, 'nope.wav'), { outDir: join(base, 'o9'), separator: 'demucs-mlx', env }), /can't find the sound file/);
});

test('separatorStatus reports known / installed / platform / licence', () => {
  const prev = process.env.ELMO_SEPARATORS_HOME;
  process.env.ELMO_SEPARATORS_HOME = home;
  try {
    const s = separatorStatus('demucs-mlx', { platform: 'darwin' });
    assert.deepEqual([s.known, s.installed, s.platformOk, s.licence.shareable], [true, true, true, true]);
    assert.equal(separatorStatus('demucs-mlx', { platform: 'linux' }).platformOk, false);
    assert.equal(separatorStatus('audio-separator', { platform: 'darwin' }).licence.shareable, 'unknown');
    assert.deepEqual(separatorStatus('zzz'), { known: false, installed: false, platformOk: false, licence: null });
  } finally { if (prev === undefined) delete process.env.ELMO_SEPARATORS_HOME; else process.env.ELMO_SEPARATORS_HOME = prev; }
});

test('separate is registered with the kit', () => { assert.ok(Object.hasOwn(commands, 'separate')); });

const real = join(process.env.HOME, '.elmo-edit', 'separators', 'demucs-mlx', 'venv', 'bin', 'demucs-mlx');
test('real demucs-mlx (only if installed)', { skip: !existsSync(real) }, async () => {
  delete process.env.FAKE_MODE;
  const f = await separate(input, { outDir: join(base, 'real'), separator: 'demucs-mlx', env: { ...process.env } });
  assert.equal(probe(f).sample_rate, '48000');
});
