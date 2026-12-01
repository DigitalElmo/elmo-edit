// Proof clip: a short video of a real post or recording (the "receipt") in a 16:9 window inside the split
// panel, with a label chip above it and a credit line below it. Always split screen.
// props: label (chip word, default "Receipts"; the reel skill passes the person's saved word),
// sound (true = the encode keeps the clip's own sound and ducks the voice; default false; the video in this
// graphics pass is muted either way), fit ("cover" = fill the window, default | "contain" = whole frame,
// letterboxed in the brand primary colour, --primary), y (top of the whole group; default centred in the panel).
// item-level: broll (the clip, required), credit (required: who posted it and when, shown as written),
// brollStart (s into the clip). A clip shorter than the item holds its last frame; a longer one is trimmed.
export const PC_GAP = 20; // design px between chip, window and credit
export const PC_CHIP_H = 54; // label chip height
export const PC_CREDIT_H = 46; // credit line height
export const PC_FRAME = 6; // window border (matches proofclip.css)
export const PC_SHADOW = 14;
export const PC_CREDIT_MAX = 48; // characters of credit that fit on one line before the date may be cut off

// Pure: the largest 16:9 window (canvas px) that fits `room` px of panel height, with the chip and credit
// stacked around it, and never wider than safeW. chrome = everything that is not the window.
export function proofBox({ room, safeW, chrome }) {
  const maxH = Math.max(0, room - chrome);
  const winW = Math.floor(Math.min(safeW, (maxH * 16) / 9));
  const winH = Math.round((winW * 9) / 16);
  return { winW, winH, height: winH + chrome };
}

const FITS = ['cover', 'contain'];

export default {
  name: 'proofclip',
  summary: 'Proof clip: a video receipt in a 16:9 window inside the split panel, with a label chip and a credit line.',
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
    return errs;
  },
  splitLayout(p, { u, SAFE_W, room }) {
    const chrome = u(PC_CHIP_H + PC_CREDIT_H + 2 * PC_GAP + 2 * PC_FRAME + PC_SHADOW);
    const { winW, winH, height } = proofBox({ room, safeW: SAFE_W - u(2 * PC_FRAME + PC_SHADOW), chrome });
    return { height, props: { winW, winH } };
  },
  render(item, ctx) {
    const { props: p, start, end } = item;
    const { u, q, esc, sel, SAFE_L, SAFE_W, zones } = ctx;
    const y = p.y ?? zones.center;
    const gap = u(PC_GAP);
    const winOuterW = (p.winW ?? SAFE_W - u(2 * PC_FRAME + PC_SHADOW)) + u(2 * PC_FRAME);
    const winH = p.winH ?? Math.round(((winOuterW - u(2 * PC_FRAME)) * 9) / 16);
    const winW = winOuterW - u(2 * PC_FRAME);
    const left = SAFE_L + Math.round((SAFE_W - winOuterW - u(PC_SHADOW)) / 2);
    const chipH = u(PC_CHIP_H);
    const winTop = y + chipH + gap;
    const creditTop = winTop + winH + u(2 * PC_FRAME) + gap + u(PC_SHADOW / 2);
    const js = [
      `tl.fromTo("${sel} .pc-chip", {opacity:0, x:${u(-40)}}, {opacity:1, x:0, duration:0.2, ease:"power3.out"}, ${q(start)});`,
      `tl.fromTo("${sel} .pc-win", {opacity:0, y:${u(30)}, scale:0.97}, {opacity:1, y:0, scale:1, duration:0.24, ease:"power3.out"}, ${q(start + 0.05)});`,
      `tl.fromTo("${sel} .pc-credit", {opacity:0, y:${u(14)}}, {opacity:1, y:0, duration:0.2, ease:"power2.out"}, ${q(start + 0.2)});`,
      `tl.exit("${sel} .pc-chip, ${sel} .pc-win, ${sel} .pc-credit", {opacity:0, duration:0.16, ease:"power2.in"}, ${q(end - 0.16)});`,
    ];
    const html = `<div class="pc-chip" style="top:${y}px;left:${left}px;height:${chipH}px">${esc(p.label)}</div>
<div class="pc-win pc-${p.fit === 'contain' ? 'contain' : 'cover'}" style="top:${winTop}px;left:${left}px;width:${winW}px;height:${winH}px">${ctx.media()}</div>
<div class="pc-credit" style="top:${creditTop}px;left:${left}px;width:${winW + u(2 * PC_FRAME)}px">${esc(item.credit)}</div>`;
    const credit = String(item.credit ?? '').trim();
    const warnings = credit.length > PC_CREDIT_MAX ? [`proof clip credit is ${credit.length} characters long; the date may be cut off on screen (keep it under ${PC_CREDIT_MAX}, e.g. "@name, 12 Nov")`] : [];
    return { html, js: js.join('\n'), warnings };
  },
};
