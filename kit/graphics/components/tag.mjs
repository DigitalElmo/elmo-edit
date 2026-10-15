// Small mono source chip, e.g. "CLIP: @someone". props: text (required), rotate (deg),
// x, y: canvas px used as written; when omitted the default is u(40), i.e. 40 design px
// from the top-left scaled with the canvas (only defaults are K-scaled).
export default {
  name: 'tag',
  summary: 'Small mono chip, e.g. a clip credit or source, placed by x and y.',
  track: 5,
  requires: ['text'],
  defaults: { rotate: -2 },
  render(item, ctx) {
    const { props: p, start, end } = item;
    const { u, q, esc, sel } = ctx;
    const x = p.x ?? u(40);
    const y = p.y ?? u(40);
    const js = [
      `tl.fromTo("${sel} .sticker-sm", {opacity:0, x:${u(-14)}}, {opacity:1, x:0, duration:0.16, ease:"power2.out"}, ${q(start)});`,
      `tl.exit("${sel} .sticker-sm", {opacity:0, duration:0.12, ease:"power1.in"}, ${q(end - 0.12)});`,
    ];
    const html = `<div class="src-tag" style="left:${x}px;top:${y}px;transform:rotate(${Number(p.rotate)}deg)"><div class="sticker-sm">${esc(p.text)}</div></div>`;
    return { html, js: js.join('\n') };
  },
};
