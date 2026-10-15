import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

// Returns a list of human-readable problems; empty means the timeline can be built.
// Messages name the item index and component so the user can find the line in the JSON.
export function validateTimeline(T, COMPONENTS, { baseDir = process.cwd() } = {}) {
  const errs = [];
  const D = Number(T.duration);
  if (!(D > 0)) errs.push('timeline: duration must be a positive number of seconds');
  if (!Array.isArray(T.items)) return [...errs, 'timeline: items must be a list'];
  T.items.forEach((it, i) => {
    const name = it?.component;
    const comp = Object.hasOwn(COMPONENTS, name ?? '') ? COMPONENTS[name] : null;
    if (!comp) {
      errs.push(`item ${i}: unknown component "${name}" (known: ${Object.keys(COMPONENTS).join(', ')})`);
      return;
    }
    const label = `item ${i} (${name})`;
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
    if (typeof comp.validate === 'function') {
      for (const m of comp.validate(props, T) ?? []) errs.push(`${label}: ${m}`);
    }
  });
  return errs;
}
