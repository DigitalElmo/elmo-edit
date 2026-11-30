// Camera colour match: measure a neutral patch on every camera, work out gains that bring each one to the
// reference camera. measuring runs ffmpeg through readFrame (injectable); everything else is pure.
import { spawn } from 'node:child_process';
import { camTime, measureChain } from './longform.mjs';
import { chooseHdrTier, hdrChain } from './filtergraph.mjs';

export const FW = 64;
export const FH = 36;
const FRAME_BYTES = FW * FH * 3;
const SAMPLES = 10;

// Mean r,g,b (0-255) of a box [x, y, w, h] (0-1 of the upright frame) in a raw rgb24 64x36 frame.
export function meanRgb(raw, box, w = FW, h = FH) {
  if (!raw || raw.length !== w * h * 3) throw new Error("I couldn't read a picture from that camera (the frame came back the wrong size).");
  const [bx, by, bw, bh] = box.map(Number);
  const x0 = Math.max(0, Math.min(w - 1, Math.floor(bx * w)));
  const y0 = Math.max(0, Math.min(h - 1, Math.floor(by * h)));
  const x1 = Math.max(x0 + 1, Math.min(w, Math.ceil((bx + bw) * w)));
  const y1 = Math.max(y0 + 1, Math.min(h, Math.ceil((by + bh) * h)));
  if (!(bw > 0 && bh > 0)) throw new Error('The box has no size. Give it as x,y,width,height, each between 0 and 1.');
  const sum = [0, 0, 0];
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) { const i = (y * w + x) * 3; sum[0] += raw[i]; sum[1] += raw[i + 1]; sum[2] += raw[i + 2]; }
  const n = (x1 - x0) * (y1 - y0);
  return sum.map((s) => s / n);
}

// Per-channel ratio ref/src, clamped 0.8..1.25. A near-black channel (mean < 2) is left alone.
export function matchGains(ref, src) {
  return ref.map((r, i) => (src[i] < 2 ? 1 : Math.min(1.25, Math.max(0.8, r / src[i]))));
}

export const gainsFilter = ([r, g, b]) => `colorchannelmixer=rr=${r.toFixed(3)}:gg=${g.toFixed(3)}:bb=${b.toFixed(3)}`;

export function describeGains(cam, ref, [gr, gg, gb]) {
  const warm = gr / gb;
  const bright = (gr + gg + gb) / 3;
  const bits = [];
  if (warm > 1.03) bits.push(`looked a bit blue next to the ${ref}, so I warmed it up slightly`);
  else if (warm < 0.97) bits.push(`looked a bit warm next to the ${ref}, so I cooled it down`);
  if (bright > 1.03) bits.push(`looked a bit dark${bits.length ? ' too' : ` next to the ${ref}`}, so I brightened it`);
  else if (bright < 0.97) bits.push(`looked a bit bright${bits.length ? ' too' : ` next to the ${ref}`}, so I darkened it`);
  if (!bits.length) return `The ${cam} was already matched to the ${ref}: only tiny adjustments.`;
  return `The ${cam} ${bits.join(' and ')}.`;
}

// 10 master times spread over where both cameras are on (a margin of 0.1 s inside each clip).
export function sampleTimes(edit, ref, cam, durations, n = SAMPLES) {
  const cams = edit.cams;
  const on = (name, t) => { const c = camTime(edit, name, t); return c >= 0.1 && c <= durations[name] - 0.1; };
  const span = Math.max(durations[ref], durations[cam]) + Math.max(Math.abs(Number(cams[ref].offset ?? 0)), Math.abs(Number(cams[cam].offset ?? 0)));
  const step = Math.max(span / 4000, 0.01);
  const ok = [];
  for (let t = 0; t <= span; t += step) if (on(ref, t) && on(cam, t)) ok.push(Math.round(t * 1000) / 1000);
  if (!ok.length) return [];
  if (ok.length <= n) return ok;
  return Array.from({ length: n }, (_, i) => ok[Math.round(((i + 0.5) * (ok.length - 1)) / n)]);
}

// Chain that turns one camera's frame into upright 64x36 rgb24 exactly as the encoder sees it before `grade`
// (the colour steps themselves come from longform.mjs, shared with the encoder).
export function preGradeChain(info, { lut = null, caps = {} } = {}) {
  let tone = null;
  let input = [];
  if (info.hdr && info.hdr !== 'none') {
    const { tier } = chooseHdrTier(info.hdr, caps);
    const h = hdrChain(info.hdr, { tier, range: info.range, rotation: info.rotation });
    if (h) { tone = h.chain; input = h.input; }
  }
  return { input, chain: measureChain(info, { tone, lut, w: FW, h: FH }) };
}

