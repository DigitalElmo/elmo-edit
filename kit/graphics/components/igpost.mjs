// Instagram carousel post card: header with the handle, a square window that slides between the
// slides, dots and an n/N counter, and an optional Ken Burns zoom per step.
// props: slides (required; image paths), handle (required), width (square size, design px, 800),
// y (default zones.top), steps [{at, slide, zoom, origin, zoomDur}] (abs seconds; the first step is
// the starting slide), split (true = an opaque panel behind the card and captions move to the split
// position while this item is up; panel height is timeline.split.panelH in canvas px, default 840 design px),
// panel ('brand' default | 'sunset': the accent pack palette instead of brand colours on the split panel).
import { isImage } from '../engine/media.mjs';

const BORDER = 6;
const SHADOW = 14;

import { panelHeight } from '../engine/split.mjs';
export default {
  name: 'igpost',
  summary: 'Instagram carousel post card that slides between images; set split:true when it would cover the face.',
  track: 4,
  pack: 'accent',
  ownsSplitPanel: true, // draws its own split panel; the engine adds none
  requires: ['slides', 'handle'],
  defaults: { width: 800, split: false, panel: 'brand' },
  assets: (p) => (Array.isArray(p.slides) ? p.slides.filter((s) => typeof s === 'string') : []),
  validate(p) {
    if (!Array.isArray(p.slides) || p.slides.length === 0) return ['"slides" must be a non-empty list of image paths'];
    const errs = ['brand', 'sunset'].includes(p.panel) ? [] : ['"panel" must be "brand" or "sunset"'];
    errs.push(...p.slides.flatMap((s, i) => (typeof s === 'string' && isImage(s) ? [] : [`slides[${i}] must be an image path (.png, .jpg, .jpeg, .webp)`])));
    (p.steps ?? []).forEach((s, i) => {
      if (!Number.isFinite(s?.at)) errs.push(`steps[${i}].at must be a number of seconds`);
      if (!Number.isInteger(s?.slide) || s.slide < 0 || s.slide >= p.slides.length) errs.push(`steps[${i}].slide must be a slide index from 0 to ${p.slides.length - 1}`);
      if (s?.zoom != null && !(Number.isFinite(Number(s.zoom)) && Number(s.zoom) > 0)) errs.push(`steps[${i}].zoom must be a number above 0`);
      if (s?.zoomDur != null && !(Number.isFinite(Number(s.zoomDur)) && Number(s.zoomDur) > 0)) errs.push(`steps[${i}].zoomDur must be a number of seconds above 0`);
    });
    return errs;
  },
  render(item, ctx) {
    const { props: p, start, end } = item;
    const { u, q, esc, sel, zones, SAFE_L, SAFE_W, T, jsLiteral } = ctx;
    const y = p.y ?? zones.top;
    const Wd = u(p.width);
    const boxW = Wd + 2 * u(BORDER);
    // One formula for split and non-split: the card box plus its hard shadow is centred in the safe
    // area, and the safe area is itself centred on the canvas once the shadow is counted, so the
    // result is symmetric on the canvas (the split panel spans the full width and is centred too).
    const left = SAFE_L + Math.round((SAFE_W - boxW) / 2);
    const warnings = [];
    if (boxW > SAFE_W) warnings.push(`item ${item.idx} (igpost): width ${p.width} is wider than the safe area; the card will overhang`);
    const n = p.slides.length;
    const steps = p.steps?.length ? p.steps : [{ at: start, slide: 0 }];
    const js = [];
    js.push(`tl.set("${sel} .ig-strip", {x:${-steps[0].slide * Wd}}, ${q(start)});`);
    js.push(`tl.fromTo("${sel} .ig", {opacity:0, y:${u(70)}, scale:0.92, rotation:-2}, {opacity:1, y:0, scale:1, rotation:0, duration:0.26, ease:"back.out(1.6)"}, ${q(start)});`);
    const dotOn = (i, at) => {
      js.push(`tl.set("${sel} .ig-df", {opacity:0}, ${q(at)});`);
      js.push(`tl.set("${sel} .ig-dot", {scale:1}, ${q(at)});`);
      js.push(`tl.set("${sel} .ig-dot-${i} .ig-df", {opacity:1}, ${q(at)});`);
      js.push(`tl.set("${sel} .ig-dot-${i}", {scale:1.35}, ${q(at)});`);
      js.push(`tl.set("${sel} .ig-n", {opacity:0}, ${q(at)});`);
      js.push(`tl.set("${sel} .ig-n-${i}", {opacity:1}, ${q(at)});`);
    };
    dotOn(steps[0].slide, start);
    steps.forEach((st, k) => {
      if (k > 0) {
        js.push(`tl.to("${sel} .ig-strip", {x:${-st.slide * Wd}, duration:0.36, ease:"power3.inOut"}, ${q(st.at)});`);
        dotOn(st.slide, st.at + 0.18);
      }
      if (st.zoom) js.push(`tl.fromTo("${sel} .ig-img-${st.slide} img", {scale:1}, {scale:${Number(st.zoom)}, transformOrigin:${jsLiteral(String(st.origin ?? '50% 50%'))}, duration:${Number(st.zoomDur ?? 2.4)}, ease:"power2.inOut", immediateRender:false}, ${q(st.at + (k > 0 ? 0.3 : 0))});`);
    });
    js.push(`tl.exit("${sel} .ig", {opacity:0, y:${u(-40)}, scale:0.96, duration:0.18, ease:"power2.in"}, ${q(end - 0.18)});`);
    const imgs = p.slides.map((s, i) => {
      const rel = ctx.asset?.(s);
      return `<div class="ig-img ig-img-${i}" style="width:${Wd}px;height:${Wd}px">${rel ? `<img src="${esc(rel)}" alt="" />` : ctx.placeholder('SLIDE')}</div>`;
    }).join('');
    const dots = p.slides.map((_, i) => `<span class="ig-dot ig-dot-${i}"><span class="ig-df"></span></span>`).join('');
    const nums = p.slides.map((_, i) => `<span class="ig-n ig-n-${i}">${i + 1}/${n}</span>`).join('');
    const panelH = panelHeight(T, ctx.K ?? u(1000) / 1000);
    if (p.split) js.push(`tl.fromTo("${sel} .sp-bg", {backgroundPosition:"0px 0px"}, {backgroundPosition:"0px ${u(-60)}px", duration:${q(end - start)}, ease:"none"}, ${q(start)});`);
    const html = `${p.split ? `<div class="sp-panel${p.panel === 'sunset' ? ' sp-sunset' : ''}" style="height:${panelH}px"><div class="sp-bg"></div><div class="sp-seam"></div></div>` : ''}
<div class="ig" style="top:${y}px;left:${left}px;width:${boxW}px">
  <div class="ig-head"><span class="ig-av"></span><span class="ig-name">${esc(p.handle)}</span><span class="ig-count">${nums}</span></div>
  <div class="ig-view" style="height:${Wd}px"><div class="ig-strip" style="width:${Wd * n}px">${imgs}</div></div>
  <div class="ig-dots">${dots}</div>
</div>`;
    return { html, js: js.join('\n'), warnings };
  },
};
