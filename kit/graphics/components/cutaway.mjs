// Full-screen cutaway: the item's b-roll (clip or image) fills the canvas, cropped to fit,
// with an optional credit chip. No props; the item itself carries broll, brollStart and credit.
export default {
  name: 'cutaway',
  summary: 'Full-screen b-roll (clip or image) with an optional credit chip; hide captions over it.',
  track: 8,
  requires: [],
  broll: 'full',
  brollRequired: true,
  defaults: {},
  render(item, ctx) {
    const { start, end } = item;
    const { u, q, sel } = ctx;
    const js = [
      `tl.fromTo("${sel} .ct", {opacity:0, scale:1.06}, {opacity:1, scale:1, duration:0.15, ease:"power2.out"}, ${q(start)});`,
    ];
    if (item.credit) js.push(`tl.fromTo("${sel} .credit", {opacity:0, x:${u(-16)}}, {opacity:1, x:0, duration:0.18, ease:"power2.out"}, ${q(start + 0.15)});`);
    js.push(`tl.exit("${sel} .ct", {opacity:0, duration:0.12, ease:"power1.in"}, ${q(end - 0.12)});`);
    return { html: `<div class="ct">${ctx.media()}${ctx.credit()}</div>`, js: js.join('\n') };
  },
};
