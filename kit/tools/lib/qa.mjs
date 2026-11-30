// Finished-mix checks for long-form edits: music bed levels, leftover half-words at cuts, end-screen opacity.

import { basename } from 'node:path';
import { CARD_FILE } from './lfcards.mjs';
import { audioMix, segAudio, stepBetween, fpsOf } from './longform.mjs';

const r1 = (n) => Math.round(n * 1000) / 1000;

// Music bed volume (dB) that puts the track's own RMS level at `target` dBFS, rounded to half a dB.
export function bedDb(trackRmsDb, target = -31.5) {
  const x = Number(trackRmsDb);
  if (x === -Infinity) throw new Error('That music track is silent where I measured it, so I can\'t set its level.');
  if (!Number.isFinite(x)) throw new Error('I couldn\'t measure how loud that music track is.');
  return Math.round((target - x) * 2) / 2;
}

// ffmpeg astats stderr -> overall RMS level in dB (the last "RMS level dB" line is the overall one).
export function parseRms(stderr) {
  const all = [...String(stderr).matchAll(/RMS level dB:\s*(-?inf|-?[\d.]+)/g)];
  if (!all.length) throw new Error('I couldn\'t measure how loud that music track is (ffmpeg gave no level).');
  const v = all.at(-1)[1];
  return /inf/.test(v) ? -Infinity : Number(v);
}

export const mmss = (t) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`;

const norm = (s) => String(s).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');

// Edit times where one laid segment ends and the next starts with a break in the sound: the source jumps (either
// way: a cold open jumps back), the audio comes from different microphones, or either side is sped up.
export function joinsFromLaid(laid, edit, fps = fpsOf(edit).fps) {
  const mixKey = (s) => JSON.stringify(Object.entries(audioMix(segAudio(edit, s))).sort());
  const joins = [];
  for (let i = 1; i < laid.length; i++) {
    const a = laid[i - 1];
    const b = laid[i];
    // a jump in a recording whose sound plays here is a cut in that sound, even with no gap in master time
    const jumped = stepBetween(edit, Object.keys(audioMix(segAudio(edit, a))), a.start, b.start, fps);
    const broke = Math.abs(b.start - a.end) > 1e-3 || jumped || mixKey(a) !== mixKey(b) || Boolean(a.speed) || Boolean(b.speed) || typeof a.video === 'object' || typeof b.video === 'object';
    if (broke) joins.push(r1(b.editStart));
  }
  return joins;
}

// Words that look like a half-word left at a cut: a run of at most `maxWords` words lasting under `maxDur` seconds
// that starts a phrase right after a join (or ends one right before it), or the same word on both sides of a join.
export function joinLeftovers(words, joins, { window = 0.5, maxWords = 3, maxDur = 1, pause = 0.4 } = {}) {
  const issues = [];
  const text = (run) => run.map((x) => x.w).join(' ');
  for (const j of joins) {
    // after the cut: the first word starting within the window, followed to the end of its phrase
    const i0 = words.findIndex((x) => x.start >= j - 0.1 && x.start <= j + window);
    if (i0 >= 0) {
      let i1 = i0;
      while (i1 + 1 < words.length && words[i1 + 1].start - words[i1].end < pause) i1++;
      const run = words.slice(i0, i1 + 1);
      if (run.length <= maxWords && run.at(-1).end - run[0].start < maxDur) {
        issues.push({ type: 'fragment', side: 'after', at: j, start: run[0].start, end: run.at(-1).end, text: text(run) });
      }
    }
    // before the cut: the last word ending within the window, followed back to the start of its phrase
    let k1 = -1;
    for (let k = words.length - 1; k >= 0; k--) if (words[k].end <= j + 0.1 && words[k].end >= j - window) { k1 = k; break; }
    if (k1 >= 0) {
      let k0 = k1;
      while (k0 > 0 && words[k0].start - words[k0 - 1].end < pause) k0--;
      const run = words.slice(k0, k1 + 1);
      if (run.length <= maxWords && run.at(-1).end - run[0].start < maxDur) {
        issues.push({ type: 'fragment', side: 'before', at: j, start: run[0].start, end: run.at(-1).end, text: text(run) });
      }
    }
    // the same word either side
    const before = words.filter((x) => x.end <= j + 0.1 && x.end >= j - window).at(-1);
    const after = words.find((x) => x.start >= j - 0.1 && x.start <= j + window);
    if (before && after && before !== after && norm(before.w) && norm(before.w) === norm(after.w)) {
      issues.push({ type: 'repeat', side: 'both', at: j, start: before.start, end: after.end, text: norm(before.w) });
    }
  }
  return issues.sort((a, b) => a.at - b.at);
}

export function issueMessage(i) {
  const t = mmss(i.at);
  if (i.type === 'repeat') return `At ${t} it says '${i.text}' on both sides of a cut — trim one?`;
  if (i.side === 'before') return `At ${t} there's a leftover '${i.text}...' just before a cut — trim it?`;
  return `At ${t} there's a leftover '...${i.text}' right after a cut — trim it?`;
}

// The type of a card from its file name (cards/NN-<type>-<hash>.mov, made by the cards step), else from a cardPlan
// entry of that type starting at the same time (a hand-made file); null when neither says.
export function cardType(card, cardPlan = []) {
  const m = CARD_FILE.exec(basename(String(card.file ?? '')));
  if (m) return m[2];
  const p = (cardPlan ?? []).find((x) => x && Math.abs(Number(x.start) - Number(card.start)) < 0.01);
  return p?.type ?? null;
}

// The end screen: the card whose type is lf-endscreen, else a card that runs to the end of the edit (one that isn't
// a known other card type first, then the one that has been up longest). Never just "the latest-starting card": a
// time-skip card can start after the end screen and still be on screen at the end. cards need `duration`.
export function endScreenCard(cards, total, { cardPlan = [] } = {}) {
  const list = (cards ?? []).filter((c) => Number.isFinite(c?.start));
  if (!list.length) return null;
  const typed = list.filter((c) => cardType(c, cardPlan) === 'lf-endscreen');
  if (typed.length) return typed.reduce((a, b) => (b.start > a.start ? b : a));
  const toEnd = list.filter((c) => c.start + Number(c.duration ?? 0) >= total - 0.1);
  if (!toEnd.length) return null;
  const plain = toEnd.filter((c) => !cardType(c, cardPlan));
  const pool = plain.length ? plain : toEnd.filter((c) => cardType(c, cardPlan) !== 'lf-skip');
  return (pool.length ? pool : toEnd).reduce((a, b) => (b.start < a.start ? b : a));
}

// Binary PGM (P5, 8-bit) -> { w, h, data }.
export function parsePgm(buf) {
  const m = /^P5\s+(\d+)\s+(\d+)\s+(\d+)\s/.exec(buf.subarray(0, 40).toString('latin1'));
  if (!m) throw new Error('I couldn\'t read the end screen\'s picture (unexpected format).');
  const w = Number(m[1]);
  const h = Number(m[2]);
  const data = buf.subarray(m[0].length);
  if (data.length < w * h) throw new Error('The end screen\'s picture was cut short, so I can\'t check it.');
  return { w, h, data };
}

// Lowest alpha in the centre 80 % of the frame; opaque when none is below 250.
export function alphaCheck({ w, h, data }) {
  const x0 = Math.floor(w * 0.1);
  const x1 = Math.ceil(w * 0.9);
  const y0 = Math.floor(h * 0.1);
  const y1 = Math.ceil(h * 0.9);
  let min = 255;
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) { const a = data[y * w + x]; if (a < min) min = a; }
  return { opaque: min >= 250, minAlpha: min };
}
