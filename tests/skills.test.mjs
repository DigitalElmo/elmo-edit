// The six plugin skills: frontmatter, every plugin path they name exists, every elmo.mjs command they name is
// registered, the generated component reference is current, and the JSON examples they show are valid.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { commands } from '../kit/tools/elmo.mjs';
import { generate, notesOf, DEFAULT_OUT } from '../kit/tools/docs.mjs';
import { COMPONENTS } from '../kit/graphics/components/index.mjs';
import { validateTimeline } from '../kit/graphics/engine/validate.mjs';
import { normalizeTimeline } from '../kit/graphics/engine/timeline.mjs';
import { parseCarousel } from '../kit/tools/carousel.mjs';
import { DEFAULT_BRAND } from '../kit/tools/lib/brand.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SKILLS = join(ROOT, 'skills');
const NAMES = ['reel', 'script', 'carousel', 'overlay', 'setup', 'brand'];

function mdFiles(dir) {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? mdFiles(p) : n.endsWith('.md') ? [p] : [];
  });
}
const ALL_MD = mdFiles(SKILLS);
const read = (p) => readFileSync(p, 'utf8');

// Minimal frontmatter reader: the block between the first two --- lines, one key: value per line.
function frontmatter(text) {
  const m = text.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n/);
  if (!m) return null;
  const out = {};
  for (const line of m[1].split(/\r?\n/)) {
    const kv = line.match(/^([a-zA-Z_-]+):\s*(.*)$/);
    if (kv) out[kv[1]] = kv[2].trim();
  }
  return out;
}

test('exactly the six skills exist', () => {
  const dirs = readdirSync(SKILLS).filter((n) => statSync(join(SKILLS, n)).isDirectory()).sort();
  assert.deepEqual(dirs, [...NAMES].sort());
});

