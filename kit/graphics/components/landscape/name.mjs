// Long-form name / host lower third. Sits in the look's name corner (positions.name) inside the
// title-safe box; props.corner (bl br tl tr) overrides it for one card.
// props: text (the name), sub (a line under it, e.g. what they do), corner.
// Landscape timelines only; colours, fonts, shape and motion come from the brand's long-form look.
import { lfBase, area, card, motion, nameCorner, fromFor, enumProp, CORNERS } from './look.mjs';

export default {
  name: 'lf-name',
  ...lfBase('name'),
  summary: "Long-form name lower third: a name and an optional line under it, in the look's name corner.",
  track: 5,
  requires: ['text'],
  defaults: {},
  validate: (p) => enumProp(p, 'corner', CORNERS),
  render(item, ctx) {
    const { props: p, start, end } = item;
    const { esc, sel } = ctx;
    const at = nameCorner(ctx, p);
    const inner = `<span class="lf-rule lf-in"></span><div class="lf-stack"><div class="lf-title lf-in">${esc(p.text)}</div>${p.sub ? `<div class="lf-sub lf-in">${esc(p.sub)}</div>` : ''}</div>`;
    const html = area(ctx, at, card(ctx, 'lf-name', inner, { short: !p.sub }));
    return { html, js: motion(ctx, `${sel} .lf-card`, start, end, { from: fromFor(at) }).join('\n') };
  },
};
