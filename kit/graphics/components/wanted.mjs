// Wanted level: a row of stars that fill on cue, then flash until the item ends.
// props: stars (default 5, 1 to 10), fillAt (absolute seconds of the first star; default start + 0.3),
// stagger (seconds between stars, default 0.12), label (red sticker), y (canvas px; default design 260).
// The star size shrinks so a long row still fits the safe width. Font: brand.fonts.accent.
import { oddRepeat } from '../engine/html.mjs';
import { accentFont, finiteProp, strictNum } from '../engine/accent.mjs';

const GAP = 10;
const MAX_STAR = 132;

export default {
  name: 'wanted',
  summary: 'Row of stars that fill on cue then flash (game-style wanted level).',
  track: 6,
  pack: 'accent',
  requires: [],
  defaults: { stars: 5, stagger: 0.12 },
  validate(p) {
    const errs = [];
    const n = Number(p.stars);
    if (!(strictNum(p.stars) && Number.isInteger(n) && n >= 1 && n <= 10)) errs.push('"stars" must be a whole number from 1 to 10');
    errs.push(...finiteProp(p, 'fillAt', { what: 'a time in seconds' }), ...finiteProp(p, 'stagger', { min: 0, what: 'a number of seconds, 0 or more' }),
      ...finiteProp(p, 'y', { what: 'a canvas y in px' }));
    return errs;
  },
  render(item, ctx) {
    const { props: p, start, end } = item;
    const { u, q, esc, sel, brand } = ctx;
    const font = accentFont(item, 'wanted', brand);
    const y = p.y ?? u(260);
    const n = Number(p.stars);
    const fillAt = Number(p.fillAt ?? start + 0.3);
    const stg = Number(p.stagger);
    const size = Math.min(MAX_STAR, Math.floor((brand.layout.safeWidth - GAP * (n - 1)) / n));
    const js = [`tl.fromTo("${sel} .wt", {opacity:0, y:${u(-30)}}, {opacity:1, y:0, duration:0.2, ease:"power3.out"}, ${q(start)});`];
    for (let i = 0; i < n; i++) {
      js.push(`tl.fromTo("${sel} .wt-s-${i} .wt-fill", {opacity:0, scale:0.2}, {opacity:1, scale:1, duration:0.18, ease:"back.out(3)", immediateRender:false}, ${q(fillAt + i * stg)});`);
    }
    const flashAt = fillAt + n * stg + 0.1;
    const reps = Math.floor((end - flashAt - 0.2) / 0.16);
    if (reps >= 1) js.push(`tl.fromTo("${sel} .wt-stars", {opacity:1}, {opacity:0.35, duration:0.08, ease:"none", yoyo:true, repeat:${oddRepeat(reps)}, immediateRender:false}, ${q(flashAt)});`);
    if (p.label) js.push(`tl.fromTo("${sel} .wt-lab", {opacity:0, scale:0.6, rotation:-10}, {opacity:1, scale:1, rotation:-3, duration:0.24, ease:"back.out(2.4)"}, ${q(fillAt + n * stg)});`);
    js.push(`tl.exit("${sel} .wt", {opacity:0, duration:0.15, ease:"power2.in"}, ${q(end - 0.15)});`);
    const d = 'M50 4l13.5 29.5 32 3.5-24 21.5 7 31.5L50 74 21.5 90l7-31.5-24-21.5 32-3.5z';
    const star = (i) => `<svg class="wt-s wt-s-${i}" viewBox="0 0 100 96" width="${u(size)}" height="${u(Math.round(size * 0.962))}" aria-hidden="true"><path class="wt-bg" d="${d}" stroke-width="7" stroke-linejoin="round"/><path class="wt-fill" d="${d}" stroke-width="7" stroke-linejoin="round"/></svg>`;
    const html = `<div class="wt" style="top:${y}px${font.style}">
  <div class="wt-stars" style="gap:${u(GAP)}px">${Array.from({ length: n }, (_, i) => star(i)).join('')}</div>
  ${p.label ? `<div class="wt-lab-row"><div class="wt-lab sticker-sm">${esc(p.label)}</div></div>` : ''}
</div>`;
    return { html, js: js.join('\n'), warnings: font.warnings };
  },
};
