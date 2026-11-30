// Pure builder for the single-pass final encode: camera original -> (HDR tone map) -> cut ->
// mirror -> colour to bt709 tv -> ending -> privacy blurs -> split screen -> graphics overlay;
// cut audio + SFX. No I/O here: encode.mjs gathers the facts (probe, timeline, files) and runs ffmpeg.
//
// Layout numbers are the legacy 1080-wide values and scale by W/1080. Positions authored in a
// timeline (blur boxes, faceCropY, panelH) must already be in output pixels when they reach here.
// Every time window (cut trims, split/band/blur enables) is shifted back by half a SOURCE frame,
// so a window [a, b) on the frame grid selects exactly the frames whose pts lie in [a, b).

import { splitItem } from '../../graphics/engine/split.mjs';

const LAYOUTS = new Set(['narrow', 'full', 'band']);

// ffmpeg 9 takes the stream colour tags from the frames (the -color_* flags alone are ignored), so
// the graph tags its output bt709 limited range itself.
export const BT709_TAGS = 'setparams=color_primaries=bt709:color_trc=bt709:colorspace=bt709:range=tv';

// Tier (a): zscale tone map, with the source transfer/primaries/matrix/range stated explicitly.
export const ZSCALE_TONEMAP = (hdr, range = 'tv') => `zscale=tin=${hdr === 'pq' ? 'smpte2084' : 'arib-std-b67'}:pin=bt2020:min=bt2020nc:rin=${range === 'pc' ? 'full' : 'limited'}:t=linear:npl=100,format=gbrpf32le,zscale=p=bt709,tonemap=hable,zscale=t=bt709:m=bt709:r=tv,format=yuv420p`;
// Tier (b): macOS VideoToolbox (needs -hwaccel videotoolbox on the source input).
export const VT_TONEMAP = 'scale_vt=color_primaries=bt709:color_transfer=bt709:color_matrix=bt709,hwdownload,format=p010le,format=yuv420p';
export const VT_INPUT = ['-hwaccel', 'videotoolbox', '-hwaccel_output_format', 'videotoolbox_vld'];

// Kept proof-clip sound: fixed gain on the clip (a quiet clip stays quiet, a loud one is brought down; the
// limiter catches any peak), and how hard it pushes the voice down (ratio 6, quick attack, short release so
// the voice is back at full level a fraction of a second after the clip stops).
export const CLIP_SOUND_DB = -6;
export const CLIP_DUCK = 'threshold=0.03:ratio=6:attack=30:release=200:makeup=1';

const BT601 = { smpte170m: 'bt601-6-525', bt470bg: 'bt601-6-625' };

// Short decimal: 3.3000000001 -> "3.3".
export const num = (n) => String(Number(Number(n).toFixed(4)));
const n6 = (n) => String(Number(Number(n).toFixed(6)));

// Exact source frame rate: NTSC rates (29.97, 23.976, 59.94) are n*1000/1001.
export function fpsValue(fps) {
  const f = Number(fps);
  const r = Math.round(f);
  if (Math.abs(f - r) < 0.001) return r;
  const ntsc = Math.round((f * 1001) / 1000);
  if (Math.abs((ntsc * 1000) / 1001 - f) < 0.01) return (ntsc * 1000) / 1001;
  return f;
}

// Source frame rate as an ffmpeg rate string.
export function fpsExpr(fps) {
  const v = fpsValue(fps);
  if (Number.isInteger(v)) return String(v);
  const ntsc = Math.round((v * 1001) / 1000);
  if (Math.abs((ntsc * 1000) / 1001 - v) < 1e-9) return `${ntsc * 1000}/1001`;
  return num(v);
}

// Cut boundaries more than 1 ms off the source frame grid (the end of the file is allowed).
export function offGrid(segments, fps, sourceDuration = Infinity) {
  const F = fpsValue(fps);
  const out = [];
  for (const [a, b] of segments) {
    for (const t of [a, b]) {
      if (t === b && t >= sourceDuration - 1 / F) continue;
      if (Math.abs(t * F - Math.round(t * F)) / F > 0.001) out.push(t);
    }
  }
  return out;
}

