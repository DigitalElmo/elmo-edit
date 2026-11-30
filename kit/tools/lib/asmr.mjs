// ASMR reel maths: finds talk-free stretches of handling sound, with no model download.
// Pure functions only (no ffmpeg, no files) so they can be tested with made-up samples.
//
// Talk detector, 20 ms hop over 8 kHz sound: speech-band (300-3400 Hz) energy well above the clip's own noise
// floor AND a voiced pitch (autocorrelation peak for 75-350 Hz above 0.55). Taps, tears and crinkles are loud
// but not pitched; "oh" and "wow" are pitched, which is why energy alone is not enough.

export const RATE = 8000;
export const HOP = 0.02; // seconds between frames
export const WINDOW = 0.04; // seconds of sound each frame looks at (two hops, so 75 Hz fits twice)
export const VOICED_MIN = 0.55;
export const LOUD_OVER_FLOOR_DB = 12; // louder than the noise floor by this much counts as "loud"
export const LOUD_ABSOLUTE_DB = -55; // and never quieter than this (a silent clip has no talking in it)
export const MIN_QUIET_TOTAL = 30; // under this many seconds there is not enough for a reel

import { offsetAt } from './longform.mjs';

const db = (x) => (x > 0 ? 20 * Math.log10(x) : -120);

// Normalised autocorrelation peak for pitch lags between 75 and 350 Hz: ~1 for a steady harmonic tone, ~0.1-0.3 for noise.
export function voicing(frame, rate = RATE) {
  const n = frame.length;
  let mean = 0;
  for (let i = 0; i < n; i++) mean += frame[i];
  mean /= n;
  const lo = Math.max(2, Math.floor(rate / 350));
  const hi = Math.min(n - 8, Math.ceil(rate / 75));
  let best = 0;
  for (let lag = lo; lag <= hi; lag++) {
    let sxy = 0, sxx = 0, syy = 0;
    for (let i = 0; i + lag < n; i++) {
      const a = frame[i] - mean, b = frame[i + lag] - mean;
      sxy += a * b; sxx += a * a; syy += b * b;
    }
    const d = Math.sqrt(sxx * syy);
    if (d > 1e-12 && sxy / d > best) best = sxy / d;
  }
  return best;
}

// Second-order filter section (RBJ cookbook), keeps its state between blocks.
function biquad(type, f0, rate, q = Math.SQRT1_2) {
  const w = (2 * Math.PI * f0) / rate, c = Math.cos(w), al = Math.sin(w) / (2 * q);
  const a0 = 1 + al;
  const b = type === 'hp' ? [(1 + c) / 2, -(1 + c), (1 + c) / 2] : [(1 - c) / 2, 1 - c, (1 - c) / 2];
  const nb = b.map((x) => x / a0), a1 = (-2 * c) / a0, a2 = (1 - al) / a0;
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  return (x) => {
    const y = nb[0] * x + nb[1] * x1 + nb[2] * x2 - a1 * y1 - a2 * y2;
    x2 = x1; x1 = x; y2 = y1; y1 = y;
    return y;
  };
}

// Streaming talk detector: push() blocks of mono samples in order, then finish().
export function createDetector({ rate = RATE } = {}) {
  const hop = Math.round(rate * HOP), win = Math.round(rate * WINDOW);
  // two sections each side: 4th order, steep enough to keep thumps and hiss out of the speech band
  const hp = [biquad('hp', 300, rate), biquad('hp', 300, rate)];
  const lp = [biquad('lp', 3400, rate), biquad('lp', 3400, rate)];
  const bandDb = [], voi = [];
  let carry = new Float32Array(0);
  return {
    push(block) {
      const f = new Float32Array(carry.length + block.length);
      f.set(carry);
      for (let i = 0; i < block.length; i++) {
        let y = block[i];
        for (const s of hp) y = s(y);
        for (const s of lp) y = s(y);
        f[carry.length + i] = y;
      }
      let k = 0;
      for (; k + win <= f.length; k += hop) {
        const frame = f.subarray(k, k + win);
        let e = 0;
        for (let i = 0; i < win; i++) e += frame[i] * frame[i];
        const d = db(Math.sqrt(e / win));
        bandDb.push(d);
        // pitch is only worth measuring when there is something to measure
        voi.push(d > LOUD_ABSOLUTE_DB ? voicing(frame, rate) : 0);
      }
      carry = f.slice(k);
    },
    finish() { return { bandDb: Float32Array.from(bandDb), voi: Float32Array.from(voi), rate }; },
  };
}

