#!/usr/bin/env node
// Checks everything the kit needs and says how to install what is missing.
//
//   node elmo.mjs doctor [--json]
//
// Required (exit 1 when any fails): Node >= 22; ffmpeg >= 7 (the encode passes its filter graph
// as -/filter_complex <file>) with the libx264 and prores_ks encoders; ffprobe; the pinned
// HyperFrames CLI (hyperframes doctor); its Chrome (hyperframes browser path); the kit packages
// (fonts and gsap in kit/node_modules); a usable transcription engine (whisper-cli on PATH or at
// HYPERFRAMES_WHISPER_PATH, or the Parakeet model from `hyperframes models list`).
// Advisory: the HDR tone-map tier this ffmpeg allows (zscale / videotoolbox / fallback), HyperFrames
// telemetry status, and the optional long-form pieces: swift (face tracking, Mac only), videotoolbox
// (fast video on a Mac), accurateModel (the 1.5 GB speech model), separator (voice removal for ASMR),
// luts (the person's own colour files). None of these ever fail doctor.
// --json prints {node, ffmpeg, ffprobe, hyperframes, browser, kit, transcribe, hdr, telemetry, swift,
// videotoolbox, accurateModel, separator, luts}, each {ok, version?, detail}.
import { spawn } from 'node:child_process';
import { existsSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { isMain } from '../graphics/engine/args.mjs';
import { hfCommand, HF_VERSION } from './lib/hf.mjs';
import { chooseHdrTier } from './lib/filtergraph.mjs';
import { KIT_ROOT } from './lib/paths.mjs';
import { modelPath } from './lib/hallucination.mjs';
import { LUT_SOURCES } from './lib/longform.mjs';
import { loadBrand } from './lib/brand.mjs';
import { readPrefs } from './lib/prefs.mjs';
import { separatorStatus } from './separate.mjs';

export const USAGE = 'Usage: node elmo.mjs doctor [--json]';
export const KEYS = ['node', 'ffmpeg', 'ffprobe', 'hyperframes', 'browser', 'kit', 'transcribe', 'hdr', 'telemetry', 'swift', 'videotoolbox', 'accurateModel', 'separator', 'luts'];
export const REQUIRED = ['node', 'ffmpeg', 'ffprobe', 'hyperframes', 'browser', 'kit', 'transcribe'];
export const KIT_PACKAGES = [['@fontsource'], ['gsap']];
const MIN_NODE = 22;
const MIN_FFMPEG = 7;

// Never throws: {code, stdout, stderr}; code -1 when the program cannot start.
function execSafe(cmd, args, { timeout = 120_000 } = {}) {
  return new Promise((res) => {
    let child;
    try { child = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'], timeout }); } catch (e) {
      res({ code: -1, stdout: '', stderr: e.message }); return;
    }
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d) => (stdout += d));
    child.stderr.on('data', (d) => (stderr += d));
    child.on('error', (e) => res({ code: -1, stdout, stderr: `${cmd} could not start: ${e.message}` }));
    child.on('close', (code) => res({ code: code ?? -1, stdout, stderr }));
  });
}
const defaultExec = (bin, args) => execSafe(bin, args);
export const defaultHf = (args) => { const c = hfCommand(args); return execSafe(c.cmd, c.args); };

export function parseFfmpegVersion(text) {
  const m = String(text).match(/^ff(?:mpeg|probe) version (\S+)/m);
  if (!m) return null;
  const n = m[1].match(/^n?(\d+)\./) ?? m[1].match(/^n?(\d+)$/);
  return { version: m[1], major: n ? Number(n[1]) : null };
}

const lastLine = (s) => String(s).trim().split('\n').filter(Boolean).at(-1) ?? '';

async function checkFfmpeg(exec) {
  const v = await exec('ffmpeg', ['-version']);
  if (v.code !== 0) return { ok: false, detail: 'ffmpeg not found on PATH' };
  const pv = parseFfmpegVersion(v.stdout);
  if (!pv) return { ok: false, detail: `cannot read the ffmpeg version: ${lastLine(v.stdout)}` };
  if (pv.major !== null && pv.major < MIN_FFMPEG) return { ok: false, version: pv.version, detail: `ffmpeg ${pv.version} is too old: version ${MIN_FFMPEG} or newer is needed` };
  const enc = await exec('ffmpeg', ['-hide_banner', '-encoders']);
  const missing = ['libx264', 'prores_ks'].filter((e) => !new RegExp(`\\s${e}\\s`).test(enc.stdout));
  if (missing.length) return { ok: false, version: pv.version, detail: `ffmpeg ${pv.version} lacks the ${missing.join(' and ')} encoder(s)` };
  return { ok: true, version: pv.version, detail: `ffmpeg ${pv.version} with libx264 and prores_ks${pv.major === null ? ' (development build, version not checked)' : ''}` };
}

