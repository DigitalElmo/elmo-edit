// Horizontal bar chart. Bars scale to the largest value; each value counts up.
// props: bars (required; [{label, value, color, unit, decimals}]), tag, title, source, sourceLabel
// (text before the source; default empty = none), y (default zones.center).
// bar colour is a brand colour name; default cycles primary, alert, good, highlight.
import { colorToken, colorVar, COLOR_TOKENS } from '../engine/colors.mjs';
import { formatNumber } from './stat.mjs';

const CYCLE = ['primary', 'alert', 'good', 'highlight'];
const TRACK_W = 800; // inner width of the card on the 1080 grid
const VAL_EM = 0.6;
const VAL_SIZE = 64;
const GAP = 18;

export default {
  name: 'chart',
  summary: 'Horizontal bar chart whose values count up; use the moment the speaker says numbers to compare.',
  track: 5,
  requires: ['bars'],
  defaults: { sourceLabel: '' },
  validate(p) {
    if (!Array.isArray(p.bars) || p.bars.length === 0) return ['"bars" must be a non-empty list'];
    return p.bars.flatMap((b, i) => {
      const errs = [];
      if (!b || b.label == null || b.label === '') errs.push(`bars[${i}] needs a label`);
      if (!Number.isFinite(Number(b?.value)) || b?.value === null || b?.value === '' || Number(b?.value) < 0) errs.push(`bars[${i}].value must be a number, 0 or more`);
      if (b?.color != null && !colorToken(b.color)) errs.push(`bars[${i}].color "${b.color}" is not a brand colour (use one of ${COLOR_TOKENS.join(', ')})`);
      return errs;
    });
  },
  render(item, ctx) {
    const { props: p, start, end } = item;
    const { u, q, esc, sel, zones, brand, jsLiteral } = ctx;
    const y = p.y ?? zones.center;
    const locale = brand.locale;
    const bars = p.bars.map((b, i) => {
      const value = Number(b.value);
      const dec = b.decimals ?? (String(value).split('.')[1] || '').length;
      return { ...b, value, dec, unit: String(b.unit ?? ''), color: colorVar(b.color ?? CYCLE[i % CYCLE.length]), text: `${formatNumber(value, dec, locale)}${b.unit ?? ''}` };
    });
    const max = Math.max(...bars.map((b) => b.value));
    // The bar track leaves room for the widest value text so nothing runs past the card.
    const widest = Math.max(...bars.map((b) => b.text.length));
    const maxW = u(Math.max(160, Math.min(560, TRACK_W - GAP - Math.ceil(widest * VAL_EM * VAL_SIZE))));
    const js = [`tl.fromTo("${sel} .ch", {opacity:0, y:${u(50)}}, {opacity:1, y:0, duration:0.24, ease:"power3.out"}, ${q(start)});`];
    bars.forEach((b, i) => {
      const at = q(start + 0.25 + i * 0.15);
      const wpx = max > 0 ? Math.round((b.value / max) * maxW) : 0;
      js.push(`tl.fromTo("${sel} .ch-bar-${i}", {width:0}, {width:${wpx}, duration:0.75, ease:"power3.out"}, ${at});`);
      js.push(`(function(){const o={v:0};const el=document.querySelector("${sel} .ch-val-${i}");tl.to(o,{v:${b.value},duration:0.75,ease:"power3.out",onUpdate:function(){el.textContent=o.v.toLocaleString(${jsLiteral(locale)},{minimumFractionDigits:${b.dec},maximumFractionDigits:${b.dec}})+${jsLiteral(b.unit)};}},${at});})();`);
    });
    if (p.source) js.push(`tl.fromTo("${sel} .ch-src", {opacity:0}, {opacity:1, duration:0.2}, ${q(start + 0.6)});`);
    js.push(`tl.exit("${sel} .ch", {opacity:0, y:${u(-30)}, duration:0.18, ease:"power2.in"}, ${q(end - 0.18)});`);
    const rows = bars.map((b, i) => `<div class="ch-row">
      <div class="ch-lab">${esc(b.label)}</div>
      <div class="ch-track"><div class="ch-bar ch-bar-${i}" style="background:${b.color}"></div><div class="ch-val ch-val-${i}">${esc(formatNumber(0, b.dec, locale))}${esc(b.unit)}</div></div>
    </div>`).join('\n    ');
    const html = `<div class="ch-wrap" style="top:${y}px">
  <div class="ch">
    ${p.tag ? `<div class="ch-tag">${esc(p.tag)}</div>` : ''}
    ${p.title ? `<div class="ch-title">${esc(p.title)}</div>` : ''}
    ${rows}
    ${p.source ? `<div class="ch-src">${p.sourceLabel ? `${esc(p.sourceLabel)} ` : ''}${esc(p.source)}</div>` : ''}
  </div>
</div>`;
    return { html, js: js.join('\n') };
  },
};
