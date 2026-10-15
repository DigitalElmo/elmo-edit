// Shared by the accent pack (gtatitle, wanted, mission): the accent font is brand.fonts.accent
// (--f-accent). A brand without one falls back to the display font and the build says so.
export function accentFont(item, name, brand) {
  const has = typeof brand?.fonts?.accent?.family === 'string' && brand.fonts.accent.family.trim() !== '';
  return {
    style: has ? '' : ';--f-accent:var(--f-display)',
    warnings: has ? [] : [`item ${item.idx} (${name}): the brand has no accent font; using the display font instead`],
  };
}

// A "must be a finite number" check shared by validate() hooks; returns [] when the prop is absent.
export const finiteProp = (p, key, { min = -Infinity, max = Infinity, what = 'a number' } = {}) =>
  p[key] == null || (Number.isFinite(Number(p[key])) && Number(p[key]) >= min && Number(p[key]) <= max)
    ? [] : [`"${key}" must be ${what}`];

// A number given as a number or a numeric string. Booleans, null, empty strings and arrays are rejected
// (Number(true) would otherwise pass as 1).
export const strictNum = (v) => (typeof v === 'number' || (typeof v === 'string' && v.trim() !== '')) && Number.isFinite(Number(v));
