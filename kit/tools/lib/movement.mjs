// One-camera movement: slow push-ins or punch-ins chosen from the words, attached to whole segments.
// Pure: no I/O. Words are { w, start, end } on the master clock; segments are edit.json segments (master time).

export const LEVELS = ['subtle', 'lively', 'none'];
const PAUSE = 0.6; // a word after a pause this long counts as emphasis

// Sentence starts: the first word, and every word after one ending . ? or !
export function sentenceStarts(words) {
  const out = [];
  words.forEach((w, i) => { if (i === 0 || /[.?!]["')\]]*$/.test(words[i - 1].w)) out.push(w.start); });
  return out;
}

// Emphasis points: sentence starts, plus any word that follows a pause of 0.6 s or more.
export function emphasisPoints(words) {
  const out = [];
  words.forEach((w, i) => {
    if (i === 0 || /[.?!]["')\]]*$/.test(words[i - 1].w) || w.start - words[i - 1].end >= PAUSE) out.push(w.start);
  });
  return out;
}

const segmentAt = (segments, t) => segments.findIndex((s) => t >= s.start && t < s.end);

// First candidate at or after each interval mark (before the next mark) that sits inside a kept segment.
function picks(times, segments, interval) {
  const last = Math.max(0, ...segments.map((s) => s.end));
  const out = [];
  const seen = new Set();
  for (let m = 0; m < last; m += interval) {
    const t = times.find((x) => x >= m && x < m + interval && segmentAt(segments, x) >= 0);
    if (t === undefined || seen.has(t)) continue;
    seen.add(t);
    out.push({ t, segment: segmentAt(segments, t) });
  }
  return out;
}

// level: 'subtle' | 'lively' | 'none'. Returns [{ segment, from, to, cx, cy }] sorted by segment, one per segment
// to zoom (segment = index into `segments`; from/to/cx/cy are the zoomFilter fields). Segments that already have a
// zoom or a layout are never touched. Segments are not split: a zoom covers a whole existing segment.
export function punchIns(words, segments, level) {
  if (!LEVELS.includes(level)) throw new Error(`movement must be subtle, lively or none (not "${level}")`);
  if (level === 'none') return [];
  const free = (i) => !segments[i].zoom && !segments[i].layout && !(segments[i].speed && segments[i].speed !== 1);
  const zoomed = new Map();
  if (level === 'subtle') {
    for (const p of picks(sentenceStarts(words), segments, 20)) if (free(p.segment) && !zoomed.has(p.segment)) zoomed.set(p.segment, { from: 1, to: 1.06 });
  } else {
    // alternate over the distinct segments that have a pick: 1st punched in, 2nd stays wide, 3rd punched in...
    // so two neighbouring segments are never both punched.
    const cand = [...new Set(picks(emphasisPoints(words), segments, 8).map((p) => p.segment))];
    cand.forEach((seg, k) => { if (k % 2 === 0 && free(seg)) zoomed.set(seg, { from: 1.15, to: 1.15 }); });
  }
  return [...zoomed.entries()].sort((a, b) => a[0] - b[0]).map(([segment, z]) => ({ segment, ...z, cx: 0.5, cy: 0.5 }));
}
