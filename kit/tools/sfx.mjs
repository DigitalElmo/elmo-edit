#!/usr/bin/env node
// Sound effects: `list` the bundled + locally built effects, `extras` builds the
// library-derived ones from the user's own HyperFrames media-use library (never redistributed).
import { parseArgs } from 'node:util';
import { existsSync, mkdirSync, readdirSync, rmSync, statSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join, resolve, basename } from 'node:path';
import { mkdtempSync } from 'node:fs';
import { run, audioDuration } from './lib/ffmpeg.mjs';
import { KIT_ROOT } from './lib/paths.mjs';
import { isMain } from '../graphics/engine/args.mjs';

const OWN_DIR = join(KIT_ROOT, 'sfx');
const EXTRAS_DIR = join(OWN_DIR, 'extras');
const SUBPATH = ['media-use', 'audio', 'assets', 'sfx'];

// name, library file, max length (s), fade-out (s): the legacy trims and fades.
export const EXTRAS = [
  ['whoosh_fast', 'whoosh-short', 0.32, 0.08],
  ['pop', 'pop', 0.15, 0.04],
  ['hit_low', 'impact-bass-1', 0.80, 0.30],
  ['click', 'click', 0.10, 0.03],
  ['ding', 'ping', 0.55, 0.20],
  ['tick_count', 'key-press', 0.06, 0.015],
  ['notification', 'notification', 0.40, 0.12],
];
const EXTS = ['.mp3', '.wav', '.ogg', '.m4a', '.flac'];
const FADE_IN = 0.002;
const PEAK_DB = -3;
const SILENCE_REL_DB = -24;

function subdirs(dir) {
  try { return readdirSync(dir).map((n) => join(dir, n)).filter((p) => statSync(p).isDirectory()); } catch { return []; }
}

// ~/.claude/skills/media-use/audio/assets/sfx first, then the plugin caches (any depth up to 6 levels).
export function findLibrary(home = homedir()) {
  const direct = join(home, '.claude', 'skills', ...SUBPATH);
  if (existsSync(direct)) return direct;
  const walk = (dir, depth) => {
    const hit = join(dir, ...SUBPATH);
    if (existsSync(hit)) return hit;
    if (depth === 0) return null;
    for (const d of subdirs(dir)) {
      if (['node_modules', '.git'].includes(basename(d))) continue;
      const r = walk(d, depth - 1);
      if (r) return r;
    }
    return null;
  };
  return walk(join(home, '.claude', 'plugins', 'cache'), 6);
}

async function maxVolume(file, filter = null) {
  const { stderr } = await run(['-hide_banner', '-nostats', '-i', file, '-af', filter ? `${filter},volumedetect` : 'volumedetect', '-f', 'null', '-']);
  const m = stderr.match(/max_volume: (-?[\d.]+) dB/);
  if (!m) throw new Error(`Cannot measure peak of ${file}`);
  return Number(m[1]);
}

const FMT = 'aresample=48000,aformat=sample_fmts=s16:channel_layouts=stereo';

// Trim leading silence (-24 dB under peak), cap the length, 2 ms fade-in, fade-out, peak -3 dBFS.
async function finalise(src, dest, maxLen, fadeOut) {
  const tmp = mkdtempSync(join(tmpdir(), 'elmo-sfx-'));
  try {
    const peak = await maxVolume(src);
    if (!Number.isFinite(peak) || peak < -80) throw new Error('source is silent');
    const trimmed = join(tmp, 'a.wav');
    await run(['-y', '-v', 'error', '-i', src, '-af',
      `${FMT},silenceremove=start_periods=1:start_threshold=${(peak + SILENCE_REL_DB).toFixed(2)}dB,atrim=0:${maxLen},asetpts=PTS-STARTPTS`,
      trimmed]);
    const len = await audioDuration(trimmed);
    const fo = Math.min(fadeOut, len / 2);
    const faded = join(tmp, 'b.wav');
    await run(['-y', '-v', 'error', '-i', trimmed, '-af',
      `afade=t=in:st=0:d=${FADE_IN},afade=t=out:st=${Math.max(0, len - fo).toFixed(4)}:d=${fo.toFixed(4)}`, faded]);
    const after = await maxVolume(faded);
    const gain = PEAK_DB - after;
    mkdirSync(resolve(dest, '..'), { recursive: true });
    await run(['-y', '-v', 'error', '-i', faded, '-map_metadata', '-1', '-af', `volume=${gain.toFixed(3)}dB,${FMT}`, '-c:a', 'pcm_s16le', dest]);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

function findSource(lib, stem) {
  for (const e of EXTS) {
    const p = join(lib, stem + e);
    if (existsSync(p)) return p;
  }
  return null;
}

async function listDir(dir, source, rows) {
  if (!existsSync(dir)) return;
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.wav')).sort()) {
    try { rows.push([basename(f, '.wav'), await audioDuration(join(dir, f)), source]); } catch { /* unreadable or half-written file: not listed */ }
  }
}

export async function main(argv) {
  const [cmd, ...rest] = argv;
  let v;
  try {
    ({ values: v } = parseArgs({ args: rest, options: { library: { type: 'string' }, out: { type: 'string' } }, allowPositionals: false, strict: true }));
  } catch (e) { console.error(`${e.message}\nUsage: node sfx.mjs list | extras [--library <dir>] [--out <dir>]`); return 1; }
  const extrasDir = v.out ? resolve(v.out) : EXTRAS_DIR;

  if (cmd === 'list') {
    const rows = [];
    await listDir(OWN_DIR, 'own', rows);
    await listDir(extrasDir, 'extra', rows);
    for (const [n, d, s] of rows) console.log(`${n.padEnd(14)} ${d.toFixed(2)}  ${s}`);
    return 0;
  }
  if (cmd === 'extras') {
    const lib = v.library ? resolve(v.library) : findLibrary();
    if (!lib || !existsSync(lib)) {
      console.log('Extras unavailable: the HyperFrames media-use sound library was not found (looked in ~/.claude/skills and the plugin caches). The bundled effects still work.');
      return 0;
    }
    let built = 0;
    for (const [name, stem, maxLen, fadeOut] of EXTRAS) {
      const src = findSource(lib, stem);
      if (!src) { console.log(`skip ${name}: ${stem} not in library`); continue; }
      await finalise(src, join(extrasDir, `${name}.wav`), maxLen, fadeOut);
      built += 1;
      console.log(`built ${name}.wav`);
    }
    console.log(`${built} extra(s) written to ${extrasDir} (local only; Pixabay Content License, do not redistribute)`);
    return 0;
  }
  console.error('Usage: node sfx.mjs list | extras [--library <dir>] [--out <dir>]');
  return 1;
}

if (isMain(import.meta.url)) process.exitCode = await main(process.argv.slice(2));
