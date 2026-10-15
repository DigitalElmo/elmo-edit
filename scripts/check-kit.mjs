// Contributor guard: the tests import the kit's fonts and gsap from kit/node_modules.
// Prints the fix and exits 1 when they are missing; never installs anything itself.
import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const FIX = 'run: cd kit && npm ci';

export function missingKitPackages(root) {
  return ['@fontsource', 'gsap'].filter((p) => !existsSync(join(root, 'kit', 'node_modules', p)));
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  const missing = missingKitPackages(root);
  if (missing.length) {
    console.error(`kit/node_modules is missing ${missing.join(' and ')}.\n${FIX}`);
    process.exitCode = 1;
  }
}
