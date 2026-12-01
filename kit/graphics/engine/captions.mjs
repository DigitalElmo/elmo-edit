// Word-by-word captions: words.json -> chunks -> one timed clip per chunk.
const r4 = (n) => Number(n.toFixed(4));
const TAIL = 0.25; // a chunk stays up this long after its last word unless the next chunk starts first

// words.json may be a bare array or {words: [...]}; words may use w, text or word.
export function wordsFrom(json) {
  const list = Array.isArray(json) ? json : Array.isArray(json?.words) ? json.words : [];
  return list
    .map((w) => ({ w: String(w.w ?? w.text ?? w.word ?? '').trim(), start: Number(w.start), end: Number(w.end) }))
    .filter((w) => w.w && Number.isFinite(w.start) && Number.isFinite(w.end));
}

// rules: {maxWords, maxChars, gap}. Returns [{start, end, words: [{w, start, end}]}].
export function chunkWords(words, rules) {
  const { maxWords = 3, maxChars = 18, gap = 0.4 } = rules ?? {};
  const groups = [];
  let cur = [];
  for (const w of wordsFrom(words)) {
    const prev = cur[cur.length - 1];
    const chars = cur.reduce((s, x) => s + x.w.length + 1, 0) + w.w.length;
    if (cur.length && (cur.length >= maxWords || chars > maxChars || w.start - prev.end > gap || /[.,!?;:]$/.test(prev.w))) {
      groups.push(cur);
      cur = [];
    }
    cur.push(w);
  }
  if (cur.length) groups.push(cur);
  return groups.map((g, i) => {
    const last = g[g.length - 1];
    const next = groups[i + 1];
    const end = Math.min(next ? next[0].start : Infinity, last.end + TAIL);
    return {
      start: g[0].start,
      end: r4(end),
      words: g.map((w) => ({ w: w.w.replace(/[.,;:]+$/, '') || w.w, start: w.start, end: w.end })),
    };
  });
}

import { splitItem } from './split.mjs';

// Where captions sit at time t. Explicit captions.zones win, then the automatic split
// zone (any item with props.split moves captions to captions.splitY), then the default.
export function captionY(t, T) {
  const c = T.captions ?? {};
  const base = { y: c.y ?? 1250, size: c.size ?? 80 };
  const zone = (c.zones ?? []).find((z) => t >= z.start && t < z.end);
  if (zone) return { y: zone.y ?? base.y, size: zone.size ?? base.size };
  const inSplit = (T.items ?? []).some((it) => splitItem(it) && t >= it.start - 0.01 && t < it.end);
  if (inSplit) return { y: c.splitY ?? 868, size: c.splitSize ?? base.size };
  return base;
}

// ctx: {q, u, esc, fps}. Returns {html, js}; js uses CAP_ON / CAP_OFF read from brand CSS vars.
// kc (optional): text -> escaped HTML with keep-case words wrapped (engine/keepcase.mjs), used when case is upper.
export function buildCaptions(words, T, { q, u, esc, kc }) {
  const c = T.captions;
  if (!c.enabled || !words.length) return { html: '', js: '' };
  const hide = T.items.filter((it) => it.hideCaptions).map((it) => [it.start, it.end]);
  const shown = wordsFrom(words).filter((w) => !hide.some(([a, b]) => w.start < b && w.end > a));
  const chunks = chunkWords(shown, c);
  const D = T.duration;
  const html = [];
  const js = ['const CAP_ON = cssVar("--highlight"), CAP_OFF = cssVar("--text");'];
  const caseCls = c.case === 'upper' ? ' cap-upper' : '';
  chunks.forEach((ch, ci) => {
    const s = q(ch.start);
    const e = Math.min(q(ch.end), D);
    if (e - s < 1 / T.fps) return;
    const id = `cap${ci}`;
    const { y, size } = captionY(s, T);
    js.push(`tl.fromTo("#${id} .cap-line", {opacity:0, y:${u(14)}, scale:0.96}, {opacity:1, y:0, scale:1, duration:0.12, ease:"power2.out"}, ${s});`);
    ch.words.forEach((w, wi) => {
      const on = Math.max(s, q(w.start));
      const off = wi < ch.words.length - 1 ? q(ch.words[wi + 1].start) : e;
      js.push(`tl.set("#${id}-w${wi}", {color:CAP_ON}, ${on});`);
      if (off < e) js.push(`tl.set("#${id}-w${wi}", {color:CAP_OFF}, ${off});`);
    });
    const text = (w) => (caseCls && kc ? kc(w) : esc(w));
    const spans = ch.words.map((w, wi) => `<span id="${id}-w${wi}" class="cw">${text(w.w)}</span>`).join(' ');
    html.push(`<div id="${id}" class="clip cap${caseCls}" data-start="${s}" data-duration="${q(e - s)}" data-track-index="1" style="top:${y}px;font-size:${u(size)}px"><div class="cap-line">${spans}</div></div>`);
  });
  return { html: html.join('\n'), js: js.length > 1 ? js.join('\n') : '' };
}
