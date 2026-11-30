#!/usr/bin/env node
// Long-form (16:9, one or more cameras) edits for YouTube.
//
//   node longform.mjs init --master <name>=<clip> [--cam <name>=<clip> ...] [--title T] [--out edit.json]
//        syncs every other camera to the master by sound and writes edit.json with one segment per camera clip
//   node longform.mjs segments --cutlist cut/cutlist.json [--edit edit.json]
//        replaces the segments with the master camera's cut list (snapped to the frame grid)
//   node longform.mjs encode [--edit edit.json] [--draft] [--out <file>] [--jobs N] [--only-audio]
//        chunked x264 encode (chunks join by stream copy) + one audio mix -> "<TITLE> - FINAL.mp4"
//   node longform.mjs subs --words cut/words.json [--final] [--edit edit.json]   (--final: words.final.json from qa, already in edit time)
//        "<TITLE>.srt" (YouTube subtitle file) + "<TITLE> - chapters.txt"
//   node longform.mjs inventory <files or folders...> [--out inventory.json]
//        works out what every file is (camera or recorder, anything special) and prints a table
//   node longform.mjs join [--inventory inventory.json] [--out-dir joined]
//        joins every chaptered recording (GoPro, DJI) into one file, without re-encoding or touching the originals
//   node longform.mjs music-level [--edit edit.json]
//        sets each music bed's volume from the track's own loudness (skips beds with lockDb: true)
//   node longform.mjs qa [--file <draft.mp4>] [--edit edit.json] [--brand B] [--language <code|auto>]
//        listens to the finished draft: leftover half-words at cuts, end screen solid; writes qa.json + words.final.json
//   node longform.mjs cards [--edit edit.json] [--brand B] [--only N]
//        draws each planned card (cardPlan + skips) into cards/NN-<type>-<hash>.mov, reuses unchanged ones, fills edit.cards
//   node longform.mjs drift [--edit edit.json] [--cam <name>] [--every 60]
//        checks whether a recorder's clock drifts against the master and saves a speed fix
//   node longform.mjs clean [--edit edit.json] [--brand B]
//        measures clipping and noise per camera, cleans only the sound that clips (clean/<cam>.wav), picks the cleanest mic
//   node longform.mjs proxies [--edit edit.json] [--cam name]
//        720p previews (proxy/<cam>.mp4) so footage is quick to scrub; originals untouched
//   node longform.mjs sheets [--edit edit.json] [--cam name] [--every 2]
//        contact sheets (sheets/<cam>-NNN.jpg): 5x4 grids of thumbnails with the time burned in
//   node longform.mjs match --ref <cam> --box x,y,w,h [--edit edit.json] [--brand B]
//        matches every other camera's colour to the reference by measuring one neutral spot (box = 0-1 of the picture);
//        saves the gains in the edit (cams.<name>.match), only when the colourMatch setting is auto; safe to re-run
//   node longform.mjs show [--edit edit.json]
//   node longform.mjs prefs get [--brand B] [key] | set <key> <value> | learn <key> <value> [--note N]
//        long-form settings saved in <brand folder>/longform.json
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { cpus, tmpdir } from 'node:os';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { transcribeAccurate, ModelMissing } from './transcribe.mjs';
import { parseSilences } from './lib/join.mjs';
import { filterHallucinations, transcriptText, transcriptCheck, resolveLanguage, modelPath } from './lib/hallucination.mjs';
import { isMain } from '../graphics/engine/args.mjs';
import { run, probe, probeAny, loudness, writeFilterScript, audioDuration } from './lib/ffmpeg.mjs';
import { safeTitle, chooseHdrTier, hdrChain } from './lib/filtergraph.mjs';
import { resolveSfx, hdrCaps } from './encode.mjs';
import { sync, pcmCache } from './sync.mjs';
import { driftReport, driftMessage, driftPoints, verdictMessage, cleanPoints, findSteps, bisectStep, stepAnchors, stepMessage, strayEdge, SURE } from './lib/drift.mjs';
import { loadBrand, NO_LOOK_MESSAGE } from './lib/brand.mjs';
import { render } from './render.mjs';
import { planCards, matchExisting, cardTimeline, cardRate, CARD_FILE } from './lib/lfcards.mjs';
import { readPrefs, writePrefs, assertWritableBrand, setPref, learn, parseValue, get as getPref, FILE as PREFS_FILE } from './lib/prefs.mjs';
import { inventory, formatTable } from './lib/inventory.mjs';
import { joinInventory } from './lib/join.mjs';
import { normalise, nearestRate } from './lib/normalise.mjs';
import { mapRange } from './lib/shorts.mjs';
import { reframe } from './reframe.mjs';
import { concatList } from './lib/join.mjs';
import { slugify } from './lib/paths.mjs';
import { decodedSounds } from './lib/sounds.mjs';
import { makeManifest, writeManifest } from './lib/manifest.mjs';
import { decodePath, sheetNameRe, checkEvery, proxyArgs, sheetArgs, sheetEvery, widenNote, sheetTimes, writeLabels } from './lib/sheets.mjs';
import { measureSource, micScore, isSafetyTrack, writeClean, chooseMic, CLIP_SHARE } from './lib/clipping.mjs';
import { punchIns, LEVELS } from './lib/movement.mjs';
import { matchCameras, preGradeChain, readRawFrame } from './lib/colourmatch.mjs';
import { bedDb, parseRms, joinsFromLaid, joinLeftovers, issueMessage, endScreenCard, parsePgm, alphaCheck, mmss } from './lib/qa.mjs';
import { camTime, camSpeed, cameraPieceGraph, pictureCams, segAudio, audioMix, DEFAULT_ENCODE, checkLuts, fpsOf, layout, chunks, chunkGraph, chunkArgs, srcLen, voiceGraph, voiceCams, voiceBatches, muteFilter, mixGraph, coverageProblems, editWords, srt, chapterText } from './lib/longform.mjs';

export const USAGE = [
  'Usage: node longform.mjs init --master <name>=<clip> [--cam <name>=<clip> ...] [--offset <name>=<seconds> ...] [--force] [--title T] [--out edit.json]   (--force also replaces an existing edit.json, keeping edit.json.bak)',
  '       node longform.mjs segments --cutlist cut/cutlist.json [--edit edit.json]',
  '       node longform.mjs encode [--edit edit.json] [--draft] [--out <file>] [--jobs N]',
  '       node longform.mjs cards [--edit edit.json] [--brand B] [--only N]',
  '       node longform.mjs movement [--edit edit.json] [--level subtle|lively|none] [--brand B]',
  '       node longform.mjs subs --words cut/words.json [--final] [--edit edit.json]',
  '       node longform.mjs inventory <files or folders...> [--out inventory.json]',
  '       node longform.mjs join [--inventory inventory.json] [--out-dir joined]',
  '       node longform.mjs proxies [--edit edit.json] [--cam <name>]',
  '       node longform.mjs sheets [--edit edit.json] [--cam <name>] [--every 2]',
  '       node longform.mjs normalise [--inventory inventory.json] [--edit edit.json] [--brand B]',
  '       node longform.mjs clean [--edit edit.json] [--brand B]',
  '       node longform.mjs transcribe [--edit edit.json] [--brand B] [--language <code|auto>]',
  '       node longform.mjs music-level [--edit edit.json]',
  '       node longform.mjs qa [--file <draft.mp4>] [--edit edit.json] [--brand B] [--language <code|auto>]',
  '       node longform.mjs drift [--edit edit.json] [--cam <name>] [--every 60]',
  '       node longform.mjs match --ref <cam> --box x,y,w,h [--edit edit.json] [--brand B]',
  '       node longform.mjs clip --from <edit s> --to <edit s> --name N [--edit edit.json] [--mode face|saliency|center] [--force] [--brand B]',
  '       node longform.mjs show [--edit edit.json]',
  '       node longform.mjs prefs get [--brand B] [key] | set <key> <value> | learn <key> <value> [--note N]',
].join('\n');