// 10th-percentile band level = the clip's own noise floor.
export function noiseFloorDb(bandDb) {
  if (!bandDb.length) return -120;
  const s = Float32Array.from(bandDb).sort();
  return s[Math.floor(s.length * 0.1)];
}

// Frames -> time ranges where someone is talking (seconds). A run needs minFrames voiced frames; gaps shorter
// than mergeGap join up. Frame k covers [k*hop, k*hop + window); the range is the middle hop of it.
export function voicedRanges({ bandDb, voi }, { minFrames = 2, mergeGap = 0.06, offset = 0 } = {}) {
  const floor = noiseFloorDb(bandDb);
  const loudAt = Math.max(LOUD_ABSOLUTE_DB, floor + LOUD_OVER_FLOOR_DB);
  const hit = (k) => voi[k] > VOICED_MIN && bandDb[k] > loudAt;
  const runs = [];
  for (let k = 0; k < voi.length;) {
    if (!hit(k)) { k++; continue; }
    let j = k;
    while (j + 1 < voi.length && hit(j + 1)) j++;
    if (j - k + 1 >= minFrames) runs.push({ start: offset + k * HOP + (WINDOW - HOP) / 2, end: offset + j * HOP + (WINDOW + HOP) / 2 });
    k = j + 1;
  }
  return mergeRanges(runs, mergeGap);
}

export function mergeRanges(ranges, gap = 0) {
  const s = ranges.filter((r) => r.end > r.start).map((r) => ({ start: r.start, end: r.end })).sort((a, b) => a.start - b.start);
  const out = [];
  for (const r of s) {
    const last = out.at(-1);
    if (last && r.start <= last.end + gap) last.end = Math.max(last.end, r.end);
    else out.push(r);
  }
  return out;
}

// Talk-free stretches: everything outside the whisper VAD segments and the voiced ranges, each talk range padded by
// `clearance`, keeping stretches of at least `minLen`. `duration` is the end of the sound (no trailing stretch without it).
export function quietWindows(vad, voiced, { clearance = 0.25, minLen = 1.0, start = 0, duration } = {}) {
  const talk = mergeRanges([...(vad ?? []), ...(voiced ?? [])].map((r) => ({ start: r.start - clearance, end: r.end + clearance })));
  const out = [];
  let at = start;
  for (const t of talk) {
    if (t.start - at >= minLen - 1e-9) out.push({ start: at, end: Math.min(t.start, duration ?? Infinity) });
    at = Math.max(at, t.end);
  }
  if (Number.isFinite(duration) && duration - at >= minLen - 1e-9) out.push({ start: at, end: duration });
  return out.filter((w) => w.end - w.start >= minLen - 1e-9);
}

export const totalSeconds = (windows) => windows.reduce((s, w) => s + (w.end - w.start), 0);
export const round2 = (x) => Math.round(x * 100) / 100;

// The plain-English line `plan` prints when there is too little quiet handling for a reel (null when there is enough).
export function shortMessage(total, talkOver) {
  if (total >= MIN_QUIET_TOTAL) return null;
  const secs = Math.round(total);
  if (talkOver === 'skip') {
    return `There's only ${secs} seconds of quiet handling, which isn't enough for a reel. Next shoot, do one silent pass of the unboxing (no talking) before the talking take and I can build one from that.`;
  }
  return `There's only ${secs} seconds of quiet handling. I can try removing your voice from the other handling moments to get more — want me to?`;
}

