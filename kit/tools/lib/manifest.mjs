// reel.json: the small record a reel folder keeps about itself.
//   {clip: absolute path of the camera original, title, brand: brand id, kitVersion, createdAt (ISO), style: null | 'full' | 'light'}
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { KIT_ROOT } from './paths.mjs';

export const MANIFEST = 'reel.json';

export function kitVersion(kitRoot = KIT_ROOT) {
  return readFileSync(join(kitRoot, 'KIT_VERSION'), 'utf8').trim();
}

export function makeManifest({ clip, title, brand, kitRoot, now = new Date() }) {
  return { clip, title, brand, kitVersion: kitVersion(kitRoot), createdAt: now.toISOString(), style: null };
}

export function writeManifest(dir, manifest) {
  writeFileSync(join(dir, MANIFEST), `${JSON.stringify(manifest, null, 2)}\n`);
}

export function readManifest(dir) {
  const file = join(dir, MANIFEST);
  try { return JSON.parse(readFileSync(file, 'utf8')); } catch (e) { throw new Error(`Cannot read ${file}: ${e.message}`); }
}