async function checkFfprobe(exec) {
  const v = await exec('ffprobe', ['-version']);
  if (v.code !== 0) return { ok: false, detail: 'ffprobe not found on PATH' };
  const pv = parseFfmpegVersion(v.stdout);
  return { ok: true, ...(pv ? { version: pv.version } : {}), detail: `ffprobe ${pv?.version ?? '(version unknown)'}` };
}

async function checkHdr(exec) {
  const [f, h] = await Promise.all([exec('ffmpeg', ['-hide_banner', '-filters']), exec('ffmpeg', ['-hide_banner', '-hwaccels'])]);
  const caps = { zscale: / zscale /.test(f.stdout), scaleVt: / scale_vt /.test(f.stdout), videotoolbox: /^videotoolbox$/m.test(h.stdout) };
  const { tier } = chooseHdrTier('hlg', caps, { allowApprox: true });
  const label = tier === 'colorspace' ? 'fallback' : tier;
  const why = {
    zscale: 'zscale (libzimg): proper HDR tone mapping',
    videotoolbox: 'videotoolbox: hardware HDR tone mapping (macOS)',
    fallback: 'fallback: iPhone HDR is only approximated (install an ffmpeg with libzimg for zscale)',
  }[label];
  return { ok: label !== 'fallback', detail: `${label} - ${why.split(': ')[1]}` };
}

// The kit's fonts and gsap live in kit/node_modules (npm ci); carousels, overlays and brand checks need them.
export function checkKit(kitRoot, exists = existsSync) {
  const missing = KIT_PACKAGES.filter((p) => !exists(join(kitRoot, 'node_modules', ...p))).map((p) => p[0]);
  return missing.length
    ? { ok: false, detail: `kit packages not installed (missing ${missing.join(', ')} in ${join(kitRoot, 'node_modules')})` }
    : { ok: true, detail: `kit packages installed in ${join(kitRoot, 'node_modules')}` };
}

// The active brand's long-form settings; {} when there is no brand or no settings file yet.
function defaultLoadPrefs() { return readPrefs(loadBrand().dir); }

async function checkSwift(exec, platform) {
  if (platform !== 'darwin') return { ok: false, detail: 'Face tracking needs a Mac. Everything else in long-form editing works without it.' };
  const r = await exec('swiftc', ['--version']);
  if (r.code !== 0) return { ok: false, detail: 'Face tracking is not set up. It needs Apple\'s free developer tools: run xcode-select --install (setup can do it for you).' };
  const v = String(r.stdout).match(/Swift version (\S+)/)?.[1];
  return { ok: true, ...(v ? { version: v } : {}), detail: `Face tracking is ready (Swift ${v ?? 'found'})` };
}

async function checkVideotoolbox(exec, platform) {
  if (platform !== 'darwin') return { ok: false, detail: 'The Mac\'s built-in video speed-up is not available here; edits still work, just a little slower.' };
  const r = await exec('ffmpeg', ['-hide_banner', '-hwaccels']);
  return /^videotoolbox$/m.test(r.stdout)
    ? { ok: true, detail: 'videotoolbox: your Mac\'s built-in video speed-up is available' }
    : { ok: false, detail: 'This copy of ffmpeg cannot use your Mac\'s built-in video speed-up; edits still work, just slower.' };
}

const MIN_MODEL_BYTES = 1.4e9;
const fileSize = (p) => { try { return statSync(p).size; } catch { return null; } };

function checkAccurateModel(env, exists, sizeOf) {
  const path = modelPath(env);
  const size = exists(path) ? sizeOf(path) : null;
  if (size !== null && size < MIN_MODEL_BYTES) return { ok: false, detail: `the accurate speech model download looks incomplete (${(size / 1e9).toFixed(2)} GB of about 1.5 GB) - run setup again: ${path}` };
  return exists(path)
    ? { ok: true, detail: `accurate speech model installed: ${path}` }
    : { ok: false, detail: `the accurate speech model (1.5 GB, used for long videos) is not downloaded yet; setup can download it (expected at ${path})` };
}

function checkSeparator(prefs, sepStatus, platform) {
  const id = prefs?.separator;
  if (!id) return { ok: false, detail: 'not set up (only needed to remove your voice from ASMR sound)' };
  const st = sepStatus(id, { platform });
  if (!st.known) return { ok: false, detail: `your settings name a voice-removal tool "${id}" that I don't know; run setup to choose again` };
  if (!st.platformOk) return { ok: false, detail: `${id} can't run on this computer; run setup to choose another voice-removal tool` };
  if (!st.installed) return { ok: false, detail: `${id} is chosen but not installed yet; setup can install it` };
  return { ok: true, detail: `${id} installed${st.licence?.shareable === true ? '' : ' (for your own use: its licence is not clearly open for sharing)'}` };
}

