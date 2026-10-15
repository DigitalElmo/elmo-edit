import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';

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
  const { stdout } = await exec('ffprobe', [
    '-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', file,
  ]);
  const j = JSON.parse(stdout);
  const v = j.streams.find((s) => s.codec_type === 'video');
  if (!v) throw new Error(`No video stream in ${file}`);
  const transfer = v.color_transfer;
  const hdr = transfer === 'arib-std-b67' ? 'hlg' : transfer === 'smpte2084' ? 'pq' : 'none';
  return {
    width: v.width,
    height: v.height,
    fps: Math.round(parseRate(v.avg_frame_rate || v.r_frame_rate) * 1000) / 1000,
    duration: Number(j.format.duration ?? v.duration),
    hasAudio: j.streams.some((s) => s.codec_type === 'audio'),
    hdr,
    codec: v.codec_name,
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
  return {
    I: Number(j.input_i),
    TP: Number(j.input_tp),
    LRA: Number(j.input_lra),
    thresh: Number(j.input_thresh),
    offset: Number(j.target_offset),
  };
}
