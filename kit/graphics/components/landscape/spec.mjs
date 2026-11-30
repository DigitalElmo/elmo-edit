// Long-form spec rows: an optional title and up to six label / value rows, on the side away from the
// look's name corner (props.side "left" or "right" overrides), vertically centred.
// props: rows (1 to 6 of { k (label, up to 24 characters), v (value, up to 28) }), title (up to 40), side.
// Landscape timelines only; colours, fonts, shape and motion come from the brand's long-form look.
import { lfBase, area, card, motion, otherSide, fromFor, enumProp, listProp, isText, capText, SIDES } from './look.mjs';

export default {
  name: 'lf-spec',
  ...lfBase('spec'),
  summary: 'Long-form spec sheet: up to six label and value rows with an optional title.',
  track: 4,
  requires: ['rows'],
  defaults: {},
  validate(p) {
    const errs = [...enumProp(p, 'side', SIDES), ...listProp(p.rows, 'rows', 1, 6, 'rows')];
    if (Array.isArray(p.rows)) p.rows.forEach((r, i) => {
      if (!isText(r?.k) || !isText(r?.v)) errs.push(`rows[${i}] needs "k" (the label) and "v" (the value)`);
      else errs.push(...capText(r.k, 24, `That spec label (row ${i + 1})`), ...capText(r.v, 28, `That spec value (row ${i + 1})`));
    });
    return [...errs, ...capText(p.title, 40, 'That spec title')];
  },
  render(item, ctx) {
    const { props: p, start, end } = item;
    const { esc, sel } = ctx;
    const at = otherSide(ctx, p);
    const rows = p.rows.map((r) => `<div class="lf-row lf-in"><span class="lf-k">${esc(r.k)}</span><span class="lf-v">${esc(r.v)}</span></div>`).join('');
    const inner = `${p.title ? `<div class="lf-title lf-title-s lf-in">${esc(p.title)}</div>` : ''}<div class="lf-rows">${rows}</div>`;
    const html = area(ctx, at, card(ctx, 'lf-spec', inner));
    return { html, js: motion(ctx, `${sel} .lf-card`, start, end, { from: fromFor(at) }).join('\n') };
  },
};
