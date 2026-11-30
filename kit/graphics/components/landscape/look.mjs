// Shared pieces for the landscape (lf-*) cards: where a card sits inside the title-safe box, the
// panel classes that carry the look's shape, the one place every motion is defined, and the
// plain-English prop checks. Not a component itself (index.mjs registers only the cards).
//
// Everything visual comes from the brand's long-form look: ctx.look for shape / motion / positions,
// and the --lf-* CSS variables (styles/landscape.css) for colours, fonts, radius, border and blur.
// Sizes are design px on the 1920-wide grid and go through ctx.u().

export const CORNERS = ['bl', 'br', 'tl', 'tr'];
export const SIDES = ['left', 'right'];

const oneOf = (list) => {
  const qs = list.map((v) => `"${v}"`);
  return qs.length > 1 ? `${qs.slice(0, -1).join(', ')} or ${qs.at(-1)}` : qs[0];
};

// Fields every lf card shares: it only draws on landscape timelines and loads styles/landscape.css.
export const lfBase = (short) => ({ orientation: 'landscape', file: `landscape/${short}.mjs` });

// --- placement -------------------------------------------------------------------------------

// How far a card stays in from the title-safe edge: the look's blur (its glow / shadow reaches that
// far), never less than 8 design px. `blur: false` for cards that draw no glow (the end screen).
export function inset(ctx, { blur = true } = {}) {
  const b = blur ? Number(ctx.look.panel.blur) || 0 : 0;
  return Math.max(ctx.u(8), ctx.u(b));
}

// The positioning box: the title-safe box, padded by inset(); `at` aligns the card inside it
// (bl br tl tr = corners, left / right = middle of a side, centre).
export function area(ctx, at, inner, opts) {
  const ts = ctx.titleSafe;
  return `<div class="lf-area lf-at-${at}" style="left:${ts.x}px;top:${ts.y}px;width:${ts.w}px;height:${ts.h}px;padding:${inset(ctx, opts)}px">
${inner}
</div>`;
}

// The card panel: shape from the look (box, pill, bar or none). `short` marks one-line cards, where
// a pill becomes fully round.
// data-lf-fit marks it for the fit step (LF_FIT_JS): text that would overflow is scaled down.
export function card(ctx, cls, inner, { short = false, style = '' } = {}) {
  return `<div class="lf-card lf-shape-${ctx.look.panel.shape} ${cls}${short ? ' lf-short' : ''}" data-lf-fit${style ? ` style="${style}"` : ''}>${inner}</div>`;
}

// The fit step, added once to every page with an lf card (build.mjs). Each [data-lf-fit] box is
// measured in the page; while its content is wider or taller than the box, --lf-fit (which every lf
// font size is multiplied by, see landscape.css) steps down, to a floor of 0.3. So long text shrinks
// instead of being cut off or spilling out of the title-safe box. Layout sizes (scrollWidth,
// clientWidth) ignore GSAP transforms, so the entry tweens never fool it. It runs when the page loads
// and again once the fonts are in (the fonts change the text's size).
// Text that changes over time (a count-up) carries data-lf-final and data-lf-start: the box is sized
// with the final text in place, that text's width is then locked (min-width), and the start text goes
// back in, so the first frame shows the start value and the box never grows while it counts.
export const LF_FIT_JS = `function __lfFit(){document.querySelectorAll('[data-lf-fit]').forEach(function(el){var live=el.querySelectorAll('[data-lf-final]');live.forEach(function(n){n.style.minWidth='';n.textContent=n.getAttribute('data-lf-final');});var s=1;el.style.setProperty('--lf-fit','1');var over=function(){return el.scrollWidth>el.clientWidth+1||el.scrollHeight>el.clientHeight+1;};while(over()&&s>0.3){s=Math.round((s-0.03)*100)/100;el.style.setProperty('--lf-fit',String(s));}live.forEach(function(n){n.style.minWidth=(n.offsetWidth+1)+'px';n.textContent=n.getAttribute('data-lf-start');});});}
__lfFit();
if(document.fonts&&document.fonts.ready)document.fonts.ready.then(__lfFit);`;

