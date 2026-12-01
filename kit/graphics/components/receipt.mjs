// Screenshot card: optional title bar, the image, optional source line.
// props: image (required, image file path relative to the timeline), title, imageHeight (design px, 520),
// imagePosition (CSS object-position, "50% 0%"), source, sourceLabel (text shown before the source;
// default empty = none), y (default zones.center),
// images: [{ image, band? }] (2 to 4) instead of image: several screenshots stacked in ONE card, each its own
// rounded crop at one common width (title bar and source line once). An entry without band shows the whole image.
// stackHeight (design px, 1000) = room for the crops; they shrink together to fit it (a warning says so).
// Split screen (split: true): no card. A label line sits just under Instagram's header (the sourceLabel word in a
// chip, then the source), the title (if any) as one strip under it, and the screenshots below, as big as the panel
// allows (up to 1000 px wide on the 1080 grid), each with its own rounded frame. The full-screen card is unchanged.
// band: [y0, y1] = source-image rows (px of the image file) that fill the card height. The image is scaled
// uniformly so rows y0..y1 span the image area exactly, centred sideways: a fit, never a cover crop
// (imagePosition is ignored). If that scale would make the image wider than the card, it is scaled to the
// card width instead (more rows show) and a warning says so.
import { isImage } from '../engine/media.mjs';
import { splitNeighbours } from '../engine/split.mjs';

const BORDER = 6; // design px, matches styles/components/receipt.css

// Pure layout maths (px in the same unit throughout). Returns the scale k, the scaled image size and
// its top offset inside the image area; widthLimited when the band is wider than the card allows.
export function bandFit({ natW, natH, band, cardW, cardH }) {
  const [y0, y1] = band;
  const kBand = cardH / (y1 - y0);
  const widthLimited = natW * kBand > cardW + 1e-9;
  const k = widthLimited ? cardW / natW : kBand;
  const width = natW * k;
  const height = natH * k;
  let top = cardH / 2 - ((y0 + y1) / 2) * k;
  if (widthLimited && height >= cardH) top = Math.min(0, Math.max(cardH - height, top)); // no empty strip when the image can cover
  return { k, width, height, top, widthLimited };
}

// Card height on the 1080 grid, from receipt.css: borders, title bar (lines estimated from the text
// length), image area, source row and the hard shadow. Used to centre a split receipt in its panel.
const TITLE_PAD = 50; // 24 + 26
const TITLE_LINE = 55; // 54 px font, line-height 1.02
const TITLE_ROOM = 884 - 2 * BORDER - 60; // card inner width minus the title's side padding
const SRC_ROW = 68; // 18 + 20 padding + 30 px icon
const SHADOW = 14;
export const MIN_SPLIT_IMAGE = 160;

export function titleLines(title) {
  if (!title) return 0;
  return Math.max(1, Math.ceil((String(title).length * 54 * 0.56) / TITLE_ROOM));
}

export function receiptHeight(p, imageHeight = p.imageHeight) {
  const lines = titleLines(p.title);
  return 2 * BORDER + (lines ? TITLE_PAD + lines * TITLE_LINE + BORDER : 0) + Number(imageHeight) + (p.source ? BORDER + SRC_ROW : 0) + SHADOW;
}

// Stacked screenshots: one common width for every crop, the widest (never wider than cardW) at which the
// summed crop heights plus gaps fit roomH. sizes: [{natW, natH, band?}]. Pure; same unit throughout.
export const STACK_GAP = 12; // design px between crops, twice the card border
export const STACK_PAD = 12; // design px between the card frame and the crops
export const STACK_MIN_CROP = 160;
export const STACK_ROOM = 1000;
export function stackFit({ sizes, cardW, roomH, gap }) {
  const warnings = [];
  const rows = sizes.map((s) => (s.band ? s.band[1] - s.band[0] : s.natH) / s.natW); // crop height per unit of width
  const sum = rows.reduce((a, b) => a + b, 0);
  const avail = roomH - gap * (sizes.length - 1);
  const wFit = avail / sum;
  const width = Math.max(0, Math.min(cardW, wFit));
  const heights = rows.map((r) => r * width);
  if (wFit < cardW - 1e-9) warnings.push('the stacked screenshots were scaled down together so the whole stack fits');
  if (heights.some((h) => h < STACK_MIN_CROP - 1e-9)) warnings.push(`the stack cannot fit with at least ${STACK_MIN_CROP} px per screenshot; use fewer screenshots, crop them with band, or shorten the title`);
  return { width, heights, warnings };
}

