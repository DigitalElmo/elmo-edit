#!/usr/bin/env node
// Long-form (16:9, one or more cameras) edits for YouTube.
//
//   node longform.mjs init --master <name>=<clip> [--cam <name>=<clip> ...] [--title T] [--out edit.json]
//        syncs every other camera to the master by sound and writes edit.json with one segment per camera clip
//   node longform.mjs segments --cutlist cut/cutlist.json [--edit edit.json]
//        replaces the segments with the master camera's cut list (snapped to the frame grid)
//   node longform.mjs encode [--edit edit.json] [--draft] [--out <file>] [--jobs N] [--only-audio]
//        chunked x264 encode (chunks join by stream copy) + one audio mix -> "<TITLE> - FINAL.mp4"
//   node longform.mjs subs --words cut/words.json [--edit edit.json]
//        "<TITLE>.srt" (YouTube subtitle file) + "<TITLE> - chapters.txt"
//   node longform.mjs inventory <files or folders...> [--out inventory.json]
//        works out what every file is (camera or recorder, anything special) and prints a table
//   node longform.mjs join [--inventory inventory.json] [--out-dir joined]
//        joins every chaptered recording (GoPro, DJI) into one file, without re-encoding or touching the originals
//   node longform.mjs show [--edit edit.json]
//   node longform.mjs prefs get [--brand B] [key] | set <key> <value> | learn <key> <value> [--note N]
//        long-form settings saved in <brand folder>/longform.json
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { cpus } from 'node:os';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { isMain } from '../graphics/engine/args.mjs';
import { run, probe, loudness, writeFilterScript } from './lib/ffmpeg.mjs';
import { safeTitle, chooseHdrTier, hdrChain } from './lib/filtergraph.mjs';
import { hdrCaps, resolveSfx } from './encode.mjs';
import { sync } from './sync.mjs';
import { loadBrand } from './lib/brand.mjs';
import { readPrefs, writePrefs, setPref, learn, parseValue, get as getPref, FILE as PREFS_FILE } from './lib/prefs.mjs';
import { inventory, formatTable } from './lib/inventory.mjs';
import { joinInventory } from './lib/join.mjs';
import { normalise } from './lib/normalise.mjs';
import { DEFAULT_ENCODE, checkLuts, fpsOf, layout, chunks, chunkGraph, chunkArgs, voiceGraph, mixGraph, coverageProblems, editWords, srt, chapterText } from './lib/longform.mjs';

export const USAGE = [
  'Usage: node longform.mjs init --master <name>=<clip> [--cam <name>=<clip> ...] [--title T] [--out edit.json]',
  '       node longform.mjs segments --cutlist cut/cutlist.json [--edit edit.json]',
  '       node longform.mjs encode [--edit edit.json] [--draft] [--out <file>] [--jobs N]',
  '       node longform.mjs subs --words cut/words.json [--edit edit.json]',
  '       node longform.mjs inventory <files or folders...> [--out inventory.json]',
  '       node longform.mjs join [--inventory inventory.json] [--out-dir joined]',
  '       node longform.mjs normalise [--inventory inventory.json] [--edit edit.json] [--brand B]',
  '       node longform.mjs show [--edit edit.json]',
  '       node longform.mjs prefs get [--brand B] [key] | set <key> <value> | learn <key> <value> [--note N]',
].join('\n');

const readJson = (f) => JSON.parse(readFileSync(f, 'utf8'));
const r3 = (n) => Math.round(n * 1000) / 1000;
const pair = (s) => {
  const i = String(s).indexOf('=');
  if (i < 1) throw new Error(`Expected <name>=<clip>, got "${s}"`);
  return [s.slice(0, i), resolve(s.slice(i + 1))];
};

