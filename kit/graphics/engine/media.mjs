import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, copyFileSync, statSync } from 'node:fs';
import { join, resolve, relative, extname, basename, sep } from 'node:path';
import { run } from '../../tools/lib/ffmpeg.mjs';

const IMAGE_EXT = new Set(['.png', '.jpg', '.jpeg', '.webp']);
export const isImage = (p) => IMAGE_EXT.has(extname(String(p)).toLowerCase());
const webPath = (p) => p.split(sep).join('/');

// Copies an image, or re-encodes a clip with a keyframe every second so the renderer can
// seek it cleanly. This is a working proxy for the graphics pass only; the source file is
// never touched. Cached by mtime; the canvas size is in the name of full-frame crops.
// Returns {rel, kind} with rel relative to outDir, written with forward slashes for HTML.
export async function stageMedia(src, { baseDir, outDir, W, H, fps, keepAudio = false, fitPortrait = false }) {
  const abs = resolve(baseDir, src);
  if (!existsSync(abs)) throw new Error(`Media not found: ${src}`);
  // A short hash of the absolute source path keeps same-named files from different folders apart.
  const ext = extname(abs);
  const hash = createHash('sha256').update(abs).digest('hex').slice(0, 8);
  if (isImage(abs)) {
    const out = join(outDir, 'assets', 'img', `${basename(abs, ext)}-${hash}${ext}`);
    mkdirSync(join(outDir, 'assets', 'img'), { recursive: true });
    if (abs !== out) copyFileSync(abs, out);
    return { rel: webPath(relative(outDir, out)), kind: 'image' };
  }
  const base = `${basename(abs, ext).replace(/[^\w.-]+/g, '_')}-${hash}`;
  // The name carries everything that changes the proxy: crop (canvas size or window), frame rate, audio.
  const tag = `-${fitPortrait ? `${W}x${H}` : 'win'}-${fps}fps${keepAudio ? '' : '-silent'}`;
  const dir = join(outDir, 'assets', 'media');
  mkdirSync(dir, { recursive: true });
  const out = join(dir, `${base}${tag}.mp4`);
  const fresh = existsSync(out) && statSync(out).mtimeMs > statSync(abs).mtimeMs;
  if (!fresh) {
    const vf = fitPortrait
      ? `scale=${W}:${H}:force_original_aspect_ratio=increase:flags=lanczos,crop=${W}:${H},fps=${fps}`
      : `scale='min(1600,iw)':-2:flags=lanczos,fps=${fps}`;
    await run([
      '-v', 'error', '-y', '-i', abs, '-vf', vf,
      '-c:v', 'libx264', '-crf', '12', '-preset', 'slow', '-g', String(fps), '-keyint_min', String(fps),
      '-pix_fmt', 'yuv420p', ...(keepAudio ? ['-c:a', 'aac', '-b:a', '192k'] : ['-an']),
      '-movflags', '+faststart', out,
    ]);
  }
  return { rel: webPath(relative(outDir, out)), kind: 'video' };
}

// Stages b-roll once, before any component renders, for items whose component declares
// `broll` ('window' or 'full'). Returns Map idx -> {rel, kind}.
export async function stageItems(items, COMPONENTS, opts) {
  const staged = new Map();
  for (const it of items) {
    const mode = COMPONENTS[it.component]?.broll;
    if (!it.broll || !mode) continue;
    const fitPortrait = mode === 'full';
    staged.set(it.idx, await stageMedia(it.broll, { ...opts, fitPortrait }));
  }
  return staged;
}

// Stages the image files a component names in its props (receipt image, igpost slides) through
// its `assets(props)` hook. Returns Map source path -> staged path relative to outDir.
export async function stageAssets(items, COMPONENTS, opts) {
  const staged = new Map();
  for (const it of items) {
    const comp = COMPONENTS[it.component];
    if (typeof comp?.assets !== 'function') continue;
    const props = { ...comp.defaults, ...(it.props ?? {}) };
    for (const src of comp.assets(props) ?? []) {
      if (staged.has(src)) continue;
      staged.set(src, (await stageMedia(src, opts)).rel);
    }
  }
  return staged;
}
