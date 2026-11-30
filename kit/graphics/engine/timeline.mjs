import { readFileSync } from 'node:fs';
import { makeScale, LANDSCAPE } from './scale.mjs';

export { LANDSCAPE };

export function readJson(file, what = 'file') {
  let text;
  try { text = readFileSync(file, 'utf8'); } catch (e) { throw new Error(`Cannot read ${what} ${file}: ${e.message}`); }
  try { return JSON.parse(text); } catch (e) { throw new Error(`${what} ${file} is not valid JSON: ${e.message}`); }
}

export const ORIENTATIONS = ['vertical', 'landscape'];

// Timeline format = the legacy format (width, height, fps, duration, zones, captions, items[]),
// with every missing setting filled from the brand. Brand layout values are design-grid units
// (scaled by K here); timeline positions are canvas px and are kept as written.
// "orientation": "landscape" switches to the 1920 grid and the LANDSCAPE layout; anything else
// (or nothing) is the vertical reel layout, unchanged. An unknown value is kept for validateTimeline
// to report and is laid out as vertical. A vertical T keeps exactly its old shape: no orientation key
// is added (only raw.orientation, when the timeline wrote one, rides along through ...raw).
export function normalizeTimeline(raw, brand) {
  if (raw.orientation === 'landscape') return normalizeLandscape(raw, brand);
  const width = Number(raw.width ?? brand.canvas.width);
  const height = Number(raw.height ?? brand.canvas.height);
  const fps = Number(raw.fps ?? brand.canvas.fps);
  const { u } = makeScale({ width, fps });
  const cz = brand.layout.cardZone;
  const zones = { top: u(cz.top), lower: u(cz.lower), center: u(cz.center), ...(raw.zones ?? {}) };
  const captions = normalizeCaptions(raw, {
    enabled: true,
    maxWords: brand.captions.maxWords,
    maxChars: brand.captions.maxChars,
    gap: brand.captions.gap,
    case: brand.captions.case,
    y: u(brand.layout.captionY),
    size: 80,
    splitY: u(brand.layout.splitCaptionY),
  });
  const items = (raw.items ?? []).map((it, idx) => ({ ...it, idx }));
  return { ...raw, width, height, fps, duration: Number(raw.duration), zones, captions, items };
}

// Landscape: 1920x1080 by default; with only a width or only a height given, the other follows 16:9.
function normalizeLandscape(raw, brand) {
  const L = LANDSCAPE;
  const width = Number(raw.width ?? (raw.height != null ? Math.round((Number(raw.height) * 16) / 9) : L.width));
  const height = Number(raw.height ?? Math.round((width * 9) / 16));
  const fps = Number(raw.fps ?? brand.canvas.fps);
  const { u } = makeScale({ width, fps, orientation: 'landscape' });
  const ts = L.titleSafe;
  const titleSafe = { x: u(ts.x), y: u(ts.y), w: u(ts.w), h: u(ts.h) };
  const cz = L.cardZone;
  const zones = { top: u(cz.top), lower: u(cz.lower), center: u(cz.center), titleSafe, ...(raw.zones ?? {}) };
  const captions = normalizeCaptions(raw, {
    enabled: false,
    maxWords: brand.captions.maxWords,
    maxChars: brand.captions.maxChars,
    gap: brand.captions.gap,
    case: brand.captions.case,
    y: u(L.captionY),
    size: L.captionSize,
    splitY: u(L.captionY),
  });
  const items = (raw.items ?? []).map((it, idx) => ({ ...it, idx }));
  return { ...raw, orientation: 'landscape', width, height, fps, duration: Number(raw.duration), zones, titleSafe: zones.titleSafe, captions, items };
}

// The timeline captions settings over the defaults. Legacy split-screen captions (altY over
// altRanges [[a, b], ...]) become ordinary zones.
function normalizeCaptions(raw, defaults) {
  const { altY, altRanges, altSize, ...cap } = raw.captions ?? {};
  const capZones = [...(cap.zones ?? [])];
  if (altY != null && Array.isArray(altRanges)) {
    for (const [start, end] of altRanges) capZones.push({ start, end, y: altY, ...(altSize ? { size: altSize } : {}) });
  }
  return { ...defaults, ...cap, zones: capZones };
}