export async function init({ master, cam = [], title = 'Long form', out = 'edit.json', fps = 25 }) {
  const [mName, mFile] = pair(master);
  const info = await probe(mFile);
  const cams = { [mName]: { file: mFile, offset: 0 } };
  for (const c of cam) {
    const [name, file] = pair(c);
    const r = await sync(mFile, file);
    if (r.confidence < 3) console.warn(`WARNING: ${name} synced with low confidence (${r.confidence}); check it by eye`);
    console.log(`${name}: starts at ${r.offset}s on ${mName}'s clock (confidence ${r.confidence})`);
    cams[name] = { file, offset: r.offset, confidence: r.confidence };
  }
  const end = Math.floor(info.duration * fps) / fps;
  const edit = {
    title, width: 3840, height: 2160, fps, master: mName, cams,
    segments: [{ start: 0, end, video: mName, audio: mName }],
    cards: [], music: [], sfx: [], chapters: [], encode: { ...DEFAULT_ENCODE },
  };
  writeFileSync(resolve(out), JSON.stringify(edit, null, 1));
  return edit;
}

export function segmentsFromCutlist(edit, cutlist) {
  const F = fpsOf(edit).fps;
  const snap = (t) => Math.round(t * F) / F;
  edit.segments = cutlist.segments
    .map(([a, b]) => ({ start: snap(a), end: Math.floor(b * F + 1e-6) / F, video: edit.master, audio: edit.master }))
    .filter((s) => s.end > s.start);
  return edit;
}

const relTo = (base, f) => (isAbsolute(f) ? f : resolve(base, f));

async function prepare(editPath) {
  const edit = readJson(editPath);
  const base = dirname(editPath);
  for (const c of Object.values(edit.cams)) { c.file = relTo(base, c.file); if (c.audio) c.audio = relTo(base, c.audio); if (c.cfr) c.cfr = relTo(base, c.cfr); if (c.lut) c.lut = relTo(base, c.lut); }
  checkLuts(edit, existsSync);
  for (const s of edit.segments) if (typeof s.video === 'object') s.video = { ...s.video, file: relTo(base, s.video.file) };
  const { fps } = fpsOf(edit);
  const W = Number(edit.width ?? 3840);
  const H = Number(edit.height ?? 2160);
  const laid = layout(edit, fps);
  const infos = {};
  for (const [name, c] of Object.entries(edit.cams)) {
    if (!existsSync(c.file)) throw new Error(`Camera "${name}" file not found: ${c.file}`);
    if (c.cfr && !existsSync(c.cfr)) throw new Error(`The steady-rate copy for camera "${name}" is missing (${c.cfr}). Run the normalise step again to remake it.`);
    infos[name] = await probe(c.cfr ?? c.file);
  }
  for (const s of laid) if (typeof s.video === 'object' && !infos[s.video.file]) {
    if (!existsSync(s.video.file)) throw new Error(`B-roll not found: ${s.video.file}`);
    infos[s.video.file] = await probe(s.video.file);
    const need = Number(s.video.from ?? 0) + s.frames / fps;
    if (need > infos[s.video.file].duration + 1e-3) throw new Error(`B-roll ${s.video.file} is ${infos[s.video.file].duration.toFixed(2)}s, segment ${s.index + 1} needs up to ${need.toFixed(2)}s`);
  }
  const problems = coverageProblems(edit, laid, Object.fromEntries(Object.keys(edit.cams).map((k) => [k, infos[k].duration])));
  if (problems.length) throw new Error(`Segments run past a camera's footage:\n- ${problems.join('\n- ')}`);
  edit.cards = [];
  for (const c of readJson(editPath).cards ?? []) {
    const file = relTo(base, c.file);
    if (!existsSync(file)) throw new Error(`Card not found: ${file}`);
    const ci = await probe(file);
    edit.cards.push({ ...c, file, duration: ci.duration, width: ci.width, height: ci.height });
  }
  const total = laid.at(-1).editEnd;
  return { edit, base, fps, W, H, laid, infos, total };
}

async function pool(items, jobs, fn) {
  const queue = [...items];
  const runners = Array.from({ length: Math.min(jobs, queue.length) }, async () => {
    while (queue.length) await fn(queue.shift());
  });
  await Promise.all(runners);
}