const readJson = (f) => JSON.parse(readFileSync(f, 'utf8'));
// edit.json for a step, with a plain message when it isn't there or can't be read.
function readEditFile(editPath, step) {
  if (!existsSync(editPath)) throw new Error(`I can't find edit.json at ${editPath}, so I can't run the ${step} step. Run it from the edit folder, or pass --edit <path to edit.json> (the init step makes one).`);
  try { return readJson(editPath); } catch { throw new Error(`${editPath} isn't valid JSON (it may have been cut short while saving), so I can't run the ${step} step. Fix it, or restore edit.json.bak if there is one.`); }
}
// Any other JSON file a step needs (the cut list, the words), with a plain message.
function readNeeded(file, what, hint) {
  if (!existsSync(file)) throw new Error(`I can't find ${what} at ${file}. ${hint}`);
  try { return readJson(file); } catch { throw new Error(`${file} isn't valid JSON, so I can't read ${what}.`); }
}
const r3 = (n) => Math.round(n * 1000) / 1000;
const pair = (s) => {
  const i = String(s).indexOf('=');
  if (i < 1) throw new Error(`Expected <name>=<clip>, got "${s}"`);
  return [s.slice(0, i), resolve(s.slice(i + 1))];
};

// The edit's frame: the master's own size (an upright master goes in a 1920x1080 frame) and the standard frame rate
// nearest to the master's, unless fps is given.
export function frameFor(info, fps) {
  const rate = fps ?? (info.fps > 0 ? nearestRate(info.fps) : 25);
  const f = typeof rate === 'string' && !rate.includes('/') ? Number(rate) : rate;
  const upright = info.height > info.width;
  return { fps: f, width: upright || !(info.width > 0) ? 1920 : info.width, height: upright || !(info.height > 0) ? 1080 : info.height };
}

export async function init({ master, cam = [], title = 'Long form', out = 'edit.json', fps, offset = [], force = false, log = console.log }) {
  const [mName, mFile] = pair(master);
  if (!existsSync(mFile)) throw new Error(`I can't find the master clip ${mFile}.`);
  const info = await probeAny(mFile);
  if (info.hasVideo === false) throw new Error(`"${mName}" (${mFile}) is a sound recorder with no picture, so it can't be the master camera. Make a camera the master and add the recorder with --cam ${mName}=<its file>.`);
  const cams = { [mName]: { file: mFile, offset: 0 } };
  const given = Object.fromEntries(offset.map((o) => { const i = String(o).indexOf('='); const n = Number(String(o).slice(i + 1)); if (i < 1 || !Number.isFinite(n)) throw new Error(`Expected --offset <name>=<seconds>, got "${o}"`); return [String(o).slice(0, i), n]; }));
  const names = cam.map((c) => c.slice(0, Math.max(0, c.indexOf('='))));
  for (const k of Object.keys(given)) if (!names.includes(k)) throw new Error(`--offset names "${k}", but there is no camera called that. Cameras: ${names.join(', ') || 'none'}.`);
  const outFile = resolve(out);
  if (existsSync(outFile) && !force) throw new Error(`There is already an edit at ${outFile}. I won't overwrite it (it may hold hours of work). Use --out to make a new one beside it, or add --force to replace it (the old one is kept as ${outFile}.bak).`);
  for (const c of cam) {
    const [name, file] = pair(c);
    const ci = await probeAny(file);
    if (ci.hasAudio === false) {
      if (given[name] === undefined) throw new Error(`Camera "${name}" has no sound, so I can't line it up by sound. Tell me where it starts on ${mName}'s clock with --offset ${name}=<seconds>.`);
      log(`${name}: no sound, using your offset of ${given[name]}s`);
      cams[name] = { file, offset: given[name] };
      continue;
    }
    if (given[name] !== undefined) { log(`${name}: using your offset of ${given[name]}s (not syncing by sound)`); cams[name] = { file, offset: given[name] }; continue; }
    const r = await sync(mFile, file);
    const v = verdictMessage(name, r.confidence);
    if (v.verdict === 'stop' && force) log(`${name}: I can't line this one up reliably - continuing anyway because of --force, so please check it by eye.`);
    else log(`${v.text} It starts at ${r.offset}s on ${mName}'s clock (confidence ${r.confidence}).`);
    if (v.verdict === 'stop' && !force) throw new Error(v.text);
    cams[name] = { file, offset: r.offset, confidence: r.confidence };
  }
  const frame = frameFor(info, fps);
  const F = fpsOf(frame).fps;
  const end = Math.floor(info.duration * F + 1e-6) / F;
  const edit = {
    title, width: frame.width, height: frame.height, fps: frame.fps, master: mName, cams,
    segments: [{ start: 0, end, video: mName }],
    cards: [], music: [], sfx: [], chapters: [], encode: { ...DEFAULT_ENCODE },
  };
  if (existsSync(outFile)) copyFileSync(outFile, `${outFile}.bak`);
  writeFileSync(outFile, JSON.stringify(edit, null, 1));
  return edit;
}

// Measures each recorder against the master along the whole overlap and saves a fix: a speed when the drift is
// steady, anchors when it is not. Stray checks (no shared sound in that window) are left out, and a jump that stays
// (the recorder dropped a moment of sound) is narrowed down to half a second and saved as two anchors 0.2 s apart.
// syncFn is injectable for tests.
export async function drift({ edit: editPath = 'edit.json', cam, every = 60, log = console.log, syncFn = sync, decodeFn } = {}) {
  editPath = resolve(editPath);
  // every file's sound is decoded once for the whole run; windows are cut from that (see pcmCache)
  const cache = pcmCache({ dir: join(dirname(editPath), '.work', 'drift-pcm'), ...(decodeFn ? { decode: decodeFn } : {}) });
  const realSync = syncFn;
  syncFn = (m, o, opts) => realSync(m, o, { ...opts, read: cache.read });
  try { return await driftRun({ editPath, cam, every, log, syncFn }); } finally { cache.close(); }
}

async function driftRun({ editPath, cam, every, log, syncFn }) {
  const edit = readEditFile(editPath, 'drift');
  const base = dirname(editPath);
  const { fps } = fpsOf(edit);
  const master = edit.cams[edit.master];
  const mFile = relTo(base, master.audio ?? master.file);
  const mDur = (await probeAny(mFile)).duration;
  const names = Object.keys(edit.cams).filter((n) => n !== edit.master && (!cam || n === cam));
  if (cam && !names.length) throw new Error(`There's no camera called "${cam}" in ${editPath} (other than the master).`);
  const WIN = 30;
  const BISECT_WIN = 10;
  const results = {};
  for (const name of names) {
    const c = edit.cams[name];
    const file = relTo(base, c.audio ?? c.file);
    const info = await probeAny(file);
    if (info.hasAudio === false) { log(`${name}: has no sound, so there is nothing to check.`); continue; }
    const from = Math.max(0, Number(c.offset ?? 0));
    const to = Math.min(mDur, Number(c.offset ?? 0) + info.duration);
    const ats = driftPoints(from, to, { win: WIN, every });
    if (ats.length < 2) { log(`${name}: the overlap is too short to check drift.`); continue; }
    const points = [];
    let expect = Number(c.offset ?? 0);
    for (const at of ats) {
      const r = await syncFn(mFile, file, { startAt: at, maxSeconds: WIN, expectOffset: expect });
      // a 30 s window that drifts inside itself gives a blurrier peak than the whole start (about 3 on pure noise),
      // so only throw away checks that are barely above a coin toss here; cleanPoints sorts out the rest
      if (r.confidence < 2) { log(`${name}: skipped the check at ${Math.round(at)}s (couldn't match the sound there).`); continue; }
      // the offset is the average over the window, so it belongs to the window's middle
      points.push({ start: at, at: at + WIN / 2, offset: r.offset, confidence: r.confidence });
      if (r.confidence >= SURE) expect = r.offset;
    }
    if (points.length < 2) { log(`${name}: too few clear checks to measure drift.`); continue; }
    // The first windows can straddle a jump near the very start and come back unclear, so the offset found when the
    // edit was set up (measured from the start of both files) stands in as a check at the start whenever the first
    // clear check disagrees with it. Like any lone check at the start, it only survives if the sound confirms it.
    const offset0 = Number(c.offset ?? 0);
    const firstSure = points.find((p) => p.confidence >= SURE) ?? points[0];
    if (Math.abs(firstSure.offset - offset0) > 3 / fps && firstSure.start > from) {
      points.unshift({ start: from, at: from, offset: offset0, confidence: Math.max(SURE, Number(c.confidence ?? SURE)), virtual: true });
    }
    const { good, dropped } = cleanPoints(points, fps);
    if (dropped.length) log(`${name}: left out ${dropped.length} check${dropped.length === 1 ? '' : 's'} where the sound didn't match clearly (at ${dropped.map((p) => `${Math.round(p.start)}s`).join(', ')}).`);
    if (good.length < 2) { log(`${name}: too few clear checks to measure drift.`); continue; }
    let rep = driftReport(good, fps);
    const label = `The ${name}`;
    results[name] = rep;
    if (rep.maxFrames <= 1) { log(driftMessage(label, rep, fps)); delete c.speed; delete c.anchors; continue; }
    let steps = [];
    let spliced = false;
    // a stray check at the very start or end can pose as a step until the sound says otherwise (one pass per end,
    // plus the final one)
    for (let pass = 0; pass < 3; pass++) {
      const found = good.length >= 3 ? findSteps(good, fps) : [];
      steps = [];
      let stray = -1;
      for (const s of found) {
        const mid = (s.before + s.after) / 2;
        const measure = (t) => {
          const startAt = Math.round(Math.min(Math.max(from, t - BISECT_WIN / 2), Math.max(from, to - BISECT_WIN)) * 1000) / 1000;
          return syncFn(mFile, file, { startAt, maxSeconds: BISECT_WIN, expectOffset: mid });
        };
        // the jump lies after the start of the last window that still had the old offset, and before the end of the
        // first window with the new one
        const b = await bisectStep({ lo: good[s.i].start, hi: good[s.i + 1].start + WIN, before: s.before, after: s.after, measure, tol: 1 / fps + 1e-9 });
        const step = { ...s, ...b };
        stray = strayEdge(good, step);
        if (stray >= 0) break;
        steps.push(step);
      }
      if (stray < 0) break;
      if (!good[stray].virtual) log(`${name}: left out the check at ${Math.round(good[stray].start)}s (the sound around it didn't agree with it).`);
      good.splice(stray, 1);
      spliced = true;
      steps = [];
    }
    if (spliced) {
      rep = driftReport(good, fps);
      results[name] = rep;
      if (rep.maxFrames <= 1) { log(driftMessage(label, rep, fps)); delete c.speed; delete c.anchors; continue; }
    }
    if (steps.length) {
      for (const step of steps) log(stepMessage(name, step));
      c.anchors = stepAnchors(good, steps, fps);
      delete c.speed;
      results[name] = { ...rep, steps: steps.map(({ at, before, after, lo, hi, exact, unclear }) => ({ at, before, after, lo, hi, exact, unclear })) };
      continue;
    }
    log(driftMessage(label, rep, fps));
    if (rep.linear) {
      c.speed = rep.speed;
      // offset at the recorder's own start (u = 0): m = offset + u at drift-free time
      c.offset = Math.round((rep.intercept / (1 - rep.slope)) * 1000) / 1000;
      delete c.anchors;
    } else {
      c.anchors = good.map((p) => ({ at: p.at, offset: p.offset }));
      delete c.speed;
    }
  }
  writeFileSync(editPath, JSON.stringify(edit, null, 1));
  return results;
}

