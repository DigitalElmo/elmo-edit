// Long-form price / source pill. Same side as the look's name corner, in the other vertical corner,
// so it never covers a name card; props.corner (bl br tl tr) overrides.
// props: value (the price as written, e.g. "$2,999"), source (where it is from), label (small
// heading above, default none), corner.
// Landscape timelines only; colours, fonts, shape and motion come from the brand's long-form look.
import { lfBase, area, card, motion, nameCorner, flipCorner, fromFor, enumProp, CORNERS } from './look.mjs';

export default {
  name: 'lf-price',
  ...lfBase('price'),
  summary: 'Long-form price pill: the price and where it comes from.',
  track: 7,
  requires: ['value'],
  defaults: {},
  validate: (p) => enumProp(p, 'corner', CORNERS),
  render(item, ctx) {
    const { props: p, start, end } = item;
    const { esc, sel } = ctx;
    const at = p.corner ?? flipCorner(nameCorner(ctx, {}));
    const inner = `${p.label ? `<div class="lf-kicker lf-in">${esc(p.label)}</div>` : ''}<div class="lf-title lf-price-v lf-in">${esc(p.value)}</div>${p.source ? `<div class="lf-src lf-in">${esc(p.source)}</div>` : ''}`;
    const html = area(ctx, at, card(ctx, 'lf-price', inner, { short: !p.label && !p.source }));
    return { html, js: motion(ctx, `${sel} .lf-card`, start, end, { from: fromFor(at) }).join('\n') };
  },
};