const stackSizes = (p, ctx) => p.images.map((e) => {
  const sz = ctx.assetSize?.(e.image) ?? { width: 1, height: 1 };
  let band = null;
  if (Array.isArray(e.band) && !bandProblem(e.band)) { const y1 = Math.min(e.band[1], sz.height); if (e.band[0] < y1) band = [e.band[0], y1]; }
  return { natW: sz.width, natH: sz.height, band };
});

const stackCardW = (ctx) => ctx.brand.layout.safeWidth - 2 * BORDER - 2 * STACK_PAD;

// Inline styles (no stylesheet change): one rounded crop per image, centred in the card.
const STACK_BOX = `display:flex;flex-direction:column;align-items:center;justify-content:center;gap:${STACK_GAP}px;padding:${STACK_PAD}px;box-sizing:border-box`;
const CROP = 'position:relative;flex:none;overflow:hidden;border-radius:10px;background:var(--text);';
const IMG = 'position:absolute;inset:auto;left:0;width:100%;max-width:none;object-fit:fill;';

const stackArea = (heights) => heights.reduce((a, b) => a + b, 0) + STACK_GAP * (heights.length - 1) + 2 * STACK_PAD;

// ---- Split-screen layout (canvas px throughout) ----
export const SPLIT_GAP_IMG = 18; // design px between stacked screenshots
export const SPLIT_TITLE_H = 50; // design px: the title strip under the label line
export const SPLIT_TITLE_GAP = 12;
export const SPLIT_SHADOW = 8; // design px hard shadow under each screenshot
export const SPLIT_SMALL_W = 600; // design px: narrower than this and article text gets hard to read on a phone
const chipWord = (label) => String(label ?? '').replace(/[\s·•:|\-–—]+$/u, '').trim();

// Sizes of the screenshots in a split receipt: one common width w (<= maxW) and each crop's height, fitting roomH.
// entries: [{natW, natH, band}] (band rows already clamped). single: one image without band shows its top part
// (imagePosition) at full width, cut to roomH, instead of shrinking a long page to a sliver.
export function splitStackFit({ entries, maxW, roomH, gap, single = false }) {
  if (single && !entries[0].band) {
    const e = entries[0];
    return { width: maxW, heights: [Math.min(roomH, (e.natH * maxW) / e.natW)], scaled: false };
  }
  const f = stackFit({ sizes: entries, cardW: maxW, roomH, gap });
  return { width: f.width, heights: f.heights, scaled: f.width < maxW - 1e-9, warnings: f.warnings.filter((w) => !/scaled down together/.test(w)) };
}

function splitEntries(p, ctx) {
  const list = Array.isArray(p.images) ? p.images : [{ image: p.image, band: p.band }];
  return list.map((e) => {
    const sz = ctx.assetSize?.(e.image) ?? { width: 1, height: 1 };
    let band = null;
    if (Array.isArray(e.band) && !bandProblem(e.band)) { const y1 = Math.min(e.band[1], sz.height); if (e.band[0] < y1) band = [e.band[0], y1]; }
    return { image: e.image, natW: sz.width, natH: sz.height, band };
  });
}