function checkLutFiles(prefs, exists) {
  const luts = prefs?.gear?.luts ?? {};
  const entries = Object.entries(luts);
  if (!entries.length) return { ok: true, detail: 'no colour files (LUTs) saved in your settings; only needed for flat \'log\' camera footage' };
  const missing = entries.filter(([, path]) => !exists(path));
  if (!missing.length) return { ok: true, detail: `${entries.length} colour file(s) found` };
  const lines = missing.map(([cam, path]) => `${cam}: ${path}${LUT_SOURCES[cam] ? ` (download from ${LUT_SOURCES[cam]})` : ''}`);
  return { ok: false, detail: `colour file(s) not found: ${lines.join('; ')}` };
}

export async function runChecks({ exec = defaultExec, hfRun = defaultHf, nodeVersion = process.versions.node, kitRoot = KIT_ROOT, exists = existsSync, env = process.env, platform = process.platform, prefs, loadPrefs = defaultLoadPrefs, sizeOf = fileSize, sepStatus = separatorStatus } = {}) {
  const out = {};
  const major = Number(String(nodeVersion).replace(/^v/, '').split('.')[0]);
  out.node = major >= MIN_NODE
    ? { ok: true, version: nodeVersion, detail: `Node ${nodeVersion}` }
    : { ok: false, version: nodeVersion, detail: `Node ${nodeVersion} is too old: version ${MIN_NODE} or newer is needed` };
  out.ffmpeg = await checkFfmpeg(exec);
  out.ffprobe = await checkFfprobe(exec);

  const doc = await hfRun(['doctor', '--json']);
  let docJson = null;
  try { docJson = JSON.parse(doc.stdout.slice(doc.stdout.indexOf('{'))); } catch { /* not JSON */ }
  const find = (name) => docJson?.checks?.find((c) => c.name === name);
  if (!docJson) {
    out.hyperframes = { ok: false, detail: `hyperframes@${HF_VERSION} did not run (npx needs network the first time): ${lastLine(doc.stderr || doc.stdout)}` };
  } else {
    const ver = find('Version');
    out.hyperframes = { ok: true, version: HF_VERSION, detail: `hyperframes ${ver?.detail ?? HF_VERSION}` };
  }

  const br = docJson ? await hfRun(['browser', 'path']) : { code: 1, stdout: '', stderr: '' };
  out.browser = br.code === 0 && lastLine(br.stdout)
    ? { ok: true, detail: lastLine(br.stdout) }
    : { ok: false, detail: `no Chrome for HyperFrames yet: run npx --yes hyperframes@${HF_VERSION} browser ensure` };

  out.kit = checkKit(kitRoot, exists);

  // A usable engine: whisper-cli (PATH or /opt/homebrew/bin, as hyperframes doctor reports; or the
  // file HYPERFRAMES_WHISPER_PATH points at) or the Parakeet model installed for HyperFrames.
  const whisper = find('whisper-cpp');
  const envPath = env.HYPERFRAMES_WHISPER_PATH;
  let engine = null;
  if (whisper?.ok) engine = `whisper-cpp: ${whisper.detail}`;
  else if (envPath && exists(envPath)) engine = `whisper-cpp: ${envPath} (HYPERFRAMES_WHISPER_PATH)`;
  else if (docJson) {
    const models = await hfRun(['models', 'list', '--json']);
    try {
      const m = JSON.parse(models.stdout.slice(models.stdout.indexOf('{'))).models?.find((x) => x.engine === 'parakeet' && x.installed);
      if (m) engine = `parakeet: ${m.model} installed`;
    } catch { /* no model list */ }
  }
  out.transcribe = engine
    ? { ok: true, detail: engine }
    : { ok: false, detail: `no transcription engine found (${whisper?.detail ?? 'hyperframes doctor did not report whisper-cpp'}); the demo and every transcribe need one` };

  out.hdr = out.ffmpeg.ok || out.ffmpeg.version ? await checkHdr(exec) : { ok: false, detail: 'unknown: ffmpeg missing' };

  const tel = docJson ? await hfRun(['telemetry', 'status']) : { code: 1, stdout: '' };
  const status = tel.stdout.match(/Status:\s*(\S+)/)?.[1];
  out.telemetry = status
    ? { ok: true, detail: `HyperFrames telemetry ${status}${status === 'enabled' ? ` (turn off: npx --yes hyperframes@${HF_VERSION} telemetry disable, or set HYPERFRAMES_NO_TELEMETRY=1)` : ''}` }
    : { ok: false, detail: 'telemetry status unknown' };

  // Long-form extras: advisory only, never throw (no brand yet is fine).
  let p = prefs;
  if (!p) { try { p = loadPrefs(); } catch { p = {}; } }
  const safe = async (fn, what) => { try { return await fn(); } catch (e) { return { ok: false, detail: `could not check ${what}: ${e.message}` }; } };
  out.swift = await safe(() => checkSwift(exec, platform), 'face tracking');
  out.videotoolbox = await safe(() => checkVideotoolbox(exec, platform), 'the video speed-up');
  out.accurateModel = await safe(() => checkAccurateModel(env, exists, sizeOf), 'the speech model');
  out.separator = await safe(() => checkSeparator(p, sepStatus, platform), 'voice removal');
  out.luts = await safe(() => checkLutFiles(p, exists), 'colour files');

  return Object.fromEntries(KEYS.map((k) => [k, out[k]]));
}