// File-name safe title: no <>:"/\|?* or control characters, no trailing dots or spaces.
export function safeTitle(title) {
  // eslint-disable-next-line no-control-regex
  const s = String(title ?? '').replace(/[<>:"/\\|?*\u0000-\u001f\u007f]/g, '-').trim().replace(/[. ]+$/, '');
  return /[\p{L}\p{N}]/u.test(s) ? s : 'reel';
}

// Picks how HDR footage becomes SDR. caps = {zscale, scaleVt, videotoolbox} from the ffmpeg build.
export function chooseHdrTier(hdr, caps = {}, { allowApprox = false } = {}) {
  if (!hdr || hdr === 'none') return { tier: 'none' };
  if (caps.zscale) return { tier: 'zscale' };
  if (caps.scaleVt && caps.videotoolbox) return { tier: 'videotoolbox' };
  if (hdr === 'pq' && !allowApprox) {
    throw new Error('This footage is PQ (HDR10) and this ffmpeg has neither zscale nor VideoToolbox, so it cannot be tone-mapped properly; the result would look flat and washed out. Install an ffmpeg with libzimg (zscale), or pass --allow-approx-hdr to accept the approximation.');
  }
  return { tier: 'colorspace' };
}

// HDR -> SDR bt709 tv-range chain for a tier. Returns {chain, warning, input} or null for SDR.
// Filters that turn a frame upright for a clip's rotation flag (degrees, as ffprobe reports it).
// Needed on the VideoToolbox path: hardware frames skip ffmpeg's automatic rotation.
export function rotateFilter(rotation) {
  const r = ((Math.round(Number(rotation) || 0) % 360) + 360) % 360;
  if (r === 180) return 'hflip,vflip';
  if (r === 270) return 'transpose=1';
  if (r === 90) return 'transpose=2';
  return null;
}

export function hdrChain(hdr, { tier, range = 'tv', rotation = 0 } = {}) {
  if (!hdr || hdr === 'none' || tier === 'none') return null;
  if (tier === 'zscale') return { chain: ZSCALE_TONEMAP(hdr, range), warning: null, input: [] };
  if (tier === 'videotoolbox') {
    const rot = rotateFilter(rotation);
    return { chain: rot ? `${VT_TONEMAP},${rot}` : VT_TONEMAP, warning: null, input: VT_INPUT };
  }
  const what = hdr === 'pq' ? 'PQ (HDR10) footage will look flat and washed out' : 'HLG highlights may clip and the picture may look too bright';
  return {
    chain: `colorspace=all=bt709:iall=bt2020:itrc=bt2020-10:irange=${range === 'pc' ? 'pc' : 'tv'}:range=tv:format=yuv420p`,
    warning: `HDR IS NOT TONE-MAPPED. This ffmpeg has no zscale and VideoToolbox is unavailable or failed, so the colorspace approximation is used: ${what}. Check the FINAL on a phone before posting; for a real tone map install an ffmpeg built with libzimg (zscale).`,
    input: [],
  };
}

// Spans [a, b] (cut-timeline seconds, as written) of timeline items with props.split.
export function splitSpans(items) {
  return (items ?? []).filter((it) => splitItem(it)).map((it) => [Number(it.start), Number(it.end)]);
}

function colorArg(c) {
  if (!c) return 'black';
  const s = String(c);
  return s.startsWith('#') ? `0x${s.slice(1)}` : s;
}

export function buildFinalGraph(opts) {
  const {
    source, audio, alpha = null, alphaSize = null, width: W, height: H, fps, range = 'tv', matrix = 'unknown', rotation = 0,
    segments, duration, split = null, ending = null, hflip = false, blur = [],
    hdr = 'none', hdrTier = 'none', sfx = [], clipSounds = [],
  } = opts;
  if (!Array.isArray(segments) || !segments.length) throw new Error('buildFinalGraph: segments must be a non-empty list of [start, end]');
  if (split && !LAYOUTS.has(split.layout)) throw new Error(`buildFinalGraph: unknown split layout "${split.layout}" (narrow, full or band)`);

  const s = W / 1080;
  const ev = (n) => 2 * Math.round((n * s) / 2);
  const even = (n) => 2 * Math.round(n / 2);
  const F = fpsExpr(fps);
  const half = 0.5 / fpsValue(fps);
  const between = (a, b) => `between(t,${n6(a - half)},${n6(b - half)})`;
  const enable = (spans) => spans.map(([a, b]) => between(a, b)).join('+');
  const warnings = [];
  const tone = hdrChain(hdr, { tier: hdrTier, range, rotation });
  if (tone?.warning) warnings.push(tone.warning);
  const inputs = [[...(tone?.input ?? []), '-i', source], ['-i', audio]];
  let alphaIdx = -1;
  if (alpha) { alphaIdx = inputs.length; inputs.push(['-i', alpha]); }
  const g = [];

  const cut = segments.reduce((t, [a, b]) => t + (b - a), 0);
  const freeze = ending?.freeze > 0 ? Number(ending.freeze) : 0;
  const total = cut + freeze;

  // 1. HDR tone map first (VideoToolbox frames live on the GPU until hwdownload), then the cut:
  //    the camera original is decoded once and split into the kept segments.
  const head = tone ? `[0:v]${tone.chain},` : '[0:v]';
  const trim = ([a, b]) => `trim=start=${n6(Math.max(0, a - half))}:end=${n6(b - half)},setpts=PTS-STARTPTS`;
  const n = segments.length;
  if (n === 1) {
    g.push(`${head}${trim(segments[0])}[v0]`);
  } else {
    g.push(`${head}split=${n}${segments.map((_, i) => `[r${i}]`).join('')}`);
    segments.forEach((seg, i) => g.push(`[r${i}]${trim(seg)}[v${i}]`));
  }

  // 2. Concat at the source frame rate, mirror, colour to bt709 tv-range 4:2:0, ending.
  const chain = [`concat=n=${n}:v=1:a=0`, `fps=${F}`];
  if (hflip) chain.push('hflip');
  if (tone) {
    chain.push('format=yuv420p');
  } else if (BT601[matrix]) {
    chain.push(`colorspace=all=bt709:iall=${BT601[matrix]}:irange=${range === 'pc' ? 'pc' : 'tv'}:range=tv:format=yuv420p`);
  } else {
    chain.push(`scale=in_range=${range === 'pc' ? 'full' : 'tv'}:out_range=tv`, 'format=yuv420p');
  }
  if (freeze) {
    chain.push(`tpad=stop_mode=clone:stop_duration=${num(freeze)}`);
    if (ending.grey) {
      const at = num(ending.at ?? (Number(duration) - freeze));
      chain.push(`hue=s='if(lt(t,${at}),1,max(0,1-(t-${at})/0.35))'`);
    }
  }
  g.push(`${segments.map((_, i) => `[v${i}]`).join('')}${chain.join(',')}[base]`);
  let cur = 'base';

  // 3. Privacy blur boxes, on the footage itself (before split and graphics).
  (blur ?? []).forEach((bl, k) => {
    let x = Math.max(0, Math.round(bl.x)); x -= x % 2;
    let y = Math.max(0, Math.round(bl.y)); y -= y % 2;
    let w = Math.round(bl.w); w += w % 2;
    let h = Math.round(bl.h); h += h % 2;
    w = Math.min(w, W - x);
    h = Math.min(h, H - y);
    if (w < 4 || h < 4) return;
    const lr = Math.min(28, Math.floor(Math.min(w, h) / 2));
    const cr = Math.min(14, Math.floor(Math.min(w, h) / 4));
    g.push(`[${cur}]split[bm${k}][bs${k}]`);
    g.push(`[bs${k}]crop=${w}:${h}:${x}:${y},boxblur=luma_radius=${lr}:luma_power=3:chroma_radius=${cr}:chroma_power=3[bb${k}]`);
    g.push(`[bm${k}][bb${k}]overlay=${x}:${y}:enable='${between(Number(bl.start), Number(bl.end))}'[bo${k}]`);
    cur = `bo${k}`;
  });

  // 4. Split screen.
  if (split?.layout === 'band' && split.bands?.length) {
    const H2 = even(H / 2);
    const faceY = Math.min(Math.max(0, even(split.faceCropY ?? 0)), H - H2);
    g.push(`[${cur}]split=2[full][f2]`);
    g.push(`[f2]crop=${W}:${H2}:0:${faceY}[face]`);
    g.push(`color=c=${colorArg(split.color)}:s=${W}x${H2}:r=${F}:d=${num(total)},format=yuv420p[t0]`);
    let top = 't0';
    split.bands.forEach((b, k) => {
      const idx = inputs.length;
      const d = (b.end - b.start + 0.1).toFixed(3);
      let pre;
      let pos;
      if (/\.png$/i.test(b.src)) {
        inputs.push(['-loop', '1', '-t', d, '-i', b.src]);
        pre = `fps=${F},scale=${W}:-2:flags=lanczos,format=yuv420p`;
        pos = '0:0';
      } else {
        inputs.push(['-ss', num(b.from ?? 0), '-t', d, '-i', b.src]);
        const full = b.fit === 'full';
        const bh = full ? H2 : ev(608);
        pre = `fps=${F},scale=${W}:${bh}:force_original_aspect_ratio=increase:flags=lanczos,crop=${W}:${bh},setsar=1,format=yuv420p${full ? ',tpad=stop_mode=clone:stop_duration=10' : ''}`;
        pos = full ? '0:0' : `0:${ev(120)}`;
      }
      g.push(`[${idx}:v]${pre},setpts=PTS-STARTPTS+${num(b.start)}/TB[b${k}]`);
      g.push(`[${top}][b${k}]overlay=${pos}:enable='${between(b.start, b.end)}':eof_action=pass[t${k + 1}]`);
      top = `t${k + 1}`;
    });
    g.push(`[${top}][face]vstack[split]`);
    g.push(`[full][split]overlay=0:0:enable='${enable(split.bands.map((b) => [b.start, b.end]))}'[base2]`);
    cur = 'base2';
  } else if (split && split.layout !== 'band' && split.spans?.length) {
    // The graphics panel covers 0..panelH (igpost reads the same timeline.split.panelH); the
    // footage fills panelH..H. Default panel = 840 design px.
    const P = split.panelH == null ? ev(840) : even(split.panelH);
    if (!(P > 0 && P < H)) throw new Error(`split.panelH ${split.panelH} must be between 0 and the frame height ${H}`);
    const below = H - P;
    if (split.layout === 'full') {
      const cy = Math.min(ev(440), H - below);
      g.push(`[${cur}]split=2[bm][bs1]`);
      g.push(`[bs1]crop=${W}:${below}:0:${cy},pad=${W}:${H}:0:${P}[splitv]`);
    } else {
      // Inset keeps the legacy 4:5 crop (1080x1350 at y330), scaled to fill below the panel.
      const cropH = Math.min(even(W * 1.25), H);
      const cy = Math.min(ev(330), H - cropH);
      const iw = even(below * 0.8);
      g.push(`[${cur}]split=3[bm][bs1][bs2]`);
      g.push(`[bs1]scale=${ev(540)}:${even(H / 2)},boxblur=${Math.max(1, Math.round(20 * s))}:2,scale=${W}:${H},eq=brightness=-0.10[blur]`);
      g.push(`[bs2]crop=${W}:${cropH}:0:${cy},scale=${iw}:${below}:flags=lanczos[sm]`);
      g.push(`[blur][sm]overlay=${even((W - iw) / 2)}:${P}[splitv]`);
    }
    g.push(`[bm][splitv]overlay=0:0:enable='${enable(split.spans)}'[base2]`);
    cur = 'base2';
  }

  // 5. Graphics: ProRes 4444 alpha over the footage, then 4:2:0 tagged bt709 for the encoder.
  if (alphaIdx >= 0) {
    const fit = alphaSize && (alphaSize.width !== W || alphaSize.height !== H) ? `scale=${W}:${H}:flags=lanczos,` : '';
    g.push(`[${alphaIdx}:v]${fit}format=yuva444p[fg]`);
    g.push(`[${cur}][fg]overlay=0:0:format=auto:eof_action=pass,format=yuv420p,${BT709_TAGS}[v]`);
  } else {
    g.push(`[${cur}]format=yuv420p,${BT709_TAGS}[v]`);
  }

  // 6. Audio: cut audio + SFX (legacy mix), padded with silence over a freeze ending. latency=1
  //    compensates alimiter's 5 ms lookahead, which otherwise delays all sound behind the picture.
  //    Kept clip sound (proof clips with sound:true): each clip's audio is cut from `from` s into the clip for
  //    the item's length (atrim from the start of the file, never input seeking: -ss before -i misreads some
  //    files' audio timing), set to a fixed CLIP_SOUND_DB, delayed to the item's timeline time, and mixed with
  //    the voice. The voice is sidechain-ducked by the clip bus only while it plays (CLIP_DUCK); the SFX and
  //    the limiter tail below are untouched, so the reel length and the limiter-last rule do not change.
  let voice = '[1:a]';
  const sounds = (clipSounds ?? []).filter((c) => c && c.file && Number(c.end) > Number(c.start));
  const clipLabels = [];
  sounds.forEach((c, k) => {
    const idx = inputs.length;
    inputs.push(['-i', c.file]);
    const from = Number(c.from ?? 0);
    const len = Number(c.end) - Number(c.start);
    const ms = Math.round(Number(c.start) * 1000);
    g.push(`[${idx}:a]aresample=48000,asetpts=PTS-STARTPTS,atrim=start=${num(from)}:end=${num(from + len)},asetpts=PTS-STARTPTS,volume=${CLIP_SOUND_DB}dB,adelay=${ms}:all=1[k${k}]`);
    clipLabels.push(`[k${k}]`);
  });
  if (clipLabels.length) {
    g.push(clipLabels.length > 1
      ? `${clipLabels.join('')}amix=inputs=${clipLabels.length}:normalize=0:duration=longest,apad=whole_dur=${num(total)}[kbus]`
      : `${clipLabels[0]}apad=whole_dur=${num(total)}[kbus]`);
    g.push('[kbus]asplit=2[kkey][kmix]');
    g.push(`[1:a][kkey]sidechaincompress=${CLIP_DUCK}[vduck]`);
    voice = '[vduck]';
  }
  const labels = [voice];
  if (clipLabels.length) labels.push('[kmix]');
  (sfx ?? []).forEach((p, k) => {
    const idx = inputs.length;
    inputs.push(['-i', p.file]);
    const ms = Math.round(Number(p.t) * 1000);
    g.push(`[${idx}:a]aresample=48000,volume=${p.db ?? -12}dB,adelay=${ms}:all=1[s${k}]`);
    labels.push(`[s${k}]`);
  });
  const tail = `alimiter=limit=0.89:level=false:latency=1${freeze ? `,apad=whole_dur=${num(total)}` : ''}[a]`;
  g.push(labels.length > 1
    ? `${labels.join('')}amix=inputs=${labels.length}:normalize=0:duration=first,${tail}`
    : `${voice}${tail}`);

  return { graph: g, inputs, total, cut, warnings };
}

// The one ffmpeg command line. Final = Global Constraints settings; draft = veryfast CRF 20.
export function encodeArgs({ script, inputs, out, total, draft = false }) {
  const vq = draft ? ['-preset', 'veryfast', '-crf', '20'] : ['-preset', 'slow', '-crf', '8'];
  return [
    '-y', '-hide_banner', '-loglevel', 'error', '-nostdin',
    ...inputs.flat(), '-/filter_complex', script,
    '-map', '[v]', '-map', '[a]', '-t', num(total),
    '-c:v', 'libx264', ...vq, '-profile:v', 'high', '-pix_fmt', 'yuv420p',
    '-color_primaries', 'bt709', '-color_trc', 'bt709', '-colorspace', 'bt709', '-color_range', 'tv',
    '-c:a', 'aac', '-b:a', '320k', '-ar', '48000', '-movflags', '+faststart', out,
  ];
}
