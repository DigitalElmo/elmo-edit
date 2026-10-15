// A-or-B end card.
// props: choices (required, exactly two strings), tag, cta (call-to-action line; omit for none),
// orLabel (text between the choices, default "OR"),
// y (default zones.center).
import { oddRepeat } from '../engine/html.mjs';

export default {
  name: 'poll',
  summary: 'A-or-B end card with two choices and an optional call-to-action line.',
  track: 7,
  requires: ['choices'],
  defaults: { orLabel: 'OR' },
  validate(p) {
    return Array.isArray(p.choices) && p.choices.length === 2 && p.choices.every((c) => c != null && c !== '')
      ? [] : ['"choices" must be a list of exactly two texts'];
  },
  render(item, ctx) {
    const { props: p, start, end } = item;
    const { u, q, esc, sel, zones, icons } = ctx;
    const y = p.y ?? zones.center;
    const js = [];
    if (p.tag) js.push(`tl.fromTo("${sel} .pl-tag", {opacity:0, scale:0.6, rotation:-12}, {opacity:1, scale:1, rotation:-4, duration:0.24, ease:"back.out(2.2)"}, ${q(start)});`);
    js.push(`tl.fromTo("${sel} .pl-choice", {opacity:0, x:${u(-70)}}, {opacity:1, x:0, duration:0.22, ease:"power3.out", stagger:0.12}, ${q(start + 0.1)});`);
    js.push(`tl.fromTo("${sel} .pl-or", {opacity:0, scale:0.5}, {opacity:1, scale:1, duration:0.18, ease:"power3.out"}, ${q(start + 0.2)});`);
    if (p.cta) {
      js.push(`tl.fromTo("${sel} .pl-cta", {opacity:0, y:${u(20)}}, {opacity:1, y:0, duration:0.2, ease:"power3.out"}, ${q(start + 0.45)});`);
      js.push(`tl.fromTo("${sel} .pl-arrow", {y:${u(-6)}}, {y:${u(6)}, duration:0.45, ease:"sine.inOut", yoyo:true, repeat:${oddRepeat((end - start - 0.8) / 0.45)}}, ${q(start + 0.65)});`);
    }
    const choice = (text, key, cls) => `<div class="pl-choice"><div class="pl-key${cls}">${key}</div><div class="pl-txt">${esc(text)}</div></div>`;
    const html = `<div class="pl-wrap" style="top:${y}px">
  <div class="pl">
    ${p.tag ? `<div class="pl-tag sticker-sm">${esc(p.tag)}</div>` : ''}
    ${choice(p.choices[0], 'A', '')}
    <div class="pl-or">${esc(p.orLabel)}</div>
    ${choice(p.choices[1], 'B', ' pl-key-b')}
    ${p.cta ? `<div class="pl-cta"><span>${esc(p.cta)}</span><span class="pl-arrow">${icons.arrowDown}</span></div>` : ''}
  </div>
</div>`;
    return { html, js: js.join('\n') };
  },
};