export async function encode({ edit: editPath = 'edit.json', draft = false, out, jobs, log = console.log } = {}) {
  editPath = resolve(editPath);
  const t0 = Date.now();
  const { edit, base, fps, W: W0, H: H0, laid, infos, total } = await prepare(editPath);
  const W = draft ? 1920 : W0;
  const H = draft ? 1080 : H0;
  const enc = { ...DEFAULT_ENCODE, ...(edit.encode ?? {}) };
  const work = join(base, '.work', draft ? 'draft' : 'final');
  rmSync(work, { recursive: true, force: true });
  mkdirSync(work, { recursive: true });

  // HDR sources (iPhone HLG) are tone-mapped to SDR, per source.
  const tones = {};
  const hdrInput = {};
  for (const [key, info] of Object.entries(infos)) {
    if (info.hdr === 'none') continue;
    const { tier } = chooseHdrTier(info.hdr, await hdrCaps());
    const h = hdrChain(info.hdr, { tier, range: info.range, rotation: info.rotation });
    tones[key] = h.chain;
    hdrInput[key] = h.input;
    if (h.warning) console.warn(`WARNING: ${h.warning}`);
    log(`HDR (${info.hdr}) on ${key}: tone mapping with ${tier}`);
  }

  // 1. Sound first (cheap): voice -> measure -> mix.
  const voice = join(work, 'voice.wav');
  const vg = voiceGraph(edit, laid, fps);
  const vs = writeFilterScript(work, 'voice.txt', vg.graph);
  await run(['-y', '-hide_banner', '-loglevel', 'error', '-nostdin', ...vg.inputs.flat(), '-/filter_complex', vs, '-map', '[voice]', '-c:a', 'pcm_s24le', voice]);
  const norm = await loudness(voice);
  const mixWav = join(work, 'mix.wav');
  const resolveFile = (f) => (/\.(wav|mp3|m4a|aac|flac|ogg)$/i.test(f) && !/[\\/]/.test(f) ? resolveSfx(f, base) : relTo(base, f));
  const mg = mixGraph(edit, { voice, norm, total, resolveFile });
  const ms = writeFilterScript(work, 'mix.txt', mg.graph);
  await run(['-y', '-hide_banner', '-loglevel', 'error', '-nostdin', ...mg.inputs.flat(), '-/filter_complex', ms, '-map', '[mix]', '-c:a', 'pcm_s24le', mixWav]);
  log(`sound done (${((Date.now() - t0) / 1000).toFixed(0)}s): voice measured ${norm.I.toFixed(1)} LUFS, normalised to -14`);

  // 2. Picture in chunks, several at once.
  const list = chunks(laid, Number(enc.chunk));
  const parallel = Number(jobs ?? enc.jobs ?? Math.max(1, Math.floor(cpus().length / 5)));
  let done = 0;
  await pool(list, parallel, async (c) => {
    const ct = Date.now();
    const cg = chunkGraph(edit, c, { width: W, height: H, fps, infos, tones, hdrInput });
    const script = writeFilterScript(work, `chunk${String(c.index).padStart(3, '0')}.txt`, cg.graph);
    c.file = join(work, `chunk${String(c.index).padStart(3, '0')}.mp4`);
    await run(chunkArgs({ script, inputs: cg.inputs, out: c.file, frames: c.frames, crf: enc.crf, preset: enc.preset, draft }));
    const got = await probe(c.file);
    const gotFrames = Math.round(got.duration * fps);
    if (gotFrames !== c.frames) throw new Error(`Chunk ${c.index} has ${gotFrames} frames, expected ${c.frames}`);
    done++;
    log(`chunk ${done}/${list.length} (${c.start.toFixed(1)}-${c.end.toFixed(1)}s) in ${((Date.now() - ct) / 1000).toFixed(0)}s`);
  });

  // 3. Join by stream copy, add the sound (one AAC encode).
  const concat = join(work, 'chunks.txt');
  writeFileSync(concat, list.map((c) => `file '${c.file.replace(/'/g, "'\\''")}'`).join('\n'));
  const title = safeTitle(edit.title);
  const outFile = resolve(out ?? join(base, draft ? `${title} - DRAFT.mp4` : `${title} - FINAL.mp4`));
  await run(['-y', '-hide_banner', '-loglevel', 'error', '-nostdin', '-f', 'concat', '-safe', '0', '-i', concat, '-i', mixWav,
    '-map', '0:v', '-map', '1:a', '-c:v', 'copy', '-c:a', 'aac', '-b:a', '320k', '-ar', '48000', '-t', String(r3(total)), '-movflags', '+faststart', outFile]);
  const fin = await probe(outFile);
  if (Math.abs(fin.duration - total) > 0.1) throw new Error(`FINAL is ${fin.duration.toFixed(2)}s, expected ${total.toFixed(2)}s`);
  const secs = (Date.now() - t0) / 1000;
  return { out: outFile, total, width: fin.width, height: fin.height, chunks: list.length, seconds: secs };
}

