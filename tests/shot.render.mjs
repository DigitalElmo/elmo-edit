// Drives the real HyperFrames Chrome against a local file:// fixture (no network).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync, existsSync, readdirSync, chmodSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { takeShot, ShotError } from '../kit/tools/lib/shot.mjs';
import { main } from '../kit/tools/shot.mjs';
import { readRgba } from '../kit/tools/lib/image.mjs';

let dir;
const PAGE = `<!doctype html><html><body style="margin:0;background:#fff">
<div id="cookie-banner" style="position:fixed;top:0;left:0;right:0;height:120px;background:#ff0000;z-index:9">cookies</div>
<div class="modal-scrim" style="position:fixed;inset:0;background:#000;opacity:.8;z-index:10"></div>
<div role="dialog" style="position:fixed;top:300px;left:40px;width:300px;height:200px;background:#0000ff;z-index:11">Sign in</div>
<main><article id="post" style="height:700px;background:#00aa00;margin:0">Real content</article></main>
<div style="height:200px;background:#ffff00">footer</div></body></html>`;
const px = (img, x, y) => { const i = (y * img.width + x) * 4; return [img.data[i], img.data[i + 1], img.data[i + 2]]; };
const near = (a, b) => a.every((v, i) => Math.abs(v - b[i]) < 12);

before(() => { dir = mkdtempSync(join(tmpdir(), 'shot-render-')); writeFileSync(join(dir, 'page.html'), PAGE); });
after(() => rmSync(dir, { recursive: true, force: true }));

test('page shot: banner, scrim and dialog are gone; width = 430 x 3', async () => {
  const out = join(dir, 'out', 'page.png'); // folder is created
  const r = await takeShot({ url: pathToFileURL(join(dir, 'page.html')).href, out, settleMs: 200 });
  assert.ok(existsSync(out));
  const img = await readRgba(out);
  assert.equal(img.width, 430 * 3);
  assert.equal(r.width, 1290);
  assert.ok(near(px(img, 100, 60 * 3), [0, 170, 0]), `where the banner was: ${px(img, 100, 180)}`);
  assert.ok(near(px(img, 200 * 3, 400 * 3), [0, 170, 0]), `where the dialog was: ${px(img, 600, 1200)}`);
  assert.ok(near(px(img, 100, 750 * 3), [255, 255, 0]), 'footer still there');
});

test('element shot: only the element, at width x 3, with the dialog removed', async () => {
  const out = join(dir, 'el.png');
  const r = await takeShot({ url: pathToFileURL(join(dir, 'page.html')).href, out, what: 'post', selectorOverride: { selector: '#post', index: 0 }, settleMs: 100 });
  const img = await readRgba(out);
  assert.equal(img.width, 430 * 3);
  assert.equal(img.height, 700 * 3);
  assert.ok(near(px(img, 600, 1200), [0, 170, 0]));
  assert.equal(r.height, 2100);
});

