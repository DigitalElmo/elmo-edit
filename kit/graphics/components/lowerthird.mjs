// Follow lower third: a bar that slides in from the left, holds, and slides out. Avatar tile (the
// first letter of the text, or props.avatar image), a name line, and a pill that flips from the
// follow label to the done label.
// props: text (default brand.handle; an error when neither exists), kicker (small line above),
// sub (small line below), tag (sticker on the top-right corner), avatar (image path, optional),
// label ("Follow") and doneLabel ("Following") pill labels, followAt (absolute seconds of the flip;
// default start + 0.9), y (canvas px; default zones.lower). The bar fills the safe area.
import { isImage } from '../engine/media.mjs';
import { finiteProp } from '../engine/accent.mjs';

export default {
  name: 'lowerthird',
  summary: 'Follow lower third: avatar, name and a Follow pill that flips to Following.',
  track: 5,
  requires: [],
  defaults: { label: 'Follow', doneLabel: 'Following' },
  assets: (p) => (typeof p.avatar === 'string' && p.avatar ? [p.avatar] : []),
  validate(p) {
    const errs = [...finiteProp(p, 'followAt', { what: 'a time in seconds' }), ...finiteProp(p, 'y', { what: 'a canvas y in px' })];
    if (p.avatar != null && !(typeof p.avatar === 'string' && isImage(p.avatar))) errs.push('"avatar" must be an image path (.png, .jpg, .jpeg, .webp)');
    return errs;
  },
  render(item, ctx) {
    const { props: p, start, end } = item;
    const { u, q, esc, sel, zones, brand, W, SAFE_L, SAFE_W } = ctx;
    const text = String(p.text ?? brand.handle ?? '');
    if (!text.trim()) throw new Error(`item ${item.idx} (lowerthird): no text. Pass props.text or set handle in the brand.`);
    const y = p.y ?? zones.lower;
    const followAt = Number(p.followAt ?? start + 0.9);
    const rel = p.avatar ? ctx.asset?.(p.avatar) : undefined;
    const initial = esc((Array.from(text.replace(/^[^\p{L}\p{N}]+/u, ''))[0] ?? Array.from(text)[0]).toUpperCase());
    const js = [
      `tl.fromTo("${sel} .lt", {x:${-W}}, {x:0, duration:0.35, ease:"power3.out"}, ${q(start)});`,
      `tl.fromTo("${sel} .lt-av", {rotation:-14, scale:0.7}, {rotation:-3, scale:1, duration:0.4, ease:"back.out(2.2)"}, ${q(start + 0.2)});`,
    ];
    if (p.tag) js.push(`tl.fromTo("${sel} .lt-tag", {opacity:0, scale:0.5, rotation:-14}, {opacity:1, scale:1, rotation:-4, duration:0.26, ease:"back.out(2.4)"}, ${q(start + 0.5)});`);
    js.push(`tl.fromTo("${sel} .lt-pill-b", {opacity:0}, {opacity:1, duration:0.12, ease:"none"}, ${q(followAt)});`);
    js.push(`tl.to("${sel} .lt-pill-a", {opacity:0, duration:0.12, ease:"none"}, ${q(followAt)});`);
    js.push(`tl.fromTo("${sel} .lt-pill", {scale:1}, {scale:1.08, duration:0.08, ease:"power2.out", yoyo:true, repeat:1, immediateRender:false}, ${q(followAt)});`);
    js.push(`tl.exit("${sel} .lt", {x:${-W}, duration:0.3, ease:"power2.in"}, ${q(end - 0.3)});`);
    const avatar = rel ? `<img src="${esc(rel)}" alt="" />` : `<span class="lt-init">${initial}</span>`;
    const html = `<div class="lt" style="top:${y}px;left:${SAFE_L}px;width:${SAFE_W}px">
  ${p.tag ? `<div class="lt-tag sticker-sm">${esc(p.tag)}</div>` : ''}
  <div class="lt-bar">
    <span class="lt-av">${avatar}</span>
    <div class="lt-text">
      ${p.kicker ? `<div class="lt-kick">${esc(p.kicker)}</div>` : ''}
      <div class="lt-name">${esc(text)}</div>
      ${p.sub ? `<div class="lt-sub">${esc(p.sub)}</div>` : ''}
    </div>
    <div class="lt-pill"><span class="lt-pill-a">${esc(p.label)}</span><span class="lt-pill-b">${esc(p.doneLabel)}</span></div>
  </div>
</div>`;
    return { html, js: js.join('\n') };
  },
};
