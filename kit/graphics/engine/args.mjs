import { parseArgs as nodeParseArgs } from 'node:util';

export const USAGE = 'Usage: node build.mjs --timeline <file> [--words <file>] [--brand <id|path>] '
  + '[--bg transparent|key|grey|<video file>] [--out index.html]';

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
      help: { type: 'boolean' },
    },
    strict: true,
    allowPositionals: false,
  });
  return { ...values };
}
