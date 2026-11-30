// Long-form end screen: fills the whole frame with the look's background (solid from its first frame,
// so YouTube's end-screen elements sit on an opaque picture), with two 16:9 boxes, each a third of the
// frame wide, and a subscribe circle laid out inside the title-safe box. The boxes are outlines for
// YouTube's video elements to sit on. It stays to its last frame.
// props: title (optional line above the boxes, e.g. "Watch next").
// Landscape timelines only; colours, fonts, shape and motion come from the brand's long-form look.
import { lfBase, area, motion } from './look.mjs';

export default {
  name: 'lf-endscreen',
  ...lfBase('endscreen'),
  summary: 'Long-form end screen: opaque look background, two 16:9 element boxes and a subscribe circle.',
  track: 3,
  requires: [],
  defaults: {},
  render(item, ctx) {
    const { props: p, start, end } = item;
    const { esc, sel, q, u, W, look } = ctx;
    const bw = Math.round(W / 3);
    const bh = Math.round((bw * 9) / 16);
    const d = u(220);
    const box = `<div class="lf-end-box" style="width:${bw}px;height:${bh}px"></div>`;
    const inner = `<div class="lf-end lf-end-s-${look.panel.shape}">${p.title ? `<div class="lf-end-title lf-in">${esc(p.title)}</div>` : ''}<div class="lf-end-row">${box}${box}<div class="lf-end-sub" style="width:${d}px;height:${d}px"></div></div></div>`;
    const html = `<div class="lf-end-bg"></div>\n${area(ctx, 'centre', inner, { blur: false })}`;
    const js = motion(ctx, `${sel} .lf-end-row`, start, end, { parts: false, exit: false });
    if (p.title) js.push(`tl.fromTo("${sel} .lf-end-title", {opacity:0, y:${u(20)}}, {opacity:1, y:0, duration:0.35, ease:"power2.out"}, ${q(start + 0.1)});`);
    js.push(`tl.fromTo("${sel} .lf-end-box, ${sel} .lf-end-sub", {opacity:0}, {opacity:1, duration:0.3, ease:"power1.out", stagger:0.1}, ${q(start + 0.15)});`);
    return { html, js: js.join('\n') };
  },
};
