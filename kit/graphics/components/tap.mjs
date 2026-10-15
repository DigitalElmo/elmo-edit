// Tap highlight for screen recordings: a highlight ring locks onto the button about to be pressed,
// a tap ripple fires at `tap`, and the ring lets go when the screen changes.
// props: box (required; [x, y, w, h] in CANVAS px), tap (abs s; default end - 0.25), radius (design px, 22),
// pad (design px, 10).
export default {
  name: 'tap',
  summary: 'Tap highlight for screen recordings: a ring locks onto a button and ripples on the tap.',
  track: 9,
  requires: ['box'],
  defaults: { radius: 22, pad: 10 },
  validate(p) {
    const b = p.box;
    if (!Array.isArray(b) || b.length !== 4 || !b.every((v) => Number.isFinite(v))) return ['"box" must be [x, y, width, height] in canvas pixels'];
    const errs = b[2] > 0 && b[3] > 0 ? [] : ['"box" width and height must be above 0'];
    for (const k of ['pad', 'radius']) if (!Number.isFinite(Number(p[k])) || p[k] === null || p[k] === '' || Number(p[k]) < 0) errs.push(`"${k}" must be a number, 0 or more`);
    if (p.tap != null && !Number.isFinite(p.tap)) errs.push('"tap" must be a number of seconds');
    return errs;
  },
  render(item, ctx) {
    const { props: p, start, end } = item;
    const { u, q, sel } = ctx;
    const [bx, by, bw, bh] = p.box;
    const pad = u(p.pad);
    const r = u(p.radius);
    const tapAt = p.tap ?? end - 0.25;
    const x = bx - pad;
    const y = by - pad;
    const w = bw + 2 * pad;
    const h = bh + 2 * pad;
    const warnings = [];
    if (tapAt < start || tapAt > end) warnings.push(`item ${item.idx} (tap): tap time ${tapAt}s is outside the item (${start}s to ${end}s)`);
    const js = [`tl.fromTo("${sel} .tp-ring", {opacity:0, scale:1.35}, {opacity:1, scale:1, duration:0.22, ease:"back.out(1.8)"}, ${q(start)});`];
    const pulses = Math.floor((tapAt - start - 0.3) / 0.5);
    // pulses * 2 - 1 is odd, so the yoyo ends back at rest.
    if (pulses >= 1) js.push(`tl.fromTo("${sel} .tp-ring", {scale:1}, {scale:1.04, duration:0.25, ease:"sine.inOut", yoyo:true, repeat:${pulses * 2 - 1}, immediateRender:false}, ${q(start + 0.25)});`);
    js.push(`tl.fromTo("${sel} .tp-dot", {opacity:0.7, scale:0.3}, {opacity:0, scale:1.5, duration:0.4, ease:"power2.out", immediateRender:false}, ${q(tapAt)});`);
    js.push(`tl.fromTo("${sel} .tp-ring", {scale:1}, {scale:0.94, duration:0.08, ease:"power2.out", yoyo:true, repeat:1, immediateRender:false}, ${q(tapAt)});`);
    js.push(`tl.fromTo("${sel} .tp-fill", {opacity:0}, {opacity:0.25, duration:0.08, ease:"none", yoyo:true, repeat:1, immediateRender:false}, ${q(tapAt)});`);
    js.push(`tl.exit("${sel} .tp-ring", {opacity:0, duration:0.14, ease:"power1.in"}, ${q(end - 0.14)});`);
    const d = Math.round(Math.min(Math.max(w, h) * 0.5, u(190)));
    const html = `<div class="tp-ring" style="left:${x}px;top:${y}px;width:${w}px;height:${h}px;border-radius:${r}px"><div class="tp-fill" style="border-radius:${Math.max(0, r - u(6))}px"></div></div>
<div class="tp-dot" style="left:${Math.round(bx + bw / 2 - d / 2)}px;top:${Math.round(by + bh / 2 - d / 2)}px;width:${d}px;height:${d}px"></div>`;
    return { html, js: js.join('\n'), warnings };
  },
};
