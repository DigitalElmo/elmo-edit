import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync, symlinkSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { tmpdir } from './helpers/fixtures.mjs';

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), '..', 'scripts', 'scrub-check.mjs');
// Banned strings are assembled at runtime so this file stays clean under the scrub itself.
const HOME_PATH = ['', 'Users', 'someone', ''].join('/');
const NAME = ['Ab', 'dul'].join('');
const MAIL = ['a', 'b.com'].join('@');

function scrub(root) {
  return spawnSync(process.execPath, [SCRIPT, root], { encoding: 'utf8' });
}
function project(files) {
  const root = tmpdir();
  for (const [rel, body] of Object.entries(files)) {
    const f = join(root, rel);
    mkdirSync(dirname(f), { recursive: true });
    writeFileSync(f, body);
  }
  return root;
}

test('passes clean input', () => {
  const r = scrub(project({ 'a.md': 'hello world\n' }));
  assert.equal(r.status, 0, r.stdout + r.stderr);
});

test('fails on a home path', () => {
  const r = scrub(project({ 'a.md': `see ${HOME_PATH}x\n` }));
  assert.equal(r.status, 1);
  assert.match(r.stdout, /a\.md:1:/);
});

test('fails on the owner name', () => {
  assert.equal(scrub(project({ 'docs/a.md': `by ${NAME}\n` })).status, 1);
});

test('fails on an email address but allows noreply addresses', () => {
  assert.equal(scrub(project({ 'a.md': `mail ${MAIL}\n` })).status, 1);
  const ok = ['noreply', 'anthropic.com'].join('@');
  assert.equal(scrub(project({ 'a.md': `Co-Authored-By: X <${ok}>\n` })).status, 0);
});

test('pinned package versions and ffmpeg colour alphas are not email addresses', () => {
  const pinned = ['npx --yes hyperframes', '0.8.159 skills'].join('@');
  const colour = ['drawbox=color=red', '0.28'].join('@');
  assert.equal(scrub(project({ 'a.md': `${pinned}\n${colour}\n` })).status, 0);
  const sub = ['someone', 'mail.example.co.uk'].join('@');
  assert.equal(scrub(project({ 'b.md': `${sub}\n` })).status, 1);
});

test('ignores brands/digital-elmo, .git, node_modules, .superpowers', () => {
  const root = project({
    'brands/digital-elmo/brand.json': `${NAME} ${MAIL}`,
    '.git/config': NAME,
    'node_modules/x/index.js': NAME,
    '.superpowers/n.md': NAME,
    'ok.md': 'fine',
  });
  assert.equal(scrub(root).status, 0);
});

test('skips binary extensions', () => {
  assert.equal(scrub(project({ 'a.png': NAME })).status, 0);
});

test('fails on windows home paths with single and double backslashes', () => {
  const one = ['C:', 'Users', 'x'].join('\\');
  const two = ['c:', 'users', 'x'].join('\\\\');
  assert.equal(scrub(project({ 'a.md': one })).status, 1);
  assert.equal(scrub(project({ 'a.md': two })).status, 1);
});

test('skips lockfiles and symlinks', () => {
  const root = project({ 'package-lock.json': NAME, 'ok.md': 'fine' });
  const outside = project({ 'secret.md': NAME });
  try { symlinkSync(join(outside, 'secret.md'), join(root, 'link.md')); } catch { return; }
  assert.equal(scrub(root).status, 0);
});
