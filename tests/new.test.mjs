import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeClip, tmpdir } from './helpers/fixtures.mjs';
import { main, shouldCopy, npmCommand, createReel, COMPRESSED_WARNING } from '../kit/tools/new.mjs';
import { readManifest } from '../kit/tools/lib/manifest.mjs';
import { exampleBrandNotice, EXAMPLE_BRAND_NOTICE } from '../kit/tools/lib/brand.mjs';
import { dispatch } from '../kit/tools/elmo.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const KIT_VERSION = readFileSync(join(ROOT, 'kit', 'KIT_VERSION'), 'utf8').trim();

let prevHome;
before(() => {
  prevHome = process.env.ELMO_HOME;
  process.env.ELMO_HOME = join(tmpdir(), 'elmo home'); // no config.json: shipped brand
});
after(() => {
  if (prevHome === undefined) delete process.env.ELMO_HOME; else process.env.ELMO_HOME = prevHome;
});

async function capture(fn) {
  const out = [];
  const err = [];
  const o = { log: console.log, warn: console.warn, error: console.error };
  console.log = (...a) => out.push(a.join(' '));
  console.warn = (...a) => err.push(a.join(' '));
  console.error = (...a) => err.push(a.join(' '));
  try { return { code: await fn(), out: out.join('\n'), err: err.join('\n') }; } finally { Object.assign(console, o); }
}

test('shouldCopy leaves out installs, renders, built pages and lock files', () => {
  for (const rel of ['node_modules', join('node_modules', 'gsap'), join('graphics', 'renders'), join('graphics', 'index.html'),
    join('graphics', 'assets'), join('graphics', '.hyperframes'), join('sfx', 'extras'), join('graphics', '.render.lock'),
    'brand', 'demo', join('graphics', 'timeline.json'), 'reel.json', join('tools', 'docs.mjs')]) {
    assert.equal(shouldCopy(rel), false, rel);
  }
  for (const rel of ['tools', join('tools', 'elmo.mjs'), join('graphics', 'build.mjs'), join('sfx', 'boom.wav'), 'package.json', 'package-lock.json', 'presets']) {
    assert.equal(shouldCopy(rel), true, rel);
  }
});

