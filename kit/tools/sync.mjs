#!/usr/bin/env node
// Lines up a second camera with the main camera by their sound (GCC-PHAT cross-correlation).
//
//   node sync.mjs <main clip> <other clip> [--max-seconds 900] [--json]
//
// Prints the offset: the main-camera time at which the other clip's first frame happens
// (positive = the other camera started later). Both clips need sound of the same room.
// "confidence" is the correlation peak over the next-best peak; under 3 means do not trust it.
import { spawn } from 'node:child_process';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { isMain } from '../graphics/engine/args.mjs';

export const USAGE = 'Usage: node sync.mjs <main clip> <other clip> [--max-seconds 900] [--json]';
export const RATE = 4000;

// ffmpeg arguments for pcm(). The window is cut AFTER decoding from the start (-ss after -i), the way the encoder's
// voice track reads a file (whole decode, then atrim). Seeking on the input instead (-ss before -i) misreads some
// OBS .mov audio tracks by about 0.74 s from partway in, which looks exactly like dropped sound. Decoding audio is
// cheap (about 1,000x real time), so accuracy wins.
export function pcmArgs(file, maxSeconds = 900, start = 0) {
  return ['-v', 'error', '-nostdin', '-i', resolve(file), '-vn', ...(start > 0 ? ['-ss', String(start)] : []), '-t', String(maxSeconds), '-ac', '1', '-ar', String(RATE), '-f', 's16le', '-'];
}

// Mono 16-bit PCM at RATE Hz, maxSeconds from `start`, as Float64Array.
export function pcm(file, maxSeconds = 900, start = 0) {
  return new Promise((ok, fail) => {
    const child = spawn('ffmpeg', pcmArgs(file, maxSeconds, start), { stdio: ['ignore', 'pipe', 'pipe'] });
    const parts = [];
    let err = '';
    child.stdout.on('data', (d) => parts.push(d));
    child.stderr.on('data', (d) => (err += d));
    child.on('error', fail);
    child.on('close', (code) => {
      if (code !== 0) return fail(new Error(`ffmpeg could not read the sound of ${file}\n${err.slice(-1000)}`));
      const buf = Buffer.concat(parts);
      const out = new Float64Array(buf.length >> 1);
      for (let i = 0; i < out.length; i++) out[i] = buf.readInt16LE(i * 2) / 32768;
      if (!out.length) return fail(new Error(`${file} has no sound to sync on`));
      ok(out);
    });
  });
}

// In-place iterative radix-2 FFT (inverse when inv).
export function fft(re, im, inv = false) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]]; }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = ((inv ? 2 : -2) * Math.PI) / len;
    const wr = Math.cos(ang);
    const wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1;
      let ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const a = i + k;
        const b = a + len / 2;
        const tr = re[b] * cr - im[b] * ci;
        const ti = re[b] * ci + im[b] * cr;
        re[b] = re[a] - tr; im[b] = im[a] - ti;
        re[a] += tr; im[a] += ti;
        const ncr = cr * wr - ci * wi;
        ci = cr * wi + ci * wr;
        cr = ncr;
      }
    }
  }
  if (inv) for (let i = 0; i < n; i++) { re[i] /= n; im[i] /= n; }
}

// Lag (in samples) that best lines b up with a: a[t] ~ b[t - lag]. Returns {lag, confidence}.
// range { min, max } (samples) limits where the best peak may be; the runner-up is still taken over every lag.
export function bestLag(a, b, range = {}) {
  let n = 1;
  while (n < a.length + b.length) n <<= 1;
  const ar = new Float64Array(n); const ai = new Float64Array(n);
  const br = new Float64Array(n); const bi = new Float64Array(n);
  ar.set(a); br.set(b);
  fft(ar, ai); fft(br, bi);
  // Cross spectrum A * conj(B), phase only (PHAT): robust to different mics and rooms.
  for (let i = 0; i < n; i++) {
    const r = ar[i] * br[i] + ai[i] * bi[i];
    const m = ai[i] * br[i] - ar[i] * bi[i];
    const mag = Math.hypot(r, m) || 1;
    ar[i] = r / mag; ai[i] = m / mag;
  }
  fft(ar, ai, true);
  // Lags from -(b.length-1) to a.length-1; negative lags wrap to the end.
  let best = -Infinity; let at = 0;
  const val = (lag) => ar[(lag + n) % n];
  const lo = Math.max(-(b.length - 1), range.min ?? -Infinity);
  const hi = Math.min(a.length - 1, range.max ?? Infinity);
  if (lo > hi) return { lag: 0, confidence: -Infinity }; // nothing to search
  for (let lag = Math.ceil(lo); lag <= hi; lag++) {
    const v = val(lag);
    if (v > best) { best = v; at = lag; }
  }
  // Next-best peak at least 0.5 s away.
  const guard = RATE / 2;
  let second = 0;
  for (let lag = -(b.length - 1); lag < a.length; lag++) {
    if (Math.abs(lag - at) < guard) continue;
    second = Math.max(second, val(lag));
  }
  return { lag: at, confidence: second > 0 ? best / second : Infinity };
}

// startAt: read the main clip from there (a window of maxSeconds), and the other clip from just before where the
// same sound should be (expectOffset = where the other clip starts on main's clock), searching +/- `search` seconds.
// Without startAt the whole start of both clips is compared, as before.
export async function sync(main, other, { maxSeconds = 900, startAt, expectOffset = 0, search = 5 } = {}) {
  if (startAt === undefined) {
    const [a, b] = await Promise.all([pcm(main, maxSeconds), pcm(other, maxSeconds)]);
    const { lag, confidence } = bestLag(a, b);
    return { offset: Math.round((lag / RATE) * 1000) / 1000, confidence: Math.round(confidence * 100) / 100 };
  }
  const s0 = Math.max(0, startAt - expectOffset - search);
  const [a, b] = await Promise.all([pcm(main, maxSeconds, startAt), pcm(other, maxSeconds + 2 * search, s0)]);
  // offset = startAt - s0 + lag / RATE, so keep it within expectOffset +/- search
  const base = startAt - s0;
  const range = { min: Math.floor((expectOffset - search - base) * RATE), max: Math.ceil((expectOffset + search - base) * RATE) };
  const { lag, confidence } = bestLag(a, b, range);
  return { offset: Math.round((base + lag / RATE) * 1000) / 1000, confidence: Math.round(confidence * 100) / 100 };
}

export async function main(argv) {
  let parsed;
  try {
    parsed = parseArgs({ args: argv, options: { 'max-seconds': { type: 'string' }, json: { type: 'boolean' }, help: { type: 'boolean' } }, allowPositionals: true });
  } catch (e) { console.error(`${e.message}\n${USAGE}`); return 1; }
  const { values: v, positionals: p } = parsed;
  if (v.help) { console.log(USAGE); return 0; }
  if (p.length !== 2) { console.error(USAGE); return 1; }
  try {
    const r = await sync(p[0], p[1], { maxSeconds: v['max-seconds'] ? Number(v['max-seconds']) : 900 });
    if (v.json) console.log(JSON.stringify(r));
    else {
      console.log(`offset ${r.offset}s (the other clip starts at ${r.offset}s on the main clip's clock), confidence ${r.confidence}`);
      if (r.confidence < 3) console.warn('WARNING: low confidence: the two clips may not share sound. Check by eye before using this offset.');
    }
    return 0;
  } catch (e) { console.error(e.message); return 1; }
}

if (isMain(import.meta.url)) process.exitCode = await main(process.argv.slice(2));
