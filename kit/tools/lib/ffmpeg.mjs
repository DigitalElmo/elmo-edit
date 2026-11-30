import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

function exec(bin, args, { cwd } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(bin, args, { cwd, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d) => (stdout += d));
    child.stderr.on('data', (d) => (stderr += d));
    child.on('error', (e) => reject(new Error(`${bin} could not start: ${e.message}`)));
    child.on('close', (code) => {
      if (code === 0) resolve({ stdout, stderr });
      else reject(new Error(`${bin} exited ${code}\n${stderr.slice(-2000)}`));
    });
  });
}

export function run(args, opts) {
  return exec('ffmpeg', args, opts);
}

function parseRate(r) {
  const [n, d] = String(r).split('/').map(Number);
  return d ? n / d : n;
}

const pixInfo = (pixFmt = '') => {
  const m = /p(\d+)(?:le|be)?$/.exec(pixFmt);
  return {
    bitDepth: m && !/^yuvj/.test(pixFmt) ? Number(m[1]) : 8,
    chroma: /444|^gbr/.test(pixFmt) ? '444' : /422/.test(pixFmt) ? '422' : '420',
  };
};

// Turns raw `ffprobe -print_format json -show_format -show_streams` output into the probe() shape.
// Pure, so it can be tested from saved JSON. Without a video stream it throws, unless allowNoVideo is
// set (audio recorders): then width/height/fps are 0 and codec is the audio codec.
export function parseProbe(j, { file = '', allowNoVideo = false } = {}) {
  const v = j.streams.find((s) => s.codec_type === 'video');
  if (!v && !allowNoVideo) throw new Error(`No video stream in ${file}`);
  const a = j.streams.find((s) => s.codec_type === 'audio');
  const ftags = j.format?.tags ?? {};
  const tag = (...keys) => keys.map((k) => ftags[k]).find((x) => x !== undefined && x !== '');
  const timecode = j.streams.map((s) => s.tags?.timecode).find(Boolean) ?? ftags.timecode ?? null;
  const make = tag('com.apple.quicktime.make', 'make', 'com.android.manufacturer');
  const model = tag('com.apple.quicktime.model', 'model', 'com.android.model');
  const audio = a ? { channels: a.channels, sampleFmt: a.sample_fmt, rate: Number(a.sample_rate), codec: a.codec_name } : null;
  const extra = { hasVideo: Boolean(v), audio, timecode, brand: ftags.major_brand ?? null, createdAt: ftags.creation_time ?? null, ...(make ? { make } : {}), ...(model ? { model } : {}) };
  if (!v) {
    return {
      width: 0, height: 0, rotation: 0, fps: 0, duration: Number(j.format.duration ?? a?.duration),
      bitRate: Number(j.format.bit_rate ?? NaN), hasAudio: Boolean(a), hdr: 'none', range: 'tv',
      codec: a?.codec_name, pixFmt: undefined, matrix: 'unknown',
      bitDepth: 0, chroma: '420', vfr: false, dolbyVision: false, ...extra,
    };
  }
  const transfer = v.color_transfer;
  const hdr = transfer === 'arib-std-b67' ? 'hlg' : transfer === 'smpte2084' ? 'pq' : 'none';
  const rotation = Number(
    v.side_data_list?.find((d) => d.rotation !== undefined)?.rotation ?? v.tags?.rotate ?? 0,
  ) || 0;
  const swap = Math.abs(rotation) % 180 === 90;
  let rate = parseRate(v.avg_frame_rate);
  if (!(rate > 0)) rate = parseRate(v.r_frame_rate);
  const rr = parseRate(v.r_frame_rate);
  const ar = parseRate(v.avg_frame_rate);
  const vfr = rr > 0 && ar > 0 && Math.abs(rr - ar) / rr > 0.005;
  return {
    width: swap ? v.height : v.width,
    height: swap ? v.width : v.height,
    rotation,
    fps: Math.round(rate * 1000) / 1000,
    duration: Number(j.format.duration ?? v.duration),
    // Whole-file bit rate in bits per second (NaN when ffprobe does not report one).
    bitRate: Number(j.format.bit_rate ?? NaN),
    hasAudio: Boolean(a),
    hdr,
    // Colour range of the camera file: 'pc' (full, e.g. Sony XAVC) or 'tv' (limited, the default).
    range: v.color_range === 'pc' || /^yuvj/.test(v.pix_fmt ?? '') ? 'pc' : 'tv',
    codec: v.codec_name,
    pixFmt: v.pix_fmt,
    // Colour matrix tag (bt709, smpte170m, bt470bg, bt2020nc ...) or 'unknown'.
    matrix: v.color_space ?? 'unknown',
    ...pixInfo(v.pix_fmt),
    vfr,
    dolbyVision: Boolean(v.side_data_list?.some((d) => /DOVI/i.test(d.side_data_type ?? ''))),
    ...extra,
  };
}

async function ffprobeJson(file) {
  // ffprobe has no `--`; an absolute path can never be parsed as an option.
  const { stdout } = await exec('ffprobe', [
    '-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', resolve(file),
  ]);
  return JSON.parse(stdout);
}

export async function probe(file) {
  return parseProbe(await ffprobeJson(file), { file });
}

// Like probe(), but audio-only files (recorders) are fine.
export async function probeAny(file) {
  return parseProbe(await ffprobeJson(file), { file, allowNoVideo: true });
}

export function writeFilterScript(dir, name, graph) {
  const path = join(dir, name);
  writeFileSync(path, graph.join(';\n'));
  return path;
}

// First pass of two-pass loudnorm: returns measured values as numbers.
export async function loudness(file) {
  const { stderr } = await run([
    '-hide_banner', '-nostats', '-i', file, '-vn',
    '-af', 'loudnorm=I=-14:TP=-1.5:LRA=11:print_format=json',
    '-f', 'null', '-',
  ]);
  const m = stderr.match(/\{[^{}]*"input_i"[^{}]*\}/);
  if (!m) throw new Error('loudnorm printed no measurement');
  const j = JSON.parse(m[0]);
  if (!Number.isFinite(Number(j.input_i))) {
    throw new Error(`Cannot measure loudness: ${file} is silent or has no audio`);
  }
  return {
    I: Number(j.input_i),
    TP: Number(j.input_tp),
    LRA: Number(j.input_lra),
    thresh: Number(j.input_thresh),
    offset: Number(j.target_offset),
  };
}

export async function audioDuration(file) {
  const { stdout } = await exec('ffprobe', ['-v', 'error', '-print_format', 'json', '-show_format', resolve(file)]);
  return Number(JSON.parse(stdout).format.duration);
}
