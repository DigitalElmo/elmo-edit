import { homedir } from 'node:os';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));

export const KIT_ROOT = resolve(here, '..', '..');
export const REPO_ROOT = resolve(KIT_ROOT, '..');

export function userHome() {
  return homedir();
}

export function elmoHome() {
  return process.env.ELMO_HOME || join(userHome(), '.elmo-edit');
}

export function slugify(str) {
  const slug = String(str)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return slug || 'reel';
}
