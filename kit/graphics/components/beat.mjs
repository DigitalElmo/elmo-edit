// Numbered beat card with an optional 16:9 b-roll window above it.
// props: n (number on the disc, default 1), total (when set and no tag, the tag reads "01 / 03"),
// tag, name, line (one of name / line is required), y (default zones.lower), brollPlaceholder
// (true = draw a placeholder window when there is no b-roll yet).
// item-level: broll (clip or image), brollStart (s into the clip), credit.
const GAP = 30;
const pad2 = (n) => String(n).padStart(2, '0');

export default {
  name: 'beat',
  summary: 'Numbered beat card (1, 2, 3 ...) with an optional 16:9 b-roll window above it; one per point in a Full edit.',
  track: 3,
  requires: [],
  broll: 'window',
  defaults: { n: 1 },
  validate(p) {
    return (p.name == null || p.name === '') && (p.line == null || p.line === '') ? ['needs "name" or "line"'] : [];
  },
  // Split screen: height of the b-roll window + gap + card (estimated from the text, beat.css), and the
  // offset of y (the card top) below the window top.
  splitLayout(p, { u, SAFE_W, item }) {
    const hasWin = Boolean(item?.broll || p.brollPlaceholder);
    const winH = hasWin ? Math.round(SAFE_W * 9 / 16) + u(GAP) : 0;
    const lines = (s, perLine) => (s ? Math.max(1, Math.ceil(String(s).length / perLine)) : 0);
    const tag = p.tag ?? (p.total != null ? '01 / 01' : '');
    const parts = [tag ? 24 : 0, lines(p.name, 15) * 72, lines(p.line, 36) * 43].filter(Boolean);
    const content = parts.reduce((a, b) => a + b, 0) + 10 * Math.max(0, parts.length - 1);
    const card = Math.max(214, content + 54 + 12) + 14;
    return { height: winH + u(card), offset: winH };
  },
  render(item, ctx) {
    const { props: p, start, end } = item;
    const { u, q, esc, sel, zones, SAFE_L, SAFE_W } = ctx;
    const y = p.y ?? zones.lower;
    const hasWin = Boolean(item.broll || p.brollPlaceholder);
    const winH = Math.round(SAFE_W * 9 / 16);
    const gap = u(GAP);
    const warnings = [];
    if (hasWin && y - gap - winH < 0) warnings.push(`item ${item.idx} (beat): the b-roll window starts at y ${y - gap - winH}, above the top of the canvas; raise "y"`);
    const js = [];
    if (hasWin) {
      js.push(`tl.fromTo("${sel} .bt-win", {opacity:0, y:${u(-30)}, scale:0.97}, {opacity:1, y:0, scale:1, duration:0.22, ease:"power3.out"}, ${q(start)});`);
      js.push(`tl.exit("${sel} .bt-win", {opacity:0, y:${u(-20)}, duration:0.18, ease:"power2.in"}, ${q(end - 0.18)});`);
    }
    js.push(`tl.fromTo("${sel} .bt", {opacity:0, x:${u(-70)}}, {opacity:1, x:0, duration:0.22, ease:"power3.out"}, ${q(start + (hasWin ? 0.05 : 0))});`);
    js.push(`tl.fromTo("${sel} .bt-num", {scale:0.4, rotation:-30}, {scale:1, rotation:0, duration:0.24, ease:"power3.out"}, ${q(start + 0.1)});`);
    js.push(`tl.fromTo("${sel} .bt-txt > *", {opacity:0, y:${u(14)}}, {opacity:1, y:0, duration:0.18, ease:"power2.out", stagger:0.05}, ${q(start + 0.12)});`);
    js.push(`tl.exit("${sel} .bt", {opacity:0, x:${u(60)}, duration:0.18, ease:"power2.in"}, ${q(end - 0.18)});`);
    const tag = p.tag ?? (p.total != null ? `${pad2(p.n)} / ${pad2(p.total)}` : '');
    const win = hasWin
      ? `<div class="bt-win" style="top:${y - gap - winH}px;left:${SAFE_L}px;width:${SAFE_W}px;height:${winH}px">${ctx.media()}${ctx.credit()}</div>`
      : '';
    const html = `${win}
<div class="bt-wrap" style="top:${y}px">
  <div class="bt">
    <div class="bt-num"><span>${esc(p.n)}</span></div>
    <div class="bt-txt">
      ${tag ? `<div class="bt-tag">${esc(tag)}</div>` : ''}
      ${p.name ? `<div class="bt-name">${esc(p.name)}</div>` : ''}
      ${p.line ? `<div class="bt-line">${esc(p.line)}</div>` : ''}
    </div>
  </div>
</div>`;
    return { html, js: js.join('\n'), warnings };
  },
};
