// Pull quote: ink card, big highlight quote mark, words reveal in order; highlighted words pop.
// props: text (required), highlight (string or list of words/phrases), size (design px, default 74),
// stagger (s per word), tag, attribution, mark (false hides the quote mark), y (default zones.top).
const norm = (w) => w.toLowerCase().replace(/[^\p{L}\p{N}']/gu, '');

// Which words fall inside a highlight phrase.
export function markWords(words, highlight) {
  const marks = words.map(() => false);
  for (const h of [].concat(highlight ?? []).filter(Boolean)) {
    const hw = String(h).split(/\s+/).map(norm);
    for (let i = 0; i + hw.length <= words.length; i++) {
      if (hw.every((x, j) => norm(words[i + j]) === x)) hw.forEach((_, j) => { marks[i + j] = true; });
    }
  }
  return marks;
}

export default {
  name: 'quote',
  summary: 'Pull quote card whose words reveal in order with highlighted words popping; mark:false for the creator\'s own line.',
  track: 5,
  requires: ['text'],
  defaults: { stagger: 0.07 },
  render(item, ctx) {
    const { props: p, start, end } = item;
    const { u, q, esc, sel, zones } = ctx;
    const y = p.y ?? zones.top;
    const words = String(p.text).split(/\s+/).filter(Boolean);
    const mark = markWords(words, p.highlight);
    const size = u(p.size ?? 74);
    const stg = Number(p.stagger);
    const js = [
      `tl.fromTo("${sel} .qt", {opacity:0, y:${u(40)}, rotation:1.5}, {opacity:1, y:0, rotation:0, duration:0.22, ease:"power3.out"}, ${q(start)});`,
      `tl.fromTo("${sel} .qt-w", {opacity:0, y:${u(18)}}, {opacity:1, y:0, duration:0.16, ease:"power2.out", stagger:${stg}}, ${q(start + 0.18)});`,
    ];
    if (p.mark !== false) js.push(`tl.fromTo("${sel} .qt-mark", {opacity:0, scale:0.3, rotation:-30}, {opacity:1, scale:1, rotation:-8, duration:0.3, ease:"back.out(2.4)"}, ${q(start + 0.08)});`);
    if (mark.some(Boolean)) js.push(`tl.fromTo("${sel} .qt-hl", {scale:1}, {scale:1.12, duration:0.1, ease:"power2.out", yoyo:true, repeat:1, stagger:0.04}, ${q(start + 0.18 + stg * words.length)});`);
    if (p.tag) js.push(`tl.fromTo("${sel} .qt-tag", {opacity:0, scale:0.6, rotation:-12}, {opacity:1, scale:1, rotation:4, duration:0.24, ease:"back.out(2.2)"}, ${q(start + 0.12)});`);
    js.push(`tl.exit("${sel} .qt-wrap", {opacity:0, y:${u(-30)}, duration:0.18, ease:"power2.in"}, ${q(end - 0.18)});`);
    const body = words.map((w, i) => `<span class="qt-w${mark[i] ? ' qt-hl' : ''}">${esc(w)}</span>`).join(' ');
    const markHtml = p.mark === false ? '' : `<div class="qt-mark"><svg viewBox="0 0 52 42" width="${u(68)}" height="${u(55)}" aria-hidden="true"><path d="M2 42V26C2 12 8 3.5 20 0l3.5 6C16.5 9 13.5 13.5 13.5 19H22v23H2zm28 0V26C30 12 36 3.5 48 0l3.5 6C44.5 9 41.5 13.5 41.5 19H50v23H30z" fill="currentColor"/></svg></div>`;
    const html = `<div class="qt-wrap" style="top:${y}px">
  <div class="qt-box">
    <div class="qt${p.mark === false ? ' qt-nomark' : ''}">
      ${markHtml}
      <div class="qt-txt" style="font-size:${size}px">${body}</div>
      ${p.attribution ? `<div class="qt-attr">${esc(p.attribution)}</div>` : ''}
    </div>
    ${p.tag ? `<div class="qt-tag-row"><div class="qt-tag sticker-sm">${esc(p.tag)}</div></div>` : ''}
  </div>
</div>`;
    return { html, js: js.join('\n') };
  },
};
