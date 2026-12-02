// Screenshot grabber: pure helpers (classify, selectorFor, cleanupScript) + a small Chrome DevTools
// driver (Node 22 global WebSocket + fetch, no dependencies). Never logs in, never keeps cookies:
// every run uses a fresh temp profile that is deleted afterwards.
import { spawn } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

export const BLOCKED_MESSAGE = 'Instagram and TikTok block logged-out visitors; screenshot it on your phone and drop the file in';
// 2000 CSS px x SCALE 3 = 6000 device px: plenty for a receipt. Taller (x3) kills Chrome on busy real pages.
export const MAX_PAGE_HEIGHT = 2000;
// Said when a page is longer than that (no pixel numbers: the saved file is 3x bigger, which only confuses).
export const LONG_PAGE_NOTE = 'This page is very long, so the screenshot keeps only the top part of it (the headline and the first few screens, plenty for a receipt). If the part you need is further down the page, screenshot it on your phone instead.';
export const TIMEOUT_MS = 45_000;
export const SCALE = 3;
const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36';

export class ShotError extends Error {}

const hostIs = (host, domain) => host === domain || host.endsWith(`.${domain}`);

export function classify(url) {
  let u;
  try { u = new URL(url); } catch { return { site: 'blocked', reason: `"${url}" is not a web address I can open (it should start with https://)` }; }
  if (!['http:', 'https:', 'file:'].includes(u.protocol)) return { site: 'blocked', reason: `I can only open web addresses (https://), not ${u.protocol}` };
  const h = u.hostname.toLowerCase().replace(/\.+$/, '');
  if (hostIs(h, 'instagram.com') || hostIs(h, 'tiktok.com')) return { site: 'blocked', reason: BLOCKED_MESSAGE };
  if (hostIs(h, 'x.com') || hostIs(h, 'twitter.com')) return { site: 'x' };
  if (hostIs(h, 'reddit.com')) return { site: 'reddit' };
  return { site: 'web' };
}

// The status id of an X/Twitter post link (x.com/<user>/status/<id>, /i/web/status/<id>, /i/status/<id>), or null.
export function xStatusId(url) {
  let u;
  try { u = new URL(url); } catch { return null; }
  return u.pathname.match(/\/status(?:es)?\/(\d{5,25})(?:\/|$)/)?.[1] ?? null;
}

// X shows nothing to logged-out headless visitors, but its public embed page does.
export const xEmbedUrl = (id) => `https://platform.twitter.com/embed/Tweet.html?id=${id}`;

