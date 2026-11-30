#!/usr/bin/env node
// Cuts a 9:16 vertical clip out of landscape footage, following the face (talking head) or the
// most eye-catching thing in frame (overhead unboxing), and writes it LOSSLESS (FFV1 + PCM) so the
// normal reel pipeline (new -> transcribe -> cut -> render -> proof -> encode) can run on it
// without an extra generation of compression. macOS only (Apple Vision).
//
//   node reframe.mjs <clip> --start <s> --end <s> [--mode face|saliency|center] [--out <file.mkv>] [--size 1080x1920]
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { isMain } from '../graphics/engine/args.mjs';
import { run, probe } from './lib/ffmpeg.mjs';
import { elmoHome } from './lib/paths.mjs';

export const USAGE = 'Usage: node reframe.mjs <clip> --start <s> --end <s> [--mode face|saliency|center] [--out <file.mkv>] [--size 1080x1920]';
const HERE = dirname(fileURLToPath(import.meta.url));

// The Vision tracker, compiled once into ~/.elmo-edit/bin (rebuilt when the source is newer).
export function trackerBinary() {
  const src = join(HERE, 'vision', 'track.swift');
  const bin = join(elmoHome(), 'bin', 'elmo-track');
  if (!existsSync(bin) || statSync(bin).mtimeMs < statSync(src).mtimeMs) {
    mkdirSync(dirname(bin), { recursive: true });
    execFileSync('swiftc', ['-O', src, '-o', bin], { stdio: ['ignore', 'ignore', 'pipe'] });
  }
  return bin;
}

const median = (xs) => { const s = [...xs].sort((a, b) => a - b); return s[Math.floor(s.length / 2)]; };

// Track points -> crop-centre keys [{t, x}] in source pixels (t relative to the clip start).
// Holds the last good position through gaps; stays put unless the subject really moves.
export function cropPath(points, { width: W, cropW, start, still = 0.06, window = 2 }) {
  let last = null;
  const filled = points.map((p) => { if (p.x != null) last = p.x; return { t: p.t - start, x: last }; });
  const firstGood = filled.find((p) => p.x != null)?.x ?? 0.5;
  for (const p of filled) if (p.x == null) p.x = firstGood;
  const clamp = (cx) => Math.min(W - cropW / 2, Math.max(cropW / 2, cx));
  const xs = filled.map((p) => p.x);
  const m = median(xs);
  const spread = Math.max(...xs) - Math.min(...xs);
  if (spread < still) return [{ t: 0, x: clamp(m * W) }];
  const half = Math.max(1, Math.round(window / 2 / ((filled[1]?.t ?? 1) - filled[0].t || 1)));
  return filled.map((p, i) => {
    const near = filled.slice(Math.max(0, i - half), i + half + 1).map((q) => q.x);
    return { t: p.t, x: clamp((near.reduce((a, b) => a + b, 0) / near.length) * W) };
  });
}

// ffmpeg expression for the crop's left edge, linear between keys.
export function cropExpr(keys, cropW) {
  const left = (x) => Math.round(x - cropW / 2);
  if (keys.length === 1) return String(left(keys[0].x));
  let e = String(left(keys.at(-1).x));
  for (let i = keys.length - 2; i >= 0; i--) {
    const a = keys[i]; const b = keys[i + 1];
    const la = left(a.x); const lb = left(b.x);
    e = `if(lt(t,${b.t.toFixed(3)}),${la}+(${lb - la})*(t-${a.t.toFixed(3)})/${(b.t - a.t).toFixed(3)},${e})`;
  }
  return `trunc((${e})/2)*2`;
}

