#!/usr/bin/env node
// Voice removal for ASMR reels: runs an OPTIONAL external separator the user chose in setup and returns a voice-free wav.
// The kit ships no separator code; tools live in ~/.elmo-edit/separators/<id>/venv and are installed only after a yes.
//
//   node separate.mjs <wav> --out <dir> [--brand B] [--separator id]
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync } from 'node:fs';
import { basename, extname, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { isMain } from '../graphics/engine/args.mjs';
import { KIT_ROOT, elmoHome } from './lib/paths.mjs';
import { run } from './lib/ffmpeg.mjs';
import { loadBrand } from './lib/brand.mjs';
import { readPrefs } from './lib/prefs.mjs';

export const USAGE = 'Usage: node separate.mjs <wav> --out <dir> [--brand B] [--separator id]\n       node separate.mjs --install <id>';
export const NONE_CHOSEN = "Removing your voice needs a helper tool that isn't set up yet. Run /elmo-edit:setup and choose one.";
const STDERR_CAP = 8000;
const DEFAULT_TIMEOUT_MS = 60 * 60 * 1000;

export const separatorsHome = (env = process.env) => env.ELMO_SEPARATORS_HOME || join(elmoHome(), 'separators');

export function loadSeparators(file = join(KIT_ROOT, 'presets', 'separators.json')) {
  return JSON.parse(readFileSync(file, 'utf8')).separators;
}
const find = (id, list = loadSeparators()) => list.find((s) => s.id === id);

export const venvDir = (id, env) => join(separatorsHome(env), id, 'venv');
export const binPath = (sep, env, platform = process.platform) =>
  join(venvDir(sep.id, env), platform === 'win32' ? 'Scripts' : 'bin', sep.bin + (platform === 'win32' ? '.exe' : ''));

// For doctor: is this separator known, installed here, usable on this platform, and what is its licence?
export function separatorStatus(id, { env = process.env, platform = process.platform } = {}) {
  const sep = find(id);
  if (!sep) return { known: false, installed: false, platformOk: false, licence: null };
  return {
    known: true,
    installed: existsSync(binPath(sep, env, platform)),
    platformOk: sep.platforms.includes(platform),
    licence: sep.licence,
  };
}

// Fills {bin} {in} {outDir} {modelDir} {stem} inside each argv item. Returns an argv array: never a shell string.
export function fillCommand(template, vars) {
  return template.map((a) => a.replace(/\{(bin|in|outDir|modelDir|stem)\}/g, (_, k) => vars[k]));
}

const globToRe = (g) => new RegExp(`^${g.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*')}$`);

function walk(dir) {
  const out = [];
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) out.push(...walk(p)); else out.push(p);
  }
  return out;
}

const PYTHON_NAMES = ['python3.12', 'python3.11', 'python3.10', 'python3'];
const defaultRunner = (cmd, args) => spawnSync(cmd, args, { encoding: 'utf8' });
export const NO_PYTHON = 'Removing your voice needs Python 3.10 to 3.12. Install it with `brew install python@3.11` and run setup again.';

// First python on the PATH whose version is 3.10 to 3.12 (the tools' wheels need that). runner(cmd, args) -> { status, stdout, stderr }.
export function findPython(runner = defaultRunner) {
  for (const name of PYTHON_NAMES) {
    let r;
    try { r = runner(name, ['--version']); } catch { continue; }
    if (!r || r.error || r.status !== 0) continue;
    const m = /Python 3\.(\d+)/.exec(`${r.stdout ?? ''}${r.stderr ?? ''}`);
    if (m && Number(m[1]) >= 10 && Number(m[1]) <= 12) return name;
  }
  throw new Error(NO_PYTHON);
}

// Ready-to-run install steps: [{ say, argv }] with {python} {venv} {pip} filled in. argv only, no shell, no "~".
export function installSteps(id, { env = process.env, platform = process.platform, python } = {}) {
  const sep = find(id);
  if (!sep) throw new Error(`"${id}" isn't a voice-removal tool I know.`);
  const vars = {
    python: python ?? findPython(),
    venv: venvDir(id, env),
    pip: join(venvDir(id, env), platform === 'win32' ? 'Scripts' : 'bin', platform === 'win32' ? 'pip.exe' : 'pip'),
  };
  return sep.install.map((s) => ({ say: s.say, argv: s.cmd ? s.cmd.map((a) => a.replace(/\{(python|venv|pip)\}/g, (_, k) => vars[k])) : null }));
}