// null = whole page. Otherwise { selector, index, hideChildren? }. Throws ShotError on a combination that makes no sense.
export function selectorFor({ site, what, author, index = 0 }) {
  if (what === 'page') return null;
  if (what === 'comment') {
    if (site !== 'reddit') throw new ShotError('Comment shots only work on Reddit. Use --what post or --what page here.');
    if (!author) throw new ShotError('A comment shot needs --author <name> (whose comment to grab).');
    const a = String(author).replace(/\\/g, '\\\\').replace(/"/g, '\\"');
    return { selector: `shreddit-comment[author="${a}"]`, index, hideChildren: true };
  }
  if (what === 'post') {
    if (site === 'x') return { selector: 'article', index };
    if (site === 'reddit') return { selector: 'shreddit-post', index };
    throw new ShotError('Post shots only work on X or Reddit links. Use --what page for other sites.');
  }
  throw new ShotError(`Unknown --what "${what}": use page, post or comment.`);
}

// A JS expression (string) that removes cookie banners, sign-in dialogs and scrims, then restores
// scrolling. An element is removed only if its class/id has a whole word like modal or cookie AND
// it floats over the page (fixed/sticky, or absolute with a high z-index) or is a dialog. Never
// removes html/body, the target, anything holding the target, main/article content, or an element
// carrying most of the page's text.
export function cleanupScript(targetSelector = null) {
  return `(() => {
  const target = ${JSON.stringify(targetSelector)};
  const keep = target ? Array.from(document.querySelectorAll(target)) : [];
  const words = /(^|[\\s_-])(dialog|modal|cookie|cookies|consent|banner|scrim|backdrop|overlay|upsell|gdpr|paywall)($|[\\s_-])/i;
  const bodyText = ((document.body && document.body.innerText) || '').length;
  const floats = (e) => {
    const cs = getComputedStyle(e);
    if (cs.position === 'fixed' || cs.position === 'sticky') return true;
    return cs.position === 'absolute' && (parseInt(cs.zIndex, 10) || 0) >= 100;
  };
  const isDialog = (e) => e.matches('dialog,[role="dialog"],[role="alertdialog"],[aria-modal="true"]');
  const holdsContent = (e) => keep.some((k) => e === k || e.contains(k))
    || e.querySelector('main,article,[role="main"]') !== null
    || (bodyText > 0 && ((e.innerText || '').length > bodyText * 0.5));
  const bad = new Set(document.querySelectorAll('dialog,[role="dialog"],[role="alertdialog"],[aria-modal="true"]'));
  document.querySelectorAll('[class],[id]').forEach((e) => {
    const cls = typeof e.className === 'string' ? e.className : (e.getAttribute('class') || '');
    if (words.test(cls + ' ' + (e.id || ''))) bad.add(e);
  });
  let removed = 0;
  bad.forEach((e) => {
    if (e === document.body || e === document.documentElement) return;
    if (!isDialog(e) && !floats(e)) return;
    if (holdsContent(e)) return;
    e.remove(); removed++;
  });
  document.querySelectorAll('header,reddit-header-large').forEach((e) => {
    if (e.tagName === 'HEADER' && !floats(e)) return;
    if (!holdsContent(e)) e.style.display = 'none';
  });
  for (const el of [document.documentElement, document.body]) {
    if (!el) continue;
    el.style.setProperty('overflow', 'auto', 'important');
    el.classList.remove('rpl-scroll-lock');
  }
  return removed;
})()`;
}

export function parseDevtoolsUrl(stderr) {
  return String(stderr).match(/DevTools listening on (ws:\/\/\S+)/)?.[1] ?? null;
}

export function shotMessage(raw, url) {
  const r = String(raw);
  if (/ERR_NAME_NOT_RESOLVED|ERR_CONNECTION|ERR_INTERNET|ERR_ADDRESS|ERR_TIMED_OUT|ERR_SSL|ERR_CERT|ERR_FILE_NOT_FOUND|ERR_BLOCKED/.test(r)) {
    return `I couldn't open ${url} (${r.replace(/^net::/, '')}). Check the link and your internet connection.`;
  }
  return `I couldn't open ${url} (${r}).`;
}

export async function chromePath() {
  const { defaultHf } = await import('../doctor.mjs');
  const r = await defaultHf(['browser', 'path']);
  const p = r.code === 0 ? r.stdout.trim().split(/\r?\n/).filter(Boolean).pop() : '';
  if (!p) throw new ShotError('I can\'t find the browser I use for screenshots. Run /elmo-edit:setup and it will get it for you.');
  return p;
}

// Kills the process and waits (briefly) for it to be gone, so the profile folder can be deleted.
// On Mac/Linux Chrome runs in its own process group, and the whole group is killed: a helper process left
// behind (they outlive the main process for a while) holds page connections and the stderr pipe, which
// kept the calling process alive (a CI test run hung for 50 minutes, 2 Dec 2026).
async function killChild(child) {
  if (!child) return;
  if (process.platform !== 'win32' && child.pid) { try { process.kill(-child.pid, 'SIGKILL'); } catch { /* group already gone */ } }
  if (child.exitCode === null && child.signalCode === null) {
    child.kill('SIGKILL');
    await new Promise((r) => { child.once('exit', r); setTimeout(r, 2000); });
  }
  child.stderr?.destroy();
}

// state.child is set the moment the process exists, so the caller can kill it on any path.
function launchChrome(chrome, profile, state) {
  return new Promise((resolve, reject) => {
    let child;
    let timer;
    const fail = (msg) => { clearTimeout(timer); killChild(child); reject(new ShotError(msg)); };
    try {
      child = spawn(chrome, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check', '--disable-gpu', '--hide-scrollbars', '--mute-audio', '--disable-extensions', 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'], detached: process.platform !== 'win32' });
    } catch (e) { reject(new ShotError(`I couldn't start the screenshot browser (${e.message}). Run /elmo-edit:setup.`)); return; }
    state.child = child;
    let buf = '';
    timer = setTimeout(() => fail('The screenshot browser did not start. Run /elmo-edit:setup to check it.'), state.launchTimeoutMs ?? 15_000);
    child.on('error', (e) => fail(`I couldn't start the screenshot browser (${e.message}). Run /elmo-edit:setup.`));
    const onExit = () => fail('The screenshot browser closed straight away. Run /elmo-edit:setup to check it.');
    child.on('exit', onExit);
    child.stderr.on('data', (d) => {
      buf += d;
      const ws = parseDevtoolsUrl(buf);
      if (ws) { clearTimeout(timer); child.removeListener('exit', onExit); resolve({ child, ws }); }
    });
  });
}

