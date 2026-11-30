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

// Props for a split item after placement, plus warnings. ctx: {u, panelH, ...component ctx}.
export function placeInPanel(item, comp, ctx) {
  const { u, panelH } = ctx;
  const label = `item ${item.idx} (${item.component})`;
  const margin = u(PANEL_MARGIN);
  const explicitY = item.props.y != null;
  const lay = typeof comp.splitLayout === 'function' ? comp.splitLayout(item.props, { ...ctx, item, room: panelH - 2 * margin, explicitY }) : null;
  const props = { ...item.props, ...(lay?.props ?? {}) };
  const warnings = (lay?.warnings ?? []).map((w) => `${label}: ${w}`);
  const offset = lay?.offset ?? 0;
  if (lay?.height != null && lay.height > panelH - margin && !lay.warnings?.length) {
    warnings.push(`${label}: the card (about ${Math.round(lay.height)} px tall) is taller than the split panel (${Math.round(panelH)} px) allows; shorten its text or raise split.panelH`);
  }
  if (!explicitY) {
    props.y = (lay?.height != null ? Math.max(margin, Math.round((panelH - lay.height) / 2)) : margin) + offset;
  } else if (lay?.height != null && Number(props.y) - offset + lay.height > panelH) {
    warnings.push(`${label}: y ${props.y} + card height ${Math.round(lay.height)} runs past the split panel (${Math.round(panelH)} px); remove y to centre it in the panel`);
  }
  return { props, warnings };
}
