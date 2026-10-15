// iPhone Settings panel: a step badge, a breadcrumb that taps in crumb by crumb (path[].at), then
// grouped rows whose control changes at rows[].at. Every `at` is an ABSOLUTE timeline time (s).
// props: rows (required), n (badge number, default 1), path [{text, at}], section, rowsIn (abs s the
// list appears), note {text, at}, y (default zones.lower).
// row types: toggle {label, from (true = starts on, default), at}, value {label, from, to, at}
// ("Off" -> "On" text), choice {options[], from (index), to (index), at}.
const TOGGLE_TRAVEL = 40;
const BOTTOM_MARGIN = 160;

export default {
  name: 'ios',
  summary: 'iPhone Settings panel: breadcrumb taps in, then toggles and values change on cue (settings how-tos).',
  track: 6,
  requires: ['rows'],
  defaults: { n: 1 },
  validate(p) {
    if (!Array.isArray(p.rows) || p.rows.length === 0) return ['"rows" must be a non-empty list'];
    const errs = [];
    p.rows.forEach((r, i) => {
      const type = r?.type ?? 'toggle';
      if (!['toggle', 'value', 'choice'].includes(type)) { errs.push(`rows[${i}].type "${type}" must be toggle, value or choice`); return; }
      if (!Number.isFinite(r?.at)) errs.push(`rows[${i}].at must be a number of seconds`);
      if (type === 'choice') {
        const n = Array.isArray(r.options) ? r.options.length : 0;
        if (n < 2) errs.push(`rows[${i}] (choice) needs at least two options`);
        for (const k of ['from', 'to']) if (!Number.isInteger(r[k]) || r[k] < 0 || r[k] >= n) errs.push(`rows[${i}].${k} must be an option index from 0 to ${n - 1}`);
      } else {
        if (r.label == null || r.label === '') errs.push(`rows[${i}] needs a label`);
        if (type === 'value' && (r.from == null || r.to == null)) errs.push(`rows[${i}] (value) needs from and to`);
      }
    });
    (p.path ?? []).forEach((c, i) => {
      if (!c || c.text == null || c.text === '') errs.push(`path[${i}] needs text`);
      else if (c.at != null && !Number.isFinite(c.at)) errs.push(`path[${i}].at must be a number of seconds`);
    });
    if (p.rowsIn != null && !Number.isFinite(p.rowsIn)) errs.push('"rowsIn" must be a number of seconds');
    if (p.note && (p.note.text == null || !Number.isFinite(p.note.at))) errs.push('"note" needs text and a numeric at');
    return errs;
  },
  render(item, ctx) {
    const { props: p, start: t0, end } = item;
    const { u, q, esc, sel, zones } = ctx;
    const rowsIn = p.rows;
    const warnings = [];
    // Estimated panel height (design px): padding + header + list rows + note. The default position is
    // the lower zone, pulled up if the panel would run past the bottom safe margin.
    const estH = 44 + 102 + (p.section ? 46 : 0) + 8 + rowsIn.reduce((h, r) => h + (r.type === 'choice' ? 74 * (r.options?.length ?? 2) : 96), 0) + (p.note ? 60 : 0);
    const limit = ctx.H - u(BOTTOM_MARGIN) - u(estH);
    const y = p.y ?? Math.min(zones.lower, limit);
    if (y > limit + u(20)) warnings.push(`item ${item.idx} (ios): the panel (about ${u(estH)}px tall) at y ${y} runs into the bottom margin; lower "y" or use fewer rows`);
    const js = [];
    const add = (s) => js.push(s);
    add(`tl.fromTo("${sel} .ios", {opacity:0, y:${u(60)}, scale:0.96}, {opacity:1, y:0, scale:1, duration:0.24, ease:"power3.out"}, ${q(t0)});`);
    add(`tl.fromTo("${sel} .ios-n", {scale:0.2, rotation:-30}, {scale:1, rotation:-6, duration:0.3, ease:"back.out(2.6)"}, ${q(t0 + 0.08)});`);
    const path = p.path ?? [];
    const crumbs = path.map((c, i) => {
      const at = Math.max(t0 + 0.12, c.at ?? t0 + 0.2 + i * 0.3);
      add(`tl.fromTo("${sel} .cr-${i}", {opacity:0, x:${u(-24)}, scale:0.9}, {opacity:1, x:0, scale:1, duration:0.16, ease:"back.out(2)"}, ${q(at)});`);
      add(`tl.fromTo("${sel} .cr-${i} .cr-flash", {opacity:1}, {opacity:0, duration:0.35, ease:"power1.out", immediateRender:false}, ${q(at + 0.12)});`);
      return `<span class="cr cr-${i}">${i ? '<span class="cr-sep">&rsaquo;</span>' : ''}<span class="cr-chip">${esc(c.text)}<span class="cr-flash" aria-hidden="true">${esc(c.text)}</span></span></span>`;
    }).join('');
    const firstRowAt = Math.min(...rowsIn.map((r) => r.at ?? 99), end);
    const lastCrumb = path.length ? (path[path.length - 1].at ?? t0) + 0.2 : t0 + 0.2;
    const listAt = Math.max(t0 + 0.15, Math.min(firstRowAt - 0.35, p.rowsIn ?? lastCrumb));
    add(`tl.fromTo("${sel} .ios-list", {opacity:0, y:${u(24)}}, {opacity:1, y:0, duration:0.2, ease:"power3.out"}, ${q(listAt)});`);
    const tap = (target, at) => add(`tl.fromTo("${sel} ${target} .ios-tap", {opacity:0.55, scale:0.3}, {opacity:0, scale:1.6, duration:0.45, ease:"power2.out"}, ${q(at)});`);
    const check = `<svg class="chk" viewBox="0 0 24 24" width="${u(40)}" height="${u(40)}" aria-hidden="true"><path d="M4.5 12.5l5 5L19.5 7" fill="none" stroke="currentColor" stroke-width="3.4" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
    const travel = u(TOGGLE_TRAVEL);
    const body = rowsIn.map((r, i) => {
      const R = `.row-${i}`;
      const type = r.type ?? 'toggle';
      if (r.at < t0 || r.at > end) warnings.push(`item ${item.idx} (ios): rows[${i}] changes at ${r.at}s, outside the item (${t0}s to ${end}s)`);
      if (type === 'choice') {
        const opts = r.options.map((o, k) => `<div class="ios-opt opt-${k}"><span class="ios-hl"></span><span class="ios-lbl">${esc(o)}</span>${check}<span class="ios-tap"></span></div>`).join('');
        add(`tl.set("${sel} ${R} .chk", {opacity:0}, ${q(t0)});`);
        add(`tl.set("${sel} ${R} .opt-${r.from} .chk", {opacity:1}, ${q(t0)});`);
        add(`tl.set("${sel} ${R} .ios-hl", {opacity:0}, ${q(t0)});`);
        add(`tl.to("${sel} ${R} .opt-${r.from} .chk", {opacity:0, duration:0.08}, ${q(r.at)});`);
        add(`tl.to("${sel} ${R} .opt-${r.to} .ios-hl", {opacity:1, duration:0.12}, ${q(r.at)});`);
        add(`tl.fromTo("${sel} ${R} .opt-${r.to} .chk", {opacity:0, scale:0.3}, {opacity:1, scale:1, duration:0.24, ease:"back.out(3)", immediateRender:false}, ${q(r.at + 0.04)});`);
        tap(`${R} .opt-${r.to}`, r.at);
        return `<div class="ios-group row-${i}">${opts}</div>`;
      }
      let ctrl;
      if (type === 'value') {
        ctrl = `<span class="ios-val"><span class="val-a">${esc(r.from)}</span><span class="val-b">${esc(r.to)}</span></span><span class="ios-chev">&rsaquo;</span>`;
        add(`tl.set("${sel} ${R} .val-b", {opacity:0}, ${q(t0)});`);
        add(`tl.to("${sel} ${R} .val-a", {opacity:0, y:${u(-20)}, duration:0.12}, ${q(r.at)});`);
        add(`tl.fromTo("${sel} ${R} .val-b", {opacity:0, y:${u(20)}, scale:0.8}, {opacity:1, y:0, scale:1, duration:0.22, ease:"back.out(2.6)", immediateRender:false}, ${q(r.at + 0.05)});`);
      } else {
        const on = r.from !== false;
        ctrl = '<span class="ios-tg"><span class="ios-tg-on"></span><span class="ios-tg-k"></span></span>';
        add(`tl.set("${sel} ${R} .ios-tg-on", {opacity:${on ? 1 : 0}}, ${q(t0)});`);
        add(`tl.set("${sel} ${R} .ios-tg-k", {x:${on ? travel : 0}}, ${q(t0)});`);
        add(`tl.to("${sel} ${R} .ios-tg-on", {opacity:${on ? 0 : 1}, duration:0.18, ease:"power1.out"}, ${q(r.at)});`);
        add(`tl.to("${sel} ${R} .ios-tg-k", {x:${on ? 0 : travel}, duration:0.2, ease:"back.out(1.6)"}, ${q(r.at)});`);
      }
      add(`tl.fromTo("${sel} ${R} .ios-hl", {opacity:0}, {opacity:1, duration:0.15, yoyo:true, repeat:1, immediateRender:false}, ${q(r.at - 0.05)});`);
      tap(R, r.at);
      return `<div class="ios-row row-${i}"><span class="ios-hl"></span><span class="ios-rl">${esc(r.label)}</span><span class="ios-ctrl">${ctrl}<span class="ios-tap"></span></span></div>`;
    }).join('');
    if (p.note) add(`tl.fromTo("${sel} .ios-note", {opacity:0, y:${u(10)}}, {opacity:1, y:0, duration:0.2}, ${q(p.note.at)});`);
    add(`tl.exit("${sel} .ios", {opacity:0, y:${u(40)}, duration:0.18, ease:"power2.in"}, ${q(end - 0.18)});`);
    const html = `<div class="ios-wrap" style="top:${y}px">
  <div class="ios">
    <div class="ios-top"><div class="ios-n">${esc(p.n)}</div><div class="ios-path">${crumbs}</div></div>
    ${p.section ? `<div class="ios-sec">${esc(p.section)}</div>` : ''}
    <div class="ios-list">${body}</div>
    ${p.note ? `<div class="ios-note">${esc(p.note.text)}</div>` : ''}
  </div>
</div>`;
    return { html, js: js.join('\n'), warnings };
  },
};