for (const name of NAMES) {
  test(`${name}: SKILL.md frontmatter has name and a triggering description`, () => {
    const text = read(join(SKILLS, name, 'SKILL.md'));
    const fm = frontmatter(text);
    assert.ok(fm, 'frontmatter block');
    assert.equal(fm.name, name);
    assert.ok(fm.description && fm.description.length >= 80, 'description is present and specific');
    assert.ok(fm.description.length <= 1024, `description is ${fm.description.length} chars (max 1024)`);
    assert.match(fm.description, /"[^"]+"/, 'description quotes natural trigger phrases');
    assert.ok(!/^["']/.test(fm.description), 'description is a plain scalar (no stray quoting)');
    assert.ok(text.split('\n').length < 250, 'SKILL.md stays focused (< 250 lines)');
  });
}

test('descriptions carry the agreed trigger phrases', () => {
  const desc = Object.fromEntries(NAMES.map((n) => [n, frontmatter(read(join(SKILLS, n, 'SKILL.md'))).description]));
  const want = {
    reel: ['edit this reel', 'edit my video', 'cut my video', 'cut this clip', 'add captions'],
    script: ['write a reel script'],
    carousel: ['make a carousel'],
    overlay: ['lower third'],
    setup: ['set up elmo edit'],
    brand: ['make my brand'],
  };
  for (const [n, phrases] of Object.entries(want)) for (const p of phrases) assert.ok(desc[n].includes(p), `${n}: "${p}"`);
});

test('every ${CLAUDE_PLUGIN_ROOT}/... path in the skills exists in the repo', () => {
  const seen = [];
  for (const f of ALL_MD) {
    for (const m of read(f).matchAll(/\$\{CLAUDE_PLUGIN_ROOT\}\/([^\s"'`)<>\]]*)/g)) {
      const rel = m[1].replace(/[.,:;]+$/, '');
      seen.push(rel);
      assert.ok(existsSync(join(ROOT, ...rel.split('/').filter(Boolean))), `${f.slice(ROOT.length + 1)}: ${rel} does not exist`);
    }
  }
  assert.ok(seen.some((p) => p.startsWith('kit/tools/elmo.mjs')), 'skills run the plugin CLI');
});

test('skills never write ${CLAUDE_PLUGIN_ROOT} as a shell variable or an unquoted path', () => {
  for (const f of ALL_MD) {
    const text = read(f);
    assert.ok(!/\$CLAUDE_PLUGIN_ROOT\b/.test(text), `${f}: use \${CLAUDE_PLUGIN_ROOT} (substituted at load), not $CLAUDE_PLUGIN_ROOT`);
    for (const line of text.split('\n')) {
      if (/^\s*(node|cd) /.test(line) && line.includes('${CLAUDE_PLUGIN_ROOT}')) {
        assert.match(line, /"\$\{CLAUDE_PLUGIN_ROOT\}[^"]*"/, `${f}: quote plugin paths (they may contain spaces): ${line}`);
      }
    }
  }
});

test('every elmo.mjs <command> named in the skills is a registered command', () => {
  const named = new Set();
  for (const f of ALL_MD) {
    for (const m of read(f).matchAll(/elmo\.mjs"?\s+([a-z][\w-]*)/g)) named.add(m[1]);
  }
  for (const c of named) assert.ok(Object.hasOwn(commands, c), `elmo.mjs ${c} is not a registered command`);
  for (const c of ['new', 'transcribe', 'cut', 'render', 'proof', 'encode', 'doctor', 'demo', 'carousel', 'brand']) {
    assert.ok(named.has(c), `skills should document elmo.mjs ${c}`);
  }
});

test('relative markdown links between skill files resolve', () => {
  for (const f of ALL_MD) {
    for (const m of read(f).matchAll(/\]\(([^)#\s]+\.md)\)/g)) {
      assert.ok(existsSync(resolve(dirname(f), m[1])), `${f}: link ${m[1]} is broken`);
    }
  }
});

test('components.md is generated and up to date', () => {
  assert.equal(DEFAULT_OUT, join(ROOT, 'skills', 'reel', 'reference', 'components.md'));
  assert.equal(read(DEFAULT_OUT), generate(), 'run: node kit/tools/docs.mjs');
  const r = spawnSync(process.execPath, [join(ROOT, 'kit', 'tools', 'docs.mjs'), '--check'], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
});

test('components.md covers every component with its summary, required props and notes', () => {
  const md = read(DEFAULT_OUT);
  for (const [name, c] of Object.entries(COMPONENTS)) {
    assert.ok(typeof c.summary === 'string' && c.summary.length > 10, `${name} has a summary`);
    assert.ok(md.includes(`## ${name}\n`), `${name} heading`);
    assert.ok(md.includes(c.summary), `${name} summary`);
    for (const k of c.requires) assert.ok(md.includes(`\`${k}\``), `${name} requires ${k}`);
  }
});

test('notesOf takes the first comment block', () => {
  assert.equal(notesOf("import x from 'y';\n\n// one\n// two\nexport default {};\n// later"), 'one\ntwo');
  assert.equal(notesOf('export default {};'), '');
});

test('docs.mjs --check fails on a stale file', () => {
  const r = spawnSync(process.execPath, [join(ROOT, 'kit', 'tools', 'docs.mjs'), '--check', '--out', join(ROOT, 'skills', 'reel', 'SKILL.md')], { encoding: 'utf8' });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /out of date/);
});

// Every ```json block in a file, in order.
function jsonBlocks(file) {
  return [...read(file).matchAll(/```json\n([\s\S]*?)\n```/g)].map((m) => JSON.parse(m[1]));
}
const brand = structuredClone(DEFAULT_BRAND);
const notFound = (e) => /not found/.test(e);

test('timeline.md example is a valid timeline (file paths aside)', () => {
  const [tl, sfx] = jsonBlocks(join(SKILLS, 'reel', 'reference', 'timeline.md'));
  const errs = validateTimeline(normalizeTimeline(tl, brand), COMPONENTS).filter((e) => !notFound(e));
  assert.deepEqual(errs, []);
  assert.ok(tl.items[0].props.instant && tl.items[0].start === 0, 'opens with an instant title at 0');
  assert.ok(Array.isArray(sfx) && sfx.every((s) => Number.isFinite(s.t) && s.file));
});

test('overlay example is a valid timeline', () => {
  const [tl] = jsonBlocks(join(SKILLS, 'overlay', 'SKILL.md'));
  assert.deepEqual(validateTimeline(normalizeTimeline(tl, brand), COMPONENTS), []);
});

test('carousel example parses and every slide item validates (file paths aside)', () => {
  const [raw] = jsonBlocks(join(SKILLS, 'carousel', 'SKILL.md'));
  const { errors, carousel } = parseCarousel(raw);
  assert.deepEqual(errors, []);
  carousel.slides.forEach((s) => {
    const tl = { width: carousel.width, height: carousel.height, fps: carousel.fps, duration: carousel.duration,
      items: s.items.map((it) => ({ start: 0, end: carousel.duration, ...it })) };
    assert.deepEqual(validateTimeline(normalizeTimeline(tl, brand), COMPONENTS).filter((e) => !notFound(e)), []);
  });
});

test('reel skill carries the non-negotiable house rules', () => {
  const skill = read(join(SKILLS, 'reel', 'SKILL.md'));
  const rules = read(join(SKILLS, 'reel', 'reference', 'house-rules.md'));
  for (const s of ['Full or Light', 'wait for OK', '"split": true', '"mark": false', 'instant: true', 'camera original', 'copy of the reel folder', 'key-colour', 'proof']) {
    assert.ok(skill.includes(s), `SKILL.md mentions ${s}`);
  }
  for (const s of ['0.5 s', 'hideCaptions', 'symmetric', 'at least as long as its slot', 'One render at a time', 'explicit', 'CapCut']) {
    assert.ok(rules.includes(s), `house-rules.md mentions ${s}`);
  }
});

test('house rules: receipts are split screens, tight takes use --trim-only', () => {
  const all = ALL_MD.map(read).join('\n');
  assert.ok(!/--min-pause 30/.test(all), 'no --min-pause 30 advice (it keeps the take uncut, not head/tail trimmed)');
  assert.ok(read(join(SKILLS, 'reel', 'SKILL.md')).includes('--trim-only'));
  const [tl] = jsonBlocks(join(SKILLS, 'reel', 'reference', 'timeline.md'));
  for (const it of tl.items.filter((i) => i.component === 'receipt')) {
    assert.equal(it.props.split, true, 'worked-example receipts are split');
    assert.equal(it.props.y, undefined, 'split receipts leave y to the engine');
    assert.ok(!it.hideCaptions, 'split items keep their captions (at the seam)');
  }
  const full = JSON.parse(readFileSync(join(ROOT, 'kit', 'presets', 'full.json'), 'utf8'));
  assert.ok(full.rules.some((r) => /split: true/.test(r)), 'Full preset says receipts are split');
});
