// Planned landscape cards -> short transparent clips. Pure planning here (names, hashes, what is
// stale); the longform.mjs `cards` step does the rendering. File name: cards/NN-<type>-<hash8>.mov,
// where the hash covers everything that changes a card's picture, so a changed prop, look or frame
// rate gives a new name and the old file is cleaned up.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { KIT_ROOT } from './paths.mjs';

export const CARD_TYPES = ['lf-name', 'lf-callout', 'lf-chapter', 'lf-bignum', 'lf-spec', 'lf-compare', 'lf-correction', 'lf-price', 'lf-skip', 'lf-endscreen'];
export const SKIP_DURATION = 2.5;
export const SKIP_LABEL = 'Later';
export const CARD_FILE = /^(\d{2,})-(lf-[a-z]+)-([0-9a-f]{8})\.mov$/;

export function kitVersion() {
  try { return JSON.parse(readFileSync(join(KIT_ROOT, '..', 'package.json'), 'utf8')).version ?? '0'; } catch { return '0'; }
}

// Same JSON whatever order the keys were typed in.
export function canonical(v) {
  if (Array.isArray(v)) return `[${v.map(canonical).join(',')}]`;
  if (v && typeof v === 'object') return `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canonical(v[k])}`).join(',')}}`;
  return JSON.stringify(v) ?? 'null';
}

export const cardHash = ({ type, dur, props }, { look, fps, version }) =>
  createHash('sha1').update(canonical({ type, dur, props: props ?? {}, look, fps, version })).digest('hex').slice(0, 8);

const r3 = (n) => Math.round(n * 1000) / 1000;
const frames = (dur, fps) => Math.round(dur * fps);

// The rate a card is drawn at. HyperFrames renders whole frames per second: asked for 29.97 it writes a 30 fps clip
// and rounds the length up (a 3 s card came out 91 frames). So fractional rates (30000/1001, 24000/1001,
// 60000/1001) draw at the whole rate next to them; the encoder lays the card by its timestamps, so it plays at the
// right time and speed either way.
export const cardRate = (fps) => (Number.isInteger(fps) ? fps : Math.round(fps));

// cardPlan + skips -> the cards to make, sorted by start. `total` is the edit length (null = unknown).
export function planCards(edit, { fps, total = null, look, version = kitVersion() }) {
  const raw = [];
  (edit.cardPlan ?? []).forEach((c, i) => raw.push({ ...c, from: `cardPlan entry ${i + 1}` }));
  (edit.skips ?? []).forEach((s, i) => raw.push({ type: 'lf-skip', start: s?.at, dur: SKIP_DURATION, props: { label: s?.label || SKIP_LABEL }, from: `skip ${i + 1}` }));
  const out = [];
  for (const c of raw) {
    const name = `${c.from}${c.type ? ` (${c.type})` : ''}`;
    if (!CARD_TYPES.includes(c.type)) throw new Error(`${name}: "${c.type}" isn't a card I know. The cards are: ${CARD_TYPES.join(', ')}.`);
    if (!Number.isFinite(Number(c.start)) || Number(c.start) < 0) throw new Error(`${name} needs a start time in seconds (0 or more), got ${JSON.stringify(c.start)}.`);
    if (!(Number(c.dur) > 0)) throw new Error(`${name} needs a length in seconds above 0, got ${JSON.stringify(c.dur)}.`);
    const start = Number(c.start);
    let dur = Number(c.dur);
    if (total != null) {
      if (start >= total - 1e-6) throw new Error(`${name} starts at ${r3(start)}s but the edit is only ${r3(total)}s long, so it would never show. Move it earlier or take it out.`);
      if (start + dur > total) dur = total - start; // a card can't run past the end
    }
    if (frames(dur, fps) < 1) throw new Error(`${name} is shorter than one frame at ${r3(fps)} frames per second.`);
    const spec = { type: c.type, dur: r3(dur), props: c.props ?? {} };
    // frames = length on the edit's own clock; drawFrames = what the drawn clip holds at cardRate
    out.push({ ...spec, start: r3(start), frames: frames(spec.dur, fps), drawFrames: frames(spec.dur, cardRate(fps)), hash: cardHash(spec, { look, fps, version }) });
  }
  out.sort((a, b) => a.start - b.start);
  const pad = Math.max(2, String(out.length).length);
  out.forEach((c, i) => { c.name = `${String(i + 1).padStart(pad, '0')}-${c.type}-${c.hash}.mov`; });
  return out;
}

// Match planned cards to the files already in cards/. Returns { keep: Map(index -> existing file
// name), stale: [file names no card wants] }. A file is reused when its type+hash match, even if its
// number changed (cards were added before it).
export function matchExisting(plan, files) {
  const free = files.filter((f) => CARD_FILE.test(f));
  const keep = new Map();
  plan.forEach((c, i) => {
    const j = free.indexOf(c.name);
    if (j >= 0) { keep.set(i, free.splice(j, 1)[0]); }
  });
  plan.forEach((c, i) => {
    if (keep.has(i)) return;
    const j = free.findIndex((f) => { const m = CARD_FILE.exec(f); return m[2] === c.type && m[3] === c.hash; });
    if (j >= 0) keep.set(i, free.splice(j, 1)[0]);
  });
  return { keep, stale: free };
}

export function cardTimeline(card, { fps }) {
  return { orientation: 'landscape', width: 1920, height: 1080, fps: cardRate(fps), duration: card.dur, items: [{ component: card.type, start: 0, end: card.dur, props: card.props }] };
}
