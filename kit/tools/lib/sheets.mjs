// Previews (720p proxies) and contact sheets (grids of timestamped thumbnails) for long-form footage.
// Pure argument builders live here so they can be tested without ffmpeg; longform.mjs runs them.
import { mkdirSync, writeFileSync } from 'node:fs';
import { VT_TONEMAP, VT_INPUT, rotateFilter, chooseHdrTier, hdrChain } from './filtergraph.mjs';

export const MAX_THUMBS = 2000;
export const TILE_COLS = 5;
export const TILE_ROWS = 4;
export const TILE_WIDTH = 384;

// How to read a clip: { input: [ffmpeg input flags], chain: [filters that give upright 8-bit SDR frames] }.
// Hardware decode (Mac only) for HEVC and HDR; software for everything the Mac cannot speed up
// (10-bit 4:2:2 H.264, 8-bit SDR HEVC: the VideoToolbox download path is 10-bit only) and for every other computer. ffmpeg rotates software frames itself;
// VideoToolbox frames skip that, so the rotation is applied by hand after the download.
// caps = what this ffmpeg build can do (see hdrCaps in encode.mjs).
export function decodePath(info, { platform = process.platform, caps } = {}) {
  const c = caps ?? { zscale: true, scaleVt: true, videotoolbox: true };
  const hdr = info.hdr && info.hdr !== 'none' ? info.hdr : null;
  const hwFails = info.flags?.includes('hw-decode-fails')
    || (info.codec === 'h264' && info.chroma === '422' && Number(info.bitDepth) >= 10);
  if (platform === 'darwin' && !hwFails && c.scaleVt && c.videotoolbox && (hdr || (info.codec === 'hevc' && Number(info.bitDepth) !== 8))) {
    const rot = rotateFilter(info.rotation);
    return { input: [...VT_INPUT], chain: [VT_TONEMAP, ...(rot ? [rot] : [])] };
  }
  if (!hdr) return { input: [], chain: [] };
  // a preview may use the rough tone map when this ffmpeg has no proper one
  const { tier } = chooseHdrTier(hdr, { ...c, videotoolbox: false }, { allowApprox: true });
  const h = hdrChain(hdr, { tier, range: info.range });
  return { input: h.input, chain: [h.chain], warning: h.warning };
}

// 720p H.264 preview with AAC sound, quick to scrub.
export function proxyArgs(info, src, out, opts = {}) {
  const { input, chain } = decodePath(info, opts);
  return ['-y', '-hide_banner', '-loglevel', 'error', '-nostdin', ...input, '-i', src,
    '-map', '0:v:0', '-map', '0:a?', '-vf', [...chain, 'scale=-2:720', 'format=yuv420p'].join(','),
    '-color_primaries', 'bt709', '-color_trc', 'bt709', '-colorspace', 'bt709', '-color_range', 'tv',
    '-c:v', 'libx264', '-preset', 'fast', '-crf', '23', '-c:a', 'aac', '-b:a', '128k', '-movflags', '+faststart', out];
}

// The picture interval actually used: never more than MAX_THUMBS pictures for one clip.
export function sheetEvery(duration, every = 2) {
  const e = Number(every) > 0 ? Number(every) : 2;
  return duration / e > MAX_THUMBS ? Math.ceil(duration / MAX_THUMBS) : e;
}

export function sheetTimes(duration, every = 2) {
  const e = sheetEvery(duration, every);
  const times = [];
  for (let t = 0; t < duration - 1e-6; t += e) times.push(Math.round(t * 1000) / 1000);
  return times;
}

export function widenNote(duration, every = 2) {
  const e = sheetEvery(duration, every);
  return e === Number(every) ? null : `This clip is long, so I'm taking a picture every ${e} seconds instead of every ${every}.`;
}

// ffmpeg builds without freetype have no drawtext, so the time labels are drawn here with a tiny
// built-in digit font and laid over each thumbnail from a numbered image sequence.
const GLYPHS = {
  0: ['01110', '10001', '10011', '10101', '11001', '10001', '01110'], 1: ['00100', '01100', '00100', '00100', '00100', '00100', '01110'],
  2: ['01110', '10001', '00001', '00010', '00100', '01000', '11111'], 3: ['11110', '00001', '00001', '01110', '00001', '00001', '11110'],
  4: ['00010', '00110', '01010', '10010', '11111', '00010', '00010'], 5: ['11111', '10000', '11110', '00001', '00001', '10001', '01110'],
  6: ['00110', '01000', '10000', '11110', '10001', '10001', '01110'], 7: ['11111', '00001', '00010', '00100', '01000', '01000', '01000'],
  8: ['01110', '10001', '10001', '01110', '10001', '10001', '01110'], 9: ['01110', '10001', '10001', '01111', '00001', '00010', '01100'],
  ':': ['00000', '00100', '00100', '00000', '00100', '00100', '00000'], ' ': ['00000', '00000', '00000', '00000', '00000', '00000', '00000'],
  M: ['10001', '11011', '10101', '10101', '10001', '10001', '10001'], '-': ['00000', '00000', '00000', '11111', '00000', '00000', '00000'],
};
const SCALE = 3;
const CHAR_W = 6 * SCALE;
const LINE_H = 9 * SCALE;
const PAD = 4;