function renderSplit(item, ctx) {
  const { props: p, start, end } = item;
  const { u, q, esc, sel, W } = ctx;
  const fr = p.splitFrame; // set by splitLayout: {lineTop, lineH, gap, top, bottom, room, maxW}
  const y = p.y ?? fr.lineTop;
  const chip = chipWord(p.sourceLabel);
  const hasLine = Boolean(chip || p.source);
  const titleH = p.title ? u(SPLIT_TITLE_H) + u(SPLIT_TITLE_GAP) : 0;
  const shadow = u(SPLIT_SHADOW);
  const areaTop = fr.lineH + fr.gap + titleH; // below y
  const roomH = Math.max(1, fr.bottom - (y + areaTop) - shadow);
  const entries = splitEntries(p, ctx);
  const single = !Array.isArray(p.images);
  const f = splitStackFit({ entries, maxW: fr.maxW - shadow, roomH, gap: u(SPLIT_GAP_IMG), single });
  const warnings = (f.warnings ?? []).map((w) => `item ${item.idx} (receipt): ${w}`);
  if (f.width < u(SPLIT_SMALL_W)) warnings.push(`item ${item.idx} (receipt): the screenshots are only ${Math.round(f.width / (u(1000) / 1000))} px wide in the split panel, so their text may be hard to read on a phone; crop them tighter with "band", use fewer screenshots, or drop the title`);
  const crops = entries.map((e, i) => {
    const r = ctx.asset?.(e.image);
    const box = `position:relative;flex:none;overflow:hidden;border-radius:${u(14)}px;background:var(--text);width:${Math.round(f.width)}px;height:${Math.round(f.heights[i])}px;box-shadow:${shadow}px ${shadow}px 0 var(--ink)`;
    if (!r) return `<div class="rc-crop" style="${box}">${ctx.placeholder('IMAGE')}</div>`;
    const pos = e.band
      ? `height:${(e.natH / (e.band[1] - e.band[0]) * 100).toFixed(4)}%;top:${(-e.band[0] / (e.band[1] - e.band[0]) * 100).toFixed(4)}%`
      : single ? 'height:100%;top:0;object-fit:cover;object-position:' + esc(p.imagePosition) : 'height:100%;top:0';
    const fit = e.band || !single ? 'object-fit:fill;' : '';
    return `<div class="rc-crop" style="${box}"><img src="${esc(r)}" alt="" style="position:absolute;left:0;width:100%;max-width:none;${fit}${pos}" /><div style="position:absolute;inset:0;border:${u(4)}px solid var(--ink);border-radius:${u(14)}px"></div></div>`;
  });
  // Group = label line + title + screenshots, as wide as the widest of them, centred; the line is left-aligned
  // to the group (so it lines up with the screenshots) and never wider than the proof area.
  const line = hasLine
    ? `<div class="rc-line${chip ? '' : ' rc-plain'}" style="height:${fr.lineH}px;max-width:${fr.maxW}px">${chip ? `<span class="rc-chip">${esc(chip)}</span>` : ''}${p.source ? `<span class="rc-ltext">${esc(p.source)}</span>` : ''}</div>`
    : `<div style="height:${fr.lineH}px"></div>`;
  const title = p.title ? `<div class="rc-title" style="height:${u(SPLIT_TITLE_H)}px;margin-top:${fr.gap}px;max-width:${fr.maxW}px">${esc(p.title)}</div>` : '';
  const stack = `<div class="rc-stack" style="margin-top:${p.title ? u(SPLIT_TITLE_GAP) : fr.gap}px;height:${Math.round(roomH)}px;padding-right:${shadow}px;gap:${u(SPLIT_GAP_IMG)}px">${crops.join('')}</div>`;
  const html = `<div class="rc-split" style="top:${y}px;left:${Math.round(W / 2)}px">${line}${title}${stack}</div>`;
  const js = [];
  const nb = splitNeighbours(item, ctx.T); // touching another split card: straight cuts, the panel never empties
  if (!nb.before) {
    if (hasLine) js.push(`tl.fromTo("${sel} .rc-line", {opacity:0, x:${u(-40)}}, {opacity:1, x:0, duration:0.2, ease:"power3.out"}, ${q(start)});`);
    if (p.title) js.push(`tl.fromTo("${sel} .rc-title", {opacity:0, y:${u(16)}}, {opacity:1, y:0, duration:0.2, ease:"power3.out"}, ${q(start + 0.04)});`);
    js.push(`tl.fromTo("${sel} .rc-crop", {opacity:0, y:${u(40)}, scale:0.97}, {opacity:1, y:0, scale:1, duration:0.24, ease:"power3.out", stagger:0.06}, ${q(start + 0.06)});`);
  }
  if (!nb.after) js.push(`tl.exit("${sel} .rc-split", {opacity:0, y:${u(-20)}, duration:0.18, ease:"power2.in"}, ${q(end - 0.18)});`);
  return { html, js: js.join('\n'), warnings };
}