const mmss = (t) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`;
// "You can hear talking at 0:37–0:38 — cut it?" (end rounds up so a half-second burst never reads as an empty range)
export function talkingLine(r) {
  const a = mmss(r.start), b = mmss(Math.max(Math.ceil(r.end - 1e-9), Math.floor(r.start) + 1));
  return `You can hear talking at ${a}${a === b ? '' : `–${b}`} — cut it?`;
}

// ---- Colour steadying ----------------------------------------------------------------------------------------

// Mean [r,g,b] of the "wood" pixels inside box [x,y,w,h] (0-1 of the picture) of one rgb24 frame, or null when there are
// too few. Wood: r > g > b and (g - b) > (r - g), which leaves skin (r-g large, g-b small) out.
export function surfaceMean(rgb, W, H, box, minPixels = 8) {
  const x0 = Math.max(0, Math.floor(box[0] * W)), y0 = Math.max(0, Math.floor(box[1] * H));
  const x1 = Math.min(W, Math.ceil((box[0] + box[2]) * W)), y1 = Math.min(H, Math.ceil((box[1] + box[3]) * H));
  let n = 0, sr = 0, sg = 0, sb = 0;
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const i = (y * W + x) * 3, r = rgb[i], g = rgb[i + 1], b = rgb[i + 2];
      if (r > g && g > b && g - b > r - g) { n++; sr += r; sg += g; sb += b; }
    }
  }
  return n >= minPixels ? [sr / n, sg / n, sb / n] : null;
}

const median = (xs) => { const s = [...xs].sort((a, b) => a - b); return s[Math.floor(s.length / 2)]; };

// Per-frame means (null where no surface was seen) -> per-frame [r,g,b] gains that pull each frame's smoothed surface
// colour onto the reel's median. Smoothing is a centred average over `smooth` seconds.
export function steadyGains(means, { fps, smooth = 1, limit = [0.5, 2] } = {}) {
  const seen = means.filter(Boolean);
  if (!seen.length) throw new Error("I couldn't find any wood-coloured surface inside that box. Point it at the table (not hands or the product) and try again.");
  const target = [0, 1, 2].map((c) => median(seen.map((m) => m[c])));
  const half = Math.max(1, Math.round((fps * smooth) / 2));
  // frames with no surface hold the nearest seen frame
  const filled = means.slice();
  let last = null;
  for (let i = 0; i < filled.length; i++) { if (filled[i]) last = filled[i]; else if (last) filled[i] = last; }
  let next = null;
  for (let i = filled.length - 1; i >= 0; i--) { if (filled[i]) next = filled[i]; else filled[i] = next; }
  return filled.map((_, i) => {
    const lo = Math.max(0, i - half), hi = Math.min(filled.length - 1, i + half);
    const g = [0, 1, 2].map((c) => {
      let s = 0;
      for (let k = lo; k <= hi; k++) s += filled[k][c];
      const avg = s / (hi - lo + 1);
      return Math.min(limit[1], Math.max(limit[0], avg > 1 ? target[c] / avg : 1));
    });
    return g;
  });
}

// Frame-to-frame colour spread: the standard deviation of each frame's mean colour, averaged over r, g, b.
export function colourSpread(means) {
  const m = means.filter(Boolean);
  if (m.length < 2) return 0;
  let tot = 0;
  for (let c = 0; c < 3; c++) {
    const avg = m.reduce((s, x) => s + x[c], 0) / m.length;
    tot += Math.sqrt(m.reduce((s, x) => s + (x[c] - avg) ** 2, 0) / m.length);
  }
  return tot / 3;
}

// sendcmd script that sets colorchannelmixer@st's gains frame by frame. Frame 0 is set in the filter itself.
// A command at time T lands on the first frame whose time is >= T, so each is placed half a frame early.
export function sendcmdScript(gains, fps) {
  const lines = [];
  for (let i = 1; i < gains.length; i++) {
    const [r, g, b] = gains[i];
    lines.push(`${((i - 0.5) / fps).toFixed(5)} colorchannelmixer@st rr ${r.toFixed(5)}, colorchannelmixer@st gg ${g.toFixed(5)}, colorchannelmixer@st bb ${b.toFixed(5)};`);
  }
  return `${lines.join('\n')}\n`;
}

// ---- Window and plan --------------------------------------------------------------------------------------------

// ffmpeg expression for the crop's left edge (pixels) at shot-local time t, linear between plan keyframes
// [{t, x}] (t in master time, x = 0..1 of the free travel). Rounded to even for 4:2:0.
export function windowExpr(keys, shotStart, travel) {
  const ks = (keys?.length ? keys : [{ t: shotStart, x: 0.5 }]).map((k) => ({ t: k.t - shotStart, px: Math.min(1, Math.max(0, k.x)) * travel })).sort((a, b) => a.t - b.t);
  let e = ks.at(-1).px.toFixed(2);
  for (let i = ks.length - 2; i >= 0; i--) {
    const a = ks[i], b = ks[i + 1];
    e = b.t > a.t
      ? `if(lt(t,${b.t.toFixed(3)}),${a.px.toFixed(2)}+(${(b.px - a.px).toFixed(2)})*(t-${a.t.toFixed(3)})/${(b.t - a.t).toFixed(3)},${e})`
      : e;
  }
  e = `if(lt(t,${ks[0].t.toFixed(3)}),${ks[0].px.toFixed(2)},${e})`;
  return `trunc((${e})/2)*2`;
}

// Checks asmr_plan.json and returns it with numbers cleaned. Plain-English errors.
export function validatePlan(plan, { edit, durations }) {
  if (!plan || typeof plan !== 'object') throw new Error('The ASMR plan file is empty or not a plan. It should look like { "cam": ..., "audio": ..., "shots": [...] }.');
  const cams = Object.keys(edit.cams ?? {});
  for (const k of ['cam', 'audio']) {
    if (!plan[k]) throw new Error(`The ASMR plan needs a "${k}": the name of ${k === 'cam' ? 'the camera whose picture to use' : 'the camera whose microphone to use'} (${cams.join(', ')}).`);
    if (!edit.cams?.[plan[k]]) throw new Error(`The ASMR plan names "${plan[k]}", which isn't a camera in edit.json (${cams.join(', ')}).`);
  }
  if (!Array.isArray(plan.shots) || !plan.shots.length) throw new Error('The ASMR plan has no shots. Add at least one { "start": s, "end": s } in master time.');
  const shots = plan.shots.map((s, i) => {
    const where = `shot ${i + 1}`;
    const start = Number(s?.start), end = Number(s?.end);
    if (!Number.isFinite(start) || !Number.isFinite(end)) throw new Error(`${where} needs a "start" and an "end" in seconds.`);
    if (end - start < 0.2) throw new Error(`${where} is shorter than a fifth of a second (${start}s to ${end}s).`);
    const win = (s.window ?? []).map((k, j) => {
      if (!Number.isFinite(Number(k?.t)) || !Number.isFinite(Number(k?.x))) throw new Error(`${where}, window point ${j + 1} needs a time "t" and a position "x" between 0 and 1.`);
      return { t: Number(k.t), x: Math.min(1, Math.max(0, Number(k.x))) };
    });
    for (const [what, name] of [['picture', plan.cam], ['sound', plan.audio]]) {
      const c = edit.cams[name];
      const a = start - offsetAt(c, start), b = end - offsetAt(c, end);
      const dur = durations[what === 'picture' ? 'cam' : 'audio']; // by role: the same camera can be both
      if (a < -1e-3 || b > dur + 1e-3) throw new Error(`${where} (${start}s to ${end}s) runs outside the ${name} ${what}: that camera only has footage from ${round2(offsetAt(c, 0))}s to ${round2(dur + offsetAt(c, dur))}s on the shoot clock.`);
    }
    return { start, end, window: win };
  });
  let steady = null;
  if (plan.steady) {
    const box = plan.steady.box;
    if (!Array.isArray(box) || box.length !== 4 || box.some((x) => !Number.isFinite(Number(x))) || box.some((x) => x < 0 || x > 1)) {
      throw new Error('The steady colour "box" must be four numbers [x, y, width, height], each between 0 and 1 of the picture (a patch of bare table).');
    }
    steady = { box: box.map(Number) };
  }
  return { cam: plan.cam, audio: plan.audio, shots, steady };
}
