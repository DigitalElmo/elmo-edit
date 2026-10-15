import { colorToken, colorVar, COLOR_TOKENS } from '../engine/colors.mjs';

// Tilted word sticker. props: text (required), x (canvas px; omit to centre), y (canvas px;
// default 60% of the canvas height), rotate (deg), size (design px), color (brand colour name).
export default {
  name: 'sticker',
  summary: 'Tilted word sticker for a punchline; one on screen at a time.',
  track: 6,
  requires: ['text'],
  defaults: { rotate: -8, size: 88, color: 'highlight' },
  validate(p) {
    return colorToken(p.color) ? [] : [`color "${p.color}" is not a brand colour (use one of ${COLOR_TOKENS.join(', ')})`];
  },
  render(item, ctx) {
    const { props: p, start, end } = item;
    const { u, q, esc, sel, H } = ctx;
    const rot = Number(p.rotate);
    const y = p.y ?? Math.round(H * 0.6);
    const pos = p.x == null ? `top:${y}px` : `left:${p.x}px;top:${y}px`;
    const js = [
      `tl.fromTo("${sel} .stk", {opacity:0, scale:0.2, rotation:${rot - 16}}, {opacity:1, scale:1, rotation:${rot}, duration:0.32, ease:"back.out(2.6)"}, ${q(start)});`,
      `tl.exit("${sel} .stk", {opacity:0, scale:0.8, duration:0.15, ease:"power2.in"}, ${q(end - 0.15)});`,
    ];
    const html = `<div class="stk-pos${p.x == null ? ' ctr' : ''}" style="${pos}"><div class="stk" style="background:${colorVar(p.color)};font-size:${u(p.size)}px">${esc(p.text)}</div></div>`;
    return { html, js: js.join('\n') };
  },
};
