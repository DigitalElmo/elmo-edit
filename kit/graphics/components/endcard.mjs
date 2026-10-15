// Keyword call to action: VERB "KEYWORD" (keyword in a highlight sticker), then an optional sub-line
// and a bouncing arrow.
// props: keyword (required), verb (default brand.endcard.verb), sub (default brand.endcard.sub),
// quotes (false drops the curly quotes), verbSize / keywordSize (design px), tag, rotate (deg,
// default -4), y (default zones.center).
import { oddRepeat } from '../engine/html.mjs';

export default {
  name: 'endcard',
  summary: 'Closing call to action: VERB "KEYWORD" in a highlight sticker with a bouncing arrow (Full edits).',
  track: 7,
  requires: ['keyword'],
  defaults: { rotate: -4 },
  render(item, ctx) {
    const { props: p, start, end } = item;
    const { u, q, esc, sel, zones, brand, icons } = ctx;
    const verb = p.verb ?? brand.endcard?.verb;
    if (!verb) throw new Error(`item ${item.idx} (endcard): no verb. Pass props.verb or set endcard.verb in the brand.`);
    const sub = p.sub ?? brand.endcard?.sub ?? '';
    const y = p.y ?? zones.center;
    const js = [
      `tl.fromTo("${sel} .kw-slab", {opacity:0, scale:1.25, y:${u(-20)}}, {opacity:1, scale:1, y:0, duration:0.2, ease:"power3.out"}, ${q(start)});`,
      `tl.fromTo("${sel} .kw-word", {opacity:0, scale:0.2, rotation:-22}, {opacity:1, scale:1, rotation:${Number(p.rotate)}, duration:0.34, ease:"back.out(2.4)"}, ${q(start + 0.16)});`,
    ];
    if (p.tag) js.push(`tl.fromTo("${sel} .ec-tag", {opacity:0, scale:0.6, rotation:-12}, {opacity:1, scale:1, rotation:-4, duration:0.24, ease:"back.out(2.2)"}, ${q(start + 0.05)});`);
    js.push(`tl.fromTo("${sel} .ec-cta", {opacity:0, y:${u(20)}}, {opacity:1, y:0, duration:0.2, ease:"power3.out"}, ${q(start + 0.45)});`);
    // Pulse and arrow are yoyo tweens: odd repeat counts (oddRepeat) make them finish at rest.
    const span = end - start - 1.0;
    if (span > 0.9) js.push(`tl.fromTo("${sel} .kw-pulse", {scale:1}, {scale:1.06, duration:0.45, ease:"sine.inOut", yoyo:true, repeat:${oddRepeat(span / 0.45 - 1)}}, ${q(start + 0.6)});`);
    js.push(`tl.fromTo("${sel} .ec-arrow", {y:${u(-6)}}, {y:${u(6)}, duration:0.45, ease:"sine.inOut", yoyo:true, repeat:${oddRepeat((end - start - 0.8) / 0.45)}}, ${q(start + 0.65)});`);
    const kw = esc(p.keyword);
    const html = `<div class="ec-wrap" style="top:${y}px">
  <div class="ec kw">
    ${p.tag ? `<div class="ec-tag sticker-sm">${esc(p.tag)}</div>` : ''}
    <div class="kw-slab"><div class="kw-verb"${p.verbSize ? ` style="font-size:${u(p.verbSize)}px"` : ''}>${esc(verb)}</div></div>
    <div class="kw-pulse"><div class="kw-word"${p.keywordSize ? ` style="font-size:${u(p.keywordSize)}px"` : ''}>${p.quotes === false ? kw : `&ldquo;${kw}&rdquo;`}</div></div>
    <div class="ec-cta">${sub ? `<span>${esc(sub)}</span>` : ''}<span class="ec-arrow">${icons.arrowDown}</span></div>
  </div>
</div>`;
    return { html, js: js.join('\n') };
  },
};
