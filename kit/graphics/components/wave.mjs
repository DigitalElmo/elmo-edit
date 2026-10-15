// Voice clip card: a live waveform driven by the clip's baked loudness curve, an optional quote
// line and a tilted stamp.
// props: env (required; one 0..1 loudness value per frame from the item's start), bars (32), quote,
// stamp, stampAt (s after start, 0.35), tag, instant (true = no entry animation), y (default zones.lower).
export default {
  name: 'wave',
  summary: 'Voice clip card with a live waveform from a loudness curve, an optional quote and stamp.',
  track: 4,
  requires: ['env'],
  defaults: { bars: 32, stampAt: 0.35, instant: false },
  validate(p) {
    if (!Array.isArray(p.env) || p.env.length < 2) return ['"env" must be a list of at least two loudness values (0 to 1, one per frame)'];
    const bad = p.env.findIndex((v) => !Number.isFinite(v) || v < 0 || v > 1);
    const errs = bad >= 0 ? [`env[${bad}] must be a number from 0 to 1`] : [];
    if (!Number.isInteger(p.bars) || p.bars < 4 || p.bars > 96) errs.push('"bars" must be a whole number from 4 to 96');
    return errs;
  },
  render(item, ctx) {
    const { props: p, start, end } = item;
    const { u, q, esc, sel, zones, jsLiteral, T } = ctx;
    const y = p.y ?? zones.lower;
    const fps = T.fps;
    const env = p.env.map((v) => Number(Number(v).toFixed(3)));
    // A fixed per-bar shape makes the wave look like speech instead of a flat meter.
    const shape = Array.from({ length: p.bars }, (_, i) => Number((0.35 + 0.65 * Math.abs(Math.sin(i * 1.7) * Math.cos(i * 0.53))).toFixed(3)));
    const warnings = [];
    const envEnd = start + env.length / fps;
    if (envEnd < end - 1 / fps) warnings.push(`item ${item.idx} (wave): env covers ${(env.length / fps).toFixed(2)}s but the item runs ${(end - start).toFixed(2)}s; the bars hold their last level`);
    const js = [];
    if (!p.instant) js.push(`tl.fromTo("${sel} .wv", {opacity:0, y:${u(40)}, scale:0.96}, {opacity:1, y:0, scale:1, duration:0.2, ease:"power3.out"}, ${q(start)});`);
    js.push(`(function(){const env=${jsLiteral(env)},shape=${jsLiteral(shape)},bars=document.querySelectorAll("${sel} .wv-bar"),o={f:0};tl.to(o,{f:${env.length - 1},duration:${q(env.length / fps)},ease:"none",onUpdate:function(){const k=Math.round(o.f),e=env[k]||0;bars.forEach(function(b,i){const wob=0.75+0.25*Math.sin(k*0.9+i*2.3);b.style.transform="scaleY("+Math.max(0.08,e*shape[i]*wob).toFixed(3)+")";});}},${q(start)});})();`);
    if (p.stamp) js.push(`tl.fromTo("${sel} .wv-stamp", {opacity:0, scale:2, rotation:-14}, {opacity:1, scale:1, rotation:-5, duration:0.18, ease:"power4.in"}, ${q(start + p.stampAt)});`);
    js.push(`tl.exit("${sel} .wv", {opacity:0, y:${u(-24)}, duration:0.18, ease:"power2.in"}, ${q(end - 0.18)});`);
    const bars = Array.from({ length: p.bars }, () => '<span class="wv-bar"></span>').join('');
    const play = `<svg viewBox="0 0 24 24" width="${u(46)}" height="${u(46)}" aria-hidden="true"><path d="M7 4.5v15l12.5-7.5z" fill="currentColor"/></svg>`;
    const html = `<div class="wv-wrap" style="top:${y}px">
  <div class="wv">
    ${p.tag ? `<div class="wv-tag">${esc(p.tag)}</div>` : ''}
    <div class="wv-row"><div class="wv-play">${play}</div><div class="wv-bars">${bars}</div></div>
    ${p.quote ? `<div class="wv-quote">${esc(p.quote)}</div>` : ''}
    ${p.stamp ? `<div class="wv-stamp">${esc(p.stamp)}</div>` : ''}
  </div>
</div>`;
    return { html, js: js.join('\n'), warnings };
  },
};
