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
