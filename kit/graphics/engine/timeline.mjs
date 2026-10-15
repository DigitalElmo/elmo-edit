import { readFileSync } from 'node:fs';
import { makeScale } from './scale.mjs';

export function readJson(file, what = 'file') {
  let text;
  try { text = readFileSync(file, 'utf8'); } catch (e) { throw new Error(`Cannot read ${what} ${file}: ${e.message}`); }
  try { return JSON.parse(text); } catch (e) { throw new Error(`${what} ${file} is not valid JSON: ${e.message}`); }
}

// Timeline format = the legacy format (width, height, fps, duration, zones, captions, items[]),
// with every missing setting filled from the brand. Brand layout values are 1080-grid design
// units (scaled by K here); timeline positions are canvas px and are kept as written.
export function normalizeTimeline(raw, brand) {
  const width = Number(raw.width ?? brand.canvas.width);
  const height = Number(raw.height ?? brand.canvas.height);
  const fps = Number(raw.fps ?? brand.canvas.fps);
  const { u } = makeScale({ width, fps });
  const cz = brand.layout.cardZone;
  const zones = { top: u(cz.top), lower: u(cz.lower), center: u(cz.center), ...(raw.zones ?? {}) };

  const { altY, altRanges, altSize, ...cap } = raw.captions ?? {};
  const capZones = [...(cap.zones ?? [])];
  // Legacy split-screen captions: altY over altRanges [[a, b], ...] become ordinary zones.
  if (altY != null && Array.isArray(altRanges)) {
    for (const [start, end] of altRanges) capZones.push({ start, end, y: altY, ...(altSize ? { size: altSize } : {}) });
  }
  const captions = {
    enabled: true,
    maxWords: brand.captions.maxWords,
    maxChars: brand.captions.maxChars,
    gap: brand.captions.gap,
    case: brand.captions.case,
    y: u(brand.layout.captionY),
    size: 80,
    splitY: u(brand.layout.splitCaptionY),
    ...cap,
    zones: capZones,
  };
  const items = (raw.items ?? []).map((it, idx) => ({ ...it, idx }));
  return { ...raw, width, height, fps, duration: Number(raw.duration), zones, captions, items };
}
