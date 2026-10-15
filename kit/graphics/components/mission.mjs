// Mission screen: a dark band across the whole canvas, a big accent-font title (gold = passed,
// red = failed) and an optional white sub-line. The band is centred on the canvas and spans its full
// width, computed from the canvas width, so it is symmetric at any size.
// props: title (required), sub, color ('gold' | 'red', default gold), size (design px; default
// auto-fit, max 150), y (canvas px; default design 300). Font: brand.fonts.accent.
import { accentFont, finiteProp } from '../engine/accent.mjs';

const CAP_EM = 0.5;
const FIT_W = 1000;

export default {
  name: 'mission',
  summary: 'Full-width mission banner with a big accent-font title (gold = passed, red = failed).',
  track: 7,
  pack: 'accent',
  requires: ['title'],
  defaults: { color: 'gold' },
  validate(p) {
    const errs = [];
    if (!['gold', 'red'].includes(p.color)) errs.push('"color" must be "gold" or "red"');
    errs.push(...finiteProp(p, 'size', { min: 1, what: 'a size in design px above 0' }), ...finiteProp(p, 'y', { what: 'a canvas y in px' }));
    return errs;
  },
  render(item, ctx) {
    const { props: p, start, end } = item;
    const { u, q, esc, sel, W } = ctx;
    const font = accentFont(item, 'mission', ctx.brand);
    const y = p.y ?? u(300);
    const title = String(p.title);
    const size = u(p.size ?? Math.min(150, Math.floor(FIT_W / (title.length * CAP_EM))));
    const js = [
      `tl.fromTo("${sel} .ms-band", {opacity:0, scaleY:0.2}, {opacity:1, scaleY:1, duration:0.22, ease:"power3.out"}, ${q(start)});`,
      `tl.fromTo("${sel} .ms-title", {opacity:0, scale:1.35}, {opacity:1, scale:1, duration:0.42, ease:"power3.out"}, ${q(start + 0.08)});`,
    ];
    if (p.sub) js.push(`tl.fromTo("${sel} .ms-sub", {opacity:0, y:${u(16)}}, {opacity:1, y:0, duration:0.22, ease:"power2.out"}, ${q(start + 0.5)});`);
    js.push(`tl.exit("${sel} .ms", {opacity:0, duration:0.2, ease:"power2.in"}, ${q(end - 0.2)});`);
    const html = `<div class="ms" style="top:${y}px;left:0px;width:${W}px${font.style}">
  <div class="ms-band"></div>
  <div class="ms-title ms-${p.color}" style="font-size:${size}px">${esc(title)}</div>
  ${p.sub ? `<div class="ms-sub">${esc(p.sub)}</div>` : ''}
</div>`;
    return { html, js: js.join('\n'), warnings: font.warnings };
  },
};
