// The look is designed on a 1080-wide grid. One factor K = width / 1080 scales it to the
// real canvas: every design px in CSS and in component code goes through u().
// Position props written in a timeline (x, y, zones, captions.y) are canvas px, used as-is.
export const DESIGN_WIDTH = 1080;

export function makeScale({ width = DESIGN_WIDTH, fps = 30 } = {}) {
  const K = Number(width) / DESIGN_WIDTH;
  const u = (v) => Math.round(Number(v) * K);
  // Snap a time in seconds to the nearest frame, kept to 4 decimals for stable HTML.
  const q = (t) => Number((Math.round(Number(t) * fps) / fps).toFixed(4));
  return { K, u, q };
}

// Multiply every px value in a CSS string by K (CSS is authored on the 1080 grid).
export function scaleCss(css, u) {
  return css.replace(/(-?\d*\.?\d+)px/g, (_, n) => `${u(n)}px`);
}