export function segmentsFromCutlist(edit, cutlist) {
  const F = fpsOf(edit).fps;
  const snap = (t) => Math.round(t * F) / F;
  edit.segments = cutlist.segments
    // no audio: the voice follows the chosen mic (edit.mic, from the clean step), else the master camera
    .map(([a, b]) => ({ start: snap(a), end: Math.floor(b * F + 1e-6) / F, video: edit.master }))
    .filter((s) => s.end > s.start);
  return edit;
}

const relTo = (base, f) => (isAbsolute(f) ? f : resolve(base, f));
// Sound effects: a bare sound name comes from the sfx folders, anything else is relative to edit.json.
const fileResolver = (base) => (f) => (/\.(wav|mp3|m4a|aac|flac|ogg)$/i.test(f) && !/[\\/]/.test(f) ? resolveSfx(f, base) : relTo(base, f));
// Music beds are the user's own files: a bare name beside edit.json wins, else the same rule as sound effects.
export const musicResolver = (base) => (f) => (!/[\\/]/.test(f) && existsSync(relTo(base, f)) ? relTo(base, f) : fileResolver(base)(f));

async function prepare(editPath) {
  const edit = readEditFile(editPath, 'encode');
  const base = dirname(editPath);
  for (const c of Object.values(edit.cams)) { c.file = relTo(base, c.file); if (c.audio) c.audio = relTo(base, c.audio); if (c.cfr) c.cfr = relTo(base, c.cfr); if (c.lut) c.lut = relTo(base, c.lut); }
  checkLuts(edit, existsSync);
  for (const s of edit.segments) if (typeof s.video === 'object') s.video = { ...s.video, file: relTo(base, s.video.file) };
  const { fps } = fpsOf(edit);
  const W = Number(edit.width ?? 3840);
  const H = Number(edit.height ?? 2160);
  const laid = layout(edit, fps);
  for (const w of laid.warnings ?? []) console.warn(`WARNING: ${w}`);
  const infos = {};
  for (const [name, c] of Object.entries(edit.cams)) {
    if (!existsSync(c.file)) throw new Error(`Camera "${name}" file not found: ${c.file}`);
    if (c.cfr && !existsSync(c.cfr)) throw new Error(`The steady-rate copy for camera "${name}" is missing (${c.cfr}). Run the normalise step again to remake it.`);
    infos[name] = await probeAny(c.cfr ?? c.file); // a sound recorder has no picture; it may only be used for sound
  }
  for (const s of laid) for (const n of pictureCams(s)) {
    if (infos[n] && infos[n].hasVideo === false) throw new Error(`${n} is a sound recorder, so it can't be shown as picture. Use it only for sound (audio), and pick a camera for the picture.`);
  }
  for (const s of laid) if (typeof s.video === 'object' && !infos[s.video.file]) {
    if (!existsSync(s.video.file)) throw new Error(`B-roll not found: ${s.video.file}`);
    infos[s.video.file] = await probe(s.video.file);
    const need = Number(s.video.from ?? 0) + srcLen(s, fps);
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

// The voice track: each camera's sound decoded once (kept in .work/sound for the next draft or clip), then the runs
// cut from those wavs, in batches of up to 48 inputs (a long edit has hundreds of cuts; one ffmpeg with that many
// files open hits the open-file limit on a Mac), joined with the mutes applied.
async function buildVoice(edit, laid, fps, { work, soundDir, out, log = () => {} }) {
  const wavs = await decodedSounds(edit, voiceCams(edit, laid, fps), soundDir, { log });
  const batches = voiceBatches(edit, laid, fps);
  const one = async (range, file, name) => {
    const vg = voiceGraph(edit, laid, fps, { wavs, runs: range });
    const vs = writeFilterScript(work, name, vg.graph);
    await run(['-y', '-hide_banner', '-loglevel', 'error', '-nostdin', ...vg.inputs.flat(), '-/filter_complex', vs, '-map', '[voice]', '-c:a', range ? 'pcm_f32le' : 'pcm_s24le', file]);
  };
  if (batches.length === 1) return one(null, out, 'voice.txt');
  const parts = [];
  for (const [k, range] of batches.entries()) {
    const f = join(work, `voice-${String(k).padStart(3, '0')}.wav`);
    await one(range, f, `voice-${String(k).padStart(3, '0')}.txt`);
    parts.push(f);
  }
  const list = join(work, 'voice-parts.txt');
  writeFileSync(list, concatList(parts));
  const mutes = muteFilter(edit);
  await run(['-y', '-hide_banner', '-loglevel', 'error', '-nostdin', '-f', 'concat', '-safe', '0', '-i', list, ...(mutes ? ['-af', mutes] : []), '-c:a', 'pcm_s24le', out]);
}

// HDR sources (iPhone HLG) are tone-mapped to SDR, per source: { tones: { <key>: chain }, hdrInput: { <key>: args } }.
async function toneMaps(infos, log = () => {}) {
  const tones = {};
  const hdrInput = {};
  for (const [key, info] of Object.entries(infos)) {
    if (!info || info.hasVideo === false || !info.hdr || info.hdr === 'none') continue;
    const { tier } = chooseHdrTier(info.hdr, await hdrCaps());
    const h = hdrChain(info.hdr, { tier, range: info.range, rotation: info.rotation });
    tones[key] = h.chain;
    hdrInput[key] = h.input;
    if (h.warning) console.warn(`WARNING: ${h.warning}`);
    log(`HDR (${info.hdr}) on ${key}: tone mapping with ${tier}`);
  }
  return { tones, hdrInput };
}

async function pool(items, jobs, fn) {
  const queue = [...items];
  const runners = Array.from({ length: Math.min(jobs, queue.length) }, async () => {
    while (queue.length) await fn(queue.shift());
  });
  await Promise.all(runners);
}

export async function encode({ edit: editPath = 'edit.json', draft = false, out, jobs, brandColour, defaultFit, log = console.log } = {}) {
  editPath = resolve(editPath);
  const t0 = Date.now();
  const { edit, base, fps, W: W0, H: H0, laid, infos, total } = await prepare(editPath);
  const W = draft ? 1920 : W0;
  const H = draft ? 1080 : H0;
  const enc = { ...DEFAULT_ENCODE, ...(edit.encode ?? {}) };
  const work = join(base, '.work', draft ? 'draft' : 'final');
  rmSync(work, { recursive: true, force: true });
  mkdirSync(work, { recursive: true });

  const { tones, hdrInput } = await toneMaps(infos, log);

  // 1. Sound first (cheap): voice -> measure -> mix.
  const voice = join(work, 'voice.wav');
  await buildVoice(edit, laid, fps, { work, soundDir: join(base, '.work', 'sound'), out: voice, log });
  const norm = await loudness(voice);
  const mixWav = join(work, 'mix.wav');
  const resolveFile = fileResolver(base);
  const mg = mixGraph(edit, { voice, norm, total, resolveFile, resolveMusic: musicResolver(base) });
  const ms = writeFilterScript(work, 'mix.txt', mg.graph);
  await run(['-y', '-hide_banner', '-loglevel', 'error', '-nostdin', ...mg.inputs.flat(), '-/filter_complex', ms, '-map', '[mix]', '-c:a', 'pcm_s24le', mixWav]);
  log(`sound done (${((Date.now() - t0) / 1000).toFixed(0)}s): voice measured ${norm.I.toFixed(1)} LUFS, normalised to -14`);

  // 2. Picture in chunks, several at once.
  const list = chunks(laid, Number(enc.chunk));
  const parallel = Number(jobs ?? enc.jobs ?? Math.max(1, Math.floor(cpus().length / 5)));
  let done = 0;
  const warned = new Set();
  await pool(list, parallel, async (c) => {
    const ct = Date.now();
    const cg = chunkGraph(edit, c, { width: W, height: H, fps, infos, tones, hdrInput, brandColour, defaultFit });
    for (const w of cg.warnings) if (!warned.has(w)) { warned.add(w); console.warn(`WARNING: ${w}`); }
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

// Measures every camera's sound, repairs only the ones that clip, and picks the mic later steps use.
// measure/write are injectable for tests.
export async function clean({ edit: editPath = 'edit.json', prefs = {}, log = console.log, measure = measureSource, write = writeClean } = {}) {
  editPath = resolve(editPath);
  const edit = readEditFile(editPath, 'clean');
  const base = dirname(editPath);
  const mics = {};
  const sources = {};
  for (const [name, c] of Object.entries(edit.cams)) {
    const own = `clean/${name}.wav`;
    // measure the original, never our own cleaned copy
    const src = relTo(base, c.audio && c.audio !== own ? c.audio : c.file);
    if (!existsSync(src)) throw new Error(`Camera "${name}" file not found: ${src}`);
    if ((await probeAny(src)).hasAudio === false) { log(`The ${name} has no sound, so I'm leaving it out.`); continue; }
    const m = await measure(src);
    sources[name] = { src, m };
    mics[name] = { fraction: r3(m.fraction), floorDb: r3(m.floorDb), rmsDb: r3(m.rmsDb), score: r3(micScore(m)) };
    if (m.fraction > CLIP_SHARE) {
      const safety = isSafetyTrack(m);
      mkdirSync(join(base, 'clean'), { recursive: true });
      log(`The ${name}'s sound clips in ${Math.round(m.fraction * 1000) / 10}% of seconds. ${safety ? 'Its second channel is a quieter backup, so I\'ll repair the clipped bits from that.' : "I'll repair it."}`);
      await write(src, join(base, own), { safety: safety ? { gain: m.gain } : null });
      c.audio = own;
    } else {
      log(`The ${name}'s sound is clean (clipping in ${Math.round(m.fraction * 1000) / 10}% of seconds), so I'm leaving it as it is.`);
      if (c.audio === own) delete c.audio;
      rmSync(join(base, own), { force: true }); // a stale cleaned copy must not linger
    }
  }
  const pick = chooseMic(mics, prefs.mic ?? 'auto');
  edit.mic = pick.cam;
  log(pick.why);
  writeFileSync(join(base, 'mics.json'), JSON.stringify(mics, null, 1));
  writeFileSync(editPath, JSON.stringify(edit, null, 1));
  return { mics, mic: pick.cam, why: pick.why };
}

// Transcribes the master camera's (cleaned) sound with the accurate model, drops invented text, writes
// words.json, transcript.txt and dropped.json beside edit.json. transcribeFn/silenceFn are injectable for tests.
export async function transcribeMaster({ edit: editPath = 'edit.json', brand, language, log = console.log, transcribeFn, silenceFn, exists = existsSync } = {}) {
  editPath = resolve(editPath);
  const edit = readEditFile(editPath, 'transcribe');
  const base = dirname(editPath);
  const cam = edit.cams?.[edit.master];
  if (!cam) throw new Error(`The master camera "${edit.master}" isn't in edit.json.`);
  const src = relTo(base, cam.audio ?? cam.file);
  if (!existsSync(src)) throw new Error(`Master camera sound not found: ${src}`);
  if (!transcribeFn) {
    const m = modelPath();
    if (!m || !exists(m)) throw new ModelMissing();
  }
  const lang = resolveLanguage({ language, brand });
  log('Listening to the master camera (long videos take a while)...');
  const raw = await (transcribeFn ?? transcribeAccurate)(src, { brand, language });
  const silences = await (silenceFn ?? (async (f) => {
    const { stderr } = await run(['-hide_banner', '-nostdin', '-i', f, '-vn', '-af', 'silencedetect=n=-45dB:d=1.5', '-f', 'null', '-']);
    return parseSilences(stderr, await audioDuration(f));
  }))(src);
  const { words, dropped } = filterHallucinations(raw, silences);
  const chk = transcriptCheck(raw.length, words.length, lang);
  if (chk.fatal) throw new Error(chk.fatal);
  if (chk.warning) log(`WARNING: ${chk.warning}`);
  writeFileSync(join(base, 'words.json'), JSON.stringify(words, null, 1));
  writeFileSync(join(base, 'transcript.txt'), transcriptText(words));
  writeFileSync(join(base, 'dropped.json'), JSON.stringify(dropped, null, 1));
  log(`${words.length} words kept, ${dropped.length} invented line(s) removed (see dropped.json).`);
  return { words, dropped, silences };
}

// RMS level (dB) of 5 s of a track starting `from` seconds in.
async function trackRms(file, from) {
  try {
    const { stderr } = await run(['-hide_banner', '-nostdin', '-ss', String(from), '-t', '5', '-i', file, '-vn', '-af', 'astats=measure_perchannel=none:measure_overall=RMS_level', '-f', 'null', '-']);
    return parseRms(stderr);
  } catch (e) {
    if (/silent|measure/.test(e.message) && !/ffmpeg/.test(e.message)) throw e;
    throw new Error(`I couldn't read the music file ${file} to measure it. It may be damaged or not an audio file.`);
  }
}

// Sets every music bed's db from the track's own loudness (RMS over 5 s from `from`), so each bed sits about -31.5 dBFS
// under the speech gaps. Beds with lockDb: true keep their number. measureFn is injectable for tests.
export async function musicLevel({ edit: editPath = 'edit.json', log = console.log, measureFn = trackRms } = {}) {
  editPath = resolve(editPath);
  if (!existsSync(editPath)) throw new Error(`I can't find edit.json at ${editPath}.`);
  const edit = readJson(editPath);
  const base = dirname(editPath);
  const resolveFile = musicResolver(base);
  const beds = edit.music ?? [];
  const results = [];
  for (const [k, m] of beds.entries()) {
    const name = String(m.file);
    if (m.lockDb) {
      results.push({ file: name, db: m.db, locked: true });
      continue;
    }
    let file;
    try { file = resolveFile(name); } catch { file = relTo(base, name); }
    if (!existsSync(file)) throw new Error(`The music file ${name} isn't there (looked for ${file}).`);
    const rms = await measureFn(file, Number(m.from ?? 0));
    const db = bedDb(rms);
    results.push({ file: name, rms, db, previous: m.db, locked: false });
  }
  results.forEach((r) => log(r.locked ? `Music (${r.file}): locked at ${r.db} dB, left alone.` : `Music (${r.file}): track level ${r.rms.toFixed(1)} dB, bed set to ${r.db} dB.`));
  results.forEach((r, k) => { if (!r.locked) beds[k].db = r.db; });
  if (results.some((r) => !r.locked)) writeFileSync(editPath, JSON.stringify(edit, null, 1));
  return results;
}

async function hasAudioStream(file) {
  return Boolean((await probeAny(file)).hasAudio);
}

// Lowest alpha in the centre 80 % of the card's last frame (ffmpeg alphaextract, one grey picture).
async function lastFrameAlpha(file) {
  const work = mkdtempSync(join(tmpdir(), 'elmo-alpha-'));
  try {
    const out = join(work, 'a.pgm');
    const info = await probe(file).catch(() => { throw new Error(`I couldn't read the end screen file ${file} to check it.`); });
    if (!/^(yuva|rgba|bgra|argb|abgr|gbrap|ya\d|pal8)/.test(info.pixFmt ?? '')) {
      return { opaque: true, minAlpha: 255, noAlpha: true };
    }
    try {
      await run(['-y', '-hide_banner', '-loglevel', 'error', '-nostdin', '-sseof', '-0.5', '-i', file, '-vf', 'alphaextract,format=gray', '-update', '1', '-f', 'image2', out]);
    } catch { throw new Error(`I couldn't read the end screen file ${file} to check it.`); }
    return alphaCheck(parsePgm(readFileSync(out)));
  } finally { rmSync(work, { recursive: true, force: true }); }
}

// Listens to the finished draft with the accurate model: leftover half-words at cuts, end screen solid, and the
// finished-mix words (edit time) in words.final.json for the subtitles. Everything slow is injectable for tests.
export async function qa({ edit: editPath = 'edit.json', file, brand, language, log = console.log, transcribeFn, silenceFn, hasAudioFn, alphaFn = lastFrameAlpha, cardInfoFn = probe, exists = existsSync } = {}) {
  editPath = resolve(editPath);
  if (!existsSync(editPath)) throw new Error(`I can't find edit.json at ${editPath}.`);
  const edit = readJson(editPath);
  const base = dirname(editPath);
  const { fps } = fpsOf(edit);
  const laid = layout(edit, fps);
  const total = laid.at(-1).editEnd;
  const draft = resolve(file ?? join(base, `${safeTitle(edit.title)} - DRAFT.mp4`));
  if (!existsSync(draft)) throw new Error(`I can't find the draft video at ${draft}. Make one with: encode --draft`);
  if (!transcribeFn) {
    const m = modelPath();
    if (!m || !exists(m)) throw new ModelMissing();
  }
  const audioCheck = hasAudioFn ?? (transcribeFn ? null : hasAudioStream);
  if (audioCheck) {
    let has;
    try { has = await audioCheck(draft); } catch { throw new Error(`I couldn't open the draft at ${draft}. It may be damaged or still being written.`); }
    if (!has) throw new Error(`The draft at ${draft} has no sound, so there's nothing to listen to.`);
  }
  const lang = resolveLanguage({ language, brand });
  log('Listening to the finished draft (long videos take a while)...');
  const raw = await (transcribeFn ?? transcribeAccurate)(draft, { brand, language });
  const silences = await (silenceFn ?? (async (f) => {
    const { stderr } = await run(['-hide_banner', '-nostdin', '-i', f, '-vn', '-af', 'silencedetect=n=-45dB:d=1.5', '-f', 'null', '-']);
    return parseSilences(stderr, await audioDuration(f));
  }))(draft);
  const { words } = filterHallucinations(raw, silences);
  const chk = transcriptCheck(raw.length, words.length, lang);
  if (chk.fatal) throw new Error(chk.fatal);
  if (chk.warning) log(`WARNING: ${chk.warning}`);

  const joins = joinsFromLaid(laid, edit);
  const issues = joinLeftovers(words, joins);
  if (issues.length) issues.forEach((i) => log(issueMessage(i)));
  else log(`No leftover half-words at the ${joins.length} cut(s) I checked.`);

  let endScreen = { found: false };
  const placed = [];
  for (const c of (edit.cards ?? []).filter((x) => x?.file && Number.isFinite(x.start))) {
    const cardFile = relTo(base, c.file);
    if (!existsSync(cardFile)) throw new Error(`The card file ${cardFile} isn't there, so I can't check the end screen. Run the cards step again.`);
    placed.push({ ...c, path: cardFile, duration: (await cardInfoFn(cardFile)).duration });
  }
  const card = endScreenCard(placed, total, { cardPlan: edit.cardPlan });
  if (card) {
    const a = await alphaFn(card.path);
    endScreen = { found: true, file: card.file, start: card.start, ...a };
    log(a.noAlpha ? 'The end screen has no see-through part at all (it is a plain picture or video), so it is solid.' : a.opaque
      ? `The end screen is solid (nothing see-through in the middle, lowest value ${a.minAlpha} of 255).`
      : `The end screen is see-through in the middle (lowest value ${a.minAlpha} of 255), so the video shows through it. Fix the card and re-render.`);
  }
  if (!endScreen.found) log('There is no end screen at the end of this edit, so nothing to check there.');

  writeFileSync(join(base, 'words.final.json'), JSON.stringify(words, null, 1));
  const report = { draft, joins, issues: issues.map((i) => ({ ...i, message: issueMessage(i), time: mmss(i.at) })), endScreen, words: words.length };
  writeFileSync(join(base, 'qa.json'), JSON.stringify(report, null, 1));
  log(`${words.length} words from the finished mix -> words.final.json. The subtitles step can now use it: subs --words words.final.json --final`);
  return report;
}

// Cameras of an edit with resolved paths: [{ name, src (steady-rate copy when there is one), offset }].
function camSources(editPath, only) {
  const edit = readEditFile(editPath, 'preview');
  const base = dirname(editPath);
  const names = only ? [only] : Object.keys(edit.cams);
  return { base, cams: names.map((name) => {
    const c = edit.cams[name];
    if (!c) throw new Error(`There's no camera called "${name}" in this edit (cameras: ${Object.keys(edit.cams).join(', ')}).`);
    const src = relTo(base, c.cfr ?? c.file);
    if (!existsSync(src)) throw new Error(`Camera "${name}" file not found: ${src}`);
    return { name, src, offset: Number(c.offset ?? 0), speed: Number(c.speed ?? 1) };
  }) };
}

function needDuration(info, name) {
  if (!(info.duration > 0)) throw new Error(`I can't tell how long the clip for camera "${name}" is, so I can't use it. The file may be damaged or still being written.`);
}

export async function proxies({ edit: editPath = 'edit.json', cam, log = console.log } = {}) {
  editPath = resolve(editPath);
  const { base, cams } = camSources(editPath, cam);
  const dir = join(base, 'proxy');
  mkdirSync(dir, { recursive: true });
  const made = [];
  for (const c of cams) {
    const out = join(dir, `${c.name}.mp4`);
    if (existsSync(out) && statSync(out).mtimeMs >= statSync(c.src).mtimeMs) { log(`${c.name}: the preview is already there (${out}).`); made.push(out); continue; }
    const info = await probeAny(c.src);
    if (info.hasVideo === false) { log(`${c.name} is a sound recorder with no picture, so there's nothing to preview. Skipping it.`); continue; }
    needDuration(info, c.name);
    const caps = await hdrCaps();
    const warn = decodePath(info, { caps }).warning;
    if (warn) log(`WARNING: ${warn}`);
    const part = `${out}.part.mp4`;
    log(`${c.name}: making a quick-to-scrub preview...`);
    try { await run(proxyArgs(info, c.src, part, { caps })); renameSync(part, out); } catch (e) { rmSync(part, { force: true }); throw e; }
    made.push(out);
  }
  log(`Previews are in ${dir}`);
  return made;
}

export async function sheets({ edit: editPath = 'edit.json', cam, every = 2, log = console.log } = {}) {
  every = checkEvery(every);
  editPath = resolve(editPath);
  const { base, cams } = camSources(editPath, cam);
  const dir = join(base, 'sheets');
  mkdirSync(dir, { recursive: true });
  let count = 0;
  for (const c of cams) {
    const proxy = join(base, 'proxy', `${c.name}.mp4`);
    let src = c.src;
    if (existsSync(proxy)) {
      if (statSync(proxy).mtimeMs >= statSync(c.src).mtimeMs) src = proxy;
      else log(`${c.name}: the preview is older than the footage, so I'm reading the footage itself (run proxies again to refresh it).`);
    }
    const info = await probeAny(src);
    if (info.hasVideo === false) { log(`${c.name} is a sound recorder with no picture, so there are no contact sheets for it. Skipping it.`); continue; }
    needDuration(info, c.name);
    const caps = await hdrCaps();
    const warn = decodePath(info, { caps }).warning;
    if (warn) log(`WARNING: ${warn}`);
    const note = widenNote(info.duration, every);
    if (note) log(note);
    const e = sheetEvery(info.duration, every);
    const mine = sheetNameRe(c.name);
    for (const f of readdirSync(dir)) if (mine.test(f)) rmSync(join(dir, f));
    const work = join(base, '.work', `labels-${c.name}`);
    rmSync(work, { recursive: true, force: true });
    try {
      const labels = writeLabels(work, sheetTimes(info.duration, every), { offset: c.offset, speed: c.speed, long: info.duration >= 3600 });
      await run(sheetArgs({ info, src, outPattern: join(dir, `${c.name}-%03d.jpg`), every: e, labels, caps }));
    } finally { rmSync(work, { recursive: true, force: true }); }
    const n = readdirSync(dir).filter((f) => mine.test(f)).length;
    log(`${c.name}: ${n} sheet(s), ${sheetTimes(info.duration, every).length} pictures.`);
    count += n;
  }
  log(`Contact sheets are in ${dir} (${count} in all).`);
  return { dir, count };
}

// Colour-match every camera to `ref` by measuring box (x,y,w,h, 0-1 of the upright frame). Saves cams.<x>.match
// in the edit (the gains are kept apart from `grade`, so a re-run replaces them instead of stacking).
export async function colourMatch({ edit: editPath = 'edit.json', ref, box, prefs, log = console.log, readFrame } = {}) {
  if (prefs?.colourMatch !== 'auto') { log('Colour matching is switched off in your settings (colourMatch is not "auto"), so I left the cameras as they are.'); return null; }
  editPath = resolve(editPath);
  const raw = readEditFile(editPath, 'colour match');
  const base = dirname(editPath);
  const all = Object.keys(raw.cams ?? {});
  if (!all.length) throw new Error('This edit has no cameras.');
  const resolvedAll = Object.fromEntries(all.map((n) => { const c = raw.cams[n]; return [n, { ...c, file: relTo(base, c.cfr ?? c.file), ...(c.lut ? { lut: relTo(base, c.lut) } : {}) }]; }));
  if (ref && !raw.cams[ref]) throw new Error(`There's no camera called "${ref}" in this edit (cameras: ${all.join(', ')}).`);
  const infos = {};
  const durations = {};
  const cams = [];
  for (const n of all) {
    const f = resolvedAll[n].file;
    if (!existsSync(f)) throw new Error(`Camera "${n}" file not found: ${f}`);
    infos[n] = await probeAny(f);
    // a sound recorder has no picture to match: leave it out
    if (infos[n].hasVideo === false) {
      if (n === ref) throw new Error(`The ${ref} is a sound recorder with no picture, so the others can't be matched to it. Pick a camera for --ref (${all.filter((x) => x !== n).join(', ')}).`);
      continue;
    }
    needDuration(infos[n], n);
    durations[n] = infos[n].duration;
    cams.push(n);
  }
  const resolved = { ...raw, cams: Object.fromEntries(cams.map((n) => [n, resolvedAll[n]])) };
  checkLuts(resolved, existsSync);
  const caps = cams.some((n) => infos[n].hdr && infos[n].hdr !== 'none') ? await hdrCaps() : {};
  const pipes = Object.fromEntries(cams.map((n) => [n, preGradeChain(infos[n], { lut: resolved.cams[n].lut, caps })]));
  const read = readFrame ?? ((cam, t) => readRawFrame(resolved.cams[cam].file, t, pipes[cam]));
  const r = await matchCameras({ edit: resolved, ref, box, durations, readFrame: read, log });
  for (const w of r.warnings) log(`WARNING: ${w}`);
  for (const s of Object.values(r.skipped)) log(`WARNING: ${s}`);
  for (const n of cams) {
    if (n === ref) delete raw.cams[n].match; // the reference stays as shot
    else if (r.gains[n]) raw.cams[n].match = r.gains[n].filter;
    else if (raw.cams[n].match) { delete raw.cams[n].match; log(`I couldn't compare the ${n} with the ${ref}, so I took off its old colour fix.`); }
  }
  const tmp = `${editPath}.tmp`;
  writeFileSync(tmp, JSON.stringify(raw, null, 1));
  renameSync(tmp, editPath);
  log(`Saved the colour match for ${Object.keys(r.gains).join(', ')} in ${editPath}. Running it again just replaces it.`);
  return r;
}

// One-camera movement: adds slow push-ins (subtle) or punch-ins (lively) to segments that have no zoom yet, from the words
// in words.json beside edit.json. level defaults to the saved "movement" setting.
export async function movement({ edit: editPath = 'edit.json', level, prefs = {}, log = console.log } = {}) {
  editPath = resolve(editPath);
  const lvl = level ?? prefs.movement ?? 'subtle';
  if (!LEVELS.includes(lvl)) throw new Error(`Movement can be subtle, lively or none (not "${lvl}").`);
  const raw = readEditFile(editPath, 'movement');
  if (lvl === 'none') { log('Your movement setting is none, so I left the segments as they are.'); return { added: 0 }; }
  const wordsFile = join(dirname(editPath), 'words.json');
  if (!existsSync(wordsFile)) throw new Error(`I need the words to pick the moments, but ${wordsFile} isn't there. Run the transcribe step first.`);
  const words = readJson(wordsFile);
  const picks = punchIns(words, raw.segments, lvl);
  for (const { segment, ...z } of picks) raw.segments[segment].zoom = z;
  const tmp = `${editPath}.tmp`;
  writeFileSync(tmp, JSON.stringify(raw, null, 1));
  renameSync(tmp, editPath);
  log(picks.length
    ? `Added ${picks.length} ${lvl === 'subtle' ? 'slow push-ins' : 'punch-ins'} (${lvl}) to ${editPath}. Segments that already had a zoom or a layout were left alone.`
    : `I found no spot for movement (${lvl}); nothing changed.`);
  return { added: picks.length };
}

// Draws every planned card (cardPlan + skips) as a short transparent clip in cards/ beside edit.json,
// and fills edit.cards so the encoder lays them over the footage. Cards already drawn with the same
// settings and look are reused; files no card wants any more are deleted.
export async function cards({ edit: editPath = 'edit.json', brand, only, log = console.log, renderFn = render, probeFn = probe, brandFn = loadBrand } = {}) {
  editPath = resolve(editPath);
  const edit = readEditFile(editPath, 'cards');
  const base = dirname(editPath);
  const { fps } = fpsOf(edit);
  const b = brandFn(brand);
  const look = b.longform?.look;
  if (!look) throw new Error(NO_LOOK_MESSAGE);
  const laid = edit.segments?.length ? layout(edit, fps) : null;
  const plan = planCards(edit, { fps, total: laid ? laid.at(-1).editEnd : null, look });
  if (only !== undefined && !(Number.isInteger(only) && only >= 1 && only <= plan.length)) {
    throw new Error(plan.length ? `--only needs a card number from 1 to ${plan.length}.` : 'There are no planned cards to draw. The edit has no cardPlan and no skips.');
  }
  const dir = join(base, 'cards');
  mkdirSync(dir, { recursive: true });
  const { keep, stale } = matchExisting(plan, readdirSync(dir));
  // 1. Draw every new card first. Nothing on disk or in edit.json changes until all of them worked.
  const scratch = join(base, '.work', 'cards');
  const fresh = new Map(); // plan index -> finished temp file
  try {
    for (const [i, c] of plan.entries()) {
      if (keep.has(i) || (only !== undefined && only !== i + 1)) continue;
      log(`Drawing card ${i + 1} of ${plan.length} (${c.type} at ${c.start}s, ${c.dur}s)...`);
      const proj = join(scratch, String(i + 1).padStart(2, '0'));
      rmSync(proj, { recursive: true, force: true });
      mkdirSync(proj, { recursive: true });
      const tl = join(proj, 'timeline.json');
      const tmp = join(proj, 'card.mov');
      writeFileSync(tl, JSON.stringify(cardTimeline(c, { fps })));
      try { await renderFn('alpha', { project: proj, timeline: tl, brand, out: tmp }); }
      catch (e) { throw new Error(`I couldn't draw card ${i + 1} (${c.type} at ${c.start}s): ${e.message}`); }
      if (!existsSync(tmp)) throw new Error(`I couldn't draw card ${i + 1} (${c.type} at ${c.start}s): the renderer finished but made no file.`);
      const got = Math.round((await probeFn(tmp)).duration * cardRate(fps));
      if (got !== c.drawFrames) throw new Error(`Card ${i + 1} (${c.type}) came out ${got} frames long but should be ${c.drawFrames}, so I didn't use it. Run the cards step again.`);
      fresh.set(i, tmp);
    }
    // 2. Everything worked: renumber the kept files (via temporary names so none can collide), then move the new ones in.
    const moved = [];
    for (const [i, old] of keep) if (old !== plan[i].name) { renameSync(join(dir, old), join(dir, `.moving-${i}`)); moved.push(i); }
    for (const i of moved) renameSync(join(dir, `.moving-${i}`), join(dir, plan[i].name));
    for (const [i, tmp] of fresh) renameSync(tmp, join(dir, plan[i].name));
  } finally { rmSync(scratch, { recursive: true, force: true }); }
  // 3. Save edit.cards. Cards that aren't ours (a hand-made clip) stay where they are.
  const entries = plan.map((c, i) => (keep.has(i) || fresh.has(i) ? { start: c.start, file: `cards/${c.name}` } : null)).filter(Boolean);
  const ours = (f) => /^cards[\\/]/.test(String(f ?? '')) && CARD_FILE.test(String(f).replace(/^cards[\\/]/, ''));
  const foreign = (edit.cards ?? []).filter((c) => !ours(c.file));
  edit.cards = [...foreign, ...entries].sort((a, b) => a.start - b.start);
  writeFileSync(editPath, JSON.stringify(edit, null, 1));
  // 4. Only now remove the files nothing wants any more.
  if (only === undefined) for (const f of stale) rmSync(join(dir, f), { force: true });
  const rendered = fresh.size;
  const reused = keep.size;
  log(`${rendered ? `Rendered ${rendered} new card${rendered === 1 ? '' : 's'}` : 'Rendered no new cards'}, reused ${reused}.${only === undefined && stale.length ? ` Removed ${stale.length} old card file${stale.length === 1 ? '' : 's'}.` : ''}${only !== undefined ? ' The other cards were left as they were.' : ''}`);
  return { rendered, reused, removed: only === undefined ? stale.length : 0, cards: entries };
}

// Cuts one moment of the finished video into a vertical reel project: shorts/<name>/ beside edit.json.
// Each piece goes through the same camera steps as the long video first (tone map, LUT, colour match, grade, privacy
// blurs, a recorder's clock fix), then the picture follows the face (or the most interesting area) on whichever camera
// showed it. Sound is what the long video plays there, cut from the same decoded sound the long-form voice uses.
export async function clip({ edit: editPath = 'edit.json', from, to, name, mode, force = false, brand, log = console.log,
  reframeFn = reframe, platform = process.platform, runFn = run, probeFn = probeAny, soundsFn = decodedSounds } = {}) {
  if (!name || !String(name).trim()) throw new Error('--name is required: a short name for this clip, like --name hook-story.');
  if (mode !== undefined && !['face', 'saliency', 'center'].includes(mode)) throw new Error('--mode is face, saliency or center.');
  const slug = slugify(name);
  editPath = resolve(editPath);
  const edit = readEditFile(editPath, 'clip');
  const base = dirname(editPath);
  for (const c of Object.values(edit.cams ?? {})) for (const k of ['file', 'audio', 'cfr', 'lut']) if (c[k]) c[k] = relTo(base, c[k]);
  checkLuts(edit, existsSync);
  const { fps, fpsStr } = fpsOf(edit);
  const laid = layout(edit, fps);
  const r = mapRange(edit, laid, Number(from), Number(to), fps);
  if (mode !== 'center' && platform !== 'darwin') throw new Error('Following a face needs a Mac (it uses Apple Vision). On this computer use --mode center, which crops the middle of the picture.');
  const dir = join(base, 'shorts', slug);
  if (existsSync(dir) && !force) throw new Error(`There is already a clip called "${slug}" at ${dir}. Pick another --name, or add --force to replace it.`);
  const cam = (c) => edit.cams[c];
  const files = {};
  const infos = {};
  for (const p of r.pieces) {
    const src = cam(p.cam).cfr ?? cam(p.cam).file;
    if (!existsSync(src)) throw new Error(`Camera "${p.cam}" file not found: ${src}`);
    files[p.cam] = src;
    if (!infos[p.cam]) infos[p.cam] = await probeFn(src);
  }
  // Sound per piece: the camera the long video plays there (segment audio, else edit.mic, else the master); for a
  // mix, its loudest camera (one mic per moment).
  const soundCam = (p) => { const m = audioMix(p.audio ?? edit.master); return Object.keys(m).reduce((a, c) => (Number(m[c]) > Number(m[a]) ? c : a)); };
  for (const p of r.pieces) {
    const c = soundCam(p);
    const f = cam(c).audio ?? cam(c).file;
    if (!existsSync(f)) throw new Error(`The sound file for camera "${c}" was not found: ${f}`);
  }
  for (const n of r.notes) log(`NOTE: ${n}`);
  const { tones, hdrInput } = await toneMaps(infos, log);
  // Built beside the old clip and swapped in only when it all worked: a failed --force keeps the old one.
  const building = join(base, 'shorts', `.${slug}.building`);
  rmSync(building, { recursive: true, force: true });
  const work = join(building, '.work');
  mkdirSync(work, { recursive: true });
  try {
    const parts = [];
    for (const [i, p] of r.pieces.entries()) {
      const out = join(work, `piece-${i + 1}.mkv`);
      const useMode = mode ?? (p.cam === edit.master ? 'face' : 'saliency');
      const frames = Math.max(1, Math.round(p.dur * fps));
      const piece = { ...cameraPieceGraph(edit, p.cam, { from: p.srcStart, frames, fps, info: infos[p.cam], tone: tones[p.cam] ?? null, hdrInput: hdrInput[p.cam] ?? [] }), frames };
      // the tracker reads the camera's own file, on its own clock
      const k = camSpeed(edit, p.cam);
      const rawStart = Math.round(Math.max(0, p.srcStart) * k * 1e6) / 1e6;
      try {
        await reframeFn(files[p.cam], { start: rawStart, end: rawStart + p.dur * k, mode: useMode, out, size: '1080x1920', fps: fpsStr, piece, timeScale: k });
      } catch (e) {
        if (useMode === 'center') throw e;
        throw new Error(`I couldn't follow the ${useMode === 'face' ? 'face' : 'action'} on camera "${p.cam}" (${String(e.message).split('\n')[0].slice(0, 160)}). Try again with --mode center, which crops the middle of the picture.`);
      }
      parts.push(out);
    }
    const total = r.pieces.reduce((a, p) => a + p.dur, 0);
    const list = join(work, 'pieces.txt');
    writeFileSync(list, concatList(parts));
    // Sound: each piece reads its own stretch of its camera's decoded sound (the same wav the long-form voice uses,
    // decoded from the start with the clock fix applied), joined exactly as long as the picture.
    const used = [...new Set(r.pieces.map(soundCam))];
    const wavs = await soundsFn(edit, used, join(base, '.work', 'sound'), { runFn, log });
    const at = (p) => Math.max(0, Math.round(camTime(edit, soundCam(p), p.masterStart, fps) * 1e6) / 1e6);
    const inputs = r.pieces.flatMap((p) => ['-ss', String(at(p)), '-t', String(p.dur), '-i', wavs[soundCam(p)]]);
    const trims = r.pieces.map((p, i) => `[${i}:a:0]asetpts=PTS-STARTPTS,apad=whole_dur=${p.dur},atrim=end=${p.dur}[a${i}]`);
    const fg = `${trims.join(';')};${r.pieces.map((_, i) => `[a${i}]`).join('')}concat=n=${r.pieces.length}:v=0:a=1,apad=whole_dur=${total},atrim=end=${total}[a]`;
    const wav = join(work, 'voice.wav');
    await runFn(['-y', '-hide_banner', '-loglevel', 'error', '-nostdin', ...inputs, '-filter_complex', fg, '-map', '[a]', '-c:a', 'pcm_s24le', wav]);
    const tmpFile = join(building, 'source.mkv');
    const finalFile = join(dir, 'source.mkv');
    await runFn(['-y', '-hide_banner', '-loglevel', 'error', '-nostdin', '-f', 'concat', '-safe', '0', '-i', list, '-i', wav,
      '-map', '0:v:0', '-map', '1:a:0', '-c:v', 'copy', '-c:a', 'pcm_s24le', '-t', String(total), tmpFile]);
    rmSync(work, { recursive: true, force: true });
    writeManifest(building, makeManifest({ clip: finalFile, title: slug, brand: brand ?? 'default' }));
    const old = join(base, 'shorts', `.${slug}.old`);
    rmSync(old, { recursive: true, force: true });
    if (existsSync(dir)) renameSync(dir, old);
    renameSync(building, dir);
    rmSync(old, { recursive: true, force: true });
    log(`wrote ${finalFile} (${total.toFixed(2)}s, 1080x1920, from ${r.pieces.length} piece(s))`);
    log(`Folder: ${dir}`);
    log("Now say 'edit this reel' with that folder.");
    return { dir, file: finalFile, pieces: r.pieces, notes: r.notes, duration: total };
  } catch (e) {
    rmSync(building, { recursive: true, force: true });
    throw e;
  }
}

export async function main(argv) {
  const [sub, ...rest] = argv;
  let parsed;
  try {
    parsed = parseArgs({
      args: rest,
      options: {
        level: { type: 'string' },
        master: { type: 'string' }, cam: { type: 'string', multiple: true }, title: { type: 'string' }, out: { type: 'string' },
        edit: { type: 'string' }, cutlist: { type: 'string' }, words: { type: 'string' }, draft: { type: 'boolean' }, jobs: { type: 'string' },
        inventory: { type: 'string' }, offset: { type: 'string', multiple: true }, force: { type: 'boolean' }, every: { type: 'string' }, 'out-dir': { type: 'string' }, brand: { type: 'string' }, language: { type: 'string' }, file: { type: 'string' }, final: { type: 'boolean' }, note: { type: 'string' }, ref: { type: 'string' }, box: { type: 'string' }, only: { type: 'string' }, from: { type: 'string' }, to: { type: 'string' }, name: { type: 'string' }, mode: { type: 'string' },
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
      const e = await init({ master: v.master, cam: v.cam ?? [], title: v.title, out: v.out ?? 'edit.json', offset: v.offset ?? [], force: v.force });
      console.log(`wrote ${resolve(v.out ?? 'edit.json')} (${Object.keys(e.cams).length} camera(s))`);
    } else if (sub === 'drift') {
      await drift({ edit: editPath, cam: v.cam?.[0], every: v.every ? Number(v.every) : 60 });
    } else if (sub === 'segments') {
      if (!v.cutlist) throw new Error('--cutlist is required: the cut list made by the cut step, e.g. --cutlist cut/cutlist.json');
      const e = segmentsFromCutlist(readEditFile(editPath, 'segments'), readNeeded(resolve(v.cutlist), 'the cut list', 'Run the cut step first, or check the --cutlist path.'));
      writeFileSync(editPath, JSON.stringify(e, null, 1));
      console.log(`${e.segments.length} segments from the cut list -> ${editPath}`);
    } else if (sub === 'encode') {
      const brand = loadBrand(v.brand);
      const r = await encode({ edit: editPath, draft: v.draft, out: v.out, jobs: v.jobs && Number(v.jobs), brandColour: brand.colors.ink, defaultFit: readPrefs(brand.dir).uprightFit });
      console.log(`wrote ${r.out} (${r.width}x${r.height}, ${r.total.toFixed(2)}s, ${r.chunks} chunks, took ${(r.seconds / 60).toFixed(1)} min${v.draft ? ', DRAFT quality' : ''})`);
    } else if (sub === 'subs') {
      if (!v.words) throw new Error('--words is required: words.json from the transcribe step (or words.final.json from qa, with --final)');
      const edit = readEditFile(editPath, 'subtitles');
      const { fps } = fpsOf(edit);
      const laid = layout(edit, fps);
      const given = readNeeded(resolve(v.words), 'the words', v.final ? 'Run the qa step first: it writes words.final.json.' : 'Run the transcribe step first: it writes words.json.');
      const words = v.final ? given : editWords(given, laid, edit);
      const title = safeTitle(edit.title);
      const base = dirname(editPath);
      writeFileSync(join(base, `${title}.srt`), srt(words));
      const ch = chapterText(edit.chapters, laid.at(-1).editEnd);
      writeFileSync(join(base, `${title} - chapters.txt`), `${ch.text}\n`);
      for (const p of ch.problems) console.warn(`WARNING: ${p}`);
      console.log(`wrote ${title}.srt (${words.length} words) and ${title} - chapters.txt`);
    } else if (sub === 'inventory') {
      if (!parsed.positionals.length) throw new Error('Give me at least one file or folder to look at.');
      const inv = await inventory(parsed.positionals, { prefs: readPrefs(loadBrand(v.brand).dir) });
      if (!inv.files.length) throw new Error("I didn't find any video, audio or photo files there.");
      const outFile = resolve(v.out ?? 'inventory.json');
      writeFileSync(outFile, JSON.stringify(inv, null, 1));
      console.log(formatTable(inv.files, { proxies: inv.skippedProxies }));
      if (inv.gearNote) console.log(`\n${inv.gearNote}`);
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
    } else if (sub === 'transcribe') {
      await transcribeMaster({ edit: editPath, brand: loadBrand(v.brand), language: v.language });
    } else if (sub === 'music-level') {
      await musicLevel({ edit: editPath });
    } else if (sub === 'qa') {
      await qa({ edit: editPath, file: v.file, brand: loadBrand(v.brand), language: v.language });
    } else if (sub === 'clean') {
      await clean({ edit: editPath, prefs: readPrefs(loadBrand(v.brand).dir) });
    } else if (sub === 'proxies') {
      await proxies({ edit: editPath, cam: v.cam?.[0] });
    } else if (sub === 'sheets') {
      await sheets({ edit: editPath, cam: v.cam?.[0], every: v.every ? Number(v.every) : 2 });
    } else if (sub === 'match') {
      if (!v.ref) throw new Error('--ref <camera> is required: the camera the others should match.');
      if (!v.box) throw new Error('--box x,y,w,h is required: a neutral spot (grey wall, white paper) as 0-1 of the picture, e.g. 0.4,0.4,0.2,0.2.');
      const box = v.box.split(',').map((x) => (x.trim() === '' ? NaN : Number(x)));
      await colourMatch({ edit: editPath, ref: v.ref, box, prefs: readPrefs(loadBrand(v.brand).dir) });
    } else if (sub === 'cards') {
      if (v.only !== undefined && !/^\d+$/.test(v.only)) throw new Error('--only needs a card number, like --only 3.');
      await cards({ edit: editPath, brand: v.brand, only: v.only === undefined ? undefined : Number(v.only) });
    } else if (sub === 'movement') {
      await movement({ edit: editPath, level: v.level, prefs: readPrefs(loadBrand(v.brand).dir) });
    } else if (sub === 'clip') {
      if (v.from === undefined || v.to === undefined) throw new Error('--from and --to are required: the start and end of the moment, in seconds on the finished video.');
      await clip({ edit: editPath, from: Number(v.from), to: Number(v.to), name: v.name, mode: v.mode, force: v.force, brand: loadBrand(v.brand).id });
    } else if (sub === 'show') {
      const edit = readEditFile(editPath, 'show');
      const laid = layout(edit, fpsOf(edit).fps);
      for (const s of laid) console.log(`${s.editStart.toFixed(2).padStart(8)}  ${typeof s.video === 'string' ? s.video : 'b-roll'}  master ${s.start}-${s.end}  audio ${JSON.stringify(segAudio(edit, s))}`);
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
        assertWritableBrand(dir, v.brand);
        const val = parseValue(key, raw);
        const next = action === 'set' ? setPref(prefs, key, val) : learn(prefs, key, val, { note: v.note });
        writePrefs(dir, next);
        console.log(`${action === 'set' ? 'saved' : 'learned'} ${key} = ${JSON.stringify(val)} -> ${join(dir, PREFS_FILE)}`);
      } else throw new Error('Usage: prefs get [key] | set <key> <value> | learn <key> <value> [--note N]');
    } else {
      console.error(USAGE); return 1;
    }
    return 0;
  } catch (e) { console.error(e.message); return e.code === 'MODEL_MISSING' ? 2 : 1; }
}

if (isMain(import.meta.url)) process.exitCode = await main(process.argv.slice(2));
