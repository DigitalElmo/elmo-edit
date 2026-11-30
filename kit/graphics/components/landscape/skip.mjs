// Long-form time-skip card: a small clock that spins once and the skip wording, centred.
// props: label (the wording, e.g. "20 minutes later"; the cards step passes the saved wording;
// default "Later"; up to 40 characters).
// Landscape timelines only; colours, fonts, shape and motion come from the brand's long-form look.
import { lfBase, area, card, motion, capText } from './look.mjs';

export default {
  name: 'lf-skip',
  ...lfBase('skip'),
  summary: 'Long-form time-skip card: a spinning clock and wording such as "20 minutes later".',
  track: 4,
  requires: [],
  defaults: { label: 'Later' },
  validate: (p) => capText(p.label, 40, 'That time-skip wording'),
  render(item, ctx) {
    const { props: p, start, end } = item;
    const { esc, sel, q } = ctx;
    const label = String(p.label ?? '').trim() ? p.label : 'Later';
    const inner = `<span class="lf-clock lf-in"><span class="lf-clock-h"></span><span class="lf-clock-m"></span></span><div class="lf-title lf-title-l lf-in">${esc(label)}</div>`;
    const html = area(ctx, 'centre', card(ctx, 'lf-skip', inner, { short: true }));
    const js = motion(ctx, `${sel} .lf-card`, start, end);
    js.push(`tl.fromTo("${sel} .lf-clock-m", {rotation:0}, {rotation:720, duration:${Math.min(1.2, Math.max(0.4, end - start - 0.6))}, ease:"power2.inOut"}, ${q(start + 0.2)});`);
    js.push(`tl.fromTo("${sel} .lf-clock-h", {rotation:0}, {rotation:60, duration:${Math.min(1.2, Math.max(0.4, end - start - 0.6))}, ease:"power2.inOut"}, ${q(start + 0.2)});`);
    return { html, js: js.join('\n') };
  },
};