// piece = { inputs, graph (ending in [v]), frames }: the moment already through the long video's camera steps
// (lib/longform.mjs cameraPieceGraph); the crop is laid on that instead of the raw file, and it has no sound.
// timeScale = the camera's clock fix: start/end are the file's own seconds, the piece runs on the master's clock.
export async function reframe(clip, { start, end, mode = 'face', out, size = '1080x1920', fps, piece = null, timeScale = 1 }) {
  const info = await probe(clip);
  const [OW, OH] = size.split('x').map(Number);
  const cropH = info.height;
  const cropW = 2 * Math.round((cropH * OW) / OH / 2);
  if (cropW > info.width) throw new Error(`The clip is ${info.width}x${info.height}: too narrow for a ${OW}x${OH} crop`);
  let keys = [{ t: 0, x: info.width / 2 }];
  if (mode !== 'center') {
    const raw = execFileSync(trackerBinary(), [resolve(clip), String(start), String(end), mode, '0.5'], { maxBuffer: 64 << 20 }).toString();
    const points = JSON.parse(raw);
    const found = points.filter((p) => p.x != null).length;
    if (!found) console.warn(`WARNING: no ${mode === 'face' ? 'face' : 'subject'} found; using the centre`);
    else keys = cropPath(points, { width: info.width, cropW, start }).map((k) => ({ ...k, t: k.t / timeScale }));
  }
  const ten = /10|12/.test(info.pixFmt ?? '');
  const pix = /422/.test(info.pixFmt ?? '') ? (ten ? 'yuv422p10le' : 'yuv422p') : (ten ? 'yuv420p10le' : 'yuv420p');
  const file = resolve(out ?? join(dirname(resolve(clip)), `vertical ${start}-${end}.mkv`));
  mkdirSync(dirname(file), { recursive: true });
  const crop = `crop=${cropW}:${cropH}:'${cropExpr(keys, cropW)}':0,scale=${OW}:${OH}:flags=lanczos,setsar=1${fps ? `,fps=${fps}` : ''}`;
  if (piece) {
    await run([
      '-y', '-hide_banner', '-loglevel', 'error', '-nostdin', ...piece.inputs.flat(),
      '-filter_complex', [...piece.graph, `[v]${crop}[o]`].join(';'), '-map', '[o]', '-frames:v', String(piece.frames), '-an',
      // the piece is already bt709 SDR (tone mapped like the long video): say so, or an HLG source's bt2020 tags carry over
      '-c:v', 'ffv1', '-level', '3', '-pix_fmt', 'yuv420p',
      '-color_primaries', 'bt709', '-color_trc', 'bt709', '-colorspace', 'bt709', '-color_range', 'tv', file,
    ]);
    return { out: file, keys: keys.length, moving: keys.length > 1 };
  }
  await run([
    // picture: seek the input (fast, exact for video). sound: a second read from the start, cut with atrim, because
    // `-ss` before `-i` puts the sound up to a second off on camera files with an edit list (OBS .mov).
    '-y', '-hide_banner', '-loglevel', 'error', '-nostdin', '-ss', String(start), '-i', resolve(clip), '-i', resolve(clip),
    '-map', '0:v:0', '-map', '1:a?', '-t', String(end - start), '-filter:a', `atrim=start=${start}:end=${end},asetpts=PTS-STARTPTS`,
    '-vf', `crop=${cropW}:${cropH}:'${cropExpr(keys, cropW)}':0,scale=${OW}:${OH}:flags=lanczos,setsar=1${fps ? `,fps=${fps}` : ''}`,
    '-c:v', 'ffv1', '-level', '3', '-pix_fmt', pix, '-c:a', 'pcm_s24le', file,
  ]);
  return { out: file, keys: keys.length, moving: keys.length > 1 };
}

export async function main(argv) {
  let parsed;
  try {
    parsed = parseArgs({ args: argv, options: { start: { type: 'string' }, end: { type: 'string' }, mode: { type: 'string' }, out: { type: 'string' }, size: { type: 'string' }, help: { type: 'boolean' } }, allowPositionals: true });
  } catch (e) { console.error(`${e.message}\n${USAGE}`); return 1; }
  const { values: v, positionals: p } = parsed;
  if (v.help) { console.log(USAGE); return 0; }
  if (p.length !== 1 || v.start === undefined || v.end === undefined) { console.error(USAGE); return 1; }
  if (v.mode && !['face', 'saliency', 'center'].includes(v.mode)) { console.error('--mode is face, saliency or center'); return 1; }
  if (process.platform !== 'darwin' && v.mode !== 'center') { console.error('Tracking needs macOS (Apple Vision); use --mode center elsewhere'); return 1; }
  try {
    const r = await reframe(p[0], { start: Number(v.start), end: Number(v.end), mode: v.mode ?? 'face', out: v.out, size: v.size });
    console.log(`wrote ${r.out} (${r.moving ? `follows the subject, ${r.keys} keys` : 'steady crop'})`);
    return 0;
  } catch (e) { console.error(e.message); return 1; }
}

if (isMain(import.meta.url)) process.exitCode = await main(process.argv.slice(2));
