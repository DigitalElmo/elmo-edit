// Pinned outlined headline across the top (light edits).
// props: text (required), highlight (a substring shown in the highlight colour), size (design px), y,
// instant (no entrance: on screen from its first frame, e.g. a title pinned from 0).
export default {
  name: 'toptitle',
  summary: 'Pinned outlined headline across the top; the frame-0 title of a Light edit.',
  track: 3,
  requires: ['text'],
  defaults: { size: 64, instant: false },
  render(item, ctx) {
    const { props: p, start } = item;
    const { u, q, esc, sel, zones } = ctx;
    const text = String(p.text);
    const hl = p.highlight ? String(p.highlight) : '';
    const at = hl ? text.indexOf(hl) : -1;
    const body = at < 0
      ? esc(text)
      : `${esc(text.slice(0, at))}<span class="tt-hl">${esc(hl)}</span>${esc(text.slice(at + hl.length))}`;
    const js = p.instant ? '' : `tl.fromTo("${sel} .tt", {opacity:0, y:${u(-14)}}, {opacity:1, y:0, duration:0.22, ease:"power3.out"}, ${q(start)});`;
    const html = `<div class="tt" style="top:${p.y ?? zones.top}px;font-size:${u(p.size)}px">${body}</div>`;
    return { html, js };
  },
};
