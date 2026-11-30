// Recorder clock drift: separate devices (DJI mic, RODE) run their clocks a hair fast or slow, so sound that
// lines up at the start slides out by the end of a long recording. Measure it, then correct it.

const r6 = (n) => Math.round(n * 1e6) / 1e6;

// a, b: { at, offset } measured near the start and the end (at = main-clock seconds, offset as sync() reports).
// The offset grows when the recorder's own audio is shorter than real time (its clock runs fast).
export function driftRatio(a, b) {
  return r6(1 + (b.offset - a.offset) / (b.at - a.at));
}

// Least-squares line through the points, then: how far did it move (in frames), is every point within one frame
// of that line (linear = a steady clock error, fixable by speeding the recorder up/down), and the line's ratio.
// `speed` is the playback factor that cancels the drift (what asetrate wants): 1 / ratio.
export function driftReport(points, fps) {
  const n = points.length;
  if (n < 2) return { maxFrames: 0, linear: true, ratio: 1, speed: 1, slope: 0, intercept: points[0]?.offset ?? 0, spanSeconds: 0 };
  const mx = points.reduce((s, p) => s + p.at, 0) / n;
  const my = points.reduce((s, p) => s + p.offset, 0) / n;
  let num = 0; let den = 0;
  for (const p of points) { num += (p.at - mx) * (p.offset - my); den += (p.at - mx) ** 2; }
  const slope = den ? num / den : 0;
  const intercept = my - slope * mx;
  const frame = 1 / fps;
  const linear = points.every((p) => Math.abs(p.offset - (intercept + slope * p.at)) <= frame + 1e-9);
  const offs = points.map((p) => p.offset);
  const maxFrames = Math.round(((Math.max(...offs) - Math.min(...offs)) * fps) * 100) / 100;
  const ratio = r6(1 + slope);
  return { maxFrames, linear, ratio, speed: r6(1 / ratio), slope, intercept, spanSeconds: points.at(-1).at - points[0].at };
}

// > 20 good, 8..20 check by eye, < 8 stop (the sound probably isn't the same room, or one clip is silent).
export function confidenceVerdict(c) {
  if (c > 20) return 'good';
  if (c >= 8) return 'check';
  return 'stop';
}

export function verdictMessage(name, c) {
  const v = confidenceVerdict(c);
  if (v === 'good') return { verdict: v, text: `${name}: lined up by sound, and I'm sure of it.` };
  if (v === 'check') return { verdict: v, text: `${name}: lined up by sound, but I'm only fairly sure. Please check by eye that the picture and sound match.` };
  return { verdict: v, text: `${name}: I can't line this one up reliably (the two recordings may not share the same sound). I've stopped. If you know the offset, give it with --offset ${name}=<seconds>, or use --force to carry on anyway.` };
}

const rough = (s) => (s >= 120 ? `${Math.round(s / 60)} minutes` : `${Math.round(s)} seconds`);

// Plain-English summary for one recorder. `label` is how the user calls it ("The DJI mic").
export function driftMessage(label, rep, fps) {
  if (rep.maxFrames <= 1) return `No drift: every check on ${label.replace(/^The /, 'the ')} was within one frame.`;
  const ms = Math.round(Math.abs(rep.slope) * rep.spanSeconds * 1000);
  if (rep.linear) return `${label} drifts ${ms} ms over ${rough(rep.spanSeconds)} - I'll correct it.`;
  return `${label} wanders by up to ${Math.round(rep.maxFrames)} frames and not at a steady rate - I'll correct it piece by piece at each cut instead of speeding it up.`;
}

// Where to measure: windows of `win` seconds every `every` seconds across [from, to] (main clock), at most `max`.
export function driftPoints(from, to, { win = 30, every = 60, max = 60 } = {}) {
  const span = to - from - win;
  if (span < 0) return [];
  const step = Math.max(every, span / (max - 1) || every);
  const out = [];
  for (let t = from; t <= from + span + 1e-9 && out.length < max; t += step) out.push(Math.round(t * 1000) / 1000);
  if (out.length > 1 && out.at(-1) < from + span - step / 2) out.push(Math.round((from + span) * 1000) / 1000);
  return out.slice(0, max);
}

