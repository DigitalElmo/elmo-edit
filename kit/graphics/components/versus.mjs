// Versus: two columns, the loser struck through and greyed with a cross, the winner ticked.
// props: left, right (required; each {name, item, status, ok}; left defaults to ok:false, right
// to ok:true), title, tag, vsLabel (centre disc text, default "VS"), rightDelay (s, default 0.6),
// y (default zones.top).
export default {
  name: 'versus',
  summary: 'Two columns, loser struck through and winner ticked, with a VS disc.',
  track: 5,
  requires: ['left', 'right'],
  defaults: { rightDelay: 0.6, vsLabel: 'VS' },
  validate(p) {
    const errs = [];
    for (const k of ['left', 'right']) {
      const c = p[k];
      if (c == null || typeof c !== 'object' || Array.isArray(c)) errs.push(`"${k}" must be an object like {"name": "...", "item": "...", "status": "..."}`);
      else if (c.name == null || c.name === '') errs.push(`"${k}" needs a name`);
    }
    return errs;
  },
  render(item, ctx) {
    const { props: p, start, end } = item;
    const { u, q, esc, sel, zones, icons } = ctx;
    const y = p.y ?? zones.top;
    const L = { ok: false, ...p.left };
    const R = { ok: true, ...p.right };
    const rAt = start + Number(p.rightDelay);
    const js = [
      `tl.fromTo("${sel} .vs-head", {opacity:0, y:${u(-24)}}, {opacity:1, y:0, duration:0.2, ease:"power3.out"}, ${q(start)});`,
      `tl.fromTo("${sel} .vs-col-l", {opacity:0, x:${u(-60)}}, {opacity:1, x:0, duration:0.22, ease:"power3.out"}, ${q(start + 0.08)});`,
      `tl.fromTo("${sel} .vs-col-r", {opacity:0, x:${u(60)}}, {opacity:1, x:0, duration:0.22, ease:"power3.out"}, ${q(rAt - 0.3)});`,
      `tl.fromTo("${sel} .vs-vs", {opacity:0, scale:0.3, rotation:-40}, {opacity:1, scale:1, rotation:-8, duration:0.26, ease:"back.out(2.4)"}, ${q(start + 0.2)});`,
    ];
    [[L, 'l', start + 0.35], [R, 'r', rAt]].forEach(([c, side, at]) => {
      js.push(`tl.fromTo("${sel} .vs-col-${side} .vs-st", {opacity:0, scale:0.4}, {opacity:1, scale:1, duration:0.24, ease:"back.out(2.6)"}, ${q(at)});`);
      if (!c.ok) {
        js.push(`tl.fromTo("${sel} .vs-col-${side} .vs-strike", {scaleX:0}, {scaleX:1, duration:0.2, ease:"power2.out"}, ${q(at + 0.05)});`);
        js.push(`tl.to("${sel} .vs-col-${side} .vs-grey", {opacity:1, duration:0.25, ease:"power1.out"}, ${q(at + 0.1)});`);
      } else {
        js.push(`tl.fromTo("${sel} .vs-col-${side} .vs-card", {scale:1}, {scale:1.05, duration:0.1, ease:"power2.out", yoyo:true, repeat:1}, ${q(at + 0.05)});`);
      }
    });
    js.push(`tl.exit("${sel} .vs", {opacity:0, y:${u(-30)}, duration:0.18, ease:"power2.in"}, ${q(end - 0.18)});`);
    const col = (c, side) => `<div class="vs-col vs-col-${side}">
      <div class="vs-card${c.ok ? ' vs-win' : ''}">
        ${c.ok ? '' : '<div class="vs-grey"></div>'}
        <div class="vs-name">${esc(c.name)}</div>
        ${c.item ? `<div class="vs-item"><span>${esc(c.item)}</span>${c.ok ? '' : '<i class="vs-strike"></i>'}</div>` : ''}
        ${c.status ? `<div class="vs-st ${c.ok ? 'vs-ok' : 'vs-no'}">${c.ok ? icons.tick : icons.cross}<span>${esc(c.status)}</span></div>` : ''}
      </div>
    </div>`;
    const head = p.title
      ? `<div class="vs-head">${p.tag ? `<div class="vs-tag">${esc(p.tag)}</div>` : ''}<div class="vs-title">${esc(p.title)}</div></div>`
      : '';
    const html = `<div class="vs-wrap" style="top:${y}px">
  <div class="vs">
    ${head}
    <div class="vs-row">
      ${col(L, 'l')}
      <div class="vs-vs">${esc(p.vsLabel)}</div>
      ${col(R, 'r')}
    </div>
  </div>
</div>`;
    return { html, js: js.join('\n') };
  },
};
