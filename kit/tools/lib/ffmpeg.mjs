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

export async function probe(file) {
  // ffprobe has no `--`; an absolute path can never be parsed as an option.
  const { stdout } = await exec('ffprobe', [
    '-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', resolve(file),
  ]);
  const j = JSON.parse(stdout);
  const v = j.streams.find((s) => s.codec_type === 'video');
  if (!v) throw new Error(`No video stream in ${file}`);
  const transfer = v.color_transfer;
  const hdr = transfer === 'arib-std-b67' ? 'hlg' : transfer === 'smpte2084' ? 'pq' : 'none';
  const rotation = Number(
    v.side_data_list?.find((d) => d.rotation !== undefined)?.rotation ?? v.tags?.rotate ?? 0,
  ) || 0;
  const swap = Math.abs(rotation) % 180 === 90;
  let rate = parseRate(v.avg_frame_rate);
  if (!(rate > 0)) rate = parseRate(v.r_frame_rate);
  return {
    width: swap ? v.height : v.width,
    height: swap ? v.width : v.height,
    rotation,
    fps: Math.round(rate * 1000) / 1000,
    duration: Number(j.format.duration ?? v.duration),
    // Whole-file bit rate in bits per second (NaN when ffprobe does not report one).
    bitRate: Number(j.format.bit_rate ?? NaN),
    hasAudio: j.streams.some((s) => s.codec_type === 'audio'),
    hdr,
    // Colour range of the camera file: 'pc' (full, e.g. Sony XAVC) or 'tv' (limited, the default).
    range: v.color_range === 'pc' || /^yuvj/.test(v.pix_fmt ?? '') ? 'pc' : 'tv',
    codec: v.codec_name,
    pixFmt: v.pix_fmt,
    // Colour matrix tag (bt709, smpte170m, bt470bg, bt2020nc ...) or 'unknown'.
    matrix: v.color_space ?? 'unknown',
  };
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
