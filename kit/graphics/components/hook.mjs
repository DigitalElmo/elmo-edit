// Hook slam card: line1 (white) over line2 (highlight), optional tag sticker.
// props: line1 (required), line2, tag, y (default zones.top), size (design px; default auto-fit,
// max 122), instant (alias: static) = fully drawn on frame 0, no entry animation (the cover frame).
const PAD_X = 48;
const BORDER = 6;
const CAP_EM = 0.62; // display font caps are about 0.62 em wide

export default {
  name: 'hook',
  summary: 'Hook slam card (white line over a highlight line), centred; the frame-0 cover of a Full edit.',
  track: 2,
  requires: ['line1'],
  defaults: { instant: false },
  render(item, ctx) {
    const { props: p, start, end } = item;
    const { u, q, esc, sel, zones, brand } = ctx;
    const l1 = String(p.line1);
    const l2 = p.line2 == null ? '' : String(p.line2);
    const y = p.y ?? zones.top;
    const instant = Boolean(p.instant || p.static);
    // Auto-fit: the longest line always fits inside the brand's safe width.
    const inner = brand.layout.safeWidth - 2 * PAD_X - 2 * BORDER;
    const fit = Math.min(122, Math.floor(inner / (Math.max(l1.length, l2.length, 1) * CAP_EM)));
    const size = u(p.size ?? fit);
    const js = [];
    if (!instant) {
      js.push(`tl.fromTo("${sel} .hook", {opacity:0, scale:1.18, y:${u(-18)}}, {opacity:1, scale:1, y:0, duration:0.2, ease:"power3.out"}, ${q(start)});`);
      js.push(`tl.fromTo("${sel} .hook-l", {opacity:0, y:${u(22)}}, {opacity:1, y:0, duration:0.18, ease:"power3.out", stagger:0.06}, ${q(start + 0.06)});`);
      if (p.tag) js.push(`tl.fromTo("${sel} .hook-tag", {opacity:0, scale:0.6, rotation:-14}, {opacity:1, scale:1, rotation:-4, duration:0.26, ease:"back.out(2.4)"}, ${q(start + 0.2)});`);
    }
    js.push(`tl.exit("${sel} .hook-wrap", {opacity:0, y:${u(-24)}, duration:0.18, ease:"power2.in"}, ${q(end - 0.18)});`);
    // Hook copy is uppercase (hook.css); kc keeps words like "PS5s" in their own case.
    const line = (cls, text) => `<div class="hook-l ${cls}" style="font-size:${size}px">${ctx.kc ? ctx.kc(text) : esc(text)}</div>`;
    const tag = p.tag ? `<div class="hook-tag sticker-sm${instant ? ' is-static' : ''}">${esc(p.tag)}</div>` : '';
    const html = `<div class="hook-wrap" style="top:${y}px">
  <div class="hook">
    ${line('hook-l1', l1)}
    ${l2 ? line('hook-l2', l2) : ''}
    ${tag}
  </div>
</div>`;
    return { html, js: js.join('\n') };
  },
};