function connect(wsUrl) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl);
    let id = 0;
    const pending = new Map();
    const listeners = [];
    ws.onmessage = (ev) => {
      const m = JSON.parse(ev.data);
      if (m.id && pending.has(m.id)) {
        const { res, rej } = pending.get(m.id); pending.delete(m.id);
        if (m.error) rej(new Error(m.error.message)); else res(m.result);
      } else if (m.method) listeners.forEach((l) => l(m));
    };
    ws.onerror = () => reject(new Error('could not connect to the browser'));
    ws.onclose = () => { for (const { rej } of pending.values()) rej(new Error('browser closed')); pending.clear(); };
    ws.onopen = () => resolve({
      send: (method, params = {}) => new Promise((res, rej) => { const i = ++id; pending.set(i, { res, rej }); ws.send(JSON.stringify({ id: i, method, params })); }),
      on: (fn) => listeners.push(fn),
      close: () => { try { ws.close(); } catch { /* ignore */ } },
    });
  });
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Page-level connection: connect straight to the page's own websocket from /json/list.
async function pageSocket(ws) {
  const port = new URL(ws).port;
  const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
  let page = list.find((t) => t.type === 'page');
  if (!page) page = await (await fetch(`http://127.0.0.1:${port}/json/new?about:blank`, { method: 'PUT' })).json();
  return connect(page.webSocketDebuggerUrl);
}

