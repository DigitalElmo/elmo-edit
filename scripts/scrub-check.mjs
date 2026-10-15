#!/usr/bin/env node
// Fails (exit 1) if personal data appears anywhere outside the example brand folder.
import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve, relative, extname, sep } from 'node:path';

// Patterns are built from fragments so this file does not match itself.
const j = (...p) => p.join('');
const PATTERNS = [
  ['home path (posix)', new RegExp(j('\\/Users', '\\/[A-Za-z]'))],
  ['home path (windows)', new RegExp(j('[A-Z]:\\\\{1,2}', 'Users', '\\\\{1,2}'), 'i')],
  ['owner first name', new RegExp(j('\\bab', 'dul'), 'i')],
  ['owner handle', new RegExp(j('ab', 'dulelmir'), 'i')],
  ['business name', new RegExp(j('sip', 'her'), 'i')],
  // A real address ends in a letter top-level domain, so pinned versions (pkg@1.2.3) and ffmpeg colours (red@0.5) pass.
  ['email address', /[\w.+-]+@[\w-]+(?:\.[\w-]+)*\.[A-Za-z]{2,}\b/g],
];
const EMAIL_ALLOWED = [j('noreply', '@anthropic.com'), j('@users.noreply', '.github.com')];

const SKIP_DIRS = new Set(['.git', 'node_modules', '.superpowers']);
const SKIP_FILES = new Set(['package-lock.json']);
const SKIP_EXT = new Set(['.wav', '.mp4', '.mov', '.png', '.jpg', '.woff2']);

const root = resolve(process.argv[2] ?? '.');
const skipPaths = [join(root, 'brands', 'digital-elmo')];

function isSkipped(p) {
  return skipPaths.some((s) => p === s || p.startsWith(s + sep));
}

function* walk(dir) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (isSkipped(p)) continue;
    if (e.isSymbolicLink()) continue;
    if (e.isDirectory()) {
      if (!SKIP_DIRS.has(e.name)) yield* walk(p);
    } else if (!SKIP_FILES.has(e.name) && !SKIP_EXT.has(extname(e.name).toLowerCase())) {
      yield p;
    }
  }
}

let hits = 0;
for (const file of walk(root)) {
  const lines = readFileSync(file, 'utf8').split('\n');
  lines.forEach((line, i) => {
    for (const [label, re] of PATTERNS) {
      const text = label === 'email address'
        ? EMAIL_ALLOWED.reduce((t, a) => t.split(a).join(''), line)
        : line;
      re.lastIndex = 0;
      if (re.test(text)) {
        console.log(`${relative(root, file)}:${i + 1}: ${label}`);
        hits++;
      }
    }
  });
}
process.exit(hits ? 1 : 0);