// Corner rule, so the three corner cards never share a corner:
//   lf-name       the look's name corner (positions.name)
//   lf-correction same side as the name, the other vertical corner
//   lf-price      the corner diagonal from the name
// props.corner overrides any of them for one card.
export const nameCorner = (ctx, p) => p.corner ?? ctx.look.positions.name;
export const flipCorner = (corner) => ({ b: 't', t: 'b' })[corner[0]] + corner[1];
export const diagonalCorner = (corner) => flipCorner(corner)[0] + ({ l: 'r', r: 'l' })[corner[1]];
// The side opposite the name (spec panel), or props.side.
export const otherSide = (ctx, p) => p.side ?? (ctx.look.positions.name[1] === 'l' ? 'right' : 'left');
// Which way a card enters from, for slide: the side it sits on.
export const fromFor = (at) => (at.endsWith('l') || at === 'left' ? 'left' : at.endsWith('r') || at === 'right' ? 'right' : 'up');

// --- motion ----------------------------------------------------------------------------------

// Clip boxes for wipe and draw. Insets of -100% leave a whole card's size of room on every side, so
// the panel's glow is never cut off once the card is in.
const OPEN = 'inset(-100% -100% -100% -100%)';
const CLIP = {
  fromLeft: 'inset(-100% 200% -100% -100%)',
  fromRight: 'inset(-100% -100% -100% 200%)',
  fromTop: 'inset(-100% -100% 200% -100%)',
  toTop: 'inset(200% -100% -100% -100%)',
};

// GSAP statements for one target: enter at `start`, the inner .lf-in parts follow in a short
// stagger, leave with tl.exit at `end`. The look's motion picks the variant:
//   slide: in from the side the card sits on (up from below when centred)
//   fade:  opacity only
//   pop:   scales up from 0.7 with a little overshoot
//   wipe:  revealed left to right (right to left for cards on the right), wiped off the same way
//   draw:  revealed top to bottom, the parts drawn in one by one, rolled up to leave
// `exit: false` keeps the card on screen to its last frame (the end screen).
export function motion(ctx, target, start, end, { from = 'up', parts = true, exit: leaves = true } = {}) {
  const { u, q, look } = ctx;
  const len = Math.max(0.3, end - start);
  const dIn = Math.min(0.45, len / 3);
  const dOut = Math.min(0.3, len / 4);
  const at = q(start);
  const outAt = q(end - dOut);
  const dir = from === 'right' ? 1 : -1;
  const js = [];
  const fromTo = (a, b) => js.push(`tl.fromTo(${JSON.stringify(target)}, ${a}, ${b}, ${at});`);
  const exit = (b) => { if (leaves) js.push(`tl.exit(${JSON.stringify(target)}, ${b}, ${outAt});`); };
  switch (look.motion) {
    case 'slide': {
      const axis = from === 'up' ? 'y' : 'x';
      const off = from === 'up' ? u(60) : dir * u(90);
      fromTo(`{${axis}:${off}, opacity:0}`, `{${axis}:0, opacity:1, duration:${dIn}, ease:"power3.out"}`);
      exit(`{${axis}:${off}, opacity:0, duration:${dOut}, ease:"power2.in"}`);
      break;
    }
    case 'pop':
      fromTo('{scale:0.7, opacity:0}', `{scale:1, opacity:1, duration:${dIn}, ease:"back.out(2.2)"}`);
      exit(`{scale:0.85, opacity:0, duration:${dOut}, ease:"power2.in"}`);
      break;
    case 'wipe': {
      const [a, b] = from === 'right' ? [CLIP.fromRight, CLIP.fromLeft] : [CLIP.fromLeft, CLIP.fromRight];
      fromTo(`{clipPath:"${a}"}`, `{clipPath:"${OPEN}", duration:${Math.min(0.55, len / 3)}, ease:"power3.inOut"}`);
      exit(`{clipPath:"${b}", duration:${dOut}, ease:"power2.in"}`);
      break;
    }
    case 'draw':
      fromTo(`{clipPath:"${CLIP.fromTop}"}`, `{clipPath:"${OPEN}", duration:${Math.min(0.6, len / 3)}, ease:"power1.inOut"}`);
      exit(`{clipPath:"${CLIP.toTop}", duration:${dOut}, ease:"power2.in"}`);
      break;
    default: // fade
      fromTo('{opacity:0}', `{opacity:1, duration:${Math.min(0.5, len / 3)}, ease:"power1.out"}`);
      exit(`{opacity:0, duration:${dOut}, ease:"power1.in"}`);
  }
  if (parts) {
    const stagger = look.motion === 'draw' ? 0.12 : 0.06;
    const lift = look.motion === 'fade' ? 0 : u(14);
    js.push(`tl.fromTo(${JSON.stringify(`${target} .lf-in`)}, {opacity:0, y:${lift}}, {opacity:1, y:0, duration:0.3, ease:"power2.out", stagger:${stagger}}, ${q(start + dIn * 0.5)});`);
  }
  return js;
}

