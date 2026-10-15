// Pure helpers for pause removal. Times are seconds; words are {w,start,end}.
export const DEFAULTS = { minPause: 0.5, pre: 0.15, post: 0.25 };
const r3 = (n) => Math.round(n * 1000) / 1000;

// Gaps between consecutive words longer than minPause become cuts. Each kept stretch runs from
// firstWord.start - pre to lastWord.end + post, clamped to [0, duration], merged when padding
// makes neighbours touch, and (when fps is given) snapped outward to whole source frames.
//
// Whisper word times smear across silence, so when opts.silences ([[from,to],...] measured from the
// audio) is given, pauses come from those instead of from word gaps; words then only give context.
export function planSegments(words, duration, opts = {}) {
  const { minPause, pre, post } = { ...DEFAULTS, ...opts };
  const fps = opts.fps;
  let groups;
  if (opts.silences) {
    const cuts = opts.silences.filter(([a, b]) => b - a > minPause).sort((x, y) => x[0] - y[0]);
    const end = Number.isFinite(duration) ? duration : Infinity;
    groups = [];
    let from = 0;
    for (const [a, b] of cuts) {
      if (a - from > 0.02) groups.push([{ start: from, end: a }]);
      from = Math.max(from, b);
    }
    if (end - from > 0.02) groups.push([{ start: from, end }]);
  } else {
    if (!words?.length) return [];
    groups = [];
    let cur = [words[0]];
    for (let i = 1; i < words.length; i++) {
      if (words[i].start - words[i - 1].end > minPause) { groups.push(cur); cur = []; }
      cur.push(words[i]);
    }
    groups.push(cur);
  }
  const snapDown = (t) => (fps ? Math.floor(t * fps + 1e-6) / fps : t);
  const snapUp = (t) => (fps ? Math.ceil(t * fps - 1e-6) / fps : t);
  const segs = [];
  for (const g of groups) {
    let a = Math.max(0, snapDown(g[0].start - pre));
    let b = snapUp(g[g.length - 1].end + post);
    if (Number.isFinite(duration)) b = Math.min(duration, b);
    a = Math.round(a * 1e6) / 1e6; b = Math.round(b * 1e6) / 1e6;
    const last = segs[segs.length - 1];
    if (last && a <= last[1]) last[1] = Math.max(last[1], b);
    else segs.push([a, b]);
  }
  return segs;
}

// Drops words outside every segment (by midpoint) and shifts the rest into cut time.
export function remapWords(words, segments) {
  const out = [];
  let offset = 0;
  for (const [a, b] of segments) {
    for (const w of words) {
      const mid = (w.start + w.end) / 2;
      if (mid < a || mid >= b) continue;
      const s = Math.max(a, w.start);
      const e = Math.min(b, w.end);
      out.push({ ...w, start: r3(s - a + offset), end: r3(e - a + offset) });
    }
    offset += b - a;
  }
  return out;
}

export function isTight(words, minPause = DEFAULTS.minPause) {
  for (let i = 1; i < words.length; i++) {
    if (words[i].start - words[i - 1].end > minPause) return false;
  }
  return true;
}

// "…before | after…" with up to n words each side of the cut [from, to].
export function cutContext(words, from, to, n = 4) {
  const before = words.filter((w) => (w.start + w.end) / 2 < from).slice(-n).map((w) => w.w);
  const after = words.filter((w) => (w.start + w.end) / 2 >= to).slice(0, n).map((w) => w.w);
  return `${before.join(' ')} | ${after.join(' ')}`.trim();
}
