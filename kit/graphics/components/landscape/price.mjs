// Long-form price / source pill. Sits in the corner diagonal from the look's name corner (lf-correction
// takes the same side as the name), so it never covers a name or correction card; props.corner
// (bl br tl tr) overrides.
// props: value (the price as written, e.g. "$2,999", up to 16 characters), source (where it is from,
// up to 40), label (small heading above, default none, up to 20), corner.
// Landscape timelines only; colours, fonts, shape and motion come from the brand's long-form look.
import { lfBase, area, card, motion, nameCorner, diagonalCorner, fromFor, enumProp, capText, CORNERS } from './look.mjs';

export default {
  name: 'lf-price',
  ...lfBase('price'),
  summary: 'Long-form price pill: the price and where it comes from.',
  track: 7,
  requires: ['value'],
  defaults: {},
  validate: (p) => [...enumProp(p, 'corner', CORNERS), ...capText(p.value, 16, 'That price'), ...capText(p.source, 40, 'That source'), ...capText(p.label, 20, 'That heading')],
  render(item, ctx) {
    const { props: p, start, end } = item;
    const { esc, sel } = ctx;
    const at = p.corner ?? diagonalCorner(nameCorner(ctx, {}));
    const inner = `${p.label ? `<div class="lf-kicker lf-in">${esc(p.label)}</div>` : ''}<div class="lf-title lf-price-v lf-in">${esc(p.value)}</div>${p.source ? `<div class="lf-src lf-in">${esc(p.source)}</div>` : ''}`;
    const html = area(ctx, at, card(ctx, 'lf-price', inner, { short: !p.label && !p.source }));
    return { html, js: motion(ctx, `${sel} .lf-card`, start, end, { from: fromFor(at) }).join('\n') };
  },
};
