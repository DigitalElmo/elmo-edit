import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { probe } from '../../tools/lib/ffmpeg.mjs';
import { isImage } from './media.mjs';
import { PANELS } from './split.mjs';
import { ORIENTATIONS } from './timeline.mjs';

// Returns a list of human-readable problems; empty means the timeline can be built.
// Messages name the item index and component so the user can find the line in the JSON.
export function validateTimeline(T, COMPONENTS, { baseDir = process.cwd() } = {}) {
  const errs = [];
  const D = Number(T.duration);
  if (!(D > 0)) errs.push('timeline: duration must be a positive number of seconds');
  if (T.orientation != null && !ORIENTATIONS.includes(T.orientation)) {
    errs.push(`timeline: "orientation" must be "vertical" or "landscape" (a 9:16 reel or a 16:9 long-form video), got ${JSON.stringify(T.orientation)}`);
  }
  if (!Array.isArray(T.items)) return [...errs, 'timeline: items must be a list'];
  T.items.forEach((it, i) => {
    const name = it?.component;
    const comp = Object.hasOwn(COMPONENTS, name ?? '') ? COMPONENTS[name] : null;
    if (!comp) {
      errs.push(`item ${i}: unknown component "${name}" (known: ${Object.keys(COMPONENTS).join(', ')})`);
      return;
    }
    const label = `item ${i} (${name})`;
    const landscapeCard = comp.orientation === 'landscape';
    const landscapeTimeline = T.orientation === 'landscape';
    if (landscapeCard && !landscapeTimeline) {
      errs.push(`${label}: this is a landscape (16:9) card, but the timeline is vertical; add "orientation": "landscape" to the timeline or use a reel card`);
      return;
    }
    if (!landscapeCard && landscapeTimeline) {
      const lf = Object.keys(COMPONENTS).filter((k) => COMPONENTS[k].orientation === 'landscape');
      errs.push(`${label}: this is a vertical reel card and would be squashed on a landscape timeline; use an lf- card (${lf.join(', ')})`);
      return;
    }
    const { start, end } = it;
    if (!Number.isFinite(start) || !Number.isFinite(end)) {
      errs.push(`${label}: start and end must be numbers of seconds`);
    } else {
      if (start < 0) errs.push(`${label}: start (${start}) must not be negative`);
      if (end <= start) errs.push(`${label}: end (${end}) must be after start (${start})`);
      else if (D > 0 && end > D + 1e-6) errs.push(`${label}: ends at ${end}s, beyond the timeline duration of ${D}s`);
    }
    const props = { ...comp.defaults, ...(it.props ?? {}) };
    for (const k of comp.requires) {
      if (props[k] == null || props[k] === '') errs.push(`${label}: missing required prop "${k}"`);
    }
    if (it.broll && !comp.broll) errs.push(`${label}: ${name} does not take b-roll`);
    else if (it.broll && !existsSync(resolve(baseDir, it.broll))) errs.push(`${label}: b-roll file not found: ${it.broll}`);
    else if (!it.broll && comp.brollRequired) errs.push(`${label}: needs b-roll (set "broll" on the item to a clip or image file)`);
    if (it.brollStart != null && !(Number.isFinite(it.brollStart) && it.brollStart >= 0)) errs.push(`${label}: brollStart must be a number of seconds, 0 or more`);
    if (typeof comp.assets === 'function') {
      for (const a of comp.assets(props) ?? []) {
        if (typeof a === 'string' && !existsSync(resolve(baseDir, a))) errs.push(`${label}: file not found: ${a}`);
      }
    }
    if (props.split && !comp.ownsSplitPanel && props.panel != null && !PANELS.includes(props.panel)) {
      errs.push(`${label}: "panel" must be ${PANELS.map((x) => `"${x}"`).join(' or ')}`);
    }
    if (typeof comp.validate === 'function') {
      for (const m of comp.validate(props, T, it) ?? []) errs.push(`${label}: ${m}`);
    }
  });
  return errs;
}

// The checks that need ffprobe, so they are async and run after validateTimeline passes.
// A b-roll clip must cover its slot: probe duration >= (end - start) + brollStart. Images have no length.
// `probeFn` is injectable for tests.
export async function validateMedia(T, COMPONENTS, { baseDir = process.cwd(), probeFn = probe } = {}) {
  const errs = [];
  const seen = new Map();
  for (const [i, it] of (T.items ?? []).entries()) {
    if (!it?.broll || !COMPONENTS[it.component]?.broll || isImage(it.broll)) continue;
    const hold = !!COMPONENTS[it.component]?.brollHold; // holds its last frame: only readability is checked, not length
    const label = `item ${i} (${it.component})`;
    const abs = resolve(baseDir, it.broll);
    if (!existsSync(abs)) continue; // validateTimeline already reported it
    if (!seen.has(abs)) {
      seen.set(abs, probeFn(abs).then((r) => r.duration, (e) => new Error(String(e.message).split('\n')[0])));
    }
    const dur = await seen.get(abs);
    if (dur instanceof Error) { errs.push(`${label}: cannot read b-roll ${it.broll}: ${dur.message}`); continue; }
    if (!Number.isFinite(dur)) { errs.push(`${label}: cannot read duration of ${it.broll}`); continue; }
    if (Array.isArray(it.segments)) { // each part must be inside the clip
      it.segments.forEach((sg, k) => {
        if (!Array.isArray(sg) || sg.length !== 2) return; // validateTimeline already reported it
        if (Number(sg[0]) >= dur - 1e-3) errs.push(`${label}: segments part ${k + 1} starts at ${Number(sg[0])}s, past the end of b-roll ${it.broll} (${dur.toFixed(2)}s long)`);
        else if (Number(sg[1]) > dur + 0.05) errs.push(`${label}: segments part ${k + 1} ends at ${Number(sg[1])}s but b-roll ${it.broll} is only ${dur.toFixed(2)}s long`);
      });
      continue;
    }
    if (hold) { // a short clip holds its last frame, but it must have a frame at brollStart
      if (Number(it.brollStart || 0) >= dur - 1e-3) errs.push(`${label}: brollStart ${Number(it.brollStart)}s is past the end of b-roll ${it.broll} (${dur.toFixed(2)}s long)`);
      continue;
    }
    const slot = Number(it.end) - Number(it.start);
    const need = slot + Number(it.brollStart || 0);
    if (dur < need - 1e-3) {
      errs.push(`${label}: b-roll ${it.broll} is ${dur.toFixed(2)}s long but the item needs ${need.toFixed(2)}s (${slot.toFixed(2)}s slot${it.brollStart ? ` + ${Number(it.brollStart)}s brollStart` : ''}); use a longer clip or a shorter item`);
    }
  }
  return errs;
}
