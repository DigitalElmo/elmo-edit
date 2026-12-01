// Proof clip: a short video of a real post or recording (the "receipt") in a window inside the split panel.
// Always split screen. Above the window, just under Instagram's header, one label line: the label word in a chip,
// then the credit (who posted it and when), on a solid brand-ink strip so it reads on any panel colour.
// props: label (chip word, default "Receipts"; the reel skill passes the person's saved word),
// sound (true = the encode keeps the clip's own sound and ducks the voice; default false; the video in this
// graphics pass is muted either way), fit ("cover" = fill the window, default | "contain" = whole frame,
// letterboxed in the brand primary colour, --primary), y (top of the label line; default just under the top bar).
// item-level: broll (the clip, required), credit (required: who posted it and when, shown as written),
// brollStart (s into the clip). A clip shorter than the item holds its last frame; a longer one is trimmed.
// brollCrop: [x, y, w, h] = a box in the clip's own pixels (e.g. a webcam in the corner of a screen recording)
//   that fills the window instead of the whole frame; the window takes the box's shape. Done in the graphics
//   (the video is scaled and moved inside the window), so the clip is never re-cut.
// segments: [[from, to], ...] = several parts of the same clip (source seconds), played back to back in one
//   window that stays up the whole time (no blink between parts). They must add up to the item's length.
import { splitFrame, splitNeighbours } from '../engine/split.mjs';

export const PC_FRAME = 6; // window border (matches proofclip.css)
export const PC_SHADOW = 14;
export const PC_CREDIT_MAX = 48; // characters of credit that fit on one line before the date may be cut off

// Pure: the largest window of the given aspect (w / h, default 16:9) that fits `room` px of height (after
// `chrome` px of other things) and is never wider than safeW. Returns canvas px.
export function proofBox({ room, safeW, chrome = 0, aspect = 16 / 9 }) {
  const maxH = Math.max(0, room - chrome);
  const winW = Math.floor(Math.min(safeW, maxH * aspect));
  const winH = Math.round(winW / aspect);
  return { winW, winH, height: winH + chrome };
}

// Pure: where the video sits inside a winW x winH window so the crop box [x, y, w, h] (source px of a
// srcW x srcH clip) fills it (cover) or shows whole (contain). Returns the video's left, top, width, height
// in window px; edges are kept inside the frame when the video is big enough to cover the window.
export function cropPlacement({ winW, winH, srcW, srcH, crop, fit = 'cover' }) {
  const [cx, cy, cw, ch] = crop;
  const s = fit === 'contain' ? Math.min(winW / cw, winH / ch) : Math.max(winW / cw, winH / ch);
  const width = srcW * s;
  const height = srcH * s;
  let left = winW / 2 - (cx + cw / 2) * s;
  let top = winH / 2 - (cy + ch / 2) * s;
  if (width >= winW) left = Math.min(0, Math.max(winW - width, left));
  if (height >= winH) top = Math.min(0, Math.max(winH - height, top));
  return { left, top, width, height };
}

const FITS = ['cover', 'contain'];
const isNum = (n) => typeof n === 'number' && Number.isFinite(n);

// Segments -> [{from, to, at}] with `at` = seconds after the item start.
export function segmentPlan(segments) {
  let at = 0;
  return segments.map(([from, to]) => { const s = { from, to, at }; at += to - from; return s; });
}

function cropProblem(c) {
  if (!Array.isArray(c) || c.length !== 4 || !c.every(isNum)) return '"brollCrop" must be four numbers [x, y, width, height] in the clip\'s own pixels';
  if (c[0] < 0 || c[1] < 0 || c[2] <= 0 || c[3] <= 0) return `"brollCrop" needs x and y of 0 or more and a width and height above 0, got [${c.join(', ')}]`;
  return null;
}

function segmentsProblem(segs, item) {
  if (!Array.isArray(segs) || !segs.length) return '"segments" must be a list of [from, to] pairs (seconds in the clip), e.g. [[7.2, 11.6], [13, 14.8]]';
  for (const [i, s] of segs.entries()) {
    if (!Array.isArray(s) || s.length !== 2 || !s.every(isNum)) return `"segments" part ${i + 1} must be two numbers [from, to] (seconds in the clip)`;
    if (s[0] < 0 || s[1] <= s[0]) return `"segments" part ${i + 1} must start at 0 or later and end after it starts, got [${s.join(', ')}]`;
  }
  if (item?.brollStart != null) return 'use either "brollStart" or "segments", not both (each part says where it starts)';
  const total = segs.reduce((t, [a, b]) => t + b - a, 0);
  const len = Number(item?.end) - Number(item?.start);
  if (Number.isFinite(len) && Math.abs(total - len) > 0.05) {
    return `the segments add up to ${total.toFixed(2)}s but the item lasts ${len.toFixed(2)}s; set "end" to ${(Number(item.start) + total).toFixed(2)} or change the parts`;
  }
  return null;
}

