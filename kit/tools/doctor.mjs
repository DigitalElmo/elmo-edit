#!/usr/bin/env node
// Checks everything the kit needs and says how to install what is missing.
//
//   node elmo.mjs doctor [--json]
//
// Required (exit 1 when any fails): Node >= 22; ffmpeg >= 7 (the encode passes its filter graph
// as -/filter_complex <file>) with the libx264 and prores_ks encoders; ffprobe; the pinned
// HyperFrames CLI (hyperframes doctor); its Chrome (hyperframes browser path).
// Advisory: a transcription engine (whisper-cpp, reported by hyperframes doctor), the HDR tone-map
// tier this ffmpeg allows (zscale / videotoolbox / fallback) and HyperFrames telemetry status.
// --json prints {node, ffmpeg, ffprobe, hyperframes, browser, transcribe, hdr, telemetry},
// each {ok, version?, detail}.
import { spawn } from 'node:child_process';
import { parseArgs } from 'node:util';
import { isMain } from '../graphics/engine/args.mjs';
import { hfCommand, HF_VERSION } from './lib/hf.mjs';
import { chooseHdrTier } from './lib/filtergraph.mjs';

export const USAGE = 'Usage: node elmo.mjs doctor [--json]';
export const KEYS = ['node', 'ffmpeg', 'ffprobe', 'hyperframes', 'browser', 'transcribe', 'hdr', 'telemetry'];
export const REQUIRED = ['node', 'ffmpeg', 'ffprobe', 'hyperframes', 'browser'];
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
const defaultHf = (args) => { const c = hfCommand(args); return execSafe(c.cmd, c.args); };

export function parseFfmpegVersion(text) {
  const m = String(text).match(/^ff(?:mpeg|probe) version (\S+)/m);
  if (!m) return null;
  const n = m[1].match(/^n?(\d+)\./) ?? m[1].match(/^n?(\d+)$/);
  return { version: m[1], major: n ? Number(n[1]) : null };
}

const firstLine = (s) => String(s).trim().split('\n').filter(Boolean).at(-1) ?? '';

async function checkFfmpeg(exec) {
  const v = await exec('ffmpeg', ['-version']);
  if (v.code !== 0) return { ok: false, detail: 'ffmpeg not found on PATH' };
  const pv = parseFfmpegVersion(v.stdout);
  if (!pv) return { ok: false, detail: `cannot read the ffmpeg version: ${firstLine(v.stdout)}` };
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

export async function runChecks({ exec = defaultExec, hfRun = defaultHf, nodeVersion = process.versions.node } = {}) {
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
    out.hyperframes = { ok: false, detail: `hyperframes@${HF_VERSION} did not run (npx needs network the first time): ${firstLine(doc.stderr || doc.stdout)}` };
  } else {
    const ver = find('Version');
    out.hyperframes = { ok: true, version: HF_VERSION, detail: `hyperframes ${ver?.detail ?? HF_VERSION}` };
  }

  const br = docJson ? await hfRun(['browser', 'path']) : { code: 1, stdout: '', stderr: '' };
  out.browser = br.code === 0 && firstLine(br.stdout)
    ? { ok: true, detail: firstLine(br.stdout) }
    : { ok: false, detail: `no Chrome for HyperFrames yet: run npx --yes hyperframes@${HF_VERSION} browser ensure` };

  const whisper = find('whisper-cpp');
  const parakeet = docJson?.checks?.find((c) => /parakeet/i.test(c.name));
  const engine = [whisper, parakeet].find((c) => c?.ok);
  out.transcribe = engine
    ? { ok: true, detail: `${engine.name}: ${engine.detail}` }
    : { ok: false, detail: `no transcription engine found (${whisper?.detail ?? 'hyperframes doctor did not report whisper-cpp'}); HyperFrames downloads one on first transcribe if it can` };

  out.hdr = out.ffmpeg.ok || out.ffmpeg.version ? await checkHdr(exec) : { ok: false, detail: 'unknown: ffmpeg missing' };

  const tel = docJson ? await hfRun(['telemetry', 'status']) : { code: 1, stdout: '' };
  const status = tel.stdout.match(/Status:\s*(\S+)/)?.[1];
  out.telemetry = status
    ? { ok: true, detail: `HyperFrames telemetry ${status}${status === 'enabled' ? ` (turn off: npx --yes hyperframes@${HF_VERSION} telemetry disable, or set HYPERFRAMES_NO_TELEMETRY=1)` : ''}` }
    : { ok: false, detail: 'telemetry status unknown' };

  return Object.fromEntries(KEYS.map((k) => [k, out[k]]));
}

export const exitCode = (r) => (REQUIRED.every((k) => r[k]?.ok) ? 0 : 1);

export function installHints(r, platform = process.platform) {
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
  return hints;
}

export function table(r) {
  const rows = KEYS.map((k) => `${r[k].ok ? 'ok  ' : (REQUIRED.includes(k) ? 'FAIL' : 'warn')}  ${k.padEnd(12)}${r[k].detail}`);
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
  console.log(exitCode(r) === 0 ? '\nEverything required is installed.' : '\nSomething required is missing (see FAIL above).');
  return exitCode(r);
}

if (isMain(import.meta.url)) process.exitCode = await main(process.argv.slice(2));
