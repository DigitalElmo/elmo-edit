// Long-form side-by-side compare: two columns, each with a title and up to six rows, centred. The
// right-hand title takes the look's accent colour.
// props: left, right (each { title (up to 28 characters), rows: 1 to 6 short texts (up to 40 each) }).
// Landscape timelines only; colours, fonts, shape and motion come from the brand's long-form look.
import { lfBase, area, card, motion, listProp, isText, capText } from './look.mjs';

function sideErrors(s, key) {
  if (s == null) return [];
  if (typeof s !== 'object' || Array.isArray(s)) return [`"${key}" must be { "title": ..., "rows": [...] }`];
  const errs = isText(s.title) ? capText(s.title, 28, `That ${key} column title`) : [`"${key}" needs a "title"`];
  const rows = listProp(s.rows, `${key}.rows`, 1, 6, 'rows');
  if (rows.length) return [...errs, ...rows];
  s.rows.forEach((r, i) => {
    if (!isText(r)) errs.push(`"${key}.rows[${i}]" must be a short text, got ${JSON.stringify(r)}`);
    else errs.push(...capText(r, 40, `That ${key} column row ${i + 1}`));
  });
  return errs;
}

export default {
  name: 'lf-compare',
  ...lfBase('compare'),
  summary: 'Long-form compare: two titled columns of up to six rows, side by side.',
  track: 4,
  requires: ['left', 'right'],
  defaults: {},
  validate: (p) => [...sideErrors(p.left, 'left'), ...sideErrors(p.right, 'right')],
  render(item, ctx) {
    const { props: p, start, end } = item;
    const { esc, sel } = ctx;
    const col = (s, cls) => `<div class="lf-col ${cls}"><div class="lf-col-t lf-in">${esc(s.title)}</div>${s.rows.map((r) => `<div class="lf-cell lf-in">${esc(r)}</div>`).join('')}</div>`;
    const inner = `<div class="lf-cols">${col(p.left, 'lf-col-a')}<span class="lf-divider"></span>${col(p.right, 'lf-col-b')}</div>`;
    const html = area(ctx, 'centre', card(ctx, 'lf-compare', inner));
    return { html, js: motion(ctx, `${sel} .lf-card`, start, end).join('\n') };
  },
};
