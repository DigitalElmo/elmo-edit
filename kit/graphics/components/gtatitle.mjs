// Sunset title: accent-font caps, gradient fill over a thick outline, slam-in with a short shake.
// Palette comes from the accent pack (styles/packs/accent.css); font from brand.fonts.accent.
// props: lines (required, list of non-empty strings), size (design px; default auto-fit, max 170),
// y (canvas px; default design 200), kicker (sticker under the title), instant = fully drawn on frame 0.
import { accentFont, finiteProp } from '../engine/accent.mjs';

const CAP_EM = 0.5; // accent font caps are about 0.5 em wide
const FIT_W = 860;

export default {
  name: 'gtatitle',
  summary: 'Game-style sunset title in the accent font that slams in with a shake.',
  track: 6,
  pack: 'accent',
  requires: ['lines'],
  defaults: { instant: false },
  validate(p) {
    const errs = [];
    if (!Array.isArray(p.lines) || p.lines.length === 0) errs.push('"lines" must be a non-empty list of text lines');
    else p.lines.forEach((l, i) => { if (typeof l !== 'string' || l.trim() === '') errs.push(`lines[${i}] must be non-empty text`); });
    errs.push(...finiteProp(p, 'size', { min: 1, what: 'a size in design px above 0' }), ...finiteProp(p, 'y', { what: 'a canvas y in px' }));
    return errs;
  },
  render(item, ctx) {
    const { props: p, start, end } = item;
    const { u, q, esc, sel } = ctx;
    const font = accentFont(item, 'gtatitle', ctx.brand);
    const y = p.y ?? u(200);
    const lines = p.lines.map(String);
    const longest = Math.max(...lines.map((l) => l.length), 1);
    const size = u(p.size ?? Math.min(170, Math.floor(FIT_W / (longest * CAP_EM))));
    const js = [];
    if (!p.instant) {
      js.push(`tl.fromTo("${sel} .gt-l", {opacity:0, scale:1.8, y:${u(-30)}}, {opacity:1, scale:1, y:0, duration:0.2, ease:"power4.in", stagger:0.12}, ${q(start)});`);
      const land = start + 0.2 + 0.12 * (lines.length - 1);
      // One-frame shake steps, back to back on frame boundaries so the x tweens never overlap.
      const fps = ctx.T?.fps ?? 30;
      const f = Number((1 / fps).toFixed(4));
      [-12, 9, -5, 0].forEach((dx, i) =>
        js.push(`tl.to("${sel} .gt", {x:${u(dx)}, duration:${f}, ease:"none"}, ${q(land + i / fps)});`));
      if (p.kicker) js.push(`tl.fromTo("${sel} .gt-kick", {opacity:0, scale:0.5, rotation:-14}, {opacity:1, scale:1, rotation:-4, duration:0.26, ease:"back.out(2.4)"}, ${q(land + 0.1)});`);
    }
    js.push(`tl.exit("${sel} .gt", {opacity:0, scale:0.9, duration:0.16, ease:"power2.in"}, ${q(end - 0.16)});`);
    const ln = lines.map((l) => `<div class="gt-l" style="font-size:${size}px"><span class="gt-s">${esc(l)}</span><span class="gt-f">${esc(l)}</span></div>`).join('');
    const html = `<div class="gt" style="top:${y}px${font.style}">
  ${ln}
  ${p.kicker ? `<div class="gt-kick-row"><div class="gt-kick sticker-sm">${esc(p.kicker)}</div></div>` : ''}
</div>`;
    return { html, js: js.join('\n'), warnings: font.warnings };
  },
};