export const exitCode = (r) => (REQUIRED.every((k) => r[k]?.ok) ? 0 : 1);

export const WINDOWS_WHISPER_HINT = 'whisper.cpp: download https://github.com/ggml-org/whisper.cpp/releases/download/b5454/whisper-bin-x64.zip (pinned: newer whisper.cpp releases keep the Windows files on numbered builds), unzip it to %LOCALAPPDATA%\\elmo-edit\\whisper, then set HYPERFRAMES_WHISPER_PATH to the whisper-cli.exe inside it';

export function installHints(r, platform = process.platform, { kitRoot = KIT_ROOT } = {}) {
  const hints = [];
  const needNode = !r.node.ok;
  const needFf = !r.ffmpeg.ok || !r.ffprobe.ok;
  if (platform === 'darwin') {
    // One line for both: brew skips whatever is already installed and up to date.
    if (needNode || needFf) hints.push('brew install node ffmpeg   (Homebrew: https://brew.sh)');
  } else if (platform === 'win32') {
    if (needNode) hints.push('winget install OpenJS.NodeJS.LTS');
    if (needFf) hints.push('winget install Gyan.FFmpeg');
  } else {
    if (needNode) hints.push('Install Node 22 or newer from https://nodejs.org (or your package manager)');
    if (needFf) hints.push('Install ffmpeg 7 or newer with your package manager (for example: sudo apt install ffmpeg) or a static build from https://ffmpeg.org/download.html');
  }
  if (!r.hyperframes.ok) hints.push(`npx --yes hyperframes@${HF_VERSION} doctor   (needs network the first time)`);
  if (r.hyperframes.ok && !r.browser.ok) hints.push(`npx --yes hyperframes@${HF_VERSION} browser ensure`);
  if (r.kit && !r.kit.ok) hints.push(`cd "${kitRoot}" && npm ci --no-audit --no-fund`);
  if (r.transcribe && !r.transcribe.ok) {
    if (platform === 'darwin') hints.push('brew install whisper-cpp');
    else if (platform === 'win32') hints.push(WINDOWS_WHISPER_HINT);
    else hints.push('Install whisper.cpp so whisper-cli is on PATH (or set HYPERFRAMES_WHISPER_PATH to it)');
    hints.push(`or the model route: npx --yes hyperframes@${HF_VERSION} models install parakeet   (about 640 MB; tested on Mac)`);
  }
  return hints;
}

export function table(r) {
  const width = Math.max(...KEYS.map((k) => k.length)) + 2;
  const rows = KEYS.map((k) => `${r[k].ok ? 'ok  ' : (REQUIRED.includes(k) ? 'FAIL' : 'warn')}  ${k.padEnd(width)}${r[k].detail}`);
  return rows.join('\n');
}

export async function main(argv) {
  let v;
  try {
    ({ values: v } = parseArgs({ args: argv, options: { json: { type: 'boolean' }, help: { type: 'boolean' } }, strict: true, allowPositionals: false }));
  } catch (e) { console.error(`${e.message}\n${USAGE}`); return 1; }
  if (v.help) { console.log(USAGE); return 0; }
  const r = await runChecks();
  if (v.json) {
    console.log(JSON.stringify(r, null, 2));
    return exitCode(r);
  }
  console.log(table(r));
  const hints = installHints(r);
  if (hints.length) console.log(`\nTo fix:\n${hints.map((h) => `  ${h}`).join('\n')}`);
  console.log(exitCode(r) === 0 ? '\nEverything required is ready.' : '\nSomething required is missing (see FAIL above).');
  return exitCode(r);
}

if (isMain(import.meta.url)) process.exitCode = await main(process.argv.slice(2));
