// Long-form chapter card: "Chapter 02 / 05", the chapter title and a row of progress steps (when there
// are 12 chapters or fewer). Left or centred by the look (positions.chapter).
// props: index, total (whole numbers, index <= total, up to 99), title (up to 60 characters), label
// (default "Chapter", up to 20).
// Landscape timelines only; colours, fonts, shape and motion come from the brand's long-form look.
import { lfBase, area, card, motion, fromFor, wholeNumber, capText } from './look.mjs';

const pad2 = (n) => String(n).padStart(2, '0');

export default {
  name: 'lf-chapter',
  ...lfBase('chapter'),
  summary: 'Long-form chapter card: chapter number of total, the title and progress steps.',
  track: 4,
  requires: ['index', 'total', 'title'],
  defaults: { label: 'Chapter' },
  validate(p) {
    const caps = [...capText(p.title, 60, 'That chapter title'), ...capText(p.label, 20, 'That chapter heading')];
    if (p.index == null || p.total == null) return caps;
    const errs = [...wholeNumber(p, 'index'), ...wholeNumber(p, 'total')];
    if (!errs.length && p.index > p.total) errs.push(`"index" (${p.index}) can't be more than "total" (${p.total})`);
    if (!errs.length && p.total > 99) errs.push(`"total" (${p.total}) is more chapters than the card can show: keep it to 99 or fewer`);
    return [...errs, ...caps];
  },
  render(item, ctx) {
    const { props: p, start, end } = item;
    const { esc, sel, look } = ctx;
    const at = look.positions.chapter === 'centre' ? 'centre' : 'left';
    const steps = p.total <= 12
      ? `<div class="lf-steps lf-in">${Array.from({ length: p.total }, (_, i) => `<span class="lf-step${i < p.index ? ' lf-step-on' : ''}"></span>`).join('')}</div>`
      : '';
    const inner = `<div class="lf-kicker lf-in">${esc(p.label)} ${pad2(p.index)} / ${pad2(p.total)}</div><div class="lf-title lf-title-xl lf-in">${esc(p.title)}</div>${steps}`;
    const html = area(ctx, at, card(ctx, 'lf-chapter', inner));
    return { html, js: motion(ctx, `${sel} .lf-card`, start, end, { from: fromFor(at) }).join('\n') };
  },
};
