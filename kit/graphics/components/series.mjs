// Series badge: ink pill with the series name, an optional tilted sticker (e.g. an episode number)
// slapped on its end, and an optional kicker chip above.
// props: title (required), ep (sticker text), kicker (chip text), size (design px; default auto-fit,
// max 44), rotate (deg, default -8), y (default zones.top).
const CAP_EM = 0.62;
const FIT_W = 560; // pill text room beside the ep sticker, 1080 grid

export default {
  name: 'series',
  summary: 'Series badge pill with an optional tilted episode sticker.',
  track: 6,
  requires: ['title'],
  defaults: { rotate: -8 },
  render(item, ctx) {
    const { props: p, start, end } = item;
    const { u, q, esc, sel, zones } = ctx;
    const title = String(p.title);
    const y = p.y ?? zones.top;
    const rot = Number(p.rotate);
    const size = u(p.size ?? Math.min(44, Math.floor(FIT_W / (Math.max(title.length, 1) * CAP_EM))));
    const js = [];
    if (p.kicker) js.push(`tl.fromTo("${sel} .sr-kick", {opacity:0, y:${u(14)}}, {opacity:1, y:0, duration:0.18, ease:"power2.out"}, ${q(start)});`);
    js.push(`tl.fromTo("${sel} .sr-pill", {clipPath:"inset(0% 100% 0% 0% round 999px)"}, {clipPath:"inset(0% 0% 0% 0% round 999px)", duration:0.32, ease:"power3.out"}, ${q(start + 0.05)});`);
    js.push(`tl.fromTo("${sel} .sr-name", {opacity:0, x:${u(-24)}}, {opacity:1, x:0, duration:0.22, ease:"power3.out"}, ${q(start + 0.15)});`);
    if (p.ep) {
      js.push(`tl.fromTo("${sel} .sr-ep", {opacity:0, scale:2.2, rotation:${rot - 20}}, {opacity:1, scale:1, rotation:${rot}, duration:0.2, ease:"power4.in"}, ${q(start + 0.4)});`);
      js.push(`tl.fromTo("${sel} .sr-badge", {x:0}, {x:${u(6)}, duration:0.04, ease:"none", yoyo:true, repeat:3}, ${q(start + 0.6)});`);
    }
    js.push(`tl.exit("${sel} .sr", {opacity:0, y:${u(-20)}, duration:0.18, ease:"power2.in"}, ${q(end - 0.18)});`);
    const html = `<div class="sr-wrap" style="top:${y}px">
  <div class="sr">
    ${p.kicker ? `<div class="sr-kick">${esc(p.kicker)}</div>` : ''}
    <div class="sr-badge${p.ep ? ' has-ep' : ''}">
      <div class="sr-pill"><span class="sr-name" style="font-size:${size}px">${esc(title)}</span></div>
      ${p.ep ? `<div class="sr-ep">${esc(p.ep)}</div>` : ''}
    </div>
  </div>
</div>`;
    return { html, js: js.join('\n') };
  },
};
