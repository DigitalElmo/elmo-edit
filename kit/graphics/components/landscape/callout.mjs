// Long-form callout: up to three pointer labels, each a dot on the thing (x, y), a line drawn out to
// a label with an optional value. Labels go towards the middle of the frame and above the dot (below
// when there is no room), always inside the title-safe box. Points appear one after another.
// props: points (1 to 3 of { x, y, label (up to 32 characters), value (up to 16) }). x and y are
// positions on the 1920x1080 frame (the kit scales them for 4K), kept 40 px inside the timeline's
// title-safe box: with the standard box, x 136 to 1784 and y 94 to 986.
// Landscape timelines only; colours, fonts, shape and motion come from the brand's long-form look.
import { lfBase, motion, inset, listProp, isText, capText } from './look.mjs';
import { LANDSCAPE } from '../../engine/scale.mjs';

const MARGIN = 40; // design px a point keeps inside the title-safe box

// Allowed x and y ranges for points, in px of the 1920x1080 frame, from the timeline's title-safe box
// (canvas px, so divided by K = width / 1920).
export function pointLimits(T) {
  const K = Number(T?.width) > 0 ? Number(T.width) / LANDSCAPE.width : 1;
  const ts = T?.zones?.titleSafe ?? { x: LANDSCAPE.titleSafe.x * K, y: LANDSCAPE.titleSafe.y * K, w: LANDSCAPE.titleSafe.w * K, h: LANDSCAPE.titleSafe.h * K };
  const r = (v) => Math.round(v);
  return {
    x: [r(ts.x / K + MARGIN), r((ts.x + ts.w) / K - MARGIN)],
    y: [r(ts.y / K + MARGIN), r((ts.y + ts.h) / K - MARGIN)],
  };
}

export default {
  name: 'lf-callout',
  ...lfBase('callout'),
  summary: 'Long-form callout: up to three dots on the picture with lines out to labels and values.',
  track: 6,
  requires: ['points'],
  defaults: {},
  validate(p, T) {
    const errs = listProp(p.points, 'points', 1, 3, 'points');
    if (errs.length) return errs;
    const { x: X, y: Y } = pointLimits(T);
    p.points.forEach((pt, i) => {
      if (!(Number.isFinite(pt?.x) && pt.x >= X[0] && pt.x <= X[1])) errs.push(`points[${i}].x must be a number from ${X[0]} to ${X[1]} (inside the title-safe area of the 1920-wide frame), got ${JSON.stringify(pt?.x)}`);
      if (!(Number.isFinite(pt?.y) && pt.y >= Y[0] && pt.y <= Y[1])) errs.push(`points[${i}].y must be a number from ${Y[0]} to ${Y[1]} (inside the title-safe area of the 1080-high frame), got ${JSON.stringify(pt?.y)}`);
      if (!isText(pt?.label)) errs.push(`points[${i}] needs a "label"`);
      errs.push(...capText(pt?.label, 32, `That callout label (point ${i + 1})`), ...capText(pt?.value, 16, `That callout value (point ${i + 1})`));
    });
    return errs;
  },
  render(item, ctx) {
    const { props: p, start, end } = item;
    const { esc, sel, u, q, W, H, look, titleSafe: ts } = ctx;
    const pad = inset(ctx);
    const L = ts.x + pad;
    const R = ts.x + ts.w - pad;
    const T = ts.y + pad;
    const B = ts.y + ts.h - pad;
    const js = [];
    const lines = [];
    const labels = [];
    p.points.forEach((pt, i) => {
      const px = u(pt.x);
      const py = u(pt.y);
      const dir = px < W / 2 ? 1 : -1;
      const ax = px + dir * u(60);
      const lh = u(pt.value != null && pt.value !== '' ? 130 : 86);
      // Above the dot when the label fits there, else below; when neither fits, whichever has more room.
      const roomAbove = py - u(70) - T;
      const roomBelow = B - (py + u(70));
      const above = roomAbove >= lh || (roomBelow < lh && roomAbove >= roomBelow);
      const ly = above ? py - u(70) : py + u(70);
      // max-width / max-height are the room left inside titleSafe; the fit step shrinks the text to fit them.
      const pos = [
        dir > 0 ? `left:${ax}px` : `right:${W - ax}px`,
        above ? `bottom:${H - ly}px` : `top:${ly}px`,
        `max-width:${dir > 0 ? R - ax : ax - L}px`,
        `max-height:${Math.max(0, above ? roomAbove : roomBelow)}px`,
      ].join(';');
      lines.push(`<polyline class="lf-co-line lf-co-line-${i}" points="${px},${py} ${ax},${ly}" pathLength="1" />`);
      lines.push(`<circle class="lf-co-ring lf-co-dot-${i}" cx="${px}" cy="${py}" r="${u(22)}" /><circle class="lf-co-dot lf-co-dot-${i}" cx="${px}" cy="${py}" r="${u(9)}" />`);
      labels.push(`<div class="lf-co-label lf-card lf-shape-${look.panel.shape} lf-short lf-co-${i}${dir < 0 ? ' lf-co-end' : ''}" data-lf-fit style="${pos}"><div class="lf-co-l lf-in">${esc(pt.label)}</div>${pt.value != null && pt.value !== '' ? `<div class="lf-co-v lf-in">${esc(pt.value)}</div>` : ''}</div>`);
      const t = start + i * 0.3;
      js.push(`tl.fromTo("${sel} .lf-co-dot-${i}", {scale:0, transformOrigin:"50% 50%"}, {scale:1, duration:0.25, ease:"back.out(2.5)"}, ${q(t)});`);
      js.push(`tl.fromTo("${sel} .lf-co-line-${i}", {strokeDashoffset:1}, {strokeDashoffset:0, duration:0.3, ease:"power2.out"}, ${q(t + 0.15)});`);
      js.push(...motion(ctx, `${sel} .lf-co-${i}`, t + 0.35, end, { from: dir > 0 ? 'left' : 'right' }));
    });
    js.push(`tl.exit("${sel} .lf-co-svg", {opacity:0, duration:0.25, ease:"power1.in"}, ${q(end - 0.25)});`);
    const html = `<svg class="lf-co-svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" aria-hidden="true">${lines.join('')}</svg>
${labels.join('\n')}`;
    return { html, js: js.join('\n') };
  },
};
