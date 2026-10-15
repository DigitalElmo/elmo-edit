#!/usr/bin/env node
// Non-interactive end-to-end Light edit of a free demo clip (used by setup and CI).
//
//   node elmo.mjs demo
//
// Steps: download (cached, sha256 checked; source + licence in kit/demo/source.json) -> excerpt
// -> new (into <ELMO_HOME>/demo/work, replaced each run) -> transcribe -> cut plan -> cut render
// -> graphics/timeline.json from kit/demo/timeline-light.json (fitted to the cut length)
// -> render alpha -> proof -> encode -> prints the FINAL path.
// Every step after `new` runs the reel's own copy of the tools, exactly as a user would.
// ELMO_DEMO_CACHE overrides where the download is cached (default <ELMO_HOME>/demo).
import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream, copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { extname, join } from 'node:path';
import { parseArgs } from 'node:util';
import { isMain } from '../graphics/engine/args.mjs';
import { KIT_ROOT, elmoHome } from './lib/paths.mjs';
import { run } from './lib/ffmpeg.mjs';
import { createReel } from './new.mjs';
import { finalName } from './encode.mjs';
import { runChecks, installHints } from './doctor.mjs';

export const USAGE = 'Usage: node elmo.mjs demo';
const DEMO_DIR = join(KIT_ROOT, 'demo');
const USER_AGENT = 'elmo-edit-demo/0.1 (open-source reel editing kit; demo clip download)';

export function demoPaths({ home = elmoHome(), env = process.env } = {}) {
  const base = join(home, 'demo');
  return { base, cache: env.ELMO_DEMO_CACHE || base, work: join(base, 'work') };
}

export function sha256File(file) {
  return new Promise((res, rej) => {
    const h = createHash('sha256');
    createReadStream(file).on('data', (d) => h.update(d)).on('error', rej).on('end', () => res(h.digest('hex')));
  });
}

// Copy of the timeline with duration = d: items pinned to the old end (end === duration) stretch
// to d, items that start within 0.25 s of d are dropped, the rest end by d.
export function fitTimeline(tl, d) {
  const out = structuredClone(tl);
  const old = Number(tl.duration);
  out.duration = d;
  out.items = (out.items ?? []).filter((it) => it.start < d - 0.25)
    .map((it) => ({ ...it, end: it.end >= old - 1e-6 ? d : Math.min(it.end, d) }));
  return out;
}

// Fails before any download when there is no transcription engine or the kit packages are missing,
// naming the fix. Pure over a doctor result; null when fine.
export function preflightProblem(r, platform = process.platform) {
  const bad = [];
  if (!r.transcribe?.ok) bad.push(r.transcribe);
  if (!r.kit?.ok) bad.push(r.kit);
  if (!bad.length) return null;
  const hints = installHints({ ...r, node: { ok: true }, ffmpeg: { ok: true }, ffprobe: { ok: true }, hyperframes: { ok: true }, browser: { ok: true } }, platform);
  return `${bad.map((b) => b.detail).join('; ')}. Fix: ${hints.join(' | ')}. Then run the demo again (node elmo.mjs doctor checks it).`;
}

export const DOWNLOAD_TIMEOUT_MS = 10 * 60_000;

// Streams to <dest>.part and renames on success; a failed or timed-out download leaves nothing behind.
export async function download(url, dest, { timeoutMs = DOWNLOAD_TIMEOUT_MS, fetchFn = fetch } = {}) {
  const part = `${dest}.part`;
  try {
    const res = await fetchFn(url, { headers: { 'user-agent': USER_AGENT }, redirect: 'follow', signal: AbortSignal.timeout(timeoutMs) });
    if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);
    await pipeline(Readable.fromWeb(res.body), createWriteStream(part));
    renameSync(part, dest);
  } catch (e) {
    rmSync(part, { force: true });
    const why = e?.name === 'TimeoutError' ? `no complete download within ${Math.round(timeoutMs / 60_000)} min` : e.message;
    throw new Error(`download failed (${why}) for ${url}. Check your internet connection and run the demo again.`);
  }
}

// The downloaded file, verified. Re-downloads once when a cached copy does not match.
export async function ensureSource(source, cacheDir, { log = console.log } = {}) {
  mkdirSync(cacheDir, { recursive: true });
  const file = join(cacheDir, `demo-source${extname(new URL(source.fileUrl).pathname) || '.mp4'}`);
  if (existsSync(file) && (await sha256File(file)) === source.sha256) {
    log(`using cached demo clip ${file}`);
    return file;
  }
  log(`downloading the demo clip (${(source.bytes / 1e6).toFixed(1)} MB) from ${source.pageUrl}`);
  await download(source.fileUrl, file);
  const got = await sha256File(file);
  if (got !== source.sha256) {
    rmSync(file, { force: true });
    throw new Error(`the downloaded clip does not match kit/demo/source.json (sha256 ${got}, expected ${source.sha256}); the file at ${source.fileUrl} may have changed`);
  }
  return file;
}