// ---------------------------------------------------------------------------------------------------------------
// Real recordings are messier than a steady clock error: a window can land on a stretch with no shared sound and
// give a confident wrong answer, and a recorder can drop a moment of sound (OBS under load), which makes the offset
// jump and stay jumped. These helpers clean the checks, find such jumps ("steps") and place them precisely.

// Confidence at or above which a check counts as sure (sync's 'check' line, see confidenceVerdict).
export const SURE = 8;
const r3 = (n) => Math.round(n * 1000) / 1000;
export const median = (xs) => {
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

// points: [{ at, offset, confidence }] in time order. Drops checks below the sure line (unless fewer than two are
// sure), then any check more than 3 frames from the median of its 5-check neighbourhood that no other check in that
// neighbourhood agrees with (within 3 frames): a lone stray. Two or more checks agreeing are real, even if they
// disagree with the rest (a wobble, or the far side of a step). The first and last checks are kept here even when
// alone: one check before a step near the start looks just like a stray, so the step search confirms it with the
// sound itself (see `confirmed`). Returns { good, dropped }.
export function cleanPoints(points, fps) {
  const tol = 3 / fps + 1e-9;
  const sure = points.filter((p) => !(p.confidence < SURE));
  const base = sure.length >= 2 ? sure : points;
  const dropped = points.filter((p) => !base.includes(p));
  const good = [];
  base.forEach((p, i) => {
    const near = base.slice(Math.max(0, i - 2), i + 3);
    const med = median(near.map((q) => q.offset));
    const edge = i === 0 || i === base.length - 1;
    const lone = !edge && Math.abs(p.offset - med) > tol && !near.some((q) => q !== p && Math.abs(q.offset - p.offset) <= tol);
    (lone ? dropped : good).push(p);
  });
  return { good, dropped: dropped.sort((a, b) => a.at - b.at) };
}

// Indexes i where the offset jumps between good[i] and good[i + 1] by more than 3 frames and stays there: up to three
// checks on each side agree among themselves (within 3 frames). Each step: { i, before, after } (side medians).
export function findSteps(good, fps) {
  const tol = 3 / fps + 1e-9;
  const flat = (xs) => { const m = median(xs); return xs.every((x) => Math.abs(x - m) <= tol); };
  const steps = [];
  for (let i = 0; i + 1 < good.length; i++) {
    if (Math.abs(good[i + 1].offset - good[i].offset) <= tol) continue;
    const B = good.slice(Math.max(0, i - 2), i + 1).map((p) => p.offset);
    const A = good.slice(i + 1, i + 4).map((p) => p.offset);
    if (!flat(B) || !flat(A)) continue;
    const before = median(B);
    const after = median(A);
    if (Math.abs(after - before) > tol) steps.push({ i, before, after });
  }
  return steps;
}

// Narrows down where a step happens: [lo, hi] is known to hold it. measure(t) checks a short window centred on t and
// returns { offset, confidence }; whichever side's offset it is closer to moves that end of the range to t.
// Stops at `resolution` seconds, after `maxSteps` checks, or when a check is too unclear (confidence < 2 and its
// offset within `tol` of neither side - about a frame); then the
// step goes in the middle of what is known. Returns { at, lo, hi, checks, exact, unclear, seen } (seen = how many
// checks landed on each side).
export async function bisectStep({ lo, hi, before, after, measure, resolution = 0.5, maxSteps = 8, tol = 0.04 }) {
  let checks = 0;
  let unclear = false;
  const seen = { before: 0, after: 0 };
  while (hi - lo > resolution && checks < maxSteps) {
    const t = (lo + hi) / 2;
    const r = await measure(t);
    checks++;
    // A window that straddles the jump hears both offsets, so its confidence (best match over the next best) drops
    // towards 1 even though the louder side still wins. A reading that lands right on one side's offset is that
    // information; only a reading that matches neither side, at low confidence, means the sound there is unclear.
    const onSide = Number.isFinite(r?.offset) && Math.min(Math.abs(r.offset - before), Math.abs(r.offset - after)) <= tol;
    if (!(r?.confidence >= 2) && !onSide) { unclear = true; break; }
    if (Math.abs(r.offset - before) <= Math.abs(r.offset - after)) { lo = t; seen.before++; } else { hi = t; seen.after++; }
  }
  return { at: r3((lo + hi) / 2), lo: r3(lo), hi: r3(hi), checks, exact: hi - lo <= resolution + 1e-9, unclear, seen };
}

// The anchors that describe the recorder once its steps are placed: each stretch between steps is flat (its median),
// a steady slide (its line) or a wobble (its own checks); every step is two anchors 0.2 s apart, one on each side.
// good: cleaned checks; steps: [{ i, at, before, after }] in time order.
export function stepAnchors(good, steps, fps) {
  const bounds = [-Infinity, ...steps.map((s) => s.at), Infinity];
  const pieces = steps.length + 1;
  const models = [];
  for (let k = 0; k < pieces; k++) {
    const from = k === 0 ? 0 : steps[k - 1].i + 1;
    const to = k === steps.length ? good.length : steps[k].i + 1;
    const pts = good.slice(from, to);
    const rep = pts.length >= 2 ? driftReport(pts, fps) : null;
    if (!rep || rep.maxFrames <= 1) {
      const m = median(pts.map((p) => p.offset));
      models.push({ f: () => m, pts: [] });
    } else if (rep.linear) {
      models.push({ f: (t) => rep.intercept + rep.slope * t, pts: [pts[0].at, pts.at(-1).at] });
    } else {
      const own = pts.map((p) => ({ at: p.at, offset: p.offset }));
      const f = (t) => {
        if (t <= own[0].at) return own[0].offset;
        if (t >= own.at(-1).at) return own.at(-1).offset;
        const j = own.findIndex((p) => p.at >= t);
        const [p, q] = [own[j - 1], own[j]];
        return p.offset + ((q.offset - p.offset) * (t - p.at)) / (q.at - p.at);
      };
      models.push({ f, pts: own.map((p) => p.at) });
    }
  }
  const out = [];
  models.forEach((m, k) => {
    // a stretch's own anchors must sit inside it, clear of the step anchors
    for (const t of m.pts) if (t > bounds[k] + 0.1 && t < bounds[k + 1] - 0.1) out.push({ at: r3(t), offset: r3(m.f(t)) });
  });
  steps.forEach((s, k) => {
    out.push({ at: r3(s.at - 0.1), offset: r3(models[k].f(s.at - 0.1)) });
    out.push({ at: r3(s.at + 0.1), offset: r3(models[k + 1].f(s.at + 0.1)) });
  });
  return out.sort((a, b) => a.at - b.at);
}

// A step resting on a single check at the very start or end must be confirmed by the bisect: at least one of its
// checks has to land on that lone side. If none did (and the sound was clear), that check was a stray.
// Returns the index of the stray check in `good`, or -1.
export function strayEdge(good, step) {
  if (step.unclear) return -1;
  if (step.i === 0 && !step.seen?.before) return 0;
  if (step.i + 1 === good.length - 1 && !step.seen?.after) return good.length - 1;
  return -1;
}

const mmss = (t) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`;

// Plain-English line for one placed step. name = the recorder's name in the edit.
export function stepMessage(name, s) {
  const size = Math.abs(s.after - s.before).toFixed(2);
  const fix = `I'll shift the ${name} to match from there on.`;
  if (s.unclear) return `One recording lost about ${size} s of sound somewhere between ${mmss(s.lo)} and ${mmss(s.hi)}. The sound there was too unclear, so I couldn't pin it down closer: I've put the change in the middle (${mmss(s.at)}). ${fix} Please check that stretch by eye.`;
  if (!s.exact) return `One recording lost about ${size} s of sound around ${mmss(s.at)} (somewhere between ${mmss(s.lo)} and ${mmss(s.hi)}). ${fix}`;
  return `One recording lost about ${size} s of sound around ${mmss(s.at)} - ${fix}`;
}