// Runs argv with spawn (no shell), keeps only the tail of stderr, kills after timeoutMs. Never rejects.
export function runTool(argv, { timeoutMs = DEFAULT_TIMEOUT_MS } = {}) {
  return new Promise((res) => {
    let tail = '';
    let timedOut = false;
    let settled = false;
    const done = (r) => { if (!settled) { settled = true; if (timer) clearTimeout(timer); res({ ...r, stderr: tail, timedOut }); } };
    let child;
    let timer;
    try { child = spawn(argv[0], argv.slice(1), { stdio: ['ignore', 'ignore', 'pipe'] }); } catch (e) { tail = e.message; return done({ code: -1 }); }
    timer = setTimeout(() => { timedOut = true; child.kill('SIGKILL'); }, timeoutMs);
    child.stderr.on('data', (d) => { tail = (tail + d).slice(-STDERR_CAP); });
    child.on('error', (e) => { tail += `\n${e.message}`; done({ code: -1 }); });
    child.on('close', (code) => done({ code }));
  });
}

// Install runner that shows the tool's own progress as it goes and keeps the tail of its errors. Never rejects.
function installRunner(argv) {
  return new Promise((res) => {
    let tail = '';
    let child;
    try { child = spawn(argv[0], argv.slice(1), { stdio: ['ignore', 'inherit', 'pipe'] }); } catch (e) { res({ code: -1, stderr: e.message }); return; }
    child.stderr.on('data', (d) => { process.stderr.write(d); tail = (tail + d).slice(-STDERR_CAP); });
    child.on('error', (e) => res({ code: -1, stderr: `${tail}\n${e.message}` }));
    child.on('close', (code) => res({ code: code ?? -1, stderr: tail }));
  });
}

// Installs one separator into its own private Python space, step by step, saying what each step is.
// runner(argv) -> { code, stderr } is injectable so tests install nothing. Throws plain-English errors.
export async function installSeparator(id, { runner = installRunner, python, env = process.env, platform = process.platform, log = console.log, status = separatorStatus } = {}) {
  const steps = installSteps(id, { env, platform, python });
  for (const [i, step] of steps.entries()) {
    log(`Step ${i + 1} of ${steps.length}: ${step.say}`);
    if (!step.argv) continue;
    const r = await runner(step.argv);
    if (r.code !== 0) throw new Error(`The install didn't finish at step ${i + 1} (${step.say}). ${lastLines(r.stderr) || 'No details were given.'} Nothing else on your computer was changed; fix that and run it again.`);
  }
  if (!status(id, { env, platform }).installed) {
    const name = find(id)?.name ?? id;
    throw new Error(`The install finished but I can't find ${name} - try again, or tell me the last lines above.`);
  }
  log(`${id} is installed. Save it as your choice with:\n  node "\${CLAUDE_PLUGIN_ROOT}/kit/tools/elmo.mjs" longform prefs set separator ${id} --brand <your brand>`);
}

const lastLines = (s, n = 4) => String(s).trim().split('\n').slice(-n).join(' ').slice(0, 400);

