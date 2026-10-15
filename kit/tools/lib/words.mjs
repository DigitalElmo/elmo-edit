// Pure helpers for pause removal. Times are seconds; words are {w,start,end}.
export const DEFAULTS = { minPause: 0.5, pre: 0.15, post: 0.25 };
// A cut that would remove less than this is not worth a splice, so the two stretches stay joined.
export const MIN_CUT = 0.15;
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
    if (last && a - last[1] < MIN_CUT) last[1] = Math.max(last[1], b);
    else segs.push([a, b]);
  }
  return segs;
}

// Head and tail only: one kept stretch from the start of speech to its end (padded by pre/post,
// snapped outward to frames), so every pause inside the take stays. Speech edges come from the measured
// silences when given (a silence touching the clip start or end), else from the first and last word.
export function trimSegment(words, duration, opts = {}) {
  const { pre, post } = { ...DEFAULTS, ...opts };
  const fps = opts.fps;
  const end = Number.isFinite(duration) ? duration : Infinity;
  let a;
  let b;
  if (opts.silences) {
    // Measured from the audio: a silence touching the clip start ends where speech starts, and one
    // running to the clip end starts where speech ends. No such silence = nothing to trim on that side.
    const head = opts.silences.find(([s]) => s <= 0.02);
    const tail = opts.silences.find(([s, t]) => t >= end - 0.02 && s > (head ? head[1] : 0.02));
    a = head ? head[1] : 0;
    b = tail ? tail[0] : end;
  } else {
    if (!words?.length) {
      opts.warn?.('no speech found (no words): keeping the whole clip');
      return Number.isFinite(end) ? [[0, end]] : [];
    }
    a = words[0].start;
    b = words[words.length - 1].end;
  }
  if (!(b > a)) {
    opts.warn?.('no speech found (the clip is silent): keeping the whole clip');
    return Number.isFinite(end) ? [[0, end]] : [];
  }
  let s0 = Math.max(0, fps ? Math.floor((a - pre) * fps + 1e-6) / fps : a - pre);
  let s1 = fps ? Math.ceil((b + post) * fps - 1e-6) / fps : b + post;
  if (Number.isFinite(end)) s1 = Math.min(end, s1);
  s0 = Math.round(s0 * 1e6) / 1e6; s1 = Math.round(s1 * 1e6) / 1e6;
  return s1 > s0 ? [[s0, s1]] : [];
}

const inSeg = (w, [a, b]) => { const m = (w.start + w.end) / 2; return m >= a && m < b; };

// Words whose midpoint falls inside a cut (they are snapped, not lost; see remapWords).
export function droppedWords(words, segments) {
  return words.filter((w) => !segments.some((s) => inSeg(w, s)));
}

// Shifts words into cut time. A word whose midpoint falls in a cut is not discarded: it is
// snapped (zero length) to the nearest kept edge so captions never lose a word silently.
export function remapWords(words, segments) {
  const edges = []; // [sourceTime, cutTime]
  let offset = 0;
  for (const [a, b] of segments) {
    edges.push([a, offset], [b, offset + (b - a)]);
    offset += b - a;
  }
  return words.map((w) => {
    const mid = (w.start + w.end) / 2;
    let off = 0;
    for (const seg of segments) {
      if (inSeg(w, seg)) {
        const s = Math.max(seg[0], w.start);
        const e = Math.min(seg[1], w.end);
        return { ...w, start: r3(s - seg[0] + off), end: r3(e - seg[0] + off) };
      }
      off += seg[1] - seg[0];
    }
    if (!edges.length) return { ...w };
    const [, t] = edges.reduce((best, e) => (Math.abs(e[0] - mid) < Math.abs(best[0] - mid) ? e : best));
    return { ...w, start: r3(t), end: r3(t) };
  });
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