test('element not found: plain message (comment by an author)', async () => {
  await assert.rejects(
    takeShot({ url: pathToFileURL(join(dir, 'page.html')).href, out: join(dir, 'nf.png'), what: 'comment', author: 'ghost', selectorOverride: { selector: 'shreddit-comment[author="ghost"]', index: 0 }, settleMs: 100 }),
    /couldn't find a comment by ghost on that page/);
}, { timeout: 30_000 });

test('tall page is capped at 6000 CSS px with a warning', async () => {
  writeFileSync(join(dir, 'tall.html'), '<body style="margin:0"><div style="height:9000px;background:#0a0"></div></body>');
  const warnings = [];
  const r = await takeShot({ url: pathToFileURL(join(dir, 'tall.html')).href, out: join(dir, 'tall.png'), settleMs: 100, warn: (m) => warnings.push(m) });
  assert.equal(r.height, 6000 * 3);
  assert.equal(warnings.length, 1);
});

test('unreachable URL fails fast with a plain message', async () => {
  const t0 = Date.now();
  await assert.rejects(takeShot({ url: 'http://127.0.0.1:1/', out: join(dir, 'x.png'), settleMs: 100 }), (e) => e instanceof ShotError && /couldn't open/.test(e.message));
  assert.ok(Date.now() - t0 < 20_000);
});

test('the deadline stops a page that never loads, and Chrome and the profile are cleaned up', async () => {
  const net = await import('node:net');
  const srv = net.createServer(() => { /* accept and say nothing */ });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const before = readdirSync(tmpdir()).filter((n) => n.startsWith('elmo-shot-')).length;
  const t0 = Date.now();
  await assert.rejects(takeShot({ url: `http://127.0.0.1:${srv.address().port}/`, out: join(dir, 'h.png'), timeoutMs: 4000 }), /gave up/);
  srv.closeAllConnections?.(); srv.close();
  assert.ok(Date.now() - t0 < 12_000);
  assert.equal(readdirSync(tmpdir()).filter((n) => n.startsWith('elmo-shot-')).length, before);
});

test('instagram is refused without launching anything', async () => {
  await assert.rejects(takeShot({ url: 'https://www.instagram.com/p/x/', out: join(dir, 'i.png') }), /block logged-out visitors/);
});

test('missing comment author gives the plain message (reddit host, local fixture not needed)', async () => {
  const code = await main(['https://www.reddit.com/r/x/comments/1/y/', '--out', join(dir, 'c.png'), '--what', 'comment']);
  assert.equal(code, 1);
});

test('page mode keeps real content wrapped in modal-free / cookie-consent-enabled classes', async () => {
  writeFileSync(join(dir, 'wrap.html'), `<!doctype html><body style="margin:0">
<div id="app" class="cookie-consent-enabled"><div class="modal-free overlay-container">
<div class="hero-banner" style="height:300px;background:#00aa00">Hero text that is real content</div>
<p style="height:300px;background:#00aa00">More real content here</p></div></div>
<div class="cookie-banner" style="position:fixed;bottom:0;left:0;right:0;height:200px;background:#f00;z-index:50">accept</div></body>`);
  const out = join(dir, 'wrap.png');
  await takeShot({ url: pathToFileURL(join(dir, 'wrap.html')).href, out, settleMs: 100 });
  const img = await readRgba(out);
  assert.ok(near(px(img, 100, 200 * 3), [0, 170, 0]), 'hero banner kept');
  assert.ok(near(px(img, 100, 500 * 3), [0, 170, 0]), 'paragraph kept');
  // the floating cookie banner (bottom of the 1300px viewport) is gone
  assert.ok(!near(px(img, 100, 1200 * 3), [255, 0, 0]), 'fixed cookie banner removed');
});

test('a page that never fires load still gets shot after DOMContentLoaded plus the cap', async () => {
  const http = await import('node:http');
  const srv = http.createServer((req, res) => {
    if (req.url === "/hang.png") return; // never answers: the load event never fires
    res.setHeader('content-type', 'text/html');
    res.end('<!doctype html><body style="margin:0"><div style="height:400px;background:#0a0">ok</div><img src="/hang.png"></body>');
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const t0 = Date.now();
  const out = join(dir, 'hang.png');
  await takeShot({ url: `http://127.0.0.1:${srv.address().port}/`, out, settleMs: 100, loadCapMs: 1500 });
  srv.closeAllConnections?.(); srv.close();
  assert.ok(existsSync(out));
  assert.ok(Date.now() - t0 < 15_000);
}, { timeout: 30_000 });

function fakeChrome(name, body) {
  const f = join(dir, name);
  writeFileSync(f, `#!/bin/sh\necho $$ > "${join(dir, name + '.pid')}"\n${body}\n`);
  chmodSync(f, 0o755);
  return { f, pidFile: join(dir, name + '.pid') };
}
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const shotDirs = () => readdirSync(tmpdir()).filter((n) => n.startsWith('elmo-shot-')).length;

test('launch that never reports a DevTools address: process killed, profile deleted', async () => {
  const { f, pidFile } = fakeChrome('stuck', 'exec sleep 300');
  const before = shotDirs();
  await assert.rejects(takeShot({ url: 'https://example.com/', out: join(dir, 'l.png'), chrome: f, launchTimeoutMs: 1000 }), /did not start/);
  assert.equal(alive(Number(readFileSync(pidFile, 'utf8'))), false);
  assert.equal(shotDirs(), before);
});

test('overall deadline fires while Chrome is still launching: no orphan, no recreated profile', async () => {
  const { f, pidFile } = fakeChrome('slow', 'exec sleep 300');
  const before = shotDirs();
  await assert.rejects(takeShot({ url: 'https://example.com/', out: join(dir, 'l2.png'), chrome: f, timeoutMs: 1000, launchTimeoutMs: 20_000 }), /gave up/);
  await new Promise((r) => setTimeout(r, 1500));
  assert.equal(alive(Number(readFileSync(pidFile, 'utf8'))), false);
  assert.equal(shotDirs(), before);
});

test('Chrome that exits straight away: plain message, nothing left behind', async () => {
  const { f } = fakeChrome('dies', 'exit 1');
  const before = shotDirs();
  await assert.rejects(takeShot({ url: 'https://example.com/', out: join(dir, 'l3.png'), chrome: f }), /closed straight away/);
  assert.equal(shotDirs(), before);
});
