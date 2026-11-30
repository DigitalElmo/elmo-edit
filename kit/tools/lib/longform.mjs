import { cropPath, cropExpr } from '../reframe.mjs';

// Pure builders for long-form (16:9, multi-camera) edits. No I/O: longform.mjs probes files and runs ffmpeg.
//
// edit.json (all times in seconds):
//   fps       frames per second: a number (25) or a fraction string ("30000/1001" for 29.97)
//   cams      { <name>: { file, offset, audio?, grade? } }   offset = master-clock time of that camera's first frame (sync.mjs)
//             audio = a cleaned sound file for this camera (same timing as its clip); grade = ffmpeg filters for its colour; match = colour-match gains (colorchannelmixer), applied before grade
//   master    camera whose clock every segment uses (its offset is 0)
//   mic       (optional, set by the clean step) the camera whose sound is the voice: segments without `audio` use it
//   segments  [{ start, end, video, audio }] in master time, snapped to the output frame grid, in the order they play.
//             Any master-time order works (a cold open, a reordered story); a repeated range plays twice (with a warning).
//             audio left out = edit.mic, else the master camera.
//             video: a cam name, or { file, from, grade? } for b-roll (from = seconds into that file).
//             audio: a cam name, or { <cam>: dB, ... } to mix cams (e.g. { "face": 0, "top": -4 }).
//             layout (optional), on top of video:
//               { type: "pip", cam, corner: "tl"|"tr"|"bl"|"br", size: 0.28, focus: 0.5 }   cam in a rounded box
//               { type: "split", left, right, ratio: 0.5, focus: { left: 0.5, right: 0.5 } }  two cams side by side
//             focus = where to crop across the source, 0 = left edge, 1 = right edge.
//             zoom (optional, full-frame segments): { from: 1, to: 1.08, cx: 0.5, cy: 0.5 } slow push-in, centre in 0-1
//             speed (optional): time-lapse. 8 = the segment plays 8x faster, so it lasts 1/8 as long in the edit; its sound is silent.
//             fit (optional, upright phone footage in this 16:9 frame): "blur" (blurred copy behind), "brand" (brand colour behind),
//             "side" (needs fitWith: <cam>, the two side by side), "track" (a landscape window that follows the subject; trackPoints
//             = the tracker's [{ t, x, y }] in seconds of the clip). Ignored, with a warning, for footage that is already wide.
//   skips     [{ at, label }]                 edit time: a time-skip card goes here (made by the cards step)
//   blurs     [{ cam, from, to, box: [x, y, w, h] }]   privacy blur on that camera's picture, in its own clip seconds,
//             box in 0-1 of its upright frame
//   cards     [{ start, file }]               pre-rendered alpha clips (ProRes 4444), start in edit time
//   music     [{ file, start, end, from, db, fadeIn, fadeOut, duck }]   edit time
//   sfx       [{ t, file, db }]               edit time
//   mutes     [{ start, end }]                edit time: voice silenced (e.g. under a bleep sfx)
//   chapters  [{ t, title }]                  edit time
//   encode    { crf, preset, chunk, jobs }
// "Edit time" is the finished video's clock: segments laid end to end from 0.

export const DEFAULT_ENCODE = { crf: 14, preset: 'slow', chunk: 60, jobs: 3 };

const n6 = (n) => String(Number(Number(n).toFixed(6)));

// edit.fps as a number, and as the exact string ffmpeg filters take ("30000/1001" stays exact).
export function fpsOf(edit) {
  const f = edit.fps ?? 25;
  if (typeof f === 'string' && f.includes('/')) {
    const [a, b] = f.split('/').map(Number);
    if (!(a > 0 && b > 0)) throw new Error(`fps "${f}" is not a valid fraction`);
    return { fps: a / b, fpsStr: f };
  }
  if (!(Number(f) > 0)) throw new Error(`fps "${f}" is not a number`);
  return { fps: Number(f), fpsStr: String(f) };
}

export const audioMix = (audio) => (typeof audio === 'string' ? { [audio]: 0 } : { ...audio });
// The sound a segment plays: its own `audio`, else the chosen mic (edit.mic, from the clean step), else the master.
export const segAudio = (edit, s) => s.audio ?? edit.mic ?? edit.master;

