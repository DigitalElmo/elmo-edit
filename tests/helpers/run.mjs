// Runs node --test with a private temp folder for this run, removed afterwards, so the many temp folders the
// render and long-form tests make never pile up in the system temp folder (34 GB had built up by 1 Dec 2026).
// Usage: node tests/helpers/run.mjs "tests/*.render.mjs"
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const dir = mkdtempSync(join(tmpdir(), 'elmo-tests-'));
const env = { ...process.env, TMPDIR: dir, TMP: dir, TEMP: dir };
let status = 1;
try {
  const r = spawnSync(process.execPath, ['--test', ...process.argv.slice(2)], { stdio: 'inherit', env });
  status = r.status ?? 1;
} finally {
  rmSync(dir, { recursive: true, force: true });
}
process.exit(status);
