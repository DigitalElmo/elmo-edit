// Big number card. Number mode: value (+ prefix, unit, decimals) counts up. Text mode: text
// ("\n" breaks lines) slams in line by line with the highlight marker under the last one.
// props: value or text (one required), prefix, unit, decimals, numSize / textSize (design px),
// tag, sublabel (alias label), source + sourceLabel (text shown before the source, e.g. "Source:";
// default empty = none), y (default zones.center). Numbers use brand.locale.
const FIT_W = 790; // inner card width on the 1080 grid
const CAP_EM = 0.6;

// Format a number the way the on-screen count-up does.
export function formatNumber(v, decimals, locale) {
  return Number(v).toLocaleString(locale, { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
}

export default {
  name: 'stat',
  summary: 'Big number that counts up (or big text that slams in line by line), with an optional source.',
  track: 5,
  requires: [],
  defaults: { prefix: '', unit: '', sourceLabel: '' },
  validate(p) {
    return p.value == null && p.text == null ? ['needs "value" (a number) or "text"'] : [];
  },
  render(item, ctx) {
    const { props: p, start, end } = item;
    const { u, q, esc, sel, zones, brand, jsLiteral } = ctx;
    const locale = brand.locale;
    const y = p.y ?? zones.center;
    const isText = p.text != null || (p.value != null && !Number.isFinite(Number(p.value)));
    const label = p.sublabel ?? p.label;
    const js = [`tl.fromTo("${sel} .stat", {opacity:0, y:${u(50)}, rotation:-1.5}, {opacity:1, y:0, rotation:0, duration:0.24, ease:"power3.out"}, ${q(start)});`];
    let numHtml;
    let labelAt;
    if (isText) {
      const lines = String(p.text ?? p.value).split('\n');
      const longest = Math.max(...lines.map((l) => l.length), 1);
      const size = u(p.textSize ?? Math.min(218, Math.floor(FIT_W / (longest * CAP_EM))));
      js.push(`tl.fromTo("${sel} .stat-tl", {opacity:0, scale:1.7, y:${u(-20)}}, {opacity:1, scale:1, y:0, duration:0.2, ease:"power4.in", stagger:0.12}, ${q(start + 0.12)});`);
      const markAt = start + 0.12 + 0.12 * (lines.length - 1) + 0.2;
      js.push(`tl.fromTo("${sel} .stat-mark", {scaleX:0}, {scaleX:1, duration:0.4, ease:"power3.out"}, ${q(markAt)});`);
      js.push(`tl.fromTo("${sel} .stat-num", {x:0}, {x:${u(-8)}, duration:0.04, ease:"none", yoyo:true, repeat:3}, ${q(markAt - 0.02)});`);
      labelAt = markAt + 0.15;
      numHtml = `<div class="stat-num stat-text" style="font-size:${size}px">${lines.map((l, i) =>
        `<div class="stat-tl">${i === lines.length - 1 ? '<span class="stat-mark"></span>' : ''}<span class="stat-val">${esc(l)}</span></div>`).join('')}</div>`;
    } else {
      const value = Number(p.value);
      const dec = p.decimals ?? (String(value).split('.')[1] || '').length;
      const pre = String(p.prefix);
      const unit = String(p.unit);
      // Auto-fit on the widest string the count-up reaches, so the final number always fits the card.
      const widest = pre.length + formatNumber(value, dec, locale).length + unit.length;
      const nSize = u(p.numSize ?? Math.min(218, Math.floor(FIT_W / (widest * CAP_EM))));
      js.push(`tl.fromTo("${sel} .stat-mark", {scaleX:0}, {scaleX:1, duration:0.5, ease:"power3.out"}, ${q(start + 0.2)});`);
      js.push(`(function(){const o={v:0};const el=document.querySelector("${sel} .stat-val");tl.to(o,{v:${value},duration:0.9,ease:"power2.out",onUpdate:function(){el.textContent=${jsLiteral(pre)}+o.v.toLocaleString(${jsLiteral(locale)},{minimumFractionDigits:${dec},maximumFractionDigits:${dec}})+${jsLiteral(unit)};}},${q(start + 0.2)});})();`);
      js.push(`tl.fromTo("${sel} .stat-num", {scale:1}, {scale:1.07, duration:0.08, ease:"power2.out", yoyo:true, repeat:1}, ${q(start + 1.1)});`);
      labelAt = start + 0.35;
      numHtml = `<div class="stat-num" style="font-size:${nSize}px"><span class="stat-mark"></span><span class="stat-val">${esc(pre)}${esc(formatNumber(0, dec, locale))}${esc(unit)}</span></div>`;
    }
    if (label) js.push(`tl.fromTo("${sel} .stat-label", {opacity:0, y:${u(16)}}, {opacity:1, y:0, duration:0.2, ease:"power2.out"}, ${q(labelAt)});`);
    if (p.source) js.push(`tl.fromTo("${sel} .stat-src", {opacity:0}, {opacity:1, duration:0.2}, ${q(start + 0.6)});`);
    js.push(`tl.exit("${sel} .stat", {opacity:0, y:${u(-30)}, duration:0.18, ease:"power2.in"}, ${q(end - 0.18)});`);
    const html = `<div class="stat-wrap" style="top:${y}px">
  <div class="stat">
    ${p.tag ? `<div class="stat-tag">${esc(p.tag)}</div>` : ''}
    ${numHtml}
    ${label ? `<div class="stat-label">${esc(label)}</div>` : ''}
    ${p.source ? `<div class="stat-src">${p.sourceLabel ? `${esc(p.sourceLabel)} ` : ''}${esc(p.source)}</div>` : ''}
  </div>
</div>`;
    return { html, js: js.join('\n') };
  },
};