// A number that counts up from 0 to `value` in the brand locale, written into `selector`. The tween
// starts with the card (`start`), so it writes the start value from the first visible frame; it holds
// at 0 for `hold` seconds while the card comes in, then rises over `duration` (power2.out).
export function countUp(ctx, selector, value, { decimals, start, hold = 0.25, duration = 0.9 }) {
  const { q, jsLiteral, brand } = ctx;
  const total = Number((hold + duration).toFixed(4));
  const f = Number((hold / total).toFixed(4));
  return `(function(){const o={v:0};const el=document.querySelector(${jsLiteral(selector)});tl.to(o,{v:${value},duration:${total},ease:function(p){return p<=${f}?0:1-Math.pow(1-(p-${f})/${Number((1 - f).toFixed(4))},2);},onUpdate:function(){el.textContent=o.v.toLocaleString(${jsLiteral(brand.locale)},{minimumFractionDigits:${decimals},maximumFractionDigits:${decimals}});}},${q(start)});})();`;
}

export const decimalsOf = (v) => (String(v).split('.')[1] || '').length;
export const formatNum = (v, decimals, locale) => Number(v).toLocaleString(locale, { minimumFractionDigits: decimals, maximumFractionDigits: decimals });

// --- prop checks -----------------------------------------------------------------------------

// Length caps: past these a card can't stay readable even after the fit step, so validation stops it.
export function capText(v, max, what) {
  if (v == null) return [];
  const n = [...String(v)].length;
  return n > max ? [`${what} is long (${n} characters): keep it to ${max} characters or fewer so it fits on screen.`] : [];
}

export const isText = (v) => (typeof v === 'string' && v.trim() !== '') || Number.isFinite(v);

export function enumProp(p, key, list) {
  return p[key] == null || list.includes(p[key]) ? [] : [`"${key}" must be one of ${oneOf(list)}, got ${JSON.stringify(p[key])}`];
}

// A list prop with min..max entries; `what` names the entries ("rows", "points").
export function listProp(list, key, min, max, what) {
  const span = min === max ? `${min}` : max - min === 1 ? `${min} or ${max}` : `${min} to ${max}`;
  if (!Array.isArray(list)) return [`"${key}" needs ${span} ${what} (a list)`];
  if (list.length < min || list.length > max) return [`"${key}" needs ${span} ${what}, got ${list.length}`];
  return [];
}

export function wholeNumber(p, key) {
  const v = p[key];
  return Number.isInteger(v) && v >= 1 ? [] : [`"${key}" must be a whole number, 1 or more, got ${JSON.stringify(v)}`];
}