export async function takeShot({ url, out, what, author, index = 0, width = 430, dark = false, settleMs, timeoutMs = TIMEOUT_MS, chrome, warn = () => {}, selectorOverride = null, launchTimeoutMs, loadCapMs = 7000 }) {
  const c = classify(url);
  if (c.site === 'blocked') throw new ShotError(c.reason);
  if (!what) what = c.site === 'web' ? 'page' : 'post';
  const sel = selectorOverride ?? selectorFor({ site: c.site, what, author, index });
  let navUrl = url;
  if (c.site === 'x' && what === 'post') {
    const id = xStatusId(url);
    if (!id) throw new ShotError("That X link doesn't point at a single post (it should look like x.com/name/status/123...).");
    navUrl = xEmbedUrl(id);
  }
  if (settleMs === undefined) settleMs = c.site === 'web' ? 1500 : 4000;
  chrome = chrome ?? await chromePath();

  const profile = mkdtempSync(join(tmpdir(), 'elmo-shot-'));
  const state = { child: null, cancelled: false, launchTimeoutMs };
  let page = null;
  let timer;
  const cleanup = async () => {
    state.cancelled = true;
    try { page?.close(); } catch { /* ignore */ }
    await killChild(state.child);
    rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  };
  const onSignal = (sig) => { cleanup().finally(() => process.exit(sig === 'SIGINT' ? 130 : 143)); };
  process.once('SIGINT', onSignal);
  process.once('SIGTERM', onSignal);
  const deadlineP = new Promise((_, rej) => { timer = setTimeout(() => rej(new ShotError(`That page didn't respond within ${Math.round(timeoutMs / 1000)} seconds, so I gave up. Check the link, or try again in a minute.`)), timeoutMs); });
  const work = (async () => {
    const launched = await launchChrome(chrome, profile, state);
    if (state.cancelled) { await cleanup(); throw new ShotError('cancelled'); }
    page = await pageSocket(launched.ws);
    if (state.cancelled) { await cleanup(); throw new ShotError('cancelled'); }
    let domReady; let loaded;
    const domP = new Promise((r) => { domReady = r; });
    const loadP = new Promise((r) => { loaded = r; });
    let mainFrame = null; let status = null;
    page.on((m) => {
      if (m.method === 'Page.domContentEventFired') domReady();
      if (m.method === 'Page.loadEventFired') loaded();
      if (m.method === 'Network.responseReceived' && m.params?.type === 'Document') {
        mainFrame ??= m.params.frameId;
        if (m.params.frameId === mainFrame && status === null) status = m.params.response?.status ?? null;
      }
    });
    await page.send('Page.enable');
    await page.send('Network.enable');
    await page.send('Emulation.setDeviceMetricsOverride', { width, height: 1300, deviceScaleFactor: SCALE, mobile: false });
    await page.send('Emulation.setUserAgentOverride', { userAgent: UA });
    if (dark) await page.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }] });
    const nav = await page.send('Page.navigate', { url: navUrl });
    if (nav.errorText) throw new ShotError(shotMessage(nav.errorText, url));
    // Ad- and stream-heavy pages may never fire "load": DOMContentLoaded is enough, then wait for
    // load only up to loadCapMs.
    await domP;
    let capTimer;
    await Promise.race([loadP, new Promise((res) => { capTimer = setTimeout(res, loadCapMs); })]);
    clearTimeout(capTimer);
    await sleep(settleMs);
    if (status !== null && status >= 400) warn(`The page answered with an error (HTTP ${status}), so the screenshot may show an error page, not the real content. Check the link.`);
    const ev = async (expression) => {
      const r = await page.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
      if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
      return r.result.value;
    };
    await ev(cleanupScript(sel?.selector ?? null));
    let clip;
    if (!sel) {
      const h = await ev('(() => { const b = document.body ? Math.ceil(document.body.getBoundingClientRect().bottom + window.scrollY) : 0; return b >= 100 ? b : Math.ceil(document.documentElement.scrollHeight); })()');
      const height = Math.min(h, MAX_PAGE_HEIGHT);
      if (h > MAX_PAGE_HEIGHT) warn(LONG_PAGE_NOTE);
      clip = { x: 0, y: 0, width, height, scale: 1 };
    } else {
      // Posts and comments render late: look for the element for a few seconds.
      const find = `document.querySelectorAll(${JSON.stringify(sel.selector)}).length`;
      let n = await ev(find);
      for (let i = 0; n <= sel.index && i < 10; i++) { await sleep(1000); await ev(cleanupScript(sel.selector)); n = await ev(find); }
      if (n <= sel.index) {
        throw new ShotError(what === 'comment'
          ? `I couldn't find a comment by ${author} on that page. Check the spelling, or the comment may be hidden behind a "more replies" link.`
          : c.site === 'x'
            ? "I couldn't load that post. It may be deleted or private, or X may be blocking logged-out visitors. Screenshot it on your phone and drop the file in."
            : `I couldn't find the ${what} on that page. It may need a login, or the link may not point at a single post.`);
      }
      const rect = await ev(`(() => {
        const el = document.querySelectorAll(${JSON.stringify(sel.selector)})[${sel.index}];
        ${sel.hideChildren ? `el.querySelectorAll(':scope shreddit-comment, :scope faceplate-partial, :scope [slot^="children"], :scope a[slot="more-comments-permalink"]').forEach((c) => { c.style.display = 'none'; });` : ''}
        el.scrollIntoView({ block: 'start' });
        const r = el.getBoundingClientRect();
        return { x: r.left + window.scrollX, y: r.top + window.scrollY, width: r.width, height: r.height };
      })()`);
      if (!rect.width || !rect.height) throw new ShotError(`The ${what} on that page has no size (it didn't render). Try again in a minute.`);
      clip = { ...rect, scale: 1 };
    }
    await sleep(300);
    const shot = await page.send('Page.captureScreenshot', { format: 'png', clip, captureBeyondViewport: true, fromSurface: true });
    mkdirSync(dirname(out), { recursive: true });
    writeFileSync(out, Buffer.from(shot.data, 'base64'));
    return { out, what, site: c.site, width: Math.round(clip.width * SCALE), height: Math.round(clip.height * SCALE) };
  })();
  work.catch(() => {}); // a late failure after the deadline must not crash the process
  try {
    return await Promise.race([work, deadlineP]);
  } catch (e) {
    if (e instanceof ShotError) throw e;
    if (/browser closed|target crashed|session closed|Inspected target/i.test(String(e.message))) {
      throw new ShotError('The page was too heavy to capture. Try --what post, or screenshot it on your phone.');
    }
    throw new ShotError(`The screenshot failed: ${e.message}`);
  } finally {
    clearTimeout(timer);
    process.removeListener('SIGINT', onSignal);
    process.removeListener('SIGTERM', onSignal);
    await cleanup();
  }
}