test('npmCommand runs npm-cli.js with node on Windows and npm elsewhere', () => {
  const w = npmCommand(['ci'], 'win32', { exists: () => true });
  assert.equal(w.cmd, process.execPath);
  assert.match(w.args[0], /npm-cli\.js$/);
  assert.deepEqual(w.args.slice(1), ['ci']);
  const viaEnv = npmCommand(['ci'], 'win32', { env: { npm_execpath: join('D:', 'npm', 'bin', 'npm-cli.js') }, exists: (p) => p.startsWith('D:') });
  assert.equal(viaEnv.args[0], join('D:', 'npm', 'bin', 'npm-cli.js'));
  assert.throws(() => npmCommand(['ci'], 'win32', { env: {}, exists: () => false }), /Cannot find npm's npm-cli\.js/);
  assert.deepEqual(npmCommand(['ci'], 'darwin'), { cmd: 'npm', args: ['ci'] });
});

test('new copies the kit, writes reel.json + brand snapshot + timeline skeleton, never touches the clip', async () => {
  const dir = join(tmpdir(), 'clips folder');
  mkdirSync(dir, { recursive: true });
  const clip = makeClip(dir, { seconds: 2, width: 720, height: 1280, fps: 25, name: 'My Clip.mp4' });
  const before = statSync(clip);
  const { code, out, err } = await capture(() => main([clip, '--title', 'Big News!', '--skip-install']));
  assert.equal(code, 0, err);
  const reel = join(dir, 'big-news-edit');
  assert.ok(existsSync(join(reel, 'tools', 'elmo.mjs')));
  assert.ok(existsSync(join(reel, 'graphics', 'build.mjs')));
  assert.ok(existsSync(join(reel, 'presets', 'light.json')));
  assert.equal(existsSync(join(reel, 'node_modules')), false);
  assert.equal(existsSync(join(reel, 'graphics', 'renders')), false);
  assert.equal(existsSync(join(reel, 'demo')), false);

  const m = readManifest(reel);
  assert.equal(m.clip, clip);
  assert.equal(m.title, 'Big News!');
  assert.equal(m.brand, 'digital-elmo');
  assert.equal(m.kitVersion, KIT_VERSION);
  assert.equal(m.style, null);
  assert.ok(!Number.isNaN(Date.parse(m.createdAt)));

  const b = JSON.parse(readFileSync(join(reel, 'brand', 'brand.json'), 'utf8'));
  assert.equal(b.id, 'digital-elmo');
  assert.equal(b.dir, undefined);

  const tl = JSON.parse(readFileSync(join(reel, 'graphics', 'timeline.json'), 'utf8'));
  assert.equal(tl.width, 720);
  assert.equal(tl.height, 1280);
  assert.equal(tl.fps, 25);
  assert.ok(Math.abs(tl.duration - 2) < 0.1, `duration ${tl.duration}`);
  assert.deepEqual(tl.items, []);
  assert.equal(tl.title, 'Big News!');

  const after = statSync(clip);
  assert.equal(after.size, before.size);
  assert.equal(after.mtimeMs, before.mtimeMs);
  assert.match(out, /Next/);
  // testsrc2 compresses to well under 8 Mbps.
  assert.ok(err.includes(COMPRESSED_WARNING), err);
  // The example brand was only the default: say so, and remember it in the reel's snapshot.
  assert.match(err, /NOTICE: You're using the example Digital Elmo brand/);
  assert.ok(existsSync(join(reel, 'brand', '.example-default')));
});

test('new with --brand digital-elmo chosen explicitly prints no example-brand notice and no marker', async () => {
  const dir = join(tmpdir(), 'clips explicit');
  mkdirSync(dir, { recursive: true });
  const clip = makeClip(dir, { seconds: 1, name: 'e.mp4' });
  const { code, err } = await capture(() => main([clip, '--brand', 'digital-elmo', '--skip-install']));
  assert.equal(code, 0, err);
  assert.ok(!/example Digital Elmo brand/.test(err));
  assert.equal(existsSync(join(dir, 'e-edit', 'brand', '.example-default')), false);
});

test('new refuses an existing folder, --suffix picks the next free name', async () => {
  const dir = join(tmpdir(), 'clips again');
  mkdirSync(dir, { recursive: true });
  const clip = makeClip(dir, { seconds: 1, name: 'take one.mp4' });
  assert.equal((await capture(() => main([clip, '--skip-install']))).code, 0);
  assert.ok(existsSync(join(dir, 'take-one-edit', 'reel.json')));
  const again = await capture(() => main([clip, '--skip-install']));
  assert.equal(again.code, 1);
  assert.match(again.err, /already exists/);
  assert.equal((await capture(() => main([clip, '--skip-install', '--suffix']))).code, 0);
  assert.ok(existsSync(join(dir, 'take-one-edit-2', 'reel.json')));
});

test('new --out makes the reel folder inside another folder and leaves the clip folder untouched', async () => {
  const dir = join(tmpdir(), 'read only raw');
  mkdirSync(dir, { recursive: true });
  const clip = makeClip(dir, { seconds: 1, name: 'take.mp4' });
  const work = join(tmpdir(), 'work folder');
  const { code, out, err } = await capture(() => main([clip, '--out', work, '--title', 'My Reel', '--skip-install']));
  assert.equal(code, 0, err);
  assert.ok(existsSync(join(work, 'my-reel-edit', 'reel.json')));
  assert.equal(existsSync(join(dir, 'my-reel-edit')), false);
  assert.equal(readManifest(join(work, 'my-reel-edit')).clip, clip);
  assert.match(out, /my-reel-edit/);
});

test('a reel made from the default example brand stops showing the notice after brand use digital-elmo', async () => {
  const home = join(tmpdir(), 'fresh home notice');
  const prev = process.env.ELMO_HOME;
  process.env.ELMO_HOME = home;
  try {
    const dir = join(tmpdir(), 'clips notice');
    mkdirSync(dir, { recursive: true });
    const clip = makeClip(dir, { seconds: 1, name: 'n.mp4' });
    const made = await capture(() => main([clip, '--skip-install']));
    assert.equal(made.code, 0, made.err);
    assert.match(made.err, /example Digital Elmo brand/);
    const reel = join(dir, 'n-edit');
    assert.equal(exampleBrandNotice(undefined, { kitRoot: reel, env: {} }), EXAMPLE_BRAND_NOTICE);
    const used = await capture(() => dispatch(['brand', 'use', 'digital-elmo']));
    assert.equal(used.code, 0, used.err);
    assert.equal(exampleBrandNotice(undefined, { kitRoot: reel, env: {} }), null);
  } finally {
    process.env.ELMO_HOME = prev;
  }
});

test('new snapshots a named brand and fails on a missing clip', async () => {
  const dir = join(tmpdir(), 'brand pick');
  mkdirSync(dir, { recursive: true });
  const clip = makeClip(dir, { seconds: 1, name: 'b.mp4' });
  const r = await createReel(clip, { brand: 'digital-elmo', skipInstall: true, quiet: true });
  assert.equal(JSON.parse(readFileSync(join(r.dir, 'brand', 'brand.json'), 'utf8')).id, 'digital-elmo');
  const missing = await capture(() => main([join(dir, 'nope.mp4'), '--skip-install']));
  assert.equal(missing.code, 1);
  assert.match(missing.err, /not found/i);
});

test('elmo.mjs registers new, doctor and demo', async () => {
  const { code, err } = await capture(() => dispatch(['nope']));
  assert.equal(code, 1);
  for (const c of ['new', 'doctor', 'demo']) assert.match(err, new RegExp(`\\b${c}\\b`));
});

test('overwrite only replaces an earlier reel folder', async () => {
  const dir = join(tmpdir(), 'overwrite');
  mkdirSync(dir, { recursive: true });
  const clip = makeClip(dir, { seconds: 1, name: 'o.mp4' });
  const other = join(dir, 'not a reel');
  mkdirSync(other);
  writeFileSync(join(other, 'keep.txt'), 'x');
  await assert.rejects(createReel(clip, { dest: other, overwrite: true, skipInstall: true, quiet: true }), /not a reel folder/);
  assert.ok(existsSync(join(other, 'keep.txt')));
  const work = join(dir, 'work');
  await createReel(clip, { dest: work, overwrite: true, skipInstall: true, quiet: true });
  writeFileSync(join(work, 'stale.txt'), 'x');
  await createReel(clip, { dest: work, overwrite: true, skipInstall: true, quiet: true });
  assert.equal(existsSync(join(work, 'stale.txt')), false);
  assert.ok(existsSync(join(work, 'reel.json')));
});

test('brand snapshot prefixes font files by role so same-named files do not collide', async () => {
  const dir = join(tmpdir(), 'fonts clash');
  const bdir = join(dir, 'my brand');
  mkdirSync(join(bdir, 'a'), { recursive: true });
  mkdirSync(join(bdir, 'b'), { recursive: true });
  writeFileSync(join(bdir, 'a', 'font.woff2'), 'AAA');
  writeFileSync(join(bdir, 'b', 'font.woff2'), 'BBB');
  writeFileSync(join(bdir, 'brand.json'), JSON.stringify({ id: 'clash', fonts: {
    display: { family: 'Disp', file: 'a/font.woff2', weights: [800] },
    body: { family: 'Body', file: 'b/font.woff2', weights: [500] },
  } }));
  const clip = makeClip(dir, { seconds: 1, name: 'f.mp4' });
  const r = await createReel(clip, { brand: bdir, skipInstall: true, quiet: true });
  const b = JSON.parse(readFileSync(join(r.dir, 'brand', 'brand.json'), 'utf8'));
  assert.equal(b.fonts.display.file, 'fonts/display-font.woff2');
  assert.equal(b.fonts.body.file, 'fonts/body-font.woff2');
  assert.equal(readFileSync(join(r.dir, 'brand', 'fonts', 'display-font.woff2'), 'utf8'), 'AAA');
  assert.equal(readFileSync(join(r.dir, 'brand', 'fonts', 'body-font.woff2'), 'utf8'), 'BBB');
});
