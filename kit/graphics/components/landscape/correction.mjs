// Long-form correction pill: puts a mistake right on screen. Same side as the look's name corner,
// in the other vertical corner, so it never covers a name card; props.corner (bl br tl tr) overrides.
// props: text (the right fact), note (small line under it), label (small heading, default "Correction"), corner.
// Landscape timelines only; colours, fonts, shape and motion come from the brand's long-form look.
import { lfBase, area, card, motion, nameCorner, flipCorner, fromFor, enumProp, CORNERS } from './look.mjs';

export default {
  name: 'lf-correction',
  ...lfBase('correction'),
  summary: 'Long-form correction pill: a small heading, the corrected fact and an optional note.',
  track: 7,
  requires: ['text'],
  defaults: { label: 'Correction' },
  validate: (p) => enumProp(p, 'corner', CORNERS),
  render(item, ctx) {
    const { props: p, start, end } = item;
    const { esc, sel } = ctx;
    const at = p.corner ?? flipCorner(nameCorner(ctx, {}));
    const inner = `${p.label ? `<div class="lf-kicker lf-in">${esc(p.label)}</div>` : ''}<div class="lf-title lf-title-s lf-in">${esc(p.text)}</div>${p.note ? `<div class="lf-sub lf-in">${esc(p.note)}</div>` : ''}`;
    const html = area(ctx, at, card(ctx, 'lf-correction', inner));
    return { html, js: motion(ctx, `${sel} .lf-card`, start, end, { from: fromFor(at) }).join('\n') };
  },
};
