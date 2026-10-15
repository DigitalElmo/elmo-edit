// Two-column grid of app tiles that stagger in, with an optional sticker.
// props: apps (required; [{name, replaces, abbr, color}]), title, tag, sticker, replacesLabel (text
// before each "replaces" value; default empty = none), stagger (s, default 0.07), y (default zones.center).
// tile colour is a brand colour name; default cycles primary, alert, good, highlight, ink.
import { colorToken, colorVar, COLOR_TOKENS } from '../engine/colors.mjs';

const CYCLE = ['primary', 'alert', 'good', 'highlight', 'ink'];
const LIGHT = new Set(['highlight', 'good', 'paper', 'text', 'key']); // light tiles get dark lettering

export default {
  name: 'appgrid',
  summary: 'Two-column grid of app tiles (name, what it replaces) that stagger in; for "apps that replace X" lists.',
  track: 5,
  requires: ['apps'],
  defaults: { stagger: 0.07, replacesLabel: '' },
  validate(p) {
    if (!Array.isArray(p.apps) || p.apps.length === 0) return ['"apps" must be a non-empty list'];
    return p.apps.flatMap((a, i) => {
      const errs = [];
      if (!a || a.name == null || a.name === '') errs.push(`apps[${i}] needs a name`);
      if (a?.color != null && !colorToken(a.color)) errs.push(`apps[${i}].color "${a.color}" is not a brand colour (use one of ${COLOR_TOKENS.join(', ')})`);
      return errs;
    });
  },
  render(item, ctx) {
    const { props: p, start, end } = item;
    const { u, q, esc, sel, zones } = ctx;
    const y = p.y ?? zones.center;
    const apps = p.apps;
    const odd = apps.length % 2 === 1;
    const stg = Number(p.stagger);
    const js = [
      `tl.fromTo("${sel} .ag-head", {opacity:0, y:${u(-30)}, scale:1.08}, {opacity:1, y:0, scale:1, duration:0.2, ease:"power3.out"}, ${q(start)});`,
      `tl.fromTo("${sel} .ag-tile", {opacity:0, scale:0.55, y:${u(30)}}, {opacity:1, scale:1, y:0, duration:0.24, ease:"back.out(1.9)", stagger:${stg}}, ${q(start + 0.12)});`,
    ];
    if (p.sticker) {
      const at = start + 0.12 + stg * apps.length + 0.08;
      js.push(`tl.fromTo("${sel} .ag-stk", {opacity:0, scale:0.2, rotation:-24}, {opacity:1, scale:1, rotation:${odd ? -6 : 6}, duration:0.32, ease:"back.out(2.6)"}, ${q(at)});`);
    }
    js.push(`tl.exit("${sel} .ag", {opacity:0, y:${u(-30)}, duration:0.18, ease:"power2.in"}, ${q(end - 0.18)});`);
    const tiles = apps.map((a, i) => {
      const name = colorToken(a.color ?? CYCLE[i % CYCLE.length]);
      const fg = LIGHT.has(name) ? 'var(--ink)' : 'var(--text)';
      const rep = a.replaces ? `<div class="ag-rep">${p.replacesLabel ? `<span>${esc(p.replacesLabel)}</span> ` : ''}${esc(a.replaces)}</div>` : '';
      return `<div class="ag-tile"><div class="ag-ico" style="background:${colorVar(name)};color:${fg}">${esc(a.abbr ?? String(a.name).slice(0, 2))}</div><div class="ag-txt"><div class="ag-name">${esc(a.name)}</div>${rep}</div></div>`;
    }).join('\n      ');
    const stk = p.sticker ? `<div class="ag-stk">${esc(p.sticker)}</div>` : '';
    const html = `<div class="ag-wrap" style="top:${y}px">
  <div class="ag">
    ${p.tag || p.title || (stk && !odd) ? `<div class="ag-head">${p.tag ? `<div class="ag-tag">${esc(p.tag)}</div>` : ''}${p.title ? `<div class="ag-title">${esc(p.title)}</div>` : ''}${odd ? '' : stk}</div>` : ''}
    <div class="ag-grid">
      ${tiles}
      ${odd && stk ? `<div class="ag-cell">${stk}</div>` : ''}
    </div>
  </div>
</div>`;
    return { html, js: js.join('\n') };
  },
};