export default {
  name: 'proofclip',
  summary: 'Proof clip: a video receipt in a window inside the split panel, with a label + credit line above it.',
  track: 4,
  requires: [],
  broll: 'window',
  brollRequired: true,
  brollHold: true, // a clip shorter than its item holds its last frame instead of failing validation
  defaults: { split: true, label: 'Receipts', sound: false, fit: 'cover' },
  validate(p, T, item) {
    const errs = [];
    if (item && !(typeof item.credit === 'string' && item.credit.trim())) errs.push('needs "credit" (who posted the clip and when, e.g. "@handle on X · 24 Nov 2026"); a proof clip is never shown without one');
    if (typeof p.label !== 'string' || !p.label.trim()) errs.push('"label" must be a word or two of text');
    if (typeof p.sound !== 'boolean') errs.push('"sound" must be true or false');
    if (!FITS.includes(p.fit)) errs.push('"fit" must be "cover" or "contain"');
    if (item?.brollCrop != null) { const m = cropProblem(item.brollCrop); if (m) errs.push(m); }
    if (item?.segments != null) { const m = segmentsProblem(item.segments, item); if (m) errs.push(m); }
    return errs;
  },
  splitLayout(p, { u, frame, item }) {
    const crop = item?.brollCrop && !cropProblem(item.brollCrop) ? item.brollCrop : null;
    const aspect = crop ? crop[2] / crop[3] : 16 / 9;
    const frameW = u(2 * PC_FRAME + PC_SHADOW);
    const { winW, winH } = proofBox({ room: frame.room - frameW, safeW: frame.maxW - frameW, aspect });
    return { height: frame.bottom - frame.lineTop, top: frame.lineTop, props: { winW, winH, splitFrame: frame } };
  },
  render(item, ctx) {
    const { props: p, start, end } = item;
    const { u, q, esc, sel, W } = ctx;
    const fr = p.splitFrame ?? splitFrame({ u, W, panelH: u(840) });
    const y = p.y ?? fr.lineTop;
    const frame = u(PC_FRAME);
    const winW = p.winW ?? fr.maxW - u(2 * PC_FRAME + PC_SHADOW);
    const winH = p.winH ?? Math.round((winW * 9) / 16);
    const outerW = winW + 2 * frame;
    const left = Math.round((W - outerW - u(PC_SHADOW)) / 2);
    const areaTop = y + fr.lineH + fr.gap;
    const area = Math.max(winH + 2 * frame, fr.bottom - areaTop);
    const winTop = areaTop + Math.max(0, Math.round((area - (winH + 2 * frame) - u(PC_SHADOW)) / 2));
    // The video's own placement inside the window when a crop box is set.
    let style = '';
    const crop = Array.isArray(item.brollCrop) && !cropProblem(item.brollCrop) ? item.brollCrop : null;
    const warnings = [];
    if (crop) {
      const sz = ctx.brollSize?.();
      if (sz?.width && sz?.height) {
        const c = cropPlacement({ winW, winH, srcW: sz.width, srcH: sz.height, crop, fit: p.fit });
        style = `left:${c.left.toFixed(2)}px;top:${c.top.toFixed(2)}px;width:${c.width.toFixed(2)}px;height:${c.height.toFixed(2)}px;right:auto;bottom:auto;max-width:none;object-fit:fill`;
        if (crop[0] + crop[2] > sz.width + 0.5 || crop[1] + crop[3] > sz.height + 0.5) warnings.push(`proof clip brollCrop [${crop.join(', ')}] runs past the clip's edge (${sz.width} x ${sz.height}); check the box`);
      } else warnings.push('proof clip brollCrop ignored: the clip size could not be read');
    }
    const segments = Array.isArray(item.segments) && !segmentsProblem(item.segments, item) ? segmentPlan(item.segments) : null;
    const nb = splitNeighbours(item, ctx.T);
    const parts = `${sel} .pc-line, ${sel} .pc-win`;
    const js = nb.before
      // Straight cut: 1 ms tweens that finish just before the join, so the join frame already shows the new card.
      ? [`tl.fromTo("${parts}", {opacity:0}, {opacity:1, duration:0.001}, ${(q(start) - 0.002).toFixed(4)});`]
      : [
        `tl.fromTo("${sel} .pc-line", {opacity:0, x:${u(-40)}}, {opacity:1, x:0, duration:0.2, ease:"power3.out"}, ${q(start)});`,
        `tl.fromTo("${sel} .pc-win", {opacity:0, y:${u(30)}, scale:0.97}, {opacity:1, y:0, scale:1, duration:0.24, ease:"power3.out"}, ${q(start + 0.05)});`,
      ];
    js.push(nb.after
      ? `tl.exit("${parts}", {opacity:0, duration:0.001}, ${(q(end) - 0.002).toFixed(4)});`
      : `tl.exit("${parts}", {opacity:0, duration:0.16, ease:"power2.in"}, ${q(end - 0.16)});`);
    const html = `<div class="pc-line" style="top:${y}px;left:${left}px;height:${fr.lineH}px;max-width:${outerW}px"><span class="pc-chip">${esc(p.label)}</span><span class="pc-credit">${esc(item.credit)}</span></div>
<div class="pc-win pc-${p.fit === 'contain' ? 'contain' : 'cover'}" style="top:${winTop}px;left:${left}px;width:${winW}px;height:${winH}px">${ctx.media({ style, segments })}</div>`;
    const credit = String(item.credit ?? '').trim();
    if (credit.length > PC_CREDIT_MAX) warnings.push(`proof clip credit is ${credit.length} characters long; the date may be cut off on screen (keep it under ${PC_CREDIT_MAX}, e.g. "@name, 12 Nov")`);
    return { html, js: js.join('\n'), warnings };
  },
};