// One raw 64x36 frame at `t` seconds of a clip, streamed from ffmpeg (never the whole video).
export function readRawFrame(file, t, { input = [], chain }, { timeoutMs = 60000 } = {}) {
  return new Promise((resolve, reject) => {
    const args = ['-hide_banner', '-loglevel', 'error', '-nostdin', ...input, '-ss', String(Math.max(0, t)), '-i', file,
      '-an', '-frames:v', '1', '-vf', chain.join(','), '-f', 'rawvideo', '-pix_fmt', 'rgb24', 'pipe:1'];
    const child = spawn('ffmpeg', args, { stdio: ['ignore', 'pipe', 'pipe'] });
    const parts = [];
    let got = 0;
    let err = '';
    let done = false;
    const finish = (fn, v) => { if (done) return; done = true; clearTimeout(timer); fn(v); };
    const timer = setTimeout(() => { child.kill('SIGKILL'); finish(reject, new Error(`Reading a picture from ${file} took too long, so I stopped. The file may be damaged or on a slow drive.`)); }, timeoutMs);
    child.stdout.on('data', (d) => { if (got < FRAME_BYTES) { parts.push(d); got += d.length; } });
    child.stderr.on('data', (d) => { err = (err + d).slice(-1000); });
    child.on('error', (e) => finish(reject, new Error(`I couldn't start ffmpeg to read ${file}: ${e.message}`)));
    child.on('close', () => {
      const buf = Buffer.concat(parts);
      if (buf.length < FRAME_BYTES) return finish(reject, new Error(`I couldn't read a picture from ${file} at ${t.toFixed(1)} seconds${err.trim() ? ` (ffmpeg said: ${err.trim().split('\n').pop()})` : ''}.`));
      finish(resolve, buf.subarray(0, FRAME_BYTES));
    });
  });
}

// Measures every other camera against `ref`. readFrame(cam, clipSeconds) -> raw frame.
// Returns { gains: { <cam>: { gains, filter, note } }, skipped: { <cam>: reason }, warnings }.
export async function matchCameras({ edit, ref, box, durations, readFrame, log = () => {} }) {
  const names = Object.keys(edit.cams);
  if (!edit.cams[ref]) throw new Error(`There's no camera called "${ref}" in this edit (cameras: ${names.join(', ')}).`);
  if (!Array.isArray(box) || box.length !== 4 || box.some((x) => !Number.isFinite(Number(x)))
    || !(box[2] > 0 && box[3] > 0) || box[0] < 0 || box[1] < 0 || box[0] + box[2] > 1.0001 || box[1] + box[3] > 1.0001) {
    throw new Error('The box has to sit inside the picture: x,y,width,height, each between 0 and 1 (for example 0.4,0.4,0.2,0.2), with x+width and y+height no more than 1.');
  }
  const others = names.filter((n) => n !== ref);
  if (!others.length) throw new Error(`There is no other camera to match to the ${ref}.`);
  const out = { gains: {}, skipped: {}, warnings: [] };
  let clippedWarned = false;
  for (const cam of others) {
    const times = sampleTimes(edit, ref, cam, durations);
    if (!times.length) { out.skipped[cam] = `The ${cam} and the ${ref} were never on camera at the same time, so I can't compare them.`; continue; }
    const refSum = [0, 0, 0];
    const srcSum = [0, 0, 0];
    for (const t of times) {
      const a = meanRgb(await readFrame(ref, camTime(edit, ref, t)), box);
      const b = meanRgb(await readFrame(cam, camTime(edit, cam, t)), box);
      for (let i = 0; i < 3; i++) { refSum[i] += a[i]; srcSum[i] += b[i]; }
    }
    const refMean = refSum.map((s) => s / times.length);
    const srcMean = srcSum.map((s) => s / times.length);
    if (!clippedWarned && refMean.some((v) => v > 250)) {
      clippedWarned = true;
      out.warnings.push(`That spot on the ${ref} is too bright (nearly pure white), so the match may be off. Pick a less bright spot, like a grey wall or a sheet of paper, and run it again.`);
    }
    const gains = matchGains(refMean, srcMean);
    if (refMean.some((r, i) => srcMean[i] >= 2 && (r / srcMean[i] < 0.8 - 1e-9 || r / srcMean[i] > 1.25 + 1e-9))) {
      out.warnings.push(`The ${cam} is a long way off the ${ref} at that spot, so I only corrected part of it. That spot may not be the same colour in both cameras: try a white or grey area.`);
    }
    out.gains[cam] = { gains, filter: gainsFilter(gains), note: describeGains(cam, ref, gains) };
    log(out.gains[cam].note);
  }
  if (!Object.keys(out.gains).length) throw new Error(`I couldn't match any camera to the ${ref}: ${Object.values(out.skipped).join(' ')}`);
  return out;
}
