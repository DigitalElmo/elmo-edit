// Clipping and noise measurement, mic choice, and the clean-up chain for long-form sound.
// Audio is read through an ffmpeg pipe in 10 s blocks, so a 25-minute file never sits in memory.
import { spawn, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { run } from './ffmpeg.mjs';

// The playbook's chain, verbatim. Declips (not needed when a safety track repairs it), drops 6 dB, cuts rumble, denoises.
export const CLEAN_CHAIN = 'aformat=sample_fmts=dbl,pan=stereo|c0=0.5*c0+0.5*c1|c1=0.5*c0+0.5*c1,adeclip=threshold=8:hsize=1000,volume=-6dB,highpass=f=70,afftdn=nr=8:nf=-55:tn=1';
// The same chain without the declip step: used after a safety track has already repaired the clipped runs.
export const REPAIRED_CHAIN = 'volume=-6dB,highpass=f=70,afftdn=nr=8:nf=-55:tn=1';

const execFileAsync = promisify(execFile);

// How late (in samples) a signal comes out of a filter chain. afftdn and adeclip hold audio back (25 ms for CLEAN_CHAIN), so
// cleaned sound would play late against the picture. Measured on a fixed pink noise through the very chain in use
// (once per chain per run), so a different ffmpeg build can't silently change it.
const latencyCache = new Map();
const NOISE = 'anoisesrc=d=1:c=pink:r=48000:s=7:a=0.1,aformat=channel_layouts=stereo';
const f32 = async (graph, chain) => {
  const { stdout } = await execFileAsync('ffmpeg', ['-v', 'error', '-nostdin', '-f', 'lavfi', '-i', graph, ...(chain ? ['-af', chain] : []), '-f', 'f32le', '-ac', '2', '-ar', '48000', '-'],
    { encoding: 'buffer', maxBuffer: 1 << 26 });
  const a = new Float32Array(stdout.length >> 2);
  new Uint8Array(a.buffer).set(stdout.subarray(0, a.length * 4));
  return Float32Array.from({ length: a.length >> 1 }, (_, i) => a[2 * i]); // left channel
};
// The delay (samples, 0..maxLag) at which `got` best matches `ref`.
export function bestLag(ref, got, maxLag = 4800, window = 24000) {
  let best = -Infinity, at = 0;
  const n = Math.min(window, ref.length - maxLag, got.length - maxLag);
  for (let l = 0; l <= maxLag; l++) {
    let sum = 0;
    for (let i = 0; i < n; i++) sum += ref[i + 4800] * (got[i + 4800 + l] ?? 0);
    if (sum > best) { best = sum; at = l; }
  }
  return at;
}
export function chainLatency(chain) {
  if (!latencyCache.has(chain)) {
    latencyCache.set(chain, (async () => {
      const [ref, got] = await Promise.all([f32(NOISE), f32(NOISE, chain)]);
      return bestLag(ref, got);
    })().catch((e) => { latencyCache.delete(chain); throw e; }));
  }
  return latencyCache.get(chain);
}
// The chain followed by the trim that cancels its delay: drop the first `lag` samples, pad the end so the length is unchanged.
const aligned = (chain, lag) => (lag > 0 ? `${chain},atrim=start_sample=${lag},asetpts=PTS-STARTPTS,apad=pad_len=${lag}` : chain);

export const MEASURE_RATE = 16000;
export const CLEAN_RATE = 48000;
export const BLOCK_SECONDS = 10;
// Measuring uses a slightly lower limit than clipRuns' default: resampling to 16 kHz rounds off flat tops.
export const MEASURE_LIMIT = 0.99;
export const CLIP_SHARE = 0.005;

// Runs of consecutive samples at or past the limit (a lone sample is a peak, not clipping, so minRun defaults to 2).
// clippedSeconds = how many 1-second windows hold at least one run; fraction = that over all the seconds.
export function clipRuns(samples, { limit = 0.999, rate = MEASURE_RATE, minRun = 2 } = {}) {
  const runs = [];
  const hit = new Set();
  let start = -1;
  const close = (end) => {
    if (start >= 0 && end - start >= minRun) {
      runs.push({ start, length: end - start });
      for (let w = Math.floor(start / rate); w <= Math.floor((end - 1) / rate); w++) hit.add(w);
    }
    start = -1;
  };
  for (let i = 0; i < samples.length; i++) {
    if (Math.abs(samples[i]) >= limit) { if (start < 0) start = i; } else close(i);
  }
  close(samples.length);
  const seconds = Math.max(1, Math.ceil(samples.length / rate));
  return { runs, clippedSeconds: hit.size, fraction: hit.size / seconds };
}

// Lower is better: clipping dominates, then a noisy floor, then a very quiet recording.
export function micScore({ fraction, floorDb, rmsDb }) {
  return fraction * 100 + Math.max(0, floorDb + 60) + Math.max(0, -24 - rmsDb);
}

// Pearson correlation of two sample arrays.
export function correlation(l, r) {
  let sl = 0, sr = 0, sll = 0, srr = 0, slr = 0;
  const n = Math.min(l.length, r.length);
  for (let i = 0; i < n; i++) { sl += l[i]; sr += r[i]; sll += l[i] * l[i]; srr += r[i] * r[i]; slr += l[i] * r[i]; }
  const cov = slr - (sl * sr) / n;
  const d = Math.sqrt((sll - (sl * sl) / n) * (srr - (sr * sr) / n));
  return d > 0 ? cov / d : 0;
}
export const sameChannels = (l, r) => correlation(l, r) > 0.999;

const toDb = (x) => (x > 0 ? 20 * Math.log10(x) : -120);

// Reads a file as raw float32 PCM and hands over whole blocks (the last one may be shorter).
// Each block is an interleaved Float32Array; onBlock may be async (the pipe waits for it).
export async function streamPcm(file, { rate = MEASURE_RATE, channels = 1, seconds = BLOCK_SECONDS, onBlock }) {
  const child = spawn('ffmpeg', ['-v', 'error', '-i', file, '-vn', '-ac', String(channels), '-ar', String(rate), '-f', 'f32le', '-'], { stdio: ['ignore', 'pipe', 'pipe'] });
  let stderr = '';
  child.stderr.on('data', (d) => (stderr += d));
  const exited = new Promise((res, rej) => {
    child.on('error', (e) => rej(new Error(`ffmpeg could not start: ${e.message}`)));
    child.on('close', (code) => (code === 0 ? res() : rej(new Error(`I couldn't read the sound in ${file}.\n${stderr.slice(-500)}`))));
  });
  exited.catch(() => {}); // always handled, so a failure while we are already unwinding can't crash the process
  const blockBytes = rate * channels * seconds * 4;
  let pending = Buffer.alloc(0);
  const emit = async (buf) => {
    const usable = buf.length - (buf.length % (4 * channels));
    const copy = new Uint8Array(usable);
    copy.set(buf.subarray(0, usable));
    if (usable) await onBlock(new Float32Array(copy.buffer));
  };
  try {
    for await (const chunk of child.stdout) {
      pending = pending.length ? Buffer.concat([pending, chunk]) : chunk;
      while (pending.length >= blockBytes) { await emit(pending.subarray(0, blockBytes)); pending = pending.subarray(blockBytes); }
    }
    if (pending.length) await emit(pending);
  } catch (e) { child.kill(); await exited.catch(() => {}); throw e; }
  await exited;
}

// Measures a source in one pass (stereo, 16 kHz): clipping share, noise floor, loudness, and whether the
// second channel is a quieter copy of the first (a safety track).
export async function measureSource(file) {
  let samples = 0, clipped = 0, sumSq = 0;
  const frames = [];
  let cl = 0, cr = 0, cll = 0, crr = 0, clr = 0, cn = 0;
  const win = MEASURE_RATE / 10;
  await streamPcm(file, {
    channels: 2,
    onBlock(b) {
      const n = b.length / 2;
      const left = new Float32Array(n), right = new Float32Array(n), mono = new Float32Array(n);
      for (let i = 0; i < n; i++) { left[i] = b[2 * i]; right[i] = b[2 * i + 1]; mono[i] = (left[i] + right[i]) / 2; }
      // a second counts as clipped when either channel has a run in it
      const a = clipRuns(left, { limit: MEASURE_LIMIT }), c = clipRuns(right, { limit: MEASURE_LIMIT });
      const seconds = new Set();
      for (const r of [...a.runs, ...c.runs]) for (let w = Math.floor(r.start / MEASURE_RATE); w <= Math.floor((r.start + r.length - 1) / MEASURE_RATE); w++) seconds.add(w);
      clipped += seconds.size;
      samples += n;
      for (let i = 0; i < n; i += win) {
        let s = 0; const e = Math.min(n, i + win);
        for (let j = i; j < e; j++) s += mono[j] * mono[j];
        sumSq += s;
        frames.push(Math.sqrt(s / (e - i)));
      }
      // channel statistics only where the first channel is not clipped
      for (let i = 0; i < n; i++) {
        if (Math.abs(left[i]) >= MEASURE_LIMIT) continue;
        cl += left[i]; cr += right[i]; cll += left[i] * left[i]; crr += right[i] * right[i]; clr += left[i] * right[i]; cn++;
      }
    },
  });
  const secs = Math.max(1, Math.ceil(samples / MEASURE_RATE));
  const sorted = frames.map(toDb).sort((x, y) => x - y);
  const floorDb = sorted.length ? sorted[Math.floor(sorted.length * 0.1)] : -120;
  const rmsDb = toDb(Math.sqrt(sumSq / Math.max(1, samples)));
  const d = Math.sqrt((cll - (cl * cl) / cn) * (crr - (cr * cr) / cn));
  const corr = cn && d > 0 ? (clr - (cl * cr) / cn) / d : 0;
  const gain = crr > 0 ? clr / crr : 1; // how many times louder channel 1 is than channel 2
  const fraction = clipped / secs;
  return { fraction, floorDb, rmsDb, seconds: secs, correlation: corr, gain };
}

// ~6 dB quieter second channel that is otherwise the same sound
export const isSafetyTrack = (m) => m.correlation > 0.99 && m.gain > 1.68 && m.gain < 2.37;

// Writes <out> (pcm_f32le, 48 kHz, stereo) from a source.
//   plain:  ffmpeg runs CLEAN_CHAIN (declip, 6 dB down, rumble cut, denoise).
//   safety: clipped runs on channel 1 are replaced by channel 2 x gain in Node, then the chain without declip runs.
export async function writeClean(file, out, { safety = null } = {}) {
  const common = ['-c:a', 'pcm_f32le', '-ar', String(CLEAN_RATE), '-ac', '2', out];
  if (!safety) {
    try { await run(['-y', '-v', 'error', '-i', file, '-vn', '-af', `aformat=channel_layouts=stereo,${aligned(CLEAN_CHAIN, await chainLatency(CLEAN_CHAIN))}`, ...common]); }
    catch (e) { throw new Error(`I couldn't clean the sound in ${file}.\n${String(e.message).slice(-500)}`); }
    return;
  }
  const w = spawn('ffmpeg', ['-y', '-v', 'error', '-f', 'f32le', '-ar', String(CLEAN_RATE), '-ac', '2', '-i', '-', '-af', aligned(REPAIRED_CHAIN, await chainLatency(REPAIRED_CHAIN)), ...common], { stdio: ['pipe', 'ignore', 'pipe'] });
  let err = '';
  w.stderr.on('data', (d) => (err += d));
  const done = new Promise((res, rej) => {
    w.on('error', (e) => rej(new Error(`ffmpeg could not start: ${e.message}`)));
    w.on('close', (code) => (code === 0 ? res() : rej(new Error(`I couldn't clean the sound in ${file}.\n${err.slice(-500)}`))));
  });
  done.catch(() => {}); // always handled; awaited below
  let closed = false;
  done.then(() => { closed = true; }, () => { closed = true; });
  w.stdin.on('error', () => {}); // a dead writer shows up through `done`, with its own message
  try {
    await streamPcm(file, {
      rate: CLEAN_RATE, channels: 2,
      async onBlock(b) {
        if (closed) await done; // writer already stopped: surfaces its error
        repairClipped(b, safety.gain);
        const buf = Buffer.from(b.buffer, b.byteOffset, b.byteLength);
        if (!w.stdin.write(buf)) await Promise.race([new Promise((r) => w.stdin.once('drain', r)), done]);
      },
    });
  } catch (e) { w.stdin.destroy(); await done.catch(() => {}); throw e; }
  w.stdin.end();
  await done;
}

// In place on an interleaved stereo block: clipped channel-1 samples become channel 2 x gain (and both channels carry the result).
export function repairClipped(b, gain, limit = MEASURE_LIMIT) {
  for (let i = 0; i < b.length; i += 2) {
    if (Math.abs(b[i]) >= limit) b[i] = b[i + 1] * gain;
    b[i + 1] = b[i];
  }
  return b;
}

// Picks the cleanest mic. Returns { cam, why }. `mic` is 'auto' or a camera name.
export function chooseMic(mics, mic = 'auto') {
  const names = Object.keys(mics);
  if (!names.length) throw new Error("None of the cameras has any sound, so there's no mic to pick.");
  const pct = (x) => `${Math.round(x * 1000) / 10}%`;
  if (mic !== 'auto') {
    if (!mics[mic]) throw new Error(`Your setting says to use the ${mic}'s mic, but there's no camera called "${mic}" with sound in this edit (I have: ${names.join(', ')}).`);
    const m = mics[mic];
    return { cam: mic, why: `Using the ${mic}'s mic, as you asked: clipping in ${pct(m.fraction)} of seconds, background about ${Math.round(m.floorDb)} dB, overall ${Math.round(m.rmsDb)} dB.` };
  }
  const best = names.reduce((a, b) => (mics[b].score < mics[a].score ? b : a));
  const m = mics[best];
  if (names.length === 1) return { cam: best, why: `Only the ${best} has sound, so I'll use its mic (clipping in ${pct(m.fraction)} of seconds).` };
  const why = m.fraction <= CLIP_SHARE
    ? `The ${best}'s mic sounds cleanest (no clipping, quiet background). I'll use it.`
    : `The ${best}'s mic sounds best of the lot, though it still clips in ${pct(m.fraction)} of seconds. I'll use it.`;
  return { cam: best, why };
}