// Frames each segment contributes, and its edit-time start, in the order the segments play. Throws on bad segments.
// Segments may come in any master-time order; a range used twice is allowed, with a plain note in laid.warnings.
export function layout(edit, fps) {
  const segs = edit.segments ?? [];
  if (!segs.length) throw new Error('edit.json has no segments');
  const cams = edit.cams ?? {};
  if (edit.mic !== undefined && edit.mic !== null && !cams[edit.mic]) throw new Error(`The chosen mic "${edit.mic}" isn't one of the cameras in this edit (${Object.keys(cams).join(', ')}). Run the clean step again, or set "mic" to one of them.`);
  const warnings = [];
  let frame = 0;
  const laid = segs.map((s, i) => {
    const where = `segment ${i + 1} (${s.start}-${s.end})`;
    if (!(s.end > s.start)) throw new Error(`${where}: end must be after start`);
    for (let j = 0; j < i; j++) {
      const a = Math.max(s.start, segs[j].start);
      const b = Math.min(s.end, segs[j].end);
      if (b - a > 1e-6) warnings.push(`Segment ${i + 1} (${n6(s.start)}-${n6(s.end)}) uses footage that segment ${j + 1} already uses (${n6(a)}-${n6(b)}), so that moment plays twice. That's fine if you meant it.`);
    }
    if (s.speed !== undefined && !(typeof s.speed === 'number' && Number.isFinite(s.speed) && s.speed > 0)) throw new Error(`${where}: speed must be a number above 0 (8 means eight times faster)`);
    const frames = Math.round(((s.end - s.start) / (s.speed ?? 1)) * fps);
    if (frames < 1) throw new Error(`${where}: shorter than one frame`);
    if (typeof s.video === 'string' && !cams[s.video]) throw new Error(`${where}: unknown camera "${s.video}"`);
    if (typeof s.video === 'object' && !s.video?.file) throw new Error(`${where}: b-roll needs a file`);
    for (const c of Object.keys(audioMix(segAudio(edit, s)))) if (!cams[c]) throw new Error(`${where}: unknown audio camera "${c}"`);
    if (s.layout) {
      const L = s.layout;
      if (!['pip', 'split'].includes(L.type)) throw new Error(`${where}: layout type must be "pip" or "split"`);
      for (const c of layoutCams(L)) if (!cams[c]) throw new Error(`${where}: unknown layout camera "${c}"`);
      if (L.type === 'pip' && L.corner && !['tl', 'tr', 'bl', 'br'].includes(L.corner)) throw new Error(`${where}: pip corner must be tl, tr, bl or br`);
      if (L.type === 'pip' && L.size !== undefined && !(L.size > 0.1 && L.size < 0.6)) throw new Error(`${where}: pip size is a share of the width, between 0.1 and 0.6`);
      if (L.type === 'split' && L.ratio !== undefined && !(L.ratio >= 0.25 && L.ratio <= 0.75)) throw new Error(`${where}: split ratio must be between 0.25 and 0.75`);
    }
    if (s.fit !== undefined) {
      if (!FITS.includes(s.fit)) throw new Error(`${where}: fit must be blur, side, track or brand`);
      if (s.fit === 'side') {
        if (!s.fitWith) throw new Error(`${where}: fit "side" needs fitWith: the camera to show beside the upright shot`);
        if (!cams[s.fitWith]) throw new Error(`${where}: unknown fitWith camera "${s.fitWith}"`);
        if (s.layout) throw new Error(`${where}: fit "side" can't be combined with a layout`);
      }
    }
    if (s.zoom) {
      const z = s.zoom;
      if (s.layout) throw new Error(`${where}: zoom works on full-frame segments only, not with a layout`);
      for (const k of ['from', 'to']) if (z[k] !== undefined && !(z[k] >= 1 && z[k] <= 1.5)) throw new Error(`${where}: zoom ${k} must be between 1 and 1.5`);
      for (const k of ['cx', 'cy']) if (z[k] !== undefined && !(z[k] >= 0 && z[k] <= 1)) throw new Error(`${where}: zoom ${k} must be between 0 and 1`);
    }
    const out = { ...s, index: i, frames, editStart: frame / fps, editEnd: (frame + frames) / fps };
    if (out.speed === 1) delete out.speed; // speed 1 is just normal playback
    frame += frames;
    return splitAtSteps(edit, out, fps);
  }).flat();
  const total = frame / fps;
  laid.warnings = warnings;
  if (edit.skips !== undefined) {
    if (!Array.isArray(edit.skips)) throw new Error('skips must be a list of { at, label }');
    edit.skips.forEach((k, i) => {
      const where = `time skip ${i + 1}`;
      if (typeof k?.at !== 'number' || !Number.isFinite(k.at)) throw new Error(`${where} needs an "at": the time in the finished video, in seconds`);
      if (k.at < 0 || k.at > total + 1e-6) throw new Error(`${where} is at ${k.at}s, but the video is only ${n6(total)}s long`);
      if (k.label !== undefined && typeof k.label !== 'string') throw new Error(`${where}: label must be text, like "3 hours later"`);
    });
  }
  return laid;
}

export const FITS = ['blur', 'side', 'track', 'brand'];
// Seconds of source a segment reads: its master length (a speed-up reads more than it shows).
export const srcLen = (s, fps) => (s.speed ? s.end - s.start : s.frames / fps);

// Extra cameras a layout pulls in.
export const layoutCams = (L) => (!L ? [] : L.type === 'pip' ? [L.cam] : [L.left, L.right]);

// Two anchors this close together (drift writes a jump as two anchors 0.2 s apart) are a jump, not a slide: the
// offset changes all at once at their midpoint.
export const STEP_GAP = 0.5;

// The jumps in a camera's anchors: [{ at (midpoint), before, after }], in time order.
export function stepCuts(c) {
  const a = c?.anchors;
  if (!Array.isArray(a) || a.length < 2) return [];
  const s = [...a].sort((x, y) => x.at - y.at);
  const out = [];
  for (let i = 0; i + 1 < s.length; i++) {
    if (s[i + 1].at - s[i].at <= STEP_GAP && Math.abs(Number(s[i + 1].offset) - Number(s[i].offset)) > 1e-6) {
      out.push({ at: (s[i].at + s[i + 1].at) / 2, before: Number(s[i].offset), after: Number(s[i + 1].offset) });
    }
  }
  return out;
}

// Source time on a camera for a master-clock time.
// A camera with anchors (a recorder whose drift is not steady) uses the offset measured around t: straight-line
// between the two nearest anchors, held at the first/last one outside their range; a jump (stepCuts) is instant.
export function offsetAt(c, t) {
  const a = c.anchors;
  if (!Array.isArray(a) || !a.length) return Number(c.offset ?? 0);
  const s = [...a].sort((x, y) => x.at - y.at);
  if (t <= s[0].at) return Number(s[0].offset);
  if (t >= s.at(-1).at) return Number(s.at(-1).offset);
  const i = s.findIndex((p) => p.at >= t);
  const [p, q] = [s[i - 1], s[i]];
  if (q.at - p.at <= STEP_GAP) return t < (p.at + q.at) / 2 ? Number(p.offset) : Number(q.offset);
  return Number(p.offset) + ((Number(q.offset) - Number(p.offset)) * (t - p.at)) / (q.at - p.at);
}
// With fps: a piece split at a jump starts on the frame grid, up to half a frame before the jump's exact time, and
// must still get the offset after it, so a jump within the next half frame counts as already happened.
export function camTime(edit, cam, t, fps) {
  const c = edit.cams[cam];
  if (fps) {
    const k = stepCuts(c).find((x) => x.at > t && x.at <= t + 0.5 / fps + 1e-9);
    if (k) return t - k.after;
  }
  return t - offsetAt(c, t);
}

// A recorder's clock fix from `drift` (cams.<x>.speed, the playback factor): 1 when there is none.
// With a speed k, camTime() is the camera's corrected clock; its file's own seconds are k times that (rawTime).
export function camSpeed(edit, cam) {
  const k = Number(edit.cams?.[cam]?.speed ?? 1);
  return Number.isFinite(k) && k > 0 && Math.abs(k - 1) > 1e-9 ? k : 1;
}
// Seconds into the camera's own file for a master-clock time (camTime, then the clock fix).
export const rawTime = (edit, cam, t, fps) => camTime(edit, cam, t, fps) * camSpeed(edit, cam);

// Cameras whose picture a segment shows, and whose sound it plays.
export const pictureCams = (s) => [...(typeof s.video === 'string' ? [s.video] : []), ...layoutCams(s.layout), ...(s.fit === 'side' && s.fitWith ? [s.fitWith] : [])];
const soundCams = (edit, s) => (s.speed ? [] : Object.keys(audioMix(segAudio(edit, s))));

