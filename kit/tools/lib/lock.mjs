// One HyperFrames render at a time per reel folder: <graphics>/.render.lock holds
// {pid, host, started} of the process rendering. A lock is stale when it is older than 12 h, or
// when it was taken on this machine by a pid that is no longer alive (or it cannot be read).
// A stale lock is renamed away (atomic, so two takers cannot both win) before a new one is created.
import { hostname } from 'node:os';
import { mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export const LOCK_NAME = '.render.lock';
export const STALE_AFTER_MS = 12 * 3600 * 1000;

export function pidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return e.code === 'EPERM'; // exists, owned by someone else
  }
}

// Parsed lock (also reads the older plain-pid format), or null if unreadable.
function readLock(file) {
  let text;
  let mtime;
  try { text = readFileSync(file, 'utf8'); mtime = statSync(file).mtimeMs; } catch { return { gone: true }; }
  try {
    const j = JSON.parse(text);
    if (j && Number.isInteger(j.pid)) return { text, pid: j.pid, host: j.host, started: Date.parse(j.started) || mtime };
  } catch { /* not JSON */ }
  const pid = Number(text.trim());
  if (Number.isInteger(pid) && pid > 0) return { text, pid, host: hostname(), started: mtime };
  return { text, pid: NaN };
}

function isStale(l) {
  if (!Number.isInteger(l.pid)) return true;
  if (Date.now() - l.started > STALE_AFTER_MS) return true;
  return l.host === hostname() && !pidAlive(l.pid);
}

// Returns a release function. Throws at once if a live process holds the lock.
export function acquireLock(dir) {
  mkdirSync(dir, { recursive: true });
  const file = join(dir, LOCK_NAME);
  const mine = JSON.stringify({ pid: process.pid, host: hostname(), started: new Date().toISOString() });
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      writeFileSync(file, mine, { flag: 'wx' });
      let released = false;
      return () => {
        if (released) return;
        released = true;
        try {
          if (readFileSync(file, 'utf8') === mine) rmSync(file, { force: true });
        } catch { /* already gone */ }
      };
    } catch (e) {
      if (e.code !== 'EEXIST') throw e;
    }
    const held = readLock(file);
    if (held.gone) continue;
    if (!isStale(held)) {
      const where = held.host && held.host !== hostname() ? ` on ${held.host}` : '';
      throw new Error(`A render is already running for this reel (pid ${held.pid}${where}, lock ${file}). Wait for it to finish; if that process is gone, delete the lock file.`);
    }
    // Take the stale lock over: rename it away, and put it back if it changed under us.
    const aside = `${file}.stale-${process.pid}-${Date.now()}`;
    try { renameSync(file, aside); } catch { continue; }
    let movedText = '';
    try { movedText = readFileSync(aside, 'utf8'); } catch { /* ignore */ }
    if (movedText !== held.text) {
      try { renameSync(aside, file); } catch { /* someone else holds it now */ }
      throw new Error(`Another process took the render lock ${file} at the same moment; try again when it finishes.`);
    }
    rmSync(aside, { force: true });
  }
  throw new Error(`Could not take the render lock ${file}`);
}

export async function withLock(dir, fn) {
  const release = acquireLock(dir);
  try {
    return await fn();
  } finally {
    release();
  }
}
