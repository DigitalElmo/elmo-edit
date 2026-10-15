// Checklist: lines that tick in one by one. Each line's `at` is an ABSOLUTE timeline time (s) so it
// can land on the spoken word; lines without `at` fall back to start + 0.45 + i * 0.5.
// props: items (required; strings or {text, at}), title, tag, y (default zones.top).
export default {
  name: 'checklist',
  summary: 'Checklist whose lines tick in one by one, each on its spoken word.',
  track: 5,
  requires: ['items'],
  defaults: {},
  validate(p) {
    if (!Array.isArray(p.items) || p.items.length === 0) return ['"items" must be a non-empty list'];
    return p.items.flatMap((r, i) => {
      if (typeof r === 'string') return [];
      if (!r || r.text == null || r.text === '') return [`items[${i}] needs text`];
      return r.at == null || Number.isFinite(r.at) ? [] : [`items[${i}].at must be a number of seconds`];
    });
  },
  render(item, ctx) {
    const { props: p, start, end } = item;
    const { u, q, esc, sel, zones } = ctx;
    const y = p.y ?? zones.top;
    const rows = p.items.map((r, i) => (typeof r === 'string'
      ? { text: r, at: start + 0.45 + i * 0.5 }
      : { ...r, at: r.at ?? start + 0.45 + i * 0.5 }));
    const warnings = [];
    const js = [`tl.fromTo("${sel} .cl", {opacity:0, y:${u(40)}, rotation:-1.2}, {opacity:1, y:0, rotation:0, duration:0.22, ease:"power3.out"}, ${q(start)});`];
    rows.forEach((r, i) => {
      const at = Math.max(start + 0.15, Math.min(r.at, end - 0.4));
      if (r.at !== at) warnings.push(`item ${item.idx} (checklist): line ${i} "${r.text}" at ${r.at}s clamped to ${at.toFixed(2)}s`);
      js.push(`tl.fromTo("${sel} .cl-row-${i}", {opacity:0, x:${u(-40)}}, {opacity:1, x:0, duration:0.18, ease:"power3.out"}, ${q(at)});`);
      js.push(`tl.fromTo("${sel} .cl-row-${i} .cl-fill", {opacity:0, scale:0.5}, {opacity:1, scale:1, duration:0.22, ease:"back.out(2.8)"}, ${q(at + 0.06)});`);
      js.push(`tl.fromTo("${sel} .cl-row-${i} .cl-tick", {strokeDashoffset:30}, {strokeDashoffset:0, duration:0.2, ease:"power2.out"}, ${q(at + 0.1)});`);
    });
    js.push(`tl.exit("${sel} .cl", {opacity:0, y:${u(-30)}, duration:0.18, ease:"power2.in"}, ${q(end - 0.18)});`);
    const tick = `<svg viewBox="0 0 24 24" width="${u(46)}" height="${u(46)}" aria-hidden="true"><path class="cl-tick" d="M5 12.5l4.5 4.5L19 7.5" fill="none" stroke="currentColor" stroke-width="3.6" stroke-linecap="round" stroke-linejoin="round" stroke-dasharray="30" stroke-dashoffset="30"/></svg>`;
    const body = rows.map((r, i) => `<div class="cl-row cl-row-${i}"><div class="cl-box"><div class="cl-fill"></div>${tick}</div><div class="cl-txt">${esc(r.text)}</div></div>`).join('\n      ');
    const html = `<div class="cl-wrap" style="top:${y}px">
  <div class="cl">
    ${p.tag ? `<div class="cl-tag">${esc(p.tag)}</div>` : ''}
    ${p.title ? `<div class="cl-title">${esc(p.title)}</div>` : ''}
    <div class="cl-list">
      ${body}
    </div>
  </div>
</div>`;
    return { html, js: js.join('\n'), warnings };
  },
};
