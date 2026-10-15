// Screenshot card: optional title bar, the image, optional source line.
// props: image (required, image file path relative to the timeline), title, imageHeight (design px, 520),
// imagePosition (CSS object-position, "50% 0%"), source, sourceLabel (text shown before the source;
// default empty = none), y (default zones.center).
import { isImage } from '../engine/media.mjs';

export default {
  name: 'receipt',
  track: 4,
  requires: ['image'],
  defaults: { imageHeight: 520, imagePosition: '50% 0%', sourceLabel: '' },
  assets: (p) => [p.image].filter(Boolean),
  validate(p) {
    return p.image && !isImage(p.image) ? [`"image" must be a .png, .jpg, .jpeg or .webp file, got ${p.image}`] : [];
  },
  render(item, ctx) {
    const { props: p, start, end } = item;
    const { u, q, esc, sel, zones, icons } = ctx;
    const y = p.y ?? zones.center;
    const rel = ctx.asset?.(p.image);
    const js = [
      `tl.fromTo("${sel} .rc", {opacity:0, y:${u(50)}, rotation:-1.5}, {opacity:1, y:0, rotation:0, duration:0.24, ease:"power3.out"}, ${q(start)});`,
    ];
    if (p.source) js.push(`tl.fromTo("${sel} .rc-src", {opacity:0, x:${u(-20)}}, {opacity:1, x:0, duration:0.18, ease:"power2.out"}, ${q(start + 0.22)});`);
    js.push(`tl.to("${sel} .rc", {opacity:0, y:${u(-30)}, duration:0.18, ease:"power2.in"}, ${q(end - 0.18)});`);
    const img = rel
      ? `<img src="${esc(rel)}" alt="" style="object-position:${esc(p.imagePosition)}" />`
      : ctx.placeholder('IMAGE');
    const html = `<div class="rc-wrap" style="top:${y}px">
  <div class="rc">
    ${p.title ? `<div class="rc-head">${esc(p.title)}</div>` : ''}
    <div class="rc-img" style="height:${u(p.imageHeight)}px">${img}</div>
    ${p.source ? `<div class="rc-src">${icons.arrowReturn}<span>${p.sourceLabel ? `${esc(p.sourceLabel)} ` : ''}${esc(p.source)}</span></div>` : ''}
  </div>
</div>`;
    return { html, js: js.join('\n') };
  },
};
