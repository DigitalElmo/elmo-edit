// Screenshot card: optional title bar, the image, optional source line.
// props: image (required, image file path relative to the timeline), title, imageHeight (design px, 520),
// imagePosition (CSS object-position, "50% 0%"), source, sourceLabel (text shown before the source;
// default empty = none), y (default zones.center),
// band: [y0, y1] = source-image rows (px of the image file) that fill the card height. The image is scaled
// uniformly so rows y0..y1 span the image area exactly, centred sideways: a fit, never a cover crop
// (imagePosition is ignored). If that scale would make the image wider than the card, it is scaled to the
// card width instead (more rows show) and a warning says so.
import { isImage } from '../engine/media.mjs';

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

const bandProblem = (b) => {
  if (!Array.isArray(b) || b.length !== 2 || !b.every((n) => typeof n === 'number' && Number.isFinite(n))) return '"band" must be two numbers [y0, y1] (source image rows)';
  if (b[0] < 0 || b[1] <= b[0]) return `"band" must satisfy 0 <= y0 < y1, got [${b.join(', ')}]`;
  return null;
};

export default {
  name: 'receipt',
  summary: 'Screenshot card (title bar, image, source line) for proof: articles, posts, documents.',
  track: 4,
  requires: ['image'],
  defaults: { imageHeight: 520, imagePosition: '50% 0%', sourceLabel: '' },
  assets: (p) => [p.image].filter(Boolean),
  validate(p) {
    const errs = p.image && !isImage(p.image) ? [`"image" must be a .png, .jpg, .jpeg or .webp file, got ${p.image}`] : [];
    if (p.band != null) { const m = bandProblem(p.band); if (m) errs.push(m); }
    return errs;
  },
  // Split screen: shrink the image area so the whole card fits the panel (room = canvas px), report its height.
  splitLayout(p, { u, room }) {
    const K = u(1000) / 1000;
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
    const { props: p, start, end } = item;
    const { u, q, esc, sel, zones, icons } = ctx;
    const y = p.y ?? zones.center;
    const rel = ctx.asset?.(p.image);
    const js = [
      `tl.fromTo("${sel} .rc", {opacity:0, y:${u(50)}, rotation:-1.5}, {opacity:1, y:0, rotation:0, duration:0.24, ease:"power3.out"}, ${q(start)});`,
    ];
    if (p.source) js.push(`tl.fromTo("${sel} .rc-src", {opacity:0, x:${u(-20)}}, {opacity:1, x:0, duration:0.18, ease:"power2.out"}, ${q(start + 0.22)});`);
    js.push(`tl.exit("${sel} .rc", {opacity:0, y:${u(-30)}, duration:0.18, ease:"power2.in"}, ${q(end - 0.18)});`);
    const warnings = [];
    const cardH = u(p.imageHeight);
    let img;
    if (rel && p.band) {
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
    <div class="rc-img" style="height:${cardH}px">${img}</div>
    ${p.source ? `<div class="rc-src">${icons.arrowReturn}<span>${p.sourceLabel ? `${esc(p.sourceLabel)} ` : ''}${esc(p.source)}</span></div>` : ''}
  </div>
</div>`;
    return { html, js: js.join('\n'), warnings };
  },
};
