// Pure proof checks. Boxes are {x0,y0,x1,y1} in inclusive pixel coordinates (from image.mjs
// bbox) or null when nothing is visible. Every check returns {ok, message}; checkMediaLengths
// is async and returns a list of them.
import { bbox } from './image.mjs';
import { validateMedia } from '../../graphics/engine/validate.mjs';

export const CENTRED = ['hook', 'stamp', 'quote', 'stat', 'series', 'versus', 'checklist', 'endcard', 'poll', 'chart',
  'receipt', 'igpost', 'gtatitle', 'mission', 'toptitle', 'step', 'wanted'];

const pass = (message = '') => ({ ok: true, message });
const fail = (message) => ({ ok: false, message });
const centreX = (b) => (b.x0 + b.x1 + 1) / 2;

// Items the symmetry check applies to: centred components, and stickers that set no x.
export function needsSymmetry(item) {
  if (CENTRED.includes(item.component)) return true;
  return item.component === 'sticker' && item.props?.x == null;
}

export function checkSymmetry(box, W, tol = 4) {
  if (!box) return pass('nothing visible');
  const off = centreX(box) - W / 2;
  if (Math.abs(off) > tol) return fail(`off centre by ${Math.abs(Math.round(off))} px (${off < 0 ? 'left' : 'right'}); allowed ${tol} px`);
  return pass(`centred (${Math.abs(off).toFixed(1)} px off)`);
}

const area = (b) => Math.max(0, b.x1 - b.x0 + 1) * Math.max(0, b.y1 - b.y0 + 1);
function overlap(a, b) {
  return area({ x0: Math.max(a.x0, b.x0), y0: Math.max(a.y0, b.y0), x1: Math.min(a.x1, b.x1), y1: Math.min(a.y1, b.y1) });
}

// faceZone = [yTop, yBottom] in canvas px (full width). Fails when the box covers more than
// 30 % of that area, unless the item is a split layout (it moves the face on purpose).
export function checkFace(box, faceZone, W, { split = false } = {}) {
  if (!box) return pass('nothing visible');
  const zone = { x0: 0, y0: Math.round(faceZone[0]), x1: W - 1, y1: Math.round(faceZone[1]) - 1 };
  const frac = overlap(box, zone) / area(zone);
  const pct = Math.round(frac * 100);
  if (split) return pass(`split layout (${pct} % over the face zone, allowed)`);
  if (frac > 0.3) return fail(`covers ${pct} % of the face zone (limit 30 %)`);
  return pass(`${pct} % over the face zone`);
}

// Instagram (and TikTok) draw their header over the top of the reel. A split-screen card that reaches into the
// top 150 px (1080 grid; scales with W) is partly hidden there. Only split items are checked; the result is a
// warning (warn: true), it does not fail proof.
export const TOP_BAR = 150;
export function checkTopBar(box, W, { split = false } = {}) {
  const limit = Math.round((TOP_BAR * W) / 1080);
  if (!split) return { ...pass('not a split card'), warn: true };
  if (!box) return { ...pass('nothing visible'), warn: true };
  if (box.y0 < limit - 1) return { ...fail(`reaches up to ${box.y0} px from the top, inside the top ${limit} px that Instagram covers with its name and buttons; remove the item's "y" (or set it to ${limit} or more) so it sits under the top bar`), warn: true };
  return { ...pass(`clear of Instagram's top bar (starts ${box.y0} px down)`), warn: true };
}

export function checkCaptionCollision(box, captionBox) {
  if (!box || !captionBox) return pass(captionBox ? 'nothing visible' : 'no caption showing');
  const px = overlap(box, captionBox);
  if (px > 0) return fail(`overlaps the caption by ${px} px² (item ${box.x0},${box.y0}-${box.x1},${box.y1}; caption ${captionBox.x0},${captionBox.y0}-${captionBox.x1},${captionBox.y1})`);
  return pass('clear of the captions');
}

// boxes: one per item on screen at t=0 (null for an item that is invisible at frame 0).
export function checkFrame0(boxes, W, tol = 4) {
  const visible = boxes.filter(Boolean);
  if (!visible.length) return fail('nothing is on screen at frame 0: a title must show on the first frame');
  if (!visible.some((b) => Math.abs(centreX(b) - W / 2) <= tol)) return fail('items at frame 0 are on screen but none is centred');
  return pass('a centred title is on screen at frame 0');
}

export const captionBoxFromSnapshot = (img) => bbox(img);

// Reuses the engine's validateMedia: one failing check per problem, or one passing check.
export async function checkMediaLengths(T, opts = {}) {
  const { COMPONENTS, ...rest } = opts;
  const comps = COMPONENTS ?? (await import('../../graphics/components/index.mjs')).COMPONENTS;
  const errs = await validateMedia(T, comps, rest);
  if (!errs.length) return [{ ...pass('every b-roll clip covers its slot'), item: null, component: null }];
  return errs.map((message) => {
    const m = message.match(/^item (\d+) \(([^)]+)\)/);
    return { ok: false, item: m ? Number(m[1]) : null, component: m ? m[2] : null, message };
  });
}

// Cut time -> source time through cutlist segments [[a,b], ...]. Past the end: the last frame
// (end of the last segment minus one frame at `fps`).
export function cutToSourceTime(t, segments, fps = 30) {
  if (!Array.isArray(segments) || !segments.length) return t;
  let left = t;
  for (const [a, b] of segments) {
    const len = b - a;
    if (left < len) return a + left;
    left -= len;
  }
  return Math.max(segments[segments.length - 1][0], segments[segments.length - 1][1] - 1 / fps);
}