// Returns the path of <outDir>/<stem>-novoice.wav (48 kHz 24-bit). Throws plain-English errors.
export async function separate(wav, { outDir, prefs = {}, separator, env = process.env, platform = process.platform, timeoutMs } = {}) {
  const id = separator || prefs.separator;
  if (!id) throw new Error(NONE_CHOSEN);
  const sep = find(id);
  if (!sep) throw new Error(`"${id}" isn't a voice-removal tool I know. Run /elmo-edit:setup and choose one from the list.`);
  if (!sep.platforms.includes(platform)) {
    throw new Error(`${sep.name} doesn't work on this computer (${platform}). Run /elmo-edit:setup and choose a different voice-removal tool.`);
  }
  const bin = binPath(sep, env, platform);
  if (!existsSync(bin)) throw new Error(`${sep.name} isn't installed yet. Run /elmo-edit:setup and it will install it for you, with your yes.`);
  if (!wav || !existsSync(wav)) throw new Error(`I can't find the sound file to clean: ${wav ?? '(none given)'}.`);
  if (!outDir) throw new Error('Tell me where to put the result with --out <folder>.');

  const input = resolve(wav);
  const stem = basename(input, extname(input));
  outDir = resolve(outDir);
  mkdirSync(outDir, { recursive: true });
  const final = join(outDir, `${stem}-novoice.wav`);
  const work = join(outDir, `.separate-${process.pid}-${Date.now()}`);
  const modelDir = join(separatorsHome(env), sep.id, 'models');
  mkdirSync(work, { recursive: true });
  mkdirSync(modelDir, { recursive: true });
  const cleanup = () => rmSync(work, { recursive: true, force: true });
  try {
    const argv = fillCommand(sep.command, { bin, in: input, outDir: work, modelDir, stem });
    const r = await runTool(argv, { timeoutMs: timeoutMs ?? (Number(env.ELMO_SEPARATE_TIMEOUT_MS) || DEFAULT_TIMEOUT_MS) });
    if (r.timedOut) throw new Error(`${sep.name} took too long and was stopped. Your original sound is untouched. Try a shorter clip or a faster tool.`);
    if (r.code !== 0) throw new Error(`${sep.name} stopped with a problem, so no voice-free sound was made. Its last message: ${lastLines(r.stderr) || '(nothing)'}`);

    const files = walk(work);
    let sources;
    if (sep.outputs.sum) {
      sources = sep.outputs.sum.map((name) => files.find((f) => basename(f, extname(f)) === name && statSync(f).size > 0));
      const missing = sep.outputs.sum.filter((_, i) => !sources[i]);
      if (missing.length) throw new Error(`${sep.name} finished but its result is incomplete (missing: ${missing.join(', ')}). Your original sound is untouched.`);
    } else {
      const re = globToRe(sep.outputs.file);
      const hit = files.find((f) => re.test(basename(f)) && statSync(f).size > 0);
      if (!hit) throw new Error(`${sep.name} finished but I couldn't find the voice-free sound it should have made. Your original sound is untouched.`);
      sources = [hit];
    }
    const args = ['-y', '-hide_banner', '-loglevel', 'error', '-nostdin'];
    for (const s of sources) args.push('-i', s);
    if (sources.length > 1) args.push('-filter_complex', `${sources.map((_, i) => `[${i}:a]`).join('')}amix=inputs=${sources.length}:normalize=0[o]`, '-map', '[o]');
    const tmpOut = join(work, 'result.wav');
    args.push('-ar', '48000', '-c:a', 'pcm_s24le', tmpOut);
    try { await run(args); renameSync(tmpOut, final); } catch (e) {
      throw new Error(`${sep.name} worked, but I couldn't save the clean sound file (${lastLines(e.message)}).`);
    }
    return final;
  } finally { cleanup(); }
}

export async function main(argv) {
  let parsed;
  try {
    parsed = parseArgs({ args: argv, options: { out: { type: 'string' }, brand: { type: 'string' }, separator: { type: 'string' }, install: { type: 'string' }, help: { type: 'boolean' } }, allowPositionals: true });
  } catch (e) { console.error(`${e.message}\n${USAGE}`); return 1; }
  const v = parsed.values;
  if (v.help) { console.log(USAGE); return 0; }
  if (argv.includes('--install') && !v.install) { console.error(`--install needs the tool's name, for example: --install demucs-mlx.\n${USAGE}`); return 1; }
  if (v.install) {
    try { await installSeparator(v.install); return 0; } catch (e) { console.error(e.message); return 1; }
  }
  if (!parsed.positionals[0] || !v.out) { console.error(USAGE); return 1; }
  try {
    const prefs = v.separator ? {} : readPrefs(loadBrand(v.brand).dir);
    console.log(await separate(parsed.positionals[0], { outDir: v.out, prefs, separator: v.separator }));
    return 0;
  } catch (e) { console.error(e.message); return 1; }
}

if (isMain(import.meta.url)) process.exitCode = await main(process.argv.slice(2));