// The excerpt the demo edits: source.use.start..end as an H.264/AAC working copy (HyperFrames
// transcribe does not read .ogv). Remade only when missing or older than the download.
export async function ensureExcerpt(src, out, use) {
  if (existsSync(out) && statSync(out).mtimeMs >= statSync(src).mtimeMs) return out;
  const part = out.replace(/\.mp4$/, '.part.mp4');
  await run([
    '-v', 'error', '-y', '-ss', String(use.start), '-i', src, '-t', String(use.end - use.start),
    '-c:v', 'libx264', '-preset', 'medium', '-crf', '10', '-pix_fmt', 'yuv420p',
    '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-color_range', 'tv',
    '-c:a', 'aac', '-b:a', '320k', '-ar', '48000', '-movflags', '+faststart', part,
  ]);
  renameSync(part, out);
  return out;
}

function runStep(reel, args) {
  return new Promise((res, rej) => {
    const child = spawn(process.execPath, [join(reel, 'tools', 'elmo.mjs'), ...args], { cwd: reel, env: { ...process.env, ELMO_EXAMPLE_BRAND_OK: '1' }, stdio: ['ignore', 'inherit', 'inherit'] });
    child.on('error', rej);
    child.on('close', (code) => (code === 0 ? res() : rej(new Error(`exited ${code}`))));
  });
}

export async function demo({ log = console.log, checks = runChecks } = {}) {
  const source = JSON.parse(readFileSync(join(DEMO_DIR, 'source.json'), 'utf8'));
  const p = demoPaths();
  let step = 'download';
  const at = (name) => { step = name; log(`\n== ${name}`); };
  try {
    at('preflight');
    const problem = preflightProblem(await checks());
    if (problem) throw new Error(problem);
    at('download');
    const src = await ensureSource(source, p.cache, { log });
    at('excerpt');
    mkdirSync(p.base, { recursive: true });
    // Named after the source hash and range, so a new source.json never reuses a stale excerpt.
    const clip = await ensureExcerpt(src, join(p.base, `demo-clip-${source.sha256.slice(0, 8)}-${source.use.start}-${source.use.end}.mp4`), source.use);
    at('new');
    const reel = await createReel(clip, { title: 'DEMO EDIT', dest: p.work, overwrite: true });
    for (const w of reel.warnings) log(`note: ${w}`);
    const R = reel.dir;
    at('transcribe');
    await runStep(R, ['transcribe', clip, '--out', join('cut', 'words.json')]);
    at('cut plan');
    await runStep(R, ['cut', 'plan', clip, '--words', join('cut', 'words.json'), '--out', join('cut', 'cutlist.json')]);
    at('cut render');
    await runStep(R, ['cut', 'render', clip, '--cutlist', join('cut', 'cutlist.json')]);
    at('timeline');
    const cut = JSON.parse(readFileSync(join(R, 'cut', 'cutlist.json'), 'utf8'));
    const cutLen = Math.round(cut.segments.reduce((t, [a, b]) => t + b - a, 0) * 1000) / 1000;
    const skeleton = JSON.parse(readFileSync(join(R, 'graphics', 'timeline.json'), 'utf8'));
    const light = JSON.parse(readFileSync(join(DEMO_DIR, 'timeline-light.json'), 'utf8'));
    const tl = fitTimeline({ ...light, width: skeleton.width, height: skeleton.height, fps: skeleton.fps }, cutLen);
    writeFileSync(join(R, 'graphics', 'timeline.json'), `${JSON.stringify(tl, null, 1)}\n`);
    const sfx = JSON.parse(readFileSync(join(DEMO_DIR, 'sfx-light.json'), 'utf8')).filter((s) => s.t < cutLen - 0.3);
    writeFileSync(join(R, 'sfx_plan.json'), `${JSON.stringify(sfx, null, 1)}\n`);
    log(`timeline: ${tl.items.length} items over ${cutLen}s, ${sfx.length} sound effects`);
    at('render alpha');
    await runStep(R, ['render', 'alpha', '--project', 'graphics']);
    at('proof');
    await runStep(R, ['proof', '--project', 'graphics', '--source', clip]);
    at('encode');
    const out = join(R, finalName(tl.title));
    await runStep(R, ['encode', '--source', clip, '--cutlist', join('cut', 'cutlist.json'), '--audio', join('cut', 'cut_audio.wav'),
      '--alpha', join('graphics', 'renders', 'graphics-alpha.mov'), '--timeline', join('graphics', 'timeline.json'),
      '--sfx', 'sfx_plan.json', '--out', out]);
    if (!existsSync(out)) throw new Error(`encode finished but ${out} is missing`);
    copyFileSync(join(DEMO_DIR, 'source.json'), join(R, 'demo-source.json'));
    return { final: out, reel: R, credit: source.credit };
  } catch (e) {
    throw new Error(`demo failed at step "${step}": ${e.message}`);
  }
}

export async function main(argv) {
  let v;
  try {
    ({ values: v } = parseArgs({ args: argv, options: { help: { type: 'boolean' } }, strict: true, allowPositionals: false }));
  } catch (e) { console.error(`${e.message}\n${USAGE}`); return 1; }
  if (v.help) { console.log(USAGE); return 0; }
  try {
    const r = await demo();
    console.log(`\nDemo clip: ${r.credit}`);
    console.log(`FINAL: ${r.final}`);
    return 0;
  } catch (e) {
    console.error(e.message);
    return 1;
  }
}

if (isMain(import.meta.url)) process.exitCode = await main(process.argv.slice(2));
