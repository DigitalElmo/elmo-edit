// One HyperFrames render at a time per reel folder: <graphics>/.render.lock holds the pid of
// the process rendering. A lock whose pid is no longer alive is stale and is taken over.
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export const LOCK_NAME = '.render.lock';

export function pidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return e.code === 'EPERM'; // exists, owned by someone else
  }
}

// Returns a release function. Throws at once if a live process holds the lock.
export function acquireLock(dir) {
  mkdirSync(dir, { recursive: true });
  const file = join(dir, LOCK_NAME);
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      writeFileSync(file, `${process.pid}\n`, { flag: 'wx' });
      let released = false;
      return () => {
        if (released) return;
        released = true;
        try {
          if (readFileSync(file, 'utf8').trim() === String(process.pid)) rmSync(file, { force: true });
        } catch { /* already gone */ }
      };
    } catch (e) {
      if (e.code !== 'EEXIST') throw e;
      let pid = NaN;
      try { pid = Number(readFileSync(file, 'utf8').trim()); } catch { /* vanished: retry */ }
      if (pidAlive(pid)) {
        throw new Error(`A render is already running for this reel (pid ${pid}, lock ${file}). Wait for it to finish; if that process is gone, delete the lock file.`);
      }
      rmSync(file, { force: true }); // stale
    }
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
