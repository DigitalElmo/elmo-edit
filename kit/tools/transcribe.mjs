#!/usr/bin/env node
// Word-level transcript through HyperFrames' whisper/parakeet.
//   node transcribe.mjs <clip> [--out cut/words.json] [--brand <id|path>] [--engine auto|whisper|parakeet]
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { isMain } from '../graphics/engine/args.mjs';
import { hf } from './lib/hf.mjs';
import { loadBrand } from './lib/brand.mjs';

export const USAGE = 'Usage: node transcribe.mjs <clip> [--out cut/words.json] [--brand <id|path>] [--engine auto|whisper|parakeet]';

const norm = (s) => String(s).toLowerCase().replace(/[^\p{L}\p{N}']+/gu, '');

// Case-insensitive whole-word replacement; a key may be several words ("hyper frames").
// A match collapses into the replacement's words spread evenly over the matched time span.
export function applyWordFixes(words, fixes) {
  const rules = Object.entries(fixes ?? {})
    .map(([k, v]) => ({ key: k.split(/\s+/).map(norm).filter(Boolean), to: String(v).split(/\s+/).filter(Boolean) }))
    .filter((r) => r.key.length && r.to.length)
    .sort((a, b) => b.key.length - a.key.length);
  const out = [];
  for (let i = 0; i < words.length;) {
    const rule = rules.find((r) => r.key.every((k, j) => words[i + j] && norm(words[i + j].w) === k));
    if (!rule) { out.push(words[i++]); continue; }
    const first = words[i];
    const last = words[i + rule.key.length - 1];
    const step = (last.end - first.start) / rule.to.length;
    rule.to.forEach((w, j) => out.push({ w, start: round(first.start + j * step), end: round(first.start + (j + 1) * step) }));
    i += rule.key.length;
  }
  return out;
}
const round = (n) => Math.round(n * 1000) / 1000;

export async function transcribe(clip, { engine = 'auto', brand } = {}) {
  const work = mkdtempSync(join(tmpdir(), 'elmo-transcribe-'));
  try {
    const args = ['transcribe', resolve(clip), '--json', '--dir', work];
    if (engine !== 'auto') args.push('--engine', engine);
    const { stdout } = await hf(args, { cwd: work });
    // Prefer the path HyperFrames reports; fall back to the project dir.
    const line = stdout.split('\n').reverse().find((l) => l.trim().startsWith('{'));
    let file = join(work, 'transcript.json');
    try { file = JSON.parse(line).transcriptPath ?? file; } catch { /* use fallback */ }
    const raw = JSON.parse(readFileSync(file, 'utf8'));
    const words = raw
      .filter((t) => String(t.text).trim())
      .map((t) => ({ w: String(t.text).trim(), start: round(t.start), end: round(t.end) }));
    return applyWordFixes(words, brand?.wordFixes);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

export async function main(argv) {
  let parsed;
  try {
    parsed = parseArgs({
      args: argv,
      options: { out: { type: 'string' }, brand: { type: 'string' }, engine: { type: 'string' }, help: { type: 'boolean' } },
      allowPositionals: true,
    });
  } catch (e) { console.error(`${e.message}\n${USAGE}`); return 1; }
  const { values, positionals } = parsed;
  if (values.help || positionals.length !== 1) { console.error(USAGE); return values.help ? 0 : 1; }
  const engine = values.engine ?? 'auto';
  if (!['auto', 'whisper', 'parakeet'].includes(engine)) { console.error(`Unknown engine "${engine}"\n${USAGE}`); return 1; }
  try {
    const brand = loadBrand(values.brand);
    const words = await transcribe(positionals[0], { engine, brand });
    const out = resolve(values.out ?? join('cut', 'words.json'));
    mkdirSync(dirname(out), { recursive: true });
    writeFileSync(out, JSON.stringify(words, null, 1));
    // A fresh transcript makes any earlier source-time copy stale.
    const stale = join(dirname(out), 'words.source.json');
    if (existsSync(stale)) unlinkSync(stale);
    console.log(`${words.length} words -> ${out}`);
    return 0;
  } catch (e) { console.error(e.message); return 1; }
}

if (isMain(import.meta.url)) process.exitCode = await main(process.argv.slice(2));
