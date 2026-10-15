import { parseArgs as nodeParseArgs } from 'node:util';
import { realpathSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const USAGE = 'Usage: node build.mjs --timeline <file> [--words <file>] [--brand <id|path>] '
  + '[--bg transparent|key|grey|<video file>] [--out index.html]\n'
  + '       proof helpers: [--only <item index>] [--captions-only] [--no-captions]';

// Returns only the flags that were given. Unknown flags throw (with the flag name).
export function parseArgs(argv) {
  const { values } = nodeParseArgs({
    args: argv,
    options: {
      timeline: { type: 'string' },
      words: { type: 'string' },
      brand: { type: 'string' },
      bg: { type: 'string' },
      out: { type: 'string' },
      only: { type: 'string' },
      'captions-only': { type: 'boolean' },
      'no-captions': { type: 'boolean' },
      help: { type: 'boolean' },
    },
    strict: true,
    allowPositionals: false,
  });
  const { 'captions-only': captionsOnly, 'no-captions': noCaptions, only, ...rest } = values;
  const out = { ...rest };
  if (only !== undefined) {
    if (!/^\d+$/.test(only)) throw new Error(`--only needs an item index (0, 1, 2 ...), got "${only}"`);
    out.only = Number(only);
  }
  if (captionsOnly) out.captionsOnly = true;
  if (noCaptions) out.noCaptions = true;
  return out;
}

// True when the module at importMetaUrl is the script node was started with. Both sides go
// through realpath (symlinked kit folders) and are compared case-insensitively on Windows.
export function isMain(importMetaUrl, argv1 = process.argv[1]) {
  if (!argv1) return false;
  const real = (p) => {
    let r;
    try { r = realpathSync(p); } catch { r = resolve(p); }
    return process.platform === 'win32' ? r.toLowerCase() : r;
  };
  return real(fileURLToPath(importMetaUrl)) === real(argv1);
}
