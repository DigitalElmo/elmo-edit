// Countdown dial: a ring that drains and whole-second digits that count down.
// Digits show seconds, seconds-1 ... 1 (one per second, from the item start) and then 0 once the
// count finishes. Each digit is a seek-safe tl.set. If the item runs past the count, a "done" stamp
// pops at 0 (doneLabel; set it to "" to turn the stamp off); the ring stays drained.
// The last few seconds switch to the alert colour (an overlay ring fades in, no colour tween) and
// the dial pulses on each second.
// props: seconds (required, whole number 1 to 600), label (small line above the digits), sub (small
// line below), unit (default "s"), doneLabel (default "Done"), side ('right' default | 'left'),
// y (canvas px; default design 240). A warning is printed when the item is shorter than the count.
import { finiteProp, strictNum } from '../engine/accent.mjs';

const SIZE = 400;
const CIRC = Number((2 * Math.PI * 160).toFixed(2));

export default {
  name: 'timer',
  summary: 'Countdown dial that drains with whole-second digits and an optional done stamp.',
  track: 9,
  requires: ['seconds'],
  defaults: { unit: 's', doneLabel: 'Done', side: 'right' },
  validate(p) {
    const errs = [];
    const s = Number(p.seconds);
    if (!(strictNum(p.seconds) && Number.isInteger(s) && s >= 1 && s <= 600)) errs.push('"seconds" must be a whole number from 1 to 600');
    if (!['left', 'right'].includes(p.side)) errs.push('"side" must be "left" or "right"');
    errs.push(...finiteProp(p, 'y', { what: 'a canvas y in px' }));
    return errs;
  },
  render(item, ctx) {
    const { props: p, start, end } = item;
    const { u, q, esc, sel, W, SAFE_L, SAFE_W } = ctx;
    const seconds = Number(p.seconds);
    const y = p.y ?? u(240);
    const warnLen = Math.min(5, Math.ceil(seconds / 2));
    const warnFrom = seconds - warnLen;
    const hasDone = Boolean(p.doneLabel) && end - start > seconds + 0.4;
    const warnings = [];
    if (end - start < seconds - 1e-6) warnings.push(`item ${item.idx} (timer): the countdown of ${seconds}s is cut off because the item runs only ${Number((end - start).toFixed(2))}s`);
    const js = [`tl.fromTo("${sel} .tm", {scale:0.5, opacity:0, rotation:-12}, {scale:1, opacity:1, rotation:0, duration:0.45, ease:"back.out(2)"}, ${q(start)});`];
    for (let k = 0; k <= seconds; k++) js.push(`tl.set("${sel} .tm-digits", {textContent:"${seconds - k}"}, ${q(start + k)});`);
    js.push(`tl.fromTo("${sel} .tm-ring", {attr:{"stroke-dashoffset":0}}, {attr:{"stroke-dashoffset":${-CIRC}}, duration:${seconds}, ease:"none"}, ${q(start)});`);
    js.push(`tl.fromTo("${sel} .tm-ring-warn", {attr:{"stroke-dashoffset":0}}, {attr:{"stroke-dashoffset":${-CIRC}}, duration:${seconds}, ease:"none"}, ${q(start)});`);
    js.push(`tl.fromTo("${sel} .tm-ring-warn", {opacity:0}, {opacity:1, duration:0.3, ease:"none"}, ${q(start + warnFrom)});`);
    for (let k = Math.max(1, warnFrom); k < seconds; k++) {
      js.push(`tl.to("${sel} .tm", {scale:1.06, duration:0.12, ease:"power2.out"}, ${q(start + k)});`);
      js.push(`tl.to("${sel} .tm", {scale:1, duration:0.25, ease:"power2.in"}, ${q(start + k + 0.12)});`);
    }
    if (hasDone) {
      js.push(`tl.to("${sel} .tm-ring, ${sel} .tm-ring-warn", {opacity:0, duration:0.15}, ${q(start + seconds)});`);
      js.push(`tl.to("${sel} .tm-face", {opacity:0.25, duration:0.2}, ${q(start + seconds)});`);
      js.push(`tl.fromTo("${sel} .tm-done", {xPercent:-50, yPercent:-50, rotation:-8, scale:0, opacity:0}, {xPercent:-50, yPercent:-50, rotation:-8, scale:1, opacity:1, duration:0.35, ease:"back.out(3)"}, ${q(start + seconds)});`);
    }
    js.push(`tl.exit("${sel} .tm", {scale:0.5, opacity:0, duration:0.3, ease:"back.in(2)"}, ${q(end - 0.3)});`);
    const len = String(seconds).length;
    const digitSize = u(Math.min(96, Math.floor(200 / (len * 0.6))));
    // Inside the safe box (the dial's shadow is inside its own box): left edge = SAFE_L, right edge = SAFE_L + SAFE_W.
    const side = p.side === 'left' ? `left:${SAFE_L}px` : `right:${W - SAFE_L - SAFE_W}px`;
    const html = `<div class="tm" style="top:${y}px;${side};width:${u(SIZE)}px;height:${u(SIZE)}px">
  <svg class="tm-dial" viewBox="0 0 ${SIZE} ${SIZE}" width="${u(SIZE)}" height="${u(SIZE)}" aria-hidden="true">
    <circle class="tm-shadow" cx="212" cy="212" r="186" />
    <circle class="tm-face-bg" cx="200" cy="200" r="186" stroke-width="6" />
    <circle class="tm-track" cx="200" cy="200" r="160" fill="none" stroke-width="22" />
    <circle class="tm-ring" cx="200" cy="200" r="160" fill="none" stroke-width="22" stroke-linecap="round" stroke-dasharray="${CIRC}" stroke-dashoffset="0" transform="rotate(-90 200 200)" />
    <circle class="tm-ring-warn" cx="200" cy="200" r="160" fill="none" stroke-width="22" stroke-linecap="round" stroke-dasharray="${CIRC}" stroke-dashoffset="0" opacity="0" transform="rotate(-90 200 200)" />
  </svg>
  <div class="tm-face">
    ${p.label ? `<span class="tm-label">${esc(p.label)}</span>` : ''}
    <div class="tm-row" style="font-size:${digitSize}px"><span class="tm-digits">${seconds}</span>${p.unit ? `<span class="tm-unit">${esc(p.unit)}</span>` : ''}</div>
    ${p.sub ? `<span class="tm-label">${esc(p.sub)}</span>` : ''}
  </div>
  ${hasDone ? `<div class="tm-done">${esc(p.doneLabel)}</div>` : ''}
</div>`;
    return { html, js: js.join('\n'), warnings };
  },
};
