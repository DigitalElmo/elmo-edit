#!/usr/bin/env node
// Screenshot a web page, an X post, or a Reddit post/comment for a receipt panel.
//   node elmo.mjs shot <url> --out <file.png> [--what page|post|comment] [--author <name>] [--index 0] [--width 430] [--dark]
import { parseArgs } from 'node:util';
import { resolve } from 'node:path';
import { isMain } from '../graphics/engine/args.mjs';
import { takeShot, ShotError } from './lib/shot.mjs';

export const USAGE = 'Usage: node elmo.mjs shot <url> --out <file.png> [--what page|post|comment] [--author <name>] [--index 0] [--width 430] [--dark]';

export async function main(argv) {
  let v;
  try {
    v = parseArgs({ args: argv, allowPositionals: true, options: { out: { type: 'string' }, what: { type: 'string' }, author: { type: 'string' }, index: { type: 'string' }, width: { type: 'string' }, dark: { type: 'boolean' } } });
  } catch (e) { console.error(`${e.message}\n${USAGE}`); return 1; }
  const url = v.positionals[0];
  if (!url || !v.values.out) { console.error(USAGE); return 1; }
  const width = v.values.width === undefined ? 430 : Number(v.values.width);
  const index = v.values.index === undefined ? 0 : Number(v.values.index);
  if (!Number.isInteger(width) || width < 200 || width > 2000) { console.error('--width must be a whole number between 200 and 2000.'); return 1; }
  if (!Number.isInteger(index) || index < 0) { console.error('--index must be 0 or a positive whole number.'); return 1; }
  try {
    const r = await takeShot({ url, out: resolve(v.values.out), what: v.values.what, author: v.values.author, index, width, dark: !!v.values.dark, warn: (m) => console.error(`Warning: ${m}`) });
    console.log(`Saved ${r.out} (${r.width} x ${r.height} px, ${r.what} from ${r.site})`);
    return 0;
  } catch (e) {
    console.error(e instanceof ShotError ? e.message : `The screenshot failed: ${e.message}`);
    return 1;
  }
}

if (isMain(import.meta.url)) process.exitCode = await main(process.argv.slice(2));
