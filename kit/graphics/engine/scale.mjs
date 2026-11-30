// The look is designed on a fixed-width grid: 1080 wide for vertical reels, 1920 wide for
// landscape (long-form YouTube). One factor K = width / design width scales it to the real
// canvas: every design px in CSS and in component code goes through u().
// Position props written in a timeline (x, y, zones, captions.y) are canvas px, used as-is.
export const DESIGN_WIDTH = 1080;
export const DESIGN_WIDTH_LANDSCAPE = 1920;

// Landscape (long-form YouTube) layout on the 1920 design grid, scaled by K = width / 1920.
// titleSafe is the broadcast title-safe box (5% in from each edge); every landscape card stays inside it.
// Card zones are card-top y values like the vertical ones: top = the title-safe top, center = the top
// of a card about half the frame tall and centred, lower = the top of the lower-third band.
// Captions are off by default: long-form captions go to YouTube as an .srt, not burned in.
export const LANDSCAPE = Object.freeze({
  width: 1920,
  height: 1080,
  titleSafe: Object.freeze({ x: 96, y: 54, w: 1728, h: 972 }),
  cardZone: Object.freeze({ top: 54, center: 270, lower: 756 }),
  captionY: 880,
  captionSize: 64,
});

// The design grid width for an orientation: 1920 for 'landscape', 1080 for anything else.
export const designWidthFor = (orientation) => (orientation === 'landscape' ? DESIGN_WIDTH_LANDSCAPE : DESIGN_WIDTH);

// `height` is accepted for symmetry but K follows the width only.
export function makeScale({ width, fps = 30, orientation } = {}) {
  const designWidth = designWidthFor(orientation);
  const K = Number(width ?? designWidth) / designWidth;
  const u = (v) => Math.round(Number(v) * K);
  // Snap a time in seconds to the nearest frame, kept to 4 decimals for stable HTML.
  const q = (t) => Number((Math.round(Number(t) * fps) / fps).toFixed(4));
  return { K, u, q, designWidth };
}

// Multiply every px value in a CSS string by K (CSS is authored on the design grid).
export function scaleCss(css, u) {
  return css.replace(/(-?\d*\.?\d+)px/g, (_, n) => `${u(n)}px`);
}