export function clock(seconds, long = false) {
  if (!(seconds >= 0)) return '--:--';
  const t = Math.floor(seconds + 1e-6);
  const mm = String(Math.floor(t / 60) % 60).padStart(2, '0');
  const ss = String(t % 60).padStart(2, '0');
  return long ? `${Math.floor(t / 3600)}:${mm}:${ss}` : `${String(Math.floor(t / 60)).padStart(2, '0')}:${ss}`;
}

// One label as a binary PPM: black box, white camera time, yellow master-clock time when it differs.
export function labelPpm(lines, width) {
  const height = lines.length * LINE_H + 2 * PAD - 3;
  const px = Buffer.alloc(width * height * 3);
  lines.forEach(({ text, color }, li) => {
    [...text].forEach((ch, ci) => {
      const g = GLYPHS[ch] ?? GLYPHS[' '];
      for (let y = 0; y < 7; y++) for (let x = 0; x < 5; x++) {
        if (g[y][x] !== '1') continue;
        for (let dy = 0; dy < SCALE; dy++) for (let dx = 0; dx < SCALE; dx++) {
          const X = PAD + ci * CHAR_W + x * SCALE + dx;
          const Y = PAD + li * LINE_H + y * SCALE + dy;
          const o = (Y * width + X) * 3;
          px[o] = color[0]; px[o + 1] = color[1]; px[o + 2] = color[2];
        }
      }
    });
  });
  return { width, height, data: Buffer.concat([Buffer.from(`P6 ${width} ${height} 255\n`), px]) };
}

// Writes label-00000.ppm ... for every picture time; returns { pattern, width, height }.
// speed = the camera's clock fix (cams.<x>.speed): its own second t is master second offset + t / speed.
export function writeLabels(dir, times, { offset = 0, long = false, speed = 1 } = {}) {
  mkdirSync(dir, { recursive: true });
  const k = Number(speed) > 0 ? Number(speed) : 1;
  const hasMaster = Math.abs(offset) > 1e-3 || Math.abs(k - 1) > 1e-9;
  const longest = long ? 'M 0:00:00' : 'M 00:00';
  const width = (hasMaster ? longest.length : longest.length - 2) * CHAR_W + 2 * PAD;
  let size;
  times.forEach((t, i) => {
    const lines = [{ text: clock(t, long), color: [255, 255, 255] }];
    if (hasMaster) lines.push({ text: `M ${clock(t / k + offset, long)}`, color: [255, 220, 0] });
    const img = labelPpm(lines, width);
    size = { width: img.width, height: img.height };
    writeFileSync(`${dir}/label-${String(i).padStart(5, '0')}.ppm`, img.data);
  });
  return { pattern: `${dir}/label-%05d.ppm`, ...size };
}

// ffmpeg arguments for one camera's sheets. labels = { pattern } from writeLabels.
export function sheetArgs({ info, src, outPattern, every, labels, platform, caps }) {
  const { input, chain } = decodePath(info, { platform, caps });
  const graph = `[0:v]${[...chain, `fps=1/${every}`, `scale=${TILE_WIDTH}:-2`].join(',')}[t];[t][1:v]overlay=6:6:eof_action=pass,tile=${TILE_COLS}x${TILE_ROWS}`;
  return ['-y', '-hide_banner', '-loglevel', 'error', '-nostdin', ...input, '-i', src,
    '-framerate', `1/${every}`, '-i', labels.pattern, '-an', '-filter_complex', graph, '-q:v', '3', '-start_number', '1', outPattern];
}

// Exact file name of a sheet for a camera (so "cam" never matches "cam-2").
export const sheetNameRe = (name) => new RegExp(`^${String(name).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}-\\d{3}\\.jpg$`);

export function checkEvery(every) {
  const n = Number(every);
  if (!(n > 0) || !Number.isFinite(n)) throw new Error('--every needs a number of seconds above zero, for example --every 2.');
  return n;
}
