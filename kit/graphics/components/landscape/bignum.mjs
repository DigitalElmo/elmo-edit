// Long-form big number card: one or two numbers that count up side by side, each with a unit and a
// label, centred. Numbers are shown in the brand locale with the decimals written in the value.
// props: items (1 or 2 of { value (a number, up to 10 characters as written), unit (up to 8), label (up to 30) }),
// at ("centre" default, "top" or "bottom": where in the title-safe box the numbers sit),
// side ("left" or "right": the numbers go in that third of the frame, stacked, so a face in the middle stays clear;
// with at "top" / "bottom" they take that corner).
// Landscape timelines only; colours, fonts, shape and motion come from the brand's long-form look.
import { lfBase, area, card, motion, countUp, decimalsOf, formatNum, listProp, capText, enumProp, fromFor, SIDES } from './look.mjs';

const isNum = (v) => v != null && v !== '' && Number.isFinite(Number(v));

export default {
  name: 'lf-bignum',
  ...lfBase('bignum'),
  summary: 'Long-form big numbers: one or two values that count up, each with a unit and a label.',
  track: 4,
  requires: ['items'],
  defaults: {},
  validate(p) {
    const errs = [...enumProp(p, 'at', ['centre', 'top', 'bottom']), ...enumProp(p, 'side', SIDES), ...listProp(p.items, 'items', 1, 2, 'numbers')];
    if (errs.length) return errs;
    p.items.forEach((it, i) => {
      if (!isNum(it?.value)) errs.push(`items[${i}].value must be a number, got ${JSON.stringify(it?.value)}`);
      else errs.push(...capText(String(it.value), 10, `That number (number ${i + 1})`));
      errs.push(...capText(it?.unit, 8, `That unit (number ${i + 1})`), ...capText(it?.label, 30, `That label (number ${i + 1})`));
    });
    return errs;
  },
  render(item, ctx) {
    const { props: p, start, end } = item;
    const { esc, sel, brand } = ctx;
    // side: left / right third (top or bottom with "at" makes it that corner); otherwise centred across the frame
    const at = p.side ? ({ top: 't', bottom: 'b' }[p.at] ? `${{ top: 't', bottom: 'b' }[p.at]}${p.side[0]}` : p.side) : (p.at ?? 'centre');
    const js = motion(ctx, `${sel} .lf-card`, start, end, p.side ? { from: fromFor(at) } : undefined);
    const nums = p.items.map((it, i) => {
      const value = Number(it.value);
      const dec = decimalsOf(it.value);
      // The page shows the start value; data-lf-final lets the fit step size (and lock) the box for the
      // widest, final number. The count tween starts with the card and holds at 0 while it comes in.
      js.push(countUp(ctx, `${sel} .lf-num-${i} .lf-num-v`, value, { decimals: dec, start, hold: 0.25 + i * 0.12 }));
      return `<div class="lf-num lf-num-${i} lf-in"><div class="lf-num-line"><span class="lf-num-v" data-lf-final="${esc(formatNum(value, dec, brand.locale))}" data-lf-start="${esc(formatNum(0, dec, brand.locale))}">${esc(formatNum(0, dec, brand.locale))}</span>${it.unit ? `<span class="lf-num-u">${esc(it.unit)}</span>` : ''}</div>${it.label ? `<div class="lf-num-l">${esc(it.label)}</div>` : ''}</div>`;
    });
    const html = area(ctx, at, card(ctx, p.side ? 'lf-bignum lf-side' : 'lf-bignum', `<div class="lf-nums">${nums.join('')}</div>`));
    return { html, js: js.join('\n') };
  },
};