// Does a jump in any of these cameras fall in (a, b]? (b is a piece's start, read half a frame in.)
export function stepBetween(edit, cams, a, b, fps) {
  return cams.some((c) => stepCuts(edit.cams?.[c]).some((k) => k.at > a + 1e-9 && k.at <= b + 0.5 / fps + 1e-9));
}

// A segment that plays a camera with a jump inside it is split there (on the frame grid), so each piece reads its own
// offset: the picture and the sound pick up exactly where the recording does after the jump. Returns the pieces.
function splitAtSteps(edit, seg, fps) {
  const cams = [...new Set([...pictureCams(seg), ...soundCams(edit, seg)])];
  const k = (s) => s.speed ?? 1;
  const ks = [...new Set(cams.flatMap((c) => stepCuts(edit.cams?.[c]))
    .filter((cut) => cut.at > seg.start && cut.at < seg.end)
    .map((cut) => Math.round(((cut.at - seg.start) / k(seg)) * fps))
    .filter((f) => f > 0 && f < seg.frames))].sort((a, b) => a - b);
  if (!ks.length) return [seg];
  const bounds = [0, ...ks, seg.frames];
  return bounds.slice(0, -1).map((f0, j) => {
    const f1 = bounds[j + 1];
    const start = seg.start + (f0 * k(seg)) / fps;
    const end = j === bounds.length - 2 ? seg.end : seg.start + (f1 * k(seg)) / fps;
    const part = { ...seg, start, end, frames: f1 - f0, editStart: seg.editStart + f0 / fps, editEnd: seg.editStart + f1 / fps, part: j };
    if (typeof seg.video === 'object') part.video = { ...seg.video, from: Number(seg.video.from ?? 0) + (f0 * k(seg)) / fps };
    // a slow push-in carries on across the pieces instead of restarting
    if (seg.zoom) part.zoomSpan = { offset: f0, total: seg.frames };
    return part;
  });
}

// Checks every segment's camera/audio lies inside that file. durations = { <cam>: seconds }.
export function coverageProblems(edit, laid, durations) {
  const out = [];
  for (const s of laid) {
    const need = new Set([...(typeof s.video === 'string' ? [s.video] : []), ...Object.keys(audioMix(segAudio(edit, s))), ...layoutCams(s.layout), ...(s.fit === 'side' && s.fitWith ? [s.fitWith] : [])]);
    for (const c of need) {
      // on the camera's corrected clock: a recorder sped up by its clock fix lasts 1/speed as long
      const len = durations[c] / camSpeed(edit, c);
      const a = camTime(edit, c, s.start, fpsOf(edit).fps);
      const b = a + srcLen(s, fpsOf(edit).fps);
      if (a < -1e-3 || b > len + 1e-3) out.push(`segment ${s.index + 1}: camera "${c}" only covers 0-${len.toFixed(2)}s of its file, this needs ${a.toFixed(2)}-${b.toFixed(2)}s`);
    }
  }
  return out;
}

// A piece of segment s, frames f0..f1 of it, for the picture only (the voice still plays the whole segment): its
// own source start, b-roll start and push-in position, so the picture carries on across the split.
function segmentPiece(s, f0, f1, fps) {
  if (f0 === 0 && f1 === s.frames) return s;
  const k = s.speed ?? 1;
  const piece = { ...s, start: s.start + (f0 * k) / fps, end: f1 === s.frames ? s.end : s.start + (f1 * k) / fps, frames: f1 - f0, editStart: s.editStart + f0 / fps, editEnd: s.editStart + f1 / fps };
  if (typeof s.video === 'object') piece.video = { ...s.video, from: Number(s.video.from ?? 0) + (f0 * k) / fps };
  if (s.zoom) piece.zoomSpan = { offset: (s.zoomSpan?.offset ?? 0) + f0, total: s.zoomSpan?.total ?? s.frames };
  return piece;
}

// Groups segments into chunks of about `target` seconds, encoded side by side. A chunk ends at `target` seconds or
// `maxSegs` segments (every segment opens its own decoders: a chunk of 40 short 4K cuts used to open 40 at once), and
// a segment longer than `maxLen` seconds is split into pieces (a 20-minute talking head is several chunks, not one).
export function chunks(laid, target = 60, { maxSegs = 12, maxLen = 120 } = {}) {
  const pieces = laid.flatMap((s) => {
    const fps = s.frames / (s.editEnd - s.editStart);
    const most = Math.max(1, Math.floor(maxLen * fps));
    if (s.frames <= most) return [s];
    const n = Math.ceil(s.frames / most);
    return Array.from({ length: n }, (_, j) => segmentPiece(s, Math.round((j * s.frames) / n), Math.round(((j + 1) * s.frames) / n), fps));
  });
  const out = [];
  let cur = [];
  for (const s of pieces) {
    cur.push(s);
    if (s.editEnd - cur[0].editStart >= target || cur.length >= maxSegs) { out.push(cur); cur = []; }
  }
  if (cur.length) out.push(cur);
  return out.map((segs, i) => ({ index: i, segments: segs, start: segs[0].editStart, end: segs.at(-1).editEnd, frames: segs.reduce((t, s) => t + s.frames, 0) }));
}

// Where a user downloads their own camera LUT. Official LUTs are never bundled.
export const LUT_SOURCES = {
  sony: 'https://pro.sony/ue_US/support-resources',
  dji: 'https://www.dji.com/lut',
  samsung: 'https://developer.samsung.com/mobile/samsung-log-video.html',
  apple: 'https://developer.apple.com/download/all/?q=Apple%20Log',
  gopro: 'https://gopro.github.io/labs/log/',
};

