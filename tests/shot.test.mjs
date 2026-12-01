import { test } from 'node:test';
import assert from 'node:assert/strict';
import { classify, selectorFor, cleanupScript, BLOCKED_MESSAGE, parseDevtoolsUrl, shotMessage, xStatusId, xEmbedUrl } from '../kit/tools/lib/shot.mjs';

test('classify: instagram and tiktok are blocked with the exact message', () => {
  for (const u of ['https://www.instagram.com/p/abc/', 'https://instagram.com/reel/x', 'https://vm.tiktok.com/abc', 'https://www.tiktok.com/@a/video/1']) {
    const c = classify(u);
    assert.equal(c.site, 'blocked', u);
    assert.equal(c.reason, 'Instagram and TikTok block logged-out visitors; screenshot it on your phone and drop the file in');
  }
  assert.equal(BLOCKED_MESSAGE, 'Instagram and TikTok block logged-out visitors; screenshot it on your phone and drop the file in');
});

test('classify: x, reddit, web', () => {
  assert.equal(classify('https://x.com/a/status/1').site, 'x');
  assert.equal(classify('https://twitter.com/a/status/1').site, 'x');
  assert.equal(classify('https://mobile.twitter.com/a/status/1').site, 'x');
  assert.equal(classify('https://www.reddit.com/r/a/comments/1/b/').site, 'reddit');
  assert.equal(classify('https://old.reddit.com/r/a/comments/1/b/').site, 'reddit');
  assert.equal(classify('https://example.com/').site, 'web');
  assert.equal(classify('https://notinstagram.com/').site, 'web');
  assert.equal(classify('https://fakex.com/').site, 'web');
  assert.equal(classify('file:///tmp/a.html').site, 'web');
});

test('classify: junk and odd schemes are refused with a plain reason', () => {
  assert.equal(classify('not a url').site, 'blocked');
  assert.match(classify('not a url').reason, /web address/);
  assert.equal(classify('javascript:alert(1)').site, 'blocked');
  assert.equal(classify('ftp://x.com/a').site, 'blocked');
});

test('selectorFor', () => {
  assert.deepEqual(selectorFor({ site: 'x', what: 'post' }), { selector: 'article', index: 0 });
  assert.deepEqual(selectorFor({ site: 'reddit', what: 'post' }), { selector: 'shreddit-post', index: 0 });
  assert.deepEqual(selectorFor({ site: 'reddit', what: 'comment', author: 'bob', index: 1 }), { selector: 'shreddit-comment[author="bob"]', index: 1, hideChildren: true });
  assert.equal(selectorFor({ site: 'web', what: 'page' }), null);
  assert.equal(selectorFor({ site: 'x', what: 'page' }), null);
  assert.throws(() => selectorFor({ site: 'reddit', what: 'comment' }), /--author/);
  assert.throws(() => selectorFor({ site: 'x', what: 'comment', author: 'a' }), /Reddit/);
  assert.throws(() => selectorFor({ site: 'web', what: 'post' }), /X or Reddit/);
});

test('selectorFor escapes quotes in an author name', () => {
  assert.equal(selectorFor({ site: 'reddit', what: 'comment', author: 'a"]b' }).selector, 'shreddit-comment[author="a\\"]b"]');
});

test('cleanupScript is an expression that mentions every required keyword and restores scroll', () => {
  const s = cleanupScript();
  for (const w of ['dialog', 'modal', 'cookie', 'consent', 'banner', 'scrim', 'backdrop', 'overlay', 'upsell']) assert.match(s, new RegExp(w));
  assert.match(s, /overflow/);
  assert.doesNotThrow(() => new Function(`return ${s}`));
  assert.doesNotThrow(() => new Function(`return ${cleanupScript('a[b="c"]')}`));
});

test('parseDevtoolsUrl', () => {
  assert.equal(parseDevtoolsUrl('foo\nDevTools listening on ws://127.0.0.1:5555/devtools/browser/abc\n'), 'ws://127.0.0.1:5555/devtools/browser/abc');
  assert.equal(parseDevtoolsUrl('nothing'), null);
});

test('shotMessage maps raw failures to plain English', () => {
  assert.match(shotMessage('net::ERR_NAME_NOT_RESOLVED', 'https://nope.invalid/'), /couldn't open/);
  assert.match(shotMessage('net::ERR_CONNECTION_REFUSED', 'http://localhost:1/'), /couldn't open/);
});

test('classify: a trailing dot on the host does not dodge the block', () => {
  assert.equal(classify('https://instagram.com./p/x').site, 'blocked');
  assert.equal(classify('https://www.tiktok.com../x').site, 'blocked');
  assert.equal(classify('https://x.com./a/status/1').site, 'x');
});

test('xStatusId reads every X link shape', () => {
  assert.equal(xStatusId('https://x.com/Rockstargames/status/1859635221391462628'), '1859635221391462628');
  assert.equal(xStatusId('https://twitter.com/a/status/1859635221391462628?s=20'), '1859635221391462628');
  assert.equal(xStatusId('https://mobile.twitter.com/a/status/1859635221391462628/photo/1'), '1859635221391462628');
  assert.equal(xStatusId('https://x.com/i/web/status/1859635221391462628'), '1859635221391462628');
  assert.equal(xStatusId('https://x.com/i/status/1859635221391462628'), '1859635221391462628');
  assert.equal(xStatusId('https://x.com/Rockstargames'), null);
  assert.equal(xStatusId('nope'), null);
  assert.equal(xEmbedUrl('123'), 'https://platform.twitter.com/embed/Tweet.html?id=123');
});

test('cleanupScript only removes floating things, with word-boundary class matching', () => {
  const s = cleanupScript();
  assert.match(s, /fixed/);
  assert.match(s, /main,article/);
  assert.doesNotMatch(s, /\|dialog\|modal\|cookie\|consent\|scrim/);
});

test('shot --help prints the usage and exits 0', async () => {
  const { main, USAGE } = await import('../kit/tools/shot.mjs');
  const out = [];
  const orig = console.log;
  console.log = (...a) => out.push(a.join(' '));
  try { assert.equal(await main(['--help']), 0); } finally { console.log = orig; }
  assert.equal(out.join('\n'), USAGE);
  assert.match(USAGE, /never logs in/);
});

test('the long-page note talks about the top of the page, not pixel counts', async () => {
  const { LONG_PAGE_NOTE } = await import('../kit/tools/lib/shot.mjs');
  assert.match(LONG_PAGE_NOTE, /top part/);
  assert.ok(!/\d{3,}/.test(LONG_PAGE_NOTE));
});