const bandProblem = (b) => {
  if (!Array.isArray(b) || b.length !== 2 || !b.every((n) => typeof n === 'number' && Number.isFinite(n))) return '"band" must be two numbers [y0, y1] (source image rows)';
  if (b[0] < 0 || b[1] <= b[0]) return `"band" must satisfy 0 <= y0 < y1, got [${b.join(', ')}]`;
  return null;
};

export default {
  name: 'receipt',
  summary: 'Screenshot card (title bar, image, source line) for proof: articles, posts, documents.',
  track: 4,
  requires: [],
  defaults: { imageHeight: 520, imagePosition: '50% 0%', sourceLabel: '' },
  assets: (p) => (Array.isArray(p.images) ? p.images.map((e) => e?.image) : [p.image]).filter(Boolean),
  validate(p) {
    const errs = p.image && !isImage(p.image) ? [`"image" must be a .png, .jpg, .jpeg or .webp file, got ${p.image}`] : [];
    if (p.images != null) {
      if (p.image) errs.push('use either "image" or "images", not both');
      if (!Array.isArray(p.images) || p.images.length < 2 || p.images.length > 4) errs.push('"images" must be a list of 2 to 4 screenshots, each { "image": "file.png", "band": [y0, y1] }');
      else p.images.forEach((e, i) => {
        if (!e || typeof e.image !== 'string' || !e.image) errs.push(`"images" entry ${i + 1} needs an "image" file`);
        else if (!isImage(e.image)) errs.push(`"images" entry ${i + 1} must be a .png, .jpg, .jpeg or .webp file, got ${e.image}`);
        if (e?.band != null) { const m = bandProblem(e.band); if (m) errs.push(`"images" entry ${i + 1}: ${m}`); }
      });
    } else if (!p.image) errs.push('missing required prop "image" (or "images" for stacked screenshots)');
    if (p.band != null) { const m = bandProblem(p.band); if (m) errs.push(m); }
    return errs;
  },
  // Split screen: the receipts frame under Instagram's header (label line at TOP_SAFE, screenshots below it).
  splitLayout(p, ctx) {
    if (ctx.frame) return { height: ctx.frame.bottom - ctx.frame.lineTop, top: ctx.frame.lineTop, props: { splitFrame: ctx.frame }, warnings: [] };
    const { u, room } = ctx;
    const K = u(1000) / 1000;
    if (Array.isArray(p.images)) {
      const fixed = receiptHeight(p, 0);
      const roomH = Math.max(1, room / K - fixed - 2 * STACK_PAD);
      const f = stackFit({ sizes: stackSizes(p, ctx), cardW: stackCardW(ctx), roomH, gap: STACK_GAP });
      return { height: u(fixed + stackArea(f.heights)), props: { stackHeight: roomH }, warnings: [] };
    }
    const fixed = receiptHeight(p, 0);
    let imageHeight = Number(p.imageHeight);
    const warnings = [];
    if ((fixed + imageHeight) * K > room) {
      const fit = Math.floor(room / K - fixed);
      imageHeight = Math.max(MIN_SPLIT_IMAGE, fit);
      warnings.push(fit < MIN_SPLIT_IMAGE
        ? `the card does not fit the split panel even with a ${MIN_SPLIT_IMAGE} px image; shorten the title or make split.panelH taller`
        : `imageHeight ${p.imageHeight} shrunk to ${imageHeight} so the card fits the split panel`);
    }
    return { height: u(fixed + imageHeight), props: { imageHeight }, warnings };
  },
  render(item, ctx) {
    if (item.props.split && item.props.splitFrame) return renderSplit(item, ctx);
    const { props: p, start, end } = item;
    const { u, q, esc, sel, zones, icons } = ctx;
    const y = p.y ?? zones.center;
    const stack = Array.isArray(p.images);
    const rel = stack ? null : ctx.asset?.(p.image);
    const js = [
      `tl.fromTo("${sel} .rc", {opacity:0, y:${u(50)}, rotation:-1.5}, {opacity:1, y:0, rotation:0, duration:0.24, ease:"power3.out"}, ${q(start)});`,
    ];
    if (p.source) js.push(`tl.fromTo("${sel} .rc-src", {opacity:0, x:${u(-20)}}, {opacity:1, x:0, duration:0.18, ease:"power2.out"}, ${q(start + 0.22)});`);
    js.push(`tl.exit("${sel} .rc", {opacity:0, y:${u(-30)}, duration:0.18, ease:"power2.in"}, ${q(end - 0.18)});`);
    const warnings = [];
    let cardH = u(p.imageHeight);
    let img;
    if (stack) {
      const f = stackFit({ sizes: stackSizes(p, ctx), cardW: stackCardW(ctx), roomH: Number(p.stackHeight ?? STACK_ROOM), gap: STACK_GAP });
      for (const w of f.warnings) warnings.push(`item ${item.idx} (receipt): ${w}`);
      cardH = u(stackArea(f.heights));
      const sizes = stackSizes(p, ctx);
      const crops = p.images.map((e, i) => {
        const r = ctx.asset?.(e.image);
        const sz = sizes[i];
        if (!r) return `<div class="rc-crop" style="${CROP}width:${u(f.width)}px;height:${u(f.heights[i])}px">${ctx.placeholder('IMAGE')}</div>`;
        const pos = sz.band
          ? `height:${(sz.natH / (sz.band[1] - sz.band[0]) * 100).toFixed(4)}%;top:${(-sz.band[0] / (sz.band[1] - sz.band[0]) * 100).toFixed(4)}%`
          : 'height:100%;top:0';
        return `<div class="rc-crop" style="${CROP}width:${u(f.width)}px;height:${u(f.heights[i])}px"><img src="${esc(r)}" alt="" style="${IMG}${pos}" /><div style="position:absolute;inset:0;border:4px solid var(--ink);border-radius:10px"></div></div>`;
      });
      img = crops.join('');
    } else if (rel && p.band) {
      const size = ctx.assetSize?.(p.image);
      let [y0, y1] = p.band;
      if (size && y0 >= size.height) {
        warnings.push(`item ${item.idx} (receipt): band starts at row ${y0} but the image has only ${size.height} rows; band ignored`);
        y1 = y0;
      } else if (size && y1 > size.height) {
        warnings.push(`item ${item.idx} (receipt): band [${y0}, ${y1}] runs past the image end (${size.height} rows); using [${y0}, ${size.height}]`);
        y1 = size.height;
      }
      if (size && y1 > y0) {
        const cardW = u(ctx.brand.layout.safeWidth) - 2 * u(BORDER);
        const f = bandFit({ natW: size.width, natH: size.height, band: [y0, y1], cardW, cardH });
        if (f.widthLimited) warnings.push(`item ${item.idx} (receipt): band [${y0}, ${y1}] is wider than the card allows, so the image is fitted to the card width and shows more rows`);
        img = `<img class="rc-band" src="${esc(rel)}" alt="" style="height:${(f.height / cardH * 100).toFixed(4)}%;top:${(f.top / cardH * 100).toFixed(4)}%" />`;
      } else {
        img = `<img src="${esc(rel)}" alt="" style="object-position:${esc(p.imagePosition)}" />`;
        if (!size) warnings.push(`item ${item.idx} (receipt): image size unknown, band ignored`);
      }
    } else {
      img = rel
        ? `<img src="${esc(rel)}" alt="" style="object-position:${esc(p.imagePosition)}" />`
        : ctx.placeholder('IMAGE');
    }
    const html = `<div class="rc-wrap" style="top:${y}px">
  <div class="rc">
    ${p.title ? `<div class="rc-head">${esc(p.title)}</div>` : ''}
    <div class="rc-img" style="height:${cardH}px${stack ? `;${STACK_BOX}` : ''}">${img}</div>
    ${p.source ? `<div class="rc-src">${icons.arrowReturn}<span>${p.sourceLabel ? `${esc(p.sourceLabel)} ` : ''}${esc(p.source)}</span></div>` : ''}
  </div>
</div>`;
    return { html, js: js.join('\n'), warnings };
  },
};