export async function main(argv) {
  const [sub, ...rest] = argv;
  let parsed;
  try {
    parsed = parseArgs({
      args: rest,
      options: {
        master: { type: 'string' }, cam: { type: 'string', multiple: true }, title: { type: 'string' }, out: { type: 'string' },
        edit: { type: 'string' }, cutlist: { type: 'string' }, words: { type: 'string' }, draft: { type: 'boolean' }, jobs: { type: 'string' },
        inventory: { type: 'string' }, 'out-dir': { type: 'string' }, brand: { type: 'string' }, note: { type: 'string' },
        help: { type: 'boolean' },
      },
      allowPositionals: sub === 'prefs' || sub === 'inventory',
    });
  } catch (e) { console.error(`${e.message}\n${USAGE}`); return 1; }
  const v = parsed.values;
  if (v.help || !sub) { console.log(USAGE); return v.help ? 0 : 1; }
  const editPath = resolve(v.edit ?? 'edit.json');
  try {
    if (sub === 'init') {
      if (!v.master) throw new Error('--master <name>=<clip> is required');
      const e = await init({ master: v.master, cam: v.cam ?? [], title: v.title, out: v.out ?? 'edit.json' });
      console.log(`wrote ${resolve(v.out ?? 'edit.json')} (${Object.keys(e.cams).length} camera(s))`);
    } else if (sub === 'segments') {
      if (!v.cutlist) throw new Error('--cutlist is required');
      const e = segmentsFromCutlist(readJson(editPath), readJson(resolve(v.cutlist)));
      writeFileSync(editPath, JSON.stringify(e, null, 1));
      console.log(`${e.segments.length} segments from the cut list -> ${editPath}`);
    } else if (sub === 'encode') {
      const r = await encode({ edit: editPath, draft: v.draft, out: v.out, jobs: v.jobs && Number(v.jobs) });
      console.log(`wrote ${r.out} (${r.width}x${r.height}, ${r.total.toFixed(2)}s, ${r.chunks} chunks, took ${(r.seconds / 60).toFixed(1)} min${v.draft ? ', DRAFT quality' : ''})`);
    } else if (sub === 'subs') {
      if (!v.words) throw new Error('--words is required (master-camera words, source time)');
      const edit = readJson(editPath);
      const { fps } = fpsOf(edit);
      const laid = layout(edit, fps);
      const words = editWords(readJson(resolve(v.words)), laid, edit);
      const title = safeTitle(edit.title);
      const base = dirname(editPath);
      writeFileSync(join(base, `${title}.srt`), srt(words));
      const ch = chapterText(edit.chapters, laid.at(-1).editEnd);
      writeFileSync(join(base, `${title} - chapters.txt`), `${ch.text}\n`);
      for (const p of ch.problems) console.warn(`WARNING: ${p}`);
      console.log(`wrote ${title}.srt (${words.length} words) and ${title} - chapters.txt`);
    } else if (sub === 'inventory') {
      if (!parsed.positionals.length) throw new Error('Give me at least one file or folder to look at.');
      const inv = await inventory(parsed.positionals);
      if (!inv.files.length) throw new Error("I didn't find any video, audio or photo files there.");
      const outFile = resolve(v.out ?? 'inventory.json');
      writeFileSync(outFile, JSON.stringify(inv, null, 1));
      console.log(formatTable(inv.files, { proxies: inv.skippedProxies }));
      for (const q of inv.questions) console.log(`\nQuestion: ${q}`);
      console.log(`\nwrote ${outFile}`);
    } else if (sub === 'join') {
      const invFile = resolve(v.inventory ?? 'inventory.json');
      if (!existsSync(invFile)) throw new Error("I can't find inventory.json. Run the inventory step first so I know which files to join.");
      const inv = readJson(invFile);
      const outDir = resolve(v['out-dir'] ?? join(dirname(invFile), 'joined'));
      const r = await joinInventory(inv, outDir, { save: (i) => writeFileSync(invFile, JSON.stringify(i, null, 1)) });
      if (r.failed.length) { console.error(`${r.failed.length} recording(s) could not be joined (the rest were).`); return 1; }
      console.log(r.joined ? `joined ${r.joined} recording(s); updated ${invFile}` : 'Nothing to join: no recording was split into several files.');
    } else if (sub === 'normalise') {
      const invFile = resolve(v.inventory ?? 'inventory.json');
      if (!existsSync(invFile)) throw new Error("I can't find inventory.json. Run the inventory step first so I know which files to look at.");
      const inv = readJson(invFile);
      const edit = existsSync(editPath) ? readJson(editPath) : null;
      const prefs = readPrefs(loadBrand(v.brand).dir);
      await normalise(inv, { dir: join(dirname(invFile), 'cfr'), edit, prefs, invDir: dirname(invFile), editDir: dirname(editPath) });
      writeFileSync(invFile, JSON.stringify(inv, null, 1));
      if (edit) writeFileSync(editPath, JSON.stringify(edit, null, 1));
      console.log(`updated ${invFile}${edit ? ` and ${editPath}` : ''}`);
    } else if (sub === 'show') {
      const edit = readJson(editPath);
      const laid = layout(edit, fpsOf(edit).fps);
      for (const s of laid) console.log(`${s.editStart.toFixed(2).padStart(8)}  ${typeof s.video === 'string' ? s.video : 'b-roll'}  master ${s.start}-${s.end}  audio ${JSON.stringify(s.audio ?? edit.master)}`);
      console.log(`total ${laid.at(-1).editEnd.toFixed(2)}s in ${laid.length} segments`);
    } else if (sub === 'prefs') {
      const [action, key, raw] = parsed.positionals;
      const dir = loadBrand(v.brand).dir;
      const prefs = readPrefs(dir);
      if (action === 'get') {
        if (!key) console.log(JSON.stringify(prefs, null, 1));
        else {
          const val = getPref(prefs, key);
          if (val === undefined) throw new Error(`There's no long-form setting called "${key}".`);
          console.log(typeof val === 'string' ? val : JSON.stringify(val));
        }
      } else if (action === 'set' || action === 'learn') {
        if (!key || raw === undefined) throw new Error(`Usage: prefs ${action} <key> <value>`);
        const val = parseValue(key, raw);
        const next = action === 'set' ? setPref(prefs, key, val) : learn(prefs, key, val, { note: v.note });
        writePrefs(dir, next);
        console.log(`${action === 'set' ? 'saved' : 'learned'} ${key} = ${JSON.stringify(val)} -> ${join(dir, PREFS_FILE)}`);
      } else throw new Error('Usage: prefs get [key] | set <key> <value> | learn <key> <value> [--note N]');
    } else {
      console.error(USAGE); return 1;
    }
    return 0;
  } catch (e) { console.error(e.message); return 1; }
}

if (isMain(import.meta.url)) process.exitCode = await main(process.argv.slice(2));
