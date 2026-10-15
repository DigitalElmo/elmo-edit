// Colour names a timeline may use. Every name resolves to a brand CSS custom property,
// so no colour value ever lives in component code.
export const COLOR_TOKENS = ['ink', 'primary', 'highlight', 'alert', 'good', 'paper', 'key', 'text'];
// Names used by older timelines, mapped onto the brand roles.
export const COLOR_ALIASES = { navy: 'ink', cobalt: 'primary', yellow: 'highlight', orange: 'alert', green: 'good', white: 'text' };

export function colorToken(name) {
  const n = String(name ?? '').trim().toLowerCase();
  if (COLOR_TOKENS.includes(n)) return n;
  return COLOR_ALIASES[n] ?? null;
}

export function colorVar(name) {
  const t = colorToken(name);
  return t ? `var(--${t})` : null;
}
