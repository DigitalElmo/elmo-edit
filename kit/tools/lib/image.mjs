import { probe } from './ffmpeg.mjs';
import { spawn } from 'node:child_process';
import { resolve } from 'node:path';

// Decodes an image to raw RGBA through ffmpeg. Returns {width, height, data: Buffer}.
export async function readRgba(pngPath) {
  const file = resolve(pngPath);
  const { width, height } = await probe(file);
  const data = await new Promise((res, rej) => {
    const child = spawn('ffmpeg', ['-v', 'error', '-i', file, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgba', '-'], { stdio: ['ignore', 'pipe', 'pipe'] });
    const chunks = [];
    let err = '';
    child.stdout.on('data', (d) => chunks.push(d));
    child.stderr.on('data', (d) => (err += d));
    child.on('error', rej);
    child.on('close', (code) => (code === 0 ? res(Buffer.concat(chunks)) : rej(new Error(`ffmpeg exited ${code}\n${err.slice(-1000)}`))));
  });
  if (data.length !== width * height * 4) throw new Error(`unexpected pixel data for ${pngPath}: ${data.length} bytes for ${width}x${height}`);
  return { width, height, data };
}

// Bounding box (inclusive pixel coordinates) of every pixel whose alpha >= alphaMin, or null.
export function bbox(img, alphaMin = 16) {
  const { width, height, data } = img;
  let x0 = width, y0 = height, x1 = -1, y1 = -1;
  for (let y = 0; y < height; y++) {
    const row = y * width * 4;
    for (let x = 0; x < width; x++) {
      if (data[row + x * 4 + 3] >= alphaMin) {
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
    }
  }
  return x1 < 0 ? null : { x0, y0, x1, y1 };
}

// Synthetic RGBA image for tests: filled rectangles {x0,y0,x1,y1} (inclusive) at the given alpha.
export function syntheticImage(width, height, rects = [], alpha = 255) {
  const data = Buffer.alloc(width * height * 4);
  for (const r of rects) {
    for (let y = r.y0; y <= r.y1; y++) for (let x = r.x0; x <= r.x1; x++) {
      const i = (y * width + x) * 4;
      data[i] = 255; data[i + 1] = 255; data[i + 2] = 255; data[i + 3] = alpha;
    }
  }
  return { width, height, data };
}
