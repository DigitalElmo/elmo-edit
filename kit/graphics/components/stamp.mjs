// Stamp: a bigger hook card with a dashed highlight border, slammed down with a flash and shake.
// props: line1 (required), line2, tag, y (default zones.top), size (design px; default auto-fit,
// max 112), rotate (deg, default -3).
const FIT_W = 790; // card inner width on the 1080 grid: 884 - borders - paddings
const CAP_EM = 0.62;

export default {
  name: 'stamp',
  summary: 'Bigger hook card with a dashed border, slammed down with a flash and shake.',
  track: 2,
  requires: ['line1'],
  defaults: { rotate: -3 },
  render(item, ctx) {
    const { props: p, start, end } = item;
    const { u, q, esc, sel, zones } = ctx;
    const l1 = String(p.line1);
    const l2 = p.line2 == null ? '' : String(p.line2);
    const y = p.y ?? zones.top;
    const fit = Math.floor(FIT_W / (Math.max(l1.length, l2.length, 1) * CAP_EM));
    const size = u(p.size ?? Math.min(112, fit));
    const rot = Number(p.rotate);
    const js = [
      `tl.fromTo("${sel} .stamp", {opacity:0, scale:2.3, rotation:${rot - 7}}, {opacity:1, scale:1, rotation:${rot}, duration:0.17, ease:"power4.in"}, ${q(start)});`,
      `tl.fromTo("${sel} .stamp-flash", {opacity:0.85}, {opacity:0, duration:0.22, ease:"power2.out"}, ${q(start + 0.17)});`,
    ];
    [[-14, 0.04], [11, 0.04], [-7, 0.04], [4, 0.04], [0, 0.05]].forEach(([dx, d], i) =>
      js.push(`tl.to("${sel} .stamp-shake", {x:${u(dx)}, y:${u(dx / 2)}, duration:${d}, ease:"none"}, ${q(start + 0.17 + i * 0.04)});`));
    if (p.tag) js.push(`tl.fromTo("${sel} .stamp-tag", {opacity:0, scale:0.5, rotation:-16}, {opacity:1, scale:1, rotation:5, duration:0.26, ease:"back.out(2.6)"}, ${q(start + 0.32)});`);
    js.push(`tl.exit("${sel} .stamp-wrap", {opacity:0, scale:0.92, duration:0.16, ease:"power2.in"}, ${q(end - 0.16)});`);
    const html = `<div class="stamp-wrap" style="top:${y}px">
  <div class="stamp-shake">
    <div class="stamp" style="font-size:${size}px">
      <div class="stamp-inner">
        <div class="stamp-l stamp-l1">${esc(l1)}</div>
        ${l2 ? `<div class="stamp-l stamp-l2">${esc(l2)}</div>` : ''}
      </div>
      <div class="stamp-flash"></div>
    </div>
  </div>
  ${p.tag ? `<div class="stamp-tag-row"><div class="stamp-tag sticker-sm">${esc(p.tag)}</div></div>` : ''}
</div>`;
    return { html, js: js.join('\n') };
  },
};
