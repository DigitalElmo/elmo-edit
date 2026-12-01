// Engine-level split screen. Any item with props.split gets an opaque panel across the top of the
// canvas (height timeline.split.panelH, default 840 design px: the same default as the encode's
// filtergraph), drawn on its own track under the item for the item's start..end. igpost draws its
// own panel (ownsSplitPanel) and is left alone.
//
// Placement: a split item without an explicit y is centred vertically in the panel. Components that
// know their card height export splitLayout(props, ctx) -> {height, offset?, props?, warnings?} (height
// from the top of everything the item draws; offset = how far below that top the item's y anchor sits,
// e.g. a beat's card under its b-roll window; props may shrink the card to fit, e.g. receipt imageHeight);
// others get a top margin. An explicit y that pushes a card of known height past the panel gives a warning.
export const PANELS = ['brand', 'sunset'];
export const PANEL_MARGIN = 40; // design px kept clear above and below a centred card
// Instagram (and TikTok) draw their header over the top of a reel: keep the top 150 design px of the panel clear.
// Receipts and proof clips use the whole panel below that like a hand-built receipts panel: a label line at
// 150-194, then the proof from 216 down to 34 px above the seam, up to 1000 px wide (40 px each side).
export const TOP_SAFE = 150;
export const SPLIT_LINE_H = 44;
export const SPLIT_GAP = 22;
export const SPLIT_BOTTOM = 34;
export const SPLIT_SIDE = 40;

// The receipts frame inside a split panel, in canvas px: label line top/height, proof area top/bottom/room, and
// the widest the proof may be (maxW). u scales design px; W = canvas width.
export function splitFrame({ u, W, panelH }) {
  const lineTop = u(TOP_SAFE);
  const lineH = u(SPLIT_LINE_H);
  const top = lineTop + lineH + u(SPLIT_GAP);
  const bottom = panelH - u(SPLIT_BOTTOM);
  return { lineTop, lineH, gap: u(SPLIT_GAP), top, bottom, room: Math.max(0, bottom - top), maxW: W - 2 * u(SPLIT_SIDE) };
}
const PANEL_TRACK = 500; // panel clip tracks: 500 + item index (b-roll videos use 20 + index)

// Components that are always split screen (the timeline item does not have to say props.split). One test
// for the build, the captions, the encode and proof, because the last three read the raw timeline items.
export const ALWAYS_SPLIT = new Set(['proofclip']);
export const splitItem = (it) => Boolean(it?.props?.split) || ALWAYS_SPLIT.has(it?.component);
export const isSplit = (item) => splitItem(item);
// Same even-pixel rounding as the encode (filtergraph: even(panelH) or ev(840)), so panel and footage line up.
export const panelHeight = (T, K = 1) => {
  const even = (n) => 2 * Math.round(n / 2);
  return T?.split?.panelH != null ? even(Number(T.split.panelH)) : even(840 * K);
};

// Panel element for an item (an untimed inner + a timed wrapper on its own track) and its drift tween.
export function panelParts(item, { q, u, panelH }) {
  const id = `sp${item.idx}`;
  const cls = item.props.panel === 'sunset' ? 'sp-panel sp-sunset' : 'sp-panel';
  const html = `<div id="${id}" class="clip layer" data-start="${q(item.start)}" data-duration="${q(item.end - item.start)}" data-track-index="${PANEL_TRACK + item.idx}">
<div class="${cls}" style="height:${panelH}px"><div class="sp-bg"></div><div class="sp-seam"></div></div>
</div>`;
  const js = `tl.fromTo("#${id} .sp-bg", {backgroundPosition:"0px 0px"}, {backgroundPosition:"0px ${u(-60)}px", duration:${q(item.end - item.start)}, ease:"none"}, ${q(item.start)});`;
  return { html, js };
}

// Receipts and proof clips that touch another split card (one ends on the frame the other starts) cut straight
// from one to the other, like a hand edit: no fade out before the join, no slide in after it, so the panel is
// never empty in between. Returns { before, after }: a split card ends at this start / starts at this end.
export function splitNeighbours(item, T) {
  const tol = 0.5 / Number(T?.fps || 30);
  const others = (T?.items ?? []).filter((o) => o.idx !== item.idx && splitItem(o));
  return {
    before: others.some((o) => Math.abs(Number(o.end) - Number(item.start)) <= tol),
    after: others.some((o) => Math.abs(Number(o.start) - Number(item.end)) <= tol),
  };
}

// Props for a split item after placement, plus warnings. ctx: {u, panelH, ...component ctx}.
// A component's splitLayout may return `top` (canvas px) to place its group itself (receipts, proof clips: the
// label line at TOP_SAFE). Other cards are centred below TOP_SAFE when they fit there, else in the whole panel.
export function placeInPanel(item, comp, ctx) {
  const { u, panelH } = ctx;
  const label = `item ${item.idx} (${item.component})`;
  const margin = u(PANEL_MARGIN);
  const safeTop = Math.max(margin, u(TOP_SAFE));
  const explicitY = item.props.y != null;
  const frame = splitFrame({ u, W: ctx.W, panelH });
  const lay = typeof comp.splitLayout === 'function' ? comp.splitLayout(item.props, { ...ctx, item, room: panelH - 2 * margin, frame, explicitY }) : null;
  const props = { ...item.props, ...(lay?.props ?? {}) };
  const warnings = (lay?.warnings ?? []).map((w) => `${label}: ${w}`);
  const offset = lay?.offset ?? 0;
  if (lay?.height != null && lay.height > panelH - margin && !lay.warnings?.length) {
    warnings.push(`${label}: the card (about ${Math.round(lay.height)} px tall) is taller than the split panel (${Math.round(panelH)} px) allows; shorten its text or raise split.panelH`);
  }
  if (!explicitY) {
    if (lay?.top != null) props.y = lay.top + offset;
    else if (lay?.height != null && lay.height <= panelH - safeTop - margin) props.y = safeTop + Math.round((panelH - safeTop - margin - lay.height) / 2) + offset;
    else props.y = (lay?.height != null ? Math.max(margin, Math.round((panelH - lay.height) / 2)) : safeTop) + offset;
  } else if (lay?.height != null && Number(props.y) - offset + lay.height > panelH) {
    warnings.push(`${label}: y ${props.y} + card height ${Math.round(lay.height)} runs past the split panel (${Math.round(panelH)} px); remove y to centre it in the panel`);
  }
  return { props, warnings };
}