// Two layers: the option value escapes \ ' and : ; the single-quoted filtergraph then needs each ' closed, escaped and reopened.
const escFilter = (p) => String(p).replace(/[\\':]/g, (m) => '\\' + m).replace(/'/g, "'\\''");
// The user's own .cube file, applied in float so log footage is not clipped, back to 10-bit after.
export const lutFilter = (path) => `format=gbrpf32le,lut3d=file='${escFilter(path)}':interp=tetrahedral,format=yuv420p10le`;

// Plain error if a camera's LUT file is missing. exists is injectable for tests.
export function checkLuts(edit, exists) {
  for (const [name, c] of Object.entries(edit.cams)) {
    if (!c.lut || exists(c.lut)) continue;
    const url = LUT_SOURCES[c.family];
    throw new Error("I can't find the colour file (LUT) for camera \"" + name + "\": " + c.lut + '. '
      + (url ? 'You can download your own from ' + url + ', then tell me where you saved it.'
        : "Download the one your camera maker publishes for its flat 'log' footage, then tell me where you saved it."));
  }
}

// Colour/HDR chain for one source so every angle meets as bt709 tv-range 4:2:0.
export function colourChain(info, { tone = null } = {}) {
  if (tone) return [tone, 'format=yuv420p'];
  const BT601 = { smpte170m: 'bt601-6-525', bt470bg: 'bt601-6-625' };
  if (BT601[info.matrix]) return [`colorspace=all=bt709:iall=${BT601[info.matrix]}:irange=${info.range === 'pc' ? 'pc' : 'tv'}:range=tv:format=yuv420p`];
  return [`scale=in_range=${info.range === 'pc' ? 'full' : 'tv'}:out_range=tv`, 'format=yuv420p'];
}

// The encoder's colour steps for one camera, in its order. Shared with the colour match so what is measured is
// what is encoded: pre = tone map (or 'null') then the camera's own LUT (before match/grade);
// finish = the last colour step of the chain (HDR sources are already yuv420p after the tone map).
export const cameraPre = (tone, lut) => [tone ?? 'null', ...(lut ? [lutFilter(lut)] : [])];
export const cameraFinish = (info, tone) => (tone ? ['format=yuv420p'] : colourChain(info));
// Chain that ends in a small upright rgb24 frame of exactly the picture the encoder builds before grade.
export const measureChain = (info, { tone = null, lut = null, w = 64, h = 36 } = {}) =>
  [...cameraPre(tone, lut), ...cameraFinish(info, tone), `scale=${w}:${h}:flags=area:in_range=tv:in_color_matrix=bt709`, 'format=rgb24'];

// Blurs on one camera that overlap [from, from + dur] of its clip.
export function blursFor(edit, cam, from, dur) {
  if (!cam) return [];
  return (edit.blurs ?? []).filter((b) => b.cam === cam && b.to > from && b.from < from + dur + 0.5);
}

// A camera's own colour steps after the tone map and LUT: colour match (cams.<x>.match, from `longform match`), then
// the person's grade.
export const camGrade = (edit, cam) => [...(edit.cams[cam].match ? [edit.cams[cam].match] : []), ...(edit.cams[cam].grade ? [edit.cams[cam].grade] : [])];

// The first picture steps every output shares (long video, short clips, ASMR reel), at the source's own size:
// tone map, LUT, match, grade, then the privacy blurs. Times here are the input's own seconds (it starts at `from`
// seconds of its file and is read for `dur`), before any retiming. Pushes graph lines into g, returns the output label.
export function pictureStage(g, { idx, label, tone = null, lut = null, grade = [], blurs = [], from = 0, dur }) {
  g.push(`[${idx}:v]${[...cameraPre(tone, lut), ...grade].join(',')}[${label}g]`);
  let cur = `${label}g`;
  blurs.forEach((b, j) => {
    const [bx, by, bw, bh] = b.box.map(Number);
    const a = Math.max(0, b.from - from);
    const z = Math.min(dur + 0.5, b.to - from);
    const t = `${label}b${j}`;
    g.push(`[${cur}]split[${t}m][${t}c]`);
    // Heavy blur, then a soft-edged alpha so the patch melts into the picture instead of a hard box.
    g.push(`[${t}c]crop=w=iw*${n6(bw)}:h=ih*${n6(bh)}:x=iw*${n6(bx)}:y=ih*${n6(by)},boxblur=luma_radius='min(w,h)/5':luma_power=4:chroma_radius='min(cw,ch)/5':chroma_power=4,format=yuva444p,geq=lum='lum(X,Y)':cb='cb(X,Y)':cr='cr(X,Y)':a='255*clip(min(min(X,W-1-X),min(Y,H-1-Y))/(0.18*min(W,H)),0,1)'[${t}k]`);
    g.push(`[${t}m][${t}k]overlay=x=main_w*${n6(bx)}:y=main_h*${n6(by)}:enable='between(t,${n6(a)},${n6(z)})'[${t}]`);
    cur = t;
  });
  return cur;
}

// Retiming after the blurs: a time-lapse (speed) and a recorder's clock fix (k) both stretch the input's own seconds
// onto the edit's clock, then the edit's frame rate. rawDur = input seconds a time-lapse reads.
export function paceFilters({ speed, k = 1, rawDur, fpsStr }) {
  const f = (speed ?? 1) * k;
  return [
    ...(speed ? [`trim=duration=${n6(rawDur)}`] : []),
    ...(speed || k !== 1 ? [`setpts=(PTS-STARTPTS)/${n6(f)}`] : []),
    `fps=${fpsStr}`,
  ];
}

// One moment of one camera as a finished-colour picture at the camera's own size, through exactly the steps the
// long-form encoder uses (tone map, LUT, match, grade, privacy blurs, clock fix), `frames` frames long. Short clips
// are cut from this, so a blurred number in the long video is blurred in the short too.
// from = the camera's time (camTime) of its first frame. Returns { inputs, graph } -> [v].
export function cameraPieceGraph(edit, cam, { from, frames, fps, info, tone = null, hdrInput = [] }) {
  const c = edit.cams[cam];
  const { fpsStr } = fpsOf(edit);
  const k = camSpeed(edit, cam);
  const dur = frames / fps;
  const rawFrom = Math.max(0, from) * k;
  const rawDur = dur * k;
  const g = [];
  const cur = pictureStage(g, { idx: 0, label: 'p', tone, lut: c.lut, grade: camGrade(edit, cam), blurs: blursFor(edit, cam, rawFrom, rawDur), from: rawFrom, dur: rawDur });
  g.push(`[${cur}]${[...paceFilters({ k, fpsStr }), ...cameraFinish(info, tone), `trim=end_frame=${frames}`, 'setpts=PTS-STARTPTS', 'setsar=1'].join(',')}[v]`);
  return { inputs: [[...hdrInput, '-ss', n6(rawFrom), '-t', n6(rawDur + 0.5), '-i', c.cfr ?? c.file]], graph: g };
}

// Slow push-in with sub-pixel motion: perspective samples a shrinking window (cubic), so no 1-pixel stepping.
// z goes from zoom.from to zoom.to across the segment, eased in and out; the window stays inside the frame.
// span = { offset, total }: this piece is frames offset.. of a push-in `total` frames long (a segment split at a jump).
export function zoomFilter(zoom, w, h, frames, span = null) {
  const z0 = Number(zoom.from ?? 1);
  const z1 = Number(zoom.to ?? 1.06);
  const cx = Number(zoom.cx ?? 0.5);
  const cy = Number(zoom.cy ?? 0.5);
  const off = span?.offset ?? 0;
  const total = span?.total ?? frames;
  const p = `(1-cos(PI*min(${off ? `(in+${off})` : 'in'}/${Math.max(1, total - 1)},1)))/2`;
  const z = `(${n6(z0)}+${n6(z1 - z0)}*${p})`;
  const X = `(W/2+${n6(cx - 0.5)}*(W-W/${z}))`;
  const Y = `(H/2+${n6(cy - 0.5)}*(H-H/${z}))`;
  const l = `(${X}-W/(2*${z}))`, r = `(${X}+W/(2*${z}))`, t = `(${Y}-H/(2*${z}))`, b = `(${Y}+H/(2*${z}))`;
  return `perspective=x0='${l}':y0='${t}':x1='${r}':y1='${t}':x2='${l}':y2='${b}':x3='${r}':y3='${b}':interpolation=cubic:sense=source:eval=frame`;
}

// One chunk's ffmpeg inputs + filter graph (video only).
// infos: { <cam>: probe info, <b-roll file>: probe info }; tones: { <key>: hdr chain or null }.
// brandColour = the brand's background (#rrggbb) for fit "brand"; warnings are returned for the caller to show.
export function chunkGraph(edit, chunk, { width: W, height: H, fps, infos, tones = {}, hdrInput = {}, brandColour = '#0E1A3A', defaultFit = null }) {
  const inputs = [];
  const g = [];
  const warnings = [];
  const bgHex = '0x' + String(brandColour).replace(/^#/, '');
  const even = (x) => 2 * Math.round(x / 2);
  // One source, cut to this segment and fitted (crop to fill) to w x h. Returns its output label.
  const fpsStr = fpsOf(edit).fpsStr;
  const source = (s, video, w, h, focus, label, zoom = null, wantFit = null) => {
    const isCam = typeof video === 'string';
    const key = isCam ? video : video.file;
    const file = isCam ? (edit.cams[video].cfr ?? edit.cams[video].file) : video.file;
    const from = isCam ? camTime(edit, video, s.start, fps) : Number(video.from ?? 0);
    const idx = inputs.length;
    const dur = srcLen(s, fps);
    // a recorder's clock fix: its file is read on its own clock, then stretched back to the master's (with its sound)
    const k = isCam ? camSpeed(edit, video) : 1;
    const rawFrom = isCam ? Math.max(0, from) * k : from;
    const rawDur = dur * k;
    inputs.push([...(hdrInput[key] ?? []), '-ss', n6(Math.max(0, rawFrom)), '-t', n6(rawDur + 0.5), '-i', file]);
    const fx = Math.min(1, Math.max(0, Number(focus ?? 0.5)));
    // 1. tone map / grade at the source's own size, 2. privacy blurs (source coordinates), 3. fit, zoom, trim.
    const cur = pictureStage(g, {
      idx, label, tone: tones[key], lut: isCam ? edit.cams[video].lut : null,
      grade: isCam ? camGrade(edit, video) : (video.grade ? [video.grade] : []),
      blurs: blursFor(edit, isCam ? video : null, rawFrom, rawDur), from: rawFrom, dur: rawDur,
    });
    // time-lapse: trim the source, then speed it up, then back to the edit's frame rate
    const pace = paceFilters({ speed: s.speed, k, rawDur, fpsStr });
    const info = infos[key];
    let fit = wantFit;
    if (fit && !(info.height > info.width)) {
      warnings.push(`segment ${s.index + 1}: "${key}" is already wide, so fit "${fit.mode}" was left out.`);
      fit = null;
    }
    if (fit && (fit.mode === 'blur' || fit.mode === 'brand')) {
      // colour first, so the blurred copy and the sharp shot match; then the shot at full height over its background
      g.push(`[${cur}]${[...pace, ...cameraFinish(info, tones[key])].join(',')}${fit.mode === 'blur' ? `,split[${label}a][${label}b]` : `[${label}b]`}`);
      if (fit.mode === 'blur') g.push(`[${label}a]scale=${w}:${h}:force_original_aspect_ratio=increase:flags=lanczos,crop=${w}:${h},gblur=sigma=40,setsar=1[${label}bg]`);
      else g.push(`color=c=${bgHex}:s=${w}x${h}:r=${fpsStr},format=yuv420p,trim=end_frame=${s.frames},setpts=PTS-STARTPTS[${label}bg]`);
      g.push(`[${label}b]scale=-2:${h}:flags=lanczos,setsar=1[${label}fg]`);
      g.push(`[${label}bg][${label}fg]overlay=(W-w)/2:(H-h)/2,format=yuv420p[${label}c]`);
      g.push(`[${label}c]${[...(zoom ? [zoomFilter(zoom, w, h, s.frames, s.zoomSpan)] : []), `trim=end_frame=${s.frames}`, 'setpts=PTS-STARTPTS'].join(',')}[${label}]`);
      return label;
    }
    let picture = [
      `scale=${w}:${h}:force_original_aspect_ratio=increase:flags=lanczos`, `crop=${w}:${h}:(iw-${w})*${n6(fx)}:(ih-${h})/2`, 'setsar=1',
    ];
    if (fit?.mode === 'track') {
      // a landscape window (full width, h/w of it tall) that slides up and down with the subject
      const cropH = 2 * Math.round((info.width * h) / w / 2);
      let keys = [{ t: 0, x: info.height / 2 }];
      const pts = (s.trackPoints ?? []).map((p) => ({ t: Number(p.t), x: p.y ?? null }));
      if (pts.some((p) => p.x != null)) keys = cropPath(pts, { width: info.height, cropW: cropH, start: Math.max(0, rawFrom) }).map((p) => ({ ...p, t: p.t / ((s.speed ?? 1) * k) }));
      else warnings.push(`segment ${s.index + 1}: no tracking points for fit "track", so I centred the picture.`);
      picture = [`crop=${info.width}:${cropH}:0:'${cropExpr(keys, cropH)}'`, `scale=${w}:${h}:flags=lanczos`, 'setsar=1'];
    }
    const chain = [
      ...pace, ...picture,
      ...(zoom ? [zoomFilter(zoom, w, h, s.frames, s.zoomSpan)] : []),
      ...cameraFinish(infos[key], tones[key]),
      `trim=end_frame=${s.frames}`, 'setpts=PTS-STARTPTS',
    ];
    g.push(`[${cur}]${chain.join(',')}[${label}]`);
    return label;
  };
  // Rounded-corner alpha mask, drawn once and held for the whole segment.
  const roundMask = (w, h, r, frames, label) => {
    g.push(`color=c=white:s=${w}x${h}:r=${fpsStr}:d=${n6(1 / fps)},format=gray,geq=lum='255*lte(pow(max(max(${r}-X,X-(W-1-${r})),0),2)+pow(max(max(${r}-Y,Y-(H-1-${r})),0),2),${r * r})',loop=loop=${frames}:size=1:start=0,trim=end_frame=${frames},setpts=PTS-STARTPTS[${label}]`);
    return label;
  };
  chunk.segments.forEach((s, k) => {
    const L = s.layout;
    if (s.speed && s.speed < 1) warnings.push(`segment ${s.index + 1}: slow motion plays without sound for now (only speeding up and normal speed keep the voice).`);
    // the segment's own fit, else the saved "upright footage" setting when the main picture is upright
    const mainInfo = infos[typeof s.video === 'string' ? s.video : s.video.file];
    let fitMode = s.fit;
    if (!fitMode && defaultFit && L?.type !== 'split' && mainInfo && mainInfo.height > mainInfo.width) {
      fitMode = defaultFit;
      if (fitMode === 'side') {
        fitMode = 'blur';
        const note = 'Your saved setting for upright footage is "side by side", which needs a second camera named in the segment (fitWith), so segments without one use the blurred background instead.';
        if (!warnings.includes(note)) warnings.push(note);
      }
    }
    const wantFit = fitMode && fitMode !== 'side' ? { mode: fitMode } : null;
    if (fitMode && L?.type === 'split') warnings.push(`segment ${s.index + 1}: fit "${fitMode}" doesn't apply to a split screen, so it was left out.`);
    if (fitMode === 'side') {
      // upright shot at full height (no cropping), the other camera filling the rest
      const info = infos[typeof s.video === 'string' ? s.video : s.video.file];
      if (!(info.height > info.width)) {
        warnings.push(`segment ${s.index + 1}: "${typeof s.video === 'string' ? s.video : s.video.file}" is already wide, so fit "side" was left out.`);
        source(s, s.video, W, H, 0.5, `v${k}`, s.zoom);
        return;
      }
      const gap = even(W * 0.004);
      const lw = even((H * info.width) / info.height);
      source(s, s.video, lw, H, 0.5, `l${k}`);
      source(s, s.fitWith, W - gap - lw, H, 0.5, `r${k}`);
      g.push(`color=c=${bgHex}:s=${W}x${H}:r=${fpsStr},trim=end_frame=${s.frames},setpts=PTS-STARTPTS,format=yuv420p[bg${k}]`);
      g.push(`[bg${k}][l${k}]overlay=0:0[bl${k}]`);
      g.push(`[bl${k}][r${k}]overlay=${lw + gap}:0,format=yuv420p[v${k}]`);
      return;
    }
    if (!L) { source(s, s.video, W, H, 0.5, `v${k}`, s.zoom, wantFit); return; }
    if (L.type === 'split') {
      const gap = even(W * 0.004);
      const lw = even((W - gap) * Number(L.ratio ?? 0.5));
      const rw = W - gap - lw;
      source(s, L.left, lw, H, L.focus?.left, `l${k}`);
      source(s, L.right, rw, H, L.focus?.right, `r${k}`);
      g.push(`color=c=${bgHex}:s=${W}x${H}:r=${fpsStr},trim=end_frame=${s.frames},setpts=PTS-STARTPTS,format=yuv420p[bg${k}]`);
      g.push(`[bg${k}][l${k}]overlay=0:0[bl${k}]`);
      g.push(`[bl${k}][r${k}]overlay=${lw + gap}:0,format=yuv420p[v${k}]`);
      return;
    }
    // pip: main picture full frame, the inset cam in a rounded box with a thin light border
    source(s, s.video, W, H, 0.5, `m${k}`, null, wantFit);
    const iw = even(W * Number(L.size ?? 0.28));
    const ih = even(iw * 9 / 16);
    const bw = even(W * 0.003);
    const r = Math.round(iw * 0.045);
    const margin = even(W * 0.035);
    const c = L.corner ?? 'br';
    const x = c.endsWith('l') ? margin : W - margin - iw - 2 * bw;
    const y = c.startsWith('t') ? margin : H - margin - ih - 2 * bw;
    source(s, L.cam, iw, ih, L.focus, `p${k}`);
    roundMask(iw, ih, r, s.frames, `pm${k}`);
    roundMask(iw + 2 * bw, ih + 2 * bw, r + bw, s.frames, `bm${k}`);
    g.push(`[p${k}]format=yuva420p[pa${k}]`, `[pa${k}][pm${k}]alphamerge[pr${k}]`);
    g.push(`color=c=0xEEF0FB:s=${iw + 2 * bw}x${ih + 2 * bw}:r=${fpsStr},trim=end_frame=${s.frames},setpts=PTS-STARTPTS,format=yuva420p[bc${k}]`, `[bc${k}][bm${k}]alphamerge[br${k}]`);
    g.push(`[m${k}][br${k}]overlay=${x}:${y}[mb${k}]`);
    g.push(`[mb${k}][pr${k}]overlay=${x + bw}:${y + bw},format=yuv420p[v${k}]`);
  });
  const n = chunk.segments.length;
  g.push(`${chunk.segments.map((_, k) => `[v${k}]`).join('')}concat=n=${n}:v=1:a=0[base]`);
  let cur = 'base';
  const cards = (edit.cards ?? []).filter((c) => c.start < chunk.end && c.start + c.duration > chunk.start);
  cards.forEach((c, j) => {
    const idx = inputs.length;
    const skip = Math.max(0, chunk.start - c.start);
    inputs.push([...(skip > 0 ? ['-ss', n6(skip)] : []), '-i', c.file]);
    const at = Math.max(0, c.start - chunk.start);
    g.push(`[${idx}:v]${c.width !== W || c.height !== H ? `scale=${W}:${H}:flags=lanczos,` : ''}format=yuva444p,setpts=PTS-STARTPTS+${n6(at)}/TB[c${j}]`);
    g.push(`[${cur}][c${j}]overlay=0:0:format=auto:eof_action=pass[o${j}]`);
    cur = `o${j}`;
  });
  g.push(`[${cur}]format=yuv420p,setparams=color_primaries=bt709:color_trc=bt709:colorspace=bt709:range=tv[v]`);
  return { inputs, graph: g, duration: chunk.frames / fps, warnings };
}

export function chunkArgs({ script, inputs, out, frames, crf = DEFAULT_ENCODE.crf, preset = DEFAULT_ENCODE.preset, draft = false }) {
  const vq = draft ? ['-preset', 'veryfast', '-crf', '22'] : ['-preset', preset, '-crf', String(crf)];
  return [
    '-y', '-hide_banner', '-loglevel', 'error', '-nostdin',
    ...inputs.flat(), '-/filter_complex', script, '-map', '[v]', '-frames:v', String(frames), '-an',
    // Closed GOPs, every chunk starts on an IDR frame: chunks join with stream copy, no re-encode.
    '-c:v', 'libx264', ...vq, '-profile:v', 'high', '-pix_fmt', 'yuv420p', '-x264-params', 'open-gop=0',
    '-color_primaries', 'bt709', '-color_trc', 'bt709', '-colorspace', 'bt709', '-color_range', 'tv',
    out,
  ];
}

// Voice track: every segment's chosen audio, cut and joined. Segments that carry on from the one before
// in both edit and source time (same sound, no time skipped, e.g. a camera switch mid-sentence) are one continuous
// piece with no join; a jump in the source, backwards included (a cold open), is a cut;
// real cuts get 15 ms fades. A camera's `audio` file (cleaned sound) replaces its clip's own sound.
//
// Each camera's sound is decoded ONCE, from the start, to a 48 kHz wav (soundDecodeArgs, with the recorder's clock fix
// applied there), and every run reads its own stretch of that wav through its own input (seeking a wav is exact to the
// sample). One decode fanned out with asplit made ffmpeg keep everything decoded between out-of-order runs: about
// 2.4 GB for a cold open taken from 50 minutes into a recording.

// The runs the voice is made of, in edit order: { key, mix, start (master), end, dur, silent? }.
export function voiceRuns(edit, laid, fps) {
  const key = (s) => (s.speed ? 'silent' : JSON.stringify(Object.entries(audioMix(segAudio(edit, s))).sort()));
  const runs = [];
  for (const s of laid) {
    const prev = runs.at(-1);
    const dur = s.frames / fps;
    // a time-lapse has no sound of its own: silence of its edit length (music beds are laid on edit time, so they play on)
    if (s.speed) {
      if (prev?.silent) { prev.dur += dur; continue; }
      runs.push({ key: 'silent', silent: true, mix: {}, start: s.start, end: s.start, dur });
      continue;
    }
    // carries on: same sound, no time skipped, and no jump in a recording in between (a jump is a cut in its source)
    if (prev && prev.key === key(s) && Math.abs(prev.end - s.start) < 0.002 && !stepBetween(edit, Object.keys(prev.mix), prev.start, s.start, fps)) { prev.end = s.start + dur; prev.dur += dur; continue; }
    runs.push({ key: key(s), mix: audioMix(segAudio(edit, s)), start: s.start, end: s.start + dur, dur });
  }
  return runs;
}

// Cameras whose sound the voice uses.
export const voiceCams = (edit, laid, fps) => [...new Set(voiceRuns(edit, laid, fps).flatMap((r) => Object.keys(r.mix)))];

// ffmpeg args that decode one camera's sound (its cleaned `audio` file, else its clip), from the start, to a 48 kHz
// stereo float wav on the master's clock: a recorder with a clock fix (cams.<x>.speed) is resampled here.
// RF64 when it passes 4 GB (a 3-hour stream).
export function soundDecodeArgs(edit, cam, out) {
  const c = edit.cams[cam];
  const k = camSpeed(edit, cam);
  return ['-y', '-hide_banner', '-loglevel', 'error', '-nostdin', '-i', c.audio ?? c.file, '-map', '0:a:0', '-vn',
    '-af', `aresample=48000,${k !== 1 ? `asetrate=48000*${n6(k)},aresample=48000,` : ''}aformat=sample_fmts=fltp:channel_layouts=stereo`,
    '-c:a', 'pcm_f32le', '-rf64', 'auto', out];
}

// The voice's mutes (edit time): silence under a bleep. '' when there are none.
export const muteFilter = (edit) => (edit.mutes ?? []).map((m) => `volume=0:enable='between(t,${n6(m.start)},${n6(m.end)})'`).join(',');

// wavs = { <cam>: decoded wav (soundDecodeArgs) }. runs = [from, to) to build only those runs (a long edit is made in
// batches so ffmpeg never has hundreds of files open); mutes are applied only when the whole voice is built.
// Returns inputs + graph -> [voice].
export function voiceGraph(edit, laid, fps, { wavs = {}, runs: range = null } = {}) {
  const all = voiceRuns(edit, laid, fps);
  const runs = range ? all.slice(range[0], range[1]) : all;
  const inputs = [];
  const g = [];
  const fade = 0.015; // 15 ms: 10 ms still left audible clicks on some cuts
  runs.forEach((r, i) => {
    if (r.silent) { g.push(`anullsrc=r=48000:cl=stereo,atrim=end=${n6(r.dur)},asetpts=PTS-STARTPTS[a${i}]`); return; }
    const parts = Object.entries(r.mix).map(([c, db], j) => {
      if (!wavs[c]) throw new Error(`The sound of camera "${c}" wasn't prepared for the voice track.`);
      const a = Math.max(0, camTime(edit, c, r.start, fps));
      const lab = `s${i}_${j}`;
      g.push(`[${inputs.length}:a]asetpts=PTS-STARTPTS,volume=${Number(db)}dB[${lab}]`);
      inputs.push(['-ss', n6(a), '-t', n6(r.dur), '-i', wavs[c]]);
      return `[${lab}]`;
    });
    const body = parts.length > 1 ? `${parts.join('')}amix=inputs=${parts.length}:normalize=0:duration=longest,` : `${parts[0]}`;
    g.push(`${body}afade=t=in:d=${fade},afade=t=out:st=${n6(Math.max(0, r.dur - fade))}:d=${fade},apad=whole_dur=${n6(r.dur)},atrim=end=${n6(r.dur)}[a${i}]`);
  });
  const mutes = range ? '' : muteFilter(edit);
  g.push(`${runs.map((_, i) => `[a${i}]`).join('')}concat=n=${runs.length}:v=0:a=1${mutes ? `,${mutes}` : ''}[voice]`);
  return { inputs, graph: g, runs: runs.length };
}

// Splits the runs into batches of at most `inputs` file inputs each: [[from, to), ...].
export function voiceBatches(edit, laid, fps, inputs = 48) {
  const runs = voiceRuns(edit, laid, fps);
  const out = [];
  let from = 0;
  let n = 0;
  runs.forEach((r, i) => {
    const k = Object.keys(r.mix).length;
    if (n + k > inputs && i > from) { out.push([from, i]); from = i; n = 0; }
    n += k;
  });
  out.push([from, runs.length]);
  return out;
}

// Final mix: normalised voice + music beds (ducked under the voice) + SFX, limited. Returns inputs + graph -> [mix].
// voice: path to the voice wav; norm: loudnorm measurement of it (two-pass), target -14 LUFS.
export function mixGraph(edit, { voice, norm, total, resolveFile = (f) => f, resolveMusic = resolveFile }) {
  const inputs = [['-i', voice]];
  const g = [];
  const ln = norm
    ? `loudnorm=I=-14:TP=-1.5:LRA=11:measured_I=${norm.I}:measured_TP=${norm.TP}:measured_LRA=${norm.LRA}:measured_thresh=${norm.thresh}:offset=${norm.offset}:linear=true`
    : 'anull';
  const music = edit.music ?? [];
  const sfx = edit.sfx ?? [];
  const ducked = music.filter((m) => m.duck !== false).length;
  g.push(`[0:a]${ln},aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo,asplit=${1 + (ducked ? 1 : 0)}[vo]${ducked ? '[vsc]' : ''}`);
  const beds = [];
  music.forEach((m, k) => {
    const i = inputs.length;
    const len = Number(m.end) - Number(m.start);
    inputs.push(['-ss', n6(m.from ?? 0), '-t', n6(len), '-i', resolveMusic(m.file)]);
    const fi = Number(m.fadeIn ?? 1);
    const fo = Number(m.fadeOut ?? 2);
    g.push(`[${i}:a]aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo,volume=${Number(m.db ?? -20)}dB,afade=t=in:d=${n6(fi)},afade=t=out:st=${n6(Math.max(0, len - fo))}:d=${n6(fo)},adelay=${Math.round(Number(m.start) * 1000)}:all=1,apad=whole_dur=${n6(total)}[m${k}]`);
    beds.push({ label: `m${k}`, duck: m.duck !== false });
  });
  const parts = ['[vo]'];
  const duckBeds = beds.filter((b) => b.duck);
  if (duckBeds.length) {
    const lab = duckBeds.length > 1 ? 'mus' : duckBeds[0].label;
    if (duckBeds.length > 1) g.push(`${duckBeds.map((b) => `[${b.label}]`).join('')}amix=inputs=${duckBeds.length}:normalize=0:duration=longest[mus]`);
    // Music drops ~12 dB while the voice is talking and comes back up in the gaps.
    g.push(`[${lab}][vsc]sidechaincompress=threshold=0.03:ratio=6:attack=30:release=500:makeup=1[duck]`);
    parts.push('[duck]');
  }
  for (const b of beds.filter((x) => !x.duck)) parts.push(`[${b.label}]`);
  sfx.forEach((p, k) => {
    const i = inputs.length;
    inputs.push(['-i', resolveFile(p.file)]);
    g.push(`[${i}:a]aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo,volume=${Number(p.db ?? -14)}dB,adelay=${Math.round(Number(p.t) * 1000)}:all=1[x${k}]`);
    parts.push(`[x${k}]`);
  });
  const tail = `alimiter=limit=0.89:level=false:latency=1,apad=whole_dur=${n6(total)},atrim=end=${n6(total)}[mix]`;
  g.push(parts.length > 1 ? `${parts.join('')}amix=inputs=${parts.length}:normalize=0:duration=first,${tail}` : `[vo]${tail}`);
  return { inputs, graph: g };
}

// Master-clock words -> edit-time words, segment by segment in the order they play (a cold open's words come first;
// a range used twice gives its words twice). Keeps only words heard in a segment whose sound is the voice: the master
// camera or the chosen mic (the same speech on the same clock). Sped-up segments are silent, so they get none.
export function editWords(words, laid, edit) {
  const out = [];
  const voice = new Set([edit.master, ...(edit.mic ? [edit.mic] : [])]);
  for (const s of laid) {
    if (s.speed || !Object.keys(audioMix(segAudio(edit, s))).some((c) => voice.has(c))) continue;
    const len = s.editEnd - s.editStart;
    const shift = s.editStart - s.start;
    for (const w of words) {
      const mid = (w.start + w.end) / 2;
      if (mid < s.start || mid >= s.start + len) continue;
      out.push({ w: w.w, start: Math.max(s.editStart, w.start + shift), end: Math.min(s.editEnd, w.end + shift) });
    }
  }
  return out;
}

const stamp = (t, sep = ',') => {
  const ms = Math.round(t * 1000);
  const h = Math.floor(ms / 3600000);
  const m = Math.floor(ms / 60000) % 60;
  const s = Math.floor(ms / 1000) % 60;
  const f = ms % 1000;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}${sep}${String(f).padStart(3, '0')}`;
};

// Subtitle cues: up to `maxChars` per cue, at most `maxDur` seconds, break on pauses over `gap`.
export function srt(words, { maxChars = 42, maxDur = 5, gap = 0.6 } = {}) {
  const cues = [];
  let cur = [];
  const flush = () => { if (cur.length) cues.push(cur); cur = []; };
  for (const w of words) {
    if (cur.length) {
      const text = [...cur, w].map((x) => x.w).join(' ');
      const last = cur.at(-1);
      if (text.length > maxChars || w.end - cur[0].start > maxDur || w.start - last.end > gap) flush();
    }
    cur.push(w);
    if (/[.?!]$/.test(w.w) && cur.length > 2) flush();
  }
  flush();
  return cues.map((c, i) => {
    const next = cues[i + 1];
    const end = next ? Math.min(c.at(-1).end + 0.4, next[0].start) : c.at(-1).end + 0.4;
    return `${i + 1}\n${stamp(c[0].start)} --> ${stamp(end)}\n${c.map((x) => x.w).join(' ')}\n`;
  }).join('\n');
}

// YouTube chapter list for the description. YouTube needs the first at 0:00, at least 3, each 10 s or longer.
export function chapterText(chapters, total) {
  const list = [...(chapters ?? [])].sort((a, b) => a.t - b.t);
  const problems = [];
  if (list.length < 3) problems.push('YouTube needs at least 3 chapters');
  if (list.length && list[0].t !== 0) problems.push('the first chapter must start at 0:00');
  list.forEach((c, i) => {
    const end = list[i + 1]?.t ?? total;
    if (end - c.t < 10) problems.push(`chapter "${c.title}" is under 10 s`);
  });
  const fmt = (t) => {
    const s = Math.floor(t);
    const h = Math.floor(s / 3600);
    const m = Math.floor(s / 60) % 60;
    const ss = String(s % 60).padStart(2, '0');
    return h ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
  };
  return { text: list.map((c) => `${fmt(c.t)} ${c.title}`).join('\n'), problems };
}
