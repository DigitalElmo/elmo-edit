import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, chmodSync, existsSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { commands } from '../kit/tools/elmo.mjs';
import { separate, separatorStatus, findPython, installSteps, NO_PYTHON, fillCommand, loadSeparators, NONE_CHOSEN } from '../kit/tools/separate.mjs';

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
const d=process.env.FAKE_LAYOUT==='real'?require('path').join(out,stem):require('path').join(out,'htdemucs_ft',stem); mkdirSync(d,{recursive:true});
sine(d+'/drums.wav',200);sine(d+'/bass.wav',300);sine(d+'/other.wav',400);sine(d+'/vocals.wav',1000);}`;
const asep = `${gen}
const a=process.argv; const out=a[a.indexOf('--output_dir')+1];
const names=JSON.parse(a[a.indexOf('--custom_output_names')+1]);
sine(out+'/'+names.Instrumental+'.wav',500);}`;
install('demucs-mlx', 'demucs-mlx', demucs);
install('audio-separator', 'audio-separator', asep);

// The stand-in tools are '#!node' scripts; Windows can't run those directly, so the tests that spawn them run on Mac/Linux only.
const stubs = process.platform === 'win32' ? 'stand-in tools are shebang scripts, which Windows cannot run' : false;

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
  assert.ok(fillCommand(as, { bin: 'x', in: 'i', outDir: 'o', modelDir: 'm', stem: 'ab' }).includes('{"Instrumental":"separated-instrumental"}'));
});

test('presets are well formed', () => {
  for (const s of loadSeparators()) {
    assert.ok(s.id && s.name && s.bin && Array.isArray(s.platforms) && s.install.length && s.command.includes('{in}') && s.outputs && s.speed);
    assert.ok(['boolean', 'string'].includes(typeof s.licence.shareable));
    assert.ok(s.install.every((i) => i.say));
  }
});

test('demucs-mlx: stems summed to a 48 kHz 24-bit wav, work folder removed, odd paths ok', { skip: stubs }, async () => {
  process.env.FAKE_MODE = 'ok';
  const out = join(base, 'out é it\'s');
  const f = await separate(input, { outDir: out, prefs: { separator: 'demucs-mlx' }, env });
  assert.equal(f, join(out, "clip é it's-novoice.wav"));
  const s = probe(f);
  assert.equal(s.sample_rate, '48000');
  assert.equal(s.bits_per_raw_sample, '24');
  assert.deepEqual(readdirSync(out), ["clip é it's-novoice.wav"]);
});

test('audio-separator: single file result used; --separator overrides prefs', { skip: stubs }, async () => {
  process.env.FAKE_MODE = 'ok';
  const f = await separate(input, { outDir: join(base, 'o3'), prefs: { separator: 'demucs-mlx' }, separator: 'audio-separator', env });
  assert.equal(probe(f).sample_rate, '48000');
});

test('not installed: plain message naming the tool', async () => {
  const e2 = { ...env, ELMO_SEPARATORS_HOME: join(base, 'empty') };
  await assert.rejects(separate(input, { outDir: join(base, 'o4'), prefs: { separator: 'demucs-mlx' }, env: e2, platform: 'darwin' }), /Demucs.*isn't installed.*\/elmo-edit:setup/);
});

test('wrong platform and unknown id: plain messages', async () => {
  await assert.rejects(separate(input, { outDir: join(base, 'o5'), separator: 'demucs-mlx', env, platform: 'win32' }), /doesn't work on this computer.*setup/);
  await assert.rejects(separate(input, { outDir: join(base, 'o5'), separator: 'nope', env }), /isn't a voice-removal tool I know/);
});

test('tool fails: plain error with last stderr lines, nothing left behind', { skip: stubs }, async () => {
  process.env.FAKE_MODE = 'fail';
  const out = join(base, 'o6');
  await assert.rejects(separate(input, { outDir: out, separator: 'demucs-mlx', env }), /stopped with a problem.*boom: model not found/);
  assert.deepEqual(readdirSync(out), []);
});

test('tool times out: killed, plain error, no hang', { skip: stubs }, async () => {
  process.env.FAKE_MODE = 'hang';
  const out = join(base, 'o7');
  await assert.rejects(separate(input, { outDir: out, separator: 'demucs-mlx', env, timeoutMs: 400 }), /took too long/);
  assert.deepEqual(readdirSync(out), []);
});

test('tool exits fine but output is missing: plain error', { skip: stubs }, async () => {
  process.env.FAKE_MODE = 'none';
  await assert.rejects(separate(input, { outDir: join(base, 'o8'), separator: 'demucs-mlx', env }), /incomplete|couldn't find/);
  await assert.rejects(separate(input, { outDir: join(base, 'o8'), separator: 'audio-separator', env }), /couldn't find the voice-free sound/);
  assert.deepEqual(readdirSync(join(base, 'o8')), []);
});

test('missing input file is a plain error', async () => {
  await assert.rejects(separate(join(base, 'nope.wav'), { outDir: join(base, 'o9'), separator: 'demucs-mlx', env, platform: 'darwin' }), /can't find the sound file/);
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

test('demucs-mlx real layout (<outDir>/<stem>/drums.wav, no model folder) works', { skip: stubs }, async () => {
  process.env.FAKE_MODE = 'ok'; process.env.FAKE_LAYOUT = 'real';
  try {
    const f = await separate(input, { outDir: join(base, 'o10'), separator: 'demucs-mlx', env });
    assert.equal(probe(f).sample_rate, '48000');
  } finally { delete process.env.FAKE_LAYOUT; }
});

test('a failed run never deletes an earlier good result', { skip: stubs }, async () => {
  process.env.FAKE_MODE = 'ok';
  const out = join(base, 'o11');
  const f = await separate(input, { outDir: out, separator: 'demucs-mlx', env });
  const before = readFileSync(f);
  process.env.FAKE_MODE = 'fail';
  await assert.rejects(separate(input, { outDir: out, separator: 'demucs-mlx', env }));
  assert.deepEqual(readFileSync(f), before);
});

test('findPython picks the first 3.10-3.12 python, else plain error', () => {
  const mk = (map) => (cmd) => (cmd in map ? { status: 0, stdout: `Python ${map[cmd]}\n`, stderr: '' } : { status: 1, stdout: '', stderr: '' });
  assert.equal(findPython(mk({ 'python3.12': '3.12.1', python3: '3.11.0' })), 'python3.12');
  assert.equal(findPython(mk({ 'python3.11': '3.11.9' })), 'python3.11');
  assert.throws(() => findPython(mk({ python3: '3.13.0', 'python3.12': '3.9.1' })), (e) => e.message === NO_PYTHON);
  assert.throws(() => findPython(() => { throw new Error('no'); }), /Python 3\.10 to 3\.12/);
});

test('installSteps gives ready argv with no placeholders and no ~', () => {
  const steps = installSteps('demucs-mlx', { env: { ELMO_SEPARATORS_HOME: '/h o/m e' }, platform: 'darwin', python: 'python3.11' });
  assert.deepEqual(steps[0].argv, ['python3.11', '-m', 'venv', join('/h o/m e', 'demucs-mlx', 'venv')]);
  assert.deepEqual(steps[1].argv, [join('/h o/m e', 'demucs-mlx', 'venv', 'bin', 'pip'), 'install', 'demucs-mlx']);
  assert.equal(steps[2].argv, null);
  const win = installSteps('audio-separator', { env: { ELMO_SEPARATORS_HOME: 'C:/s' }, platform: 'win32', python: 'python' });
  assert.match(win[1].argv[0], /Scripts[\\/]pip\.exe$/);
  assert.ok(!JSON.stringify(steps.map((s) => s.argv)).match(/[{}~]/));
  assert.deepEqual(loadSeparators().find((s) => s.id === 'audio-separator').platforms, ['darwin', 'linux']);
});

// ---- separate --install <id>: fake runner, nothing really installed ----
import { installSeparator, main as separateMain } from '../kit/tools/separate.mjs';

test('installSeparator runs every step through the runner, says each step, and stops with a plain error on failure', async () => {
  const said = [];
  const ran = [];
  const runner = async (argv) => { ran.push(argv); return { code: 0, stderr: '' }; };
  const ready = () => ({ installed: true });
  await installSeparator('demucs-mlx', { runner, python: 'python3.11', env, platform: 'darwin', status: ready, log: (m) => said.push(m) });
  assert.equal(ran.length, 2, 'two real commands, the third step is only a note');
  assert.deepEqual(ran[0].slice(0, 3), ['python3.11', '-m', 'venv']);
  assert.match(ran[1][0], /venv.*pip$/);
  assert.ok(said.some((m) => /private Python space/.test(m)));
  assert.ok(said.some((m) => /first run downloads/.test(m)), 'note-only step is shown');

  assert.ok(said.some((m) => m.includes('longform prefs set separator demucs-mlx --brand <your brand>')), 'full command printed');
  await assert.rejects(installSeparator('demucs-mlx', { runner, python: 'python3.11', env, platform: 'darwin', status: () => ({ installed: false }), log: () => {} }),
    /install finished but I can't find Demucs/);
  const failing = async () => ({ code: 1, stderr: 'ERROR: no matching distribution\nfound for demucs-mlx' });
  await assert.rejects(installSeparator('demucs-mlx', { runner: failing, python: 'python3.11', env, platform: 'darwin', log: () => {} }),
    (e) => /didn't finish/.test(e.message) && /no matching distribution/.test(e.message));
  await assert.rejects(installSeparator('nope', { runner, python: 'python3.11', env, log: () => {} }), /isn't a voice-removal tool I know/);
});

test('installSeparator with no suitable python gives the plain NO_PYTHON error', async () => {
  const savedPath = process.env.PATH;
  process.env.PATH = '/nonexistent';
  try {
    await assert.rejects(installSeparator('demucs-mlx', { runner: async () => ({ code: 0, stderr: '' }), env, log: () => {} }), (e) => e.message === NO_PYTHON);
  } finally { process.env.PATH = savedPath; }
});

test('separate main: --install needs an id and does not need a wav', async () => {
  const errs = [];
  const orig = console.error; console.error = (m) => errs.push(m);
  try { assert.equal(await separateMain(['--install']), 1); } finally { console.error = orig; }
  assert.ok(errs.length);
});
