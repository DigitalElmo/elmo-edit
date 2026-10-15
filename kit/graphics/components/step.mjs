// Step pill for screen-recording sections: ink pill, highlight number disc, label.
// props: n (required), text (required), y (default zones.top), size (design px, default 40).
export default {
  name: 'step',
  summary: 'Small step pill (number disc and label) that labels a section; the Light edit section card.',
  track: 3,
  requires: ['n', 'text'],
  defaults: { size: 40 },
  render(item, ctx) {
    const { props: p, start, end } = item;
    const { u, q, esc, sel, zones } = ctx;
    const js = [
      `tl.fromTo("${sel} .stp", {opacity:0, y:${u(-30)}}, {opacity:1, y:0, duration:0.24, ease:"power3.out"}, ${q(start)});`,
      `tl.fromTo("${sel} .stp-n", {scale:0.3, rotation:-40}, {scale:1, rotation:0, duration:0.28, ease:"back.out(2.2)"}, ${q(start + 0.08)});`,
      `tl.exit("${sel} .stp", {opacity:0, y:${u(-20)}, duration:0.16, ease:"power2.in"}, ${q(end - 0.16)});`,
    ];
    const html = `<div class="stp-row" style="top:${p.y ?? zones.top}px"><div class="stp" style="font-size:${u(p.size)}px"><span class="stp-n">${esc(p.n)}</span><span class="stp-t">${esc(p.text)}</span></div></div>`;
    return { html, js: js.join('\n') };
  },
};
