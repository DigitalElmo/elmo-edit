#!/usr/bin/env node
// ASMR reel from a long unboxing shoot: find talk-free handling sound, build a 9:16 reel from one camera's picture and
// ONE mic's sound with light-touch audio, optionally steady the colour, and check a finished reel for leftover talking.
//
//   node asmr.mjs plan   --cam <camera> --audio <camera> [--edit edit.json] [--brand B]
//   node asmr.mjs render --plan asmr_plan.json [--draft] [--steady x,y,w,h] [--edit edit.json]
//   node asmr.mjs check  <reel.mp4>
//
// asmr_plan.json (written by Claude, times on the shoot's master clock):
//   { "cam": "iphone", "audio": "sony",
//     "shots": [ { "start": 61.2, "end": 66.0, "window": [ { "t": 61.2, "x": 0.3 }, { "t": 66, "x": 0.6 } ] } ],
//     "steady": { "box": [0.3, 0.3, 0.2, 0.2] } | null }
// window x = left edge of the 9:16 crop as 0-1 of the free travel; box = 0-1 of the whole picture (a patch of bare table).
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { isMain } from '../graphics/engine/args.mjs';
import { run, probeAny, loudness, writeFilterScript } from './lib/ffmpeg.mjs';
import { safeTitle } from './lib/filtergraph.mjs';
import { hdrCaps } from './encode.mjs';
import { concatList } from './lib/join.mjs';
import { decodePath } from './lib/sheets.mjs';
import { streamPcm } from './lib/clipping.mjs';
import { loadBrand } from './lib/brand.mjs';
import { readPrefs } from './lib/prefs.mjs';
import { modelPath } from './lib/hallucination.mjs';
import { cameraFinish, fpsOf, offsetAt, camTime, camSpeed, camGrade, pictureStage, paceFilters, blursFor } from './lib/longform.mjs';
import { decodedSounds } from './lib/sounds.mjs';
import {
  RATE, createDetector, voicedRanges, quietWindows, mergeRanges, totalSeconds, shortMessage, talkingLine, round2,
  surfaceMean, steadyGains, sendcmdScript, windowExpr, validatePlan,
} from './lib/asmr.mjs';

export const USAGE = [
  'Usage: node asmr.mjs plan --cam <camera> --audio <camera> [--edit edit.json] [--brand B]',
  '       node asmr.mjs render --plan asmr_plan.json [--draft] [--steady x,y,w,h] [--edit edit.json]',
  '       node asmr.mjs check <reel.mp4>',
].join('\n');

const readJson = (f) => JSON.parse(readFileSync(f, 'utf8'));
const relTo = (base, f) => (isAbsolute(f) ? f : resolve(base, f));
const n6 = (x) => String(Number(Number(x).toFixed(6)));

// ffmpeg step with one retry (ffmpeg on this Mac crashes now and then on long graphs) and a plain error if it still fails.
export async function runStep(args, what, opts) {
  try { return await run(args, opts); } catch (first) {
    try { return await run(args, opts); } catch (e) {
      const tail = String(e.message).split('\n').slice(-4).join(' ').slice(0, 300);
      throw new Error(`I couldn't finish the ASMR reel: ffmpeg stopped while ${what}. Nothing was changed in your original clips. (${tail || first.message})`);
    }
  }
}

// ---- Talk detection over streamed sound ------------------------------------------------------------------------

// Streams a file's sound as 8 kHz mono in 10 s blocks (never the whole shoot in memory) and returns the voiced ranges.
export async function analyse(file) {
  const d = createDetector({ rate: RATE });
  await streamPcm(file, { rate: RATE, channels: 1, seconds: 10, onBlock: (b) => d.push(b) });
  const frames = d.finish();
  const info = await probeAny(file);
  return { voiced: voicedRanges(frames), duration: info.duration };
}

// whisper's own speech segments, when whisper-cli and a silero VAD model are already installed. Otherwise null:
// the built-in detector alone is used (no prompt, no download).
export function vadModelPath(env = process.env, home = homedir()) {
  return env.ELMO_VAD_MODEL || join(home, '.cache', 'whisper-cpp', 'ggml-silero-v5.1.2.bin');
}
export const vadRangesFromJson = (j) => mergeRanges((j?.transcription ?? []).filter((s) => s.offsets && String(s.text ?? '').trim()).map((s) => ({ start: s.offsets.from / 1000, end: s.offsets.to / 1000 })));

export async function whisperVad(file, { env = process.env, exists = existsSync, workDir } = {}) {
  const vad = vadModelPath(env), model = modelPath(env);
  if (!workDir || !model || !exists(model) || !exists(vad)) return null;
  const wav = join(workDir, 'vad.wav'), base = join(workDir, 'vad');
  try {
    await run(['-y', '-hide_banner', '-loglevel', 'error', '-nostdin', '-i', file, '-vn', '-ac', '1', '-ar', '16000', wav]);
    await new Promise((res, rej) => {
      const c = spawn(env.ELMO_WHISPER_CLI || 'whisper-cli', ['-m', model, '-f', wav, '--vad', '--vad-model', vad, '-oj', '-of', base, '-np'], { stdio: 'ignore' });
      c.on('error', rej);
      c.on('close', (code) => (code === 0 ? res() : rej(new Error(`whisper-cli exited ${code}`))));
    });
    return vadRangesFromJson(readJson(`${base}.json`));
  } catch { return null; } finally { rmSync(wav, { force: true }); }
}

// ---- Loading ---------------------------------------------------------------------------------------------------

async function loadEdit(editPath) {
  if (!existsSync(editPath)) throw new Error(`I can't find ${editPath}. Run this from the edit folder, or pass --edit <path to edit.json>.`);
  const edit = readJson(editPath);
  const base = dirname(editPath);
  if (!edit.cams || !Object.keys(edit.cams).length) throw new Error('edit.json has no cameras in it yet.');
  for (const c of Object.values(edit.cams)) for (const k of ['file', 'audio', 'cfr', 'lut']) if (c[k]) c[k] = relTo(base, c[k]);
  return { edit, base };
}

const probeOrExplain = (file, what) => probeAny(file).catch(() => { throw new Error(`I couldn't read the ${what} (${file}). Check the file is still there and is a normal video or sound file.`); });

async function soundFile(edit, name) {
  const c = edit.cams[name];
  const file = c.audio ?? c.file;
  if (!existsSync(file)) throw new Error(`The ${name} camera's sound file is missing: ${file}`);
  const info = await probeOrExplain(file, `${name} camera's sound`);
  if (!info.hasAudio) throw new Error(`The ${name} camera has no sound in it, so I can't use it as the microphone. Pick another camera or recorder with --audio.`);
  return { file, info };
}

// a camera file's own seconds -> master time (inverse of rawTime: the clock fix, then camTime = master - offset)
export const toMaster = (c, ct) => {
  const k = Number(c.speed ?? 1) > 0 ? Number(c.speed ?? 1) : 1;
  const r = ct / k;
  const t0 = r + offsetAt(c, r);
  return r + offsetAt(c, t0);
};

const analyseSafely = (fn, file) => fn(file).catch((e) => { throw new Error(`I couldn't listen to ${file}: ${String(e.message).split('\n')[0]}`); });

// ---- plan ------------------------------------------------------------------------------------------------------

export async function plan({ edit: editPath = 'edit.json', cam, audio, prefs, log = console.log, analyse: analyseFn = analyse, vad: vadFn = whisperVad } = {}) {
  if (prefs?.asmr === 'never') {
    log('ASMR reels are switched off in your settings. To turn them back on: node longform.mjs prefs set asmr when-quiet');
    return { skipped: true };
  }
  editPath = resolve(editPath);
  const { edit, base } = await loadEdit(editPath);
  const names = Object.keys(edit.cams).join(', ');
  for (const [flag, n] of [['--cam', cam], ['--audio', audio]]) {
    if (!n) throw new Error(`${flag} <camera> is required (${names}).`);
    if (!edit.cams[n]) throw new Error(`"${n}" isn't a camera in edit.json (${names}).`);
  }
  const { file } = await soundFile(edit, audio);
  const picture = edit.cams[cam];
  if (!existsSync(picture.cfr ?? picture.file)) throw new Error(`The ${cam} camera's picture file is missing: ${picture.cfr ?? picture.file}`);
  const pInfo = await probeOrExplain(picture.cfr ?? picture.file, `${cam} camera's picture`);
  if (!pInfo.hasVideo) throw new Error(`The ${cam} camera has no picture in it, so I can't use it for the reel's picture.`);

  const work = join(base, '.work', 'asmr');
  mkdirSync(work, { recursive: true });
  log(`Listening for talking in the ${audio} sound (long shoots take a few minutes)...`);
  const heard = await analyseSafely(analyseFn, file);
  const vad = await vadFn(file, { workDir: work }).catch(() => null);
  const quiet = quietWindows(vad ?? [], heard.voiced, { duration: heard.duration });
  // to the master clock, and only where the picture camera has footage too
  const a = toMaster(picture, 0), b = toMaster(picture, pInfo.duration);
  const audioCam = edit.cams[audio];
  const windows = quiet
    .map((w) => ({ start: Math.max(toMaster(audioCam, w.start), a), end: Math.min(toMaster(audioCam, w.end), b) }))
    .filter((w) => w.end - w.start >= 1)
    .map((w) => ({ start: round2(w.start), end: round2(w.end) }));
  const total = round2(totalSeconds(windows));
  const out = join(base, 'asmr', 'quiet.json');
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, `${JSON.stringify({ cam, audio, vad: vad !== null, windows, total }, null, 1)}\n`);
  log(`${windows.length} quiet stretch${windows.length === 1 ? '' : 'es'}, ${Math.round(total)} seconds in all (talk-free, with a quarter-second to spare each side). Saved to ${out}`);
  const note = shortMessage(total, prefs?.talkOver ?? 'separate');
  if (note) log(note);
  return { windows, total, offer: note !== null, out };
}

// ---- render ----------------------------------------------------------------------------------------------------

async function pictureSetup(edit, name) {
  const c = edit.cams[name];
  const file = c.cfr ?? c.file;
  const info = await probeOrExplain(file, `${name} camera's picture`);
  if (!info.hasVideo) throw new Error(`The ${name} camera has no picture in it.`);
  const dec = decodePath(info, { caps: await hdrCaps() });
  if (dec.warning) console.warn(`WARNING: ${dec.warning}`);
  return { file, info, input: dec.input, tone: dec.chain.length ? dec.chain.join(',') : null };
}

// Frames each shot lasts. Picture and sound both use this, so they cannot drift apart across cuts.
export const shotFrames = (s, fps) => Math.max(1, Math.round((s.end - s.start) * fps));

// At most this many shots (so this many live decoders) in one ffmpeg run; chunks are joined by stream copy.
export const CHUNK_SHOTS = 6;
export function chunkShots(shots, size = CHUNK_SHOTS) {
  const out = [];
  for (let i = 0; i < shots.length; i += size) out.push(shots.slice(i, i + size));
  return out;
}

// Per-shot input args + filter lines, joined with hard cuts into [vc]. crop=false is the small measuring picture.
export function videoGraph({ edit, shots, pic, fps, fpsStr, size, camName, crop = true }) {
  const inputs = [], g = [], labels = [], frames = [];
  const cropW = 2 * Math.floor((pic.info.height * 9) / 32); // 1214 of 2160 (4:2:0 needs an even width)
  const k = camSpeed(edit, camName); // a recorder's clock fix: read on its own clock, stretched onto the master's
  shots.forEach((s, i) => {
    const n = shotFrames(s, fps);
    frames.push(n);
    const rawFrom = Math.max(0, camTime(edit, camName, s.start)) * k;
    const rawDur = (n / fps) * k;
    inputs.push([...pic.input, '-ss', n6(rawFrom), '-t', n6(rawDur + 0.5), '-i', pic.file]);
    // the same camera steps as the long video (tone map, LUT, match, grade, privacy blurs), then the clock fix
    const cur = pictureStage(g, { idx: i, label: `s${i}`, tone: pic.tone, lut: edit.cams[camName].lut, grade: camGrade(edit, camName), blurs: blursFor(edit, camName, rawFrom, rawDur), from: rawFrom, dur: rawDur });
    const chain = [...paceFilters({ k, fpsStr }), ...cameraFinish(pic.info, pic.tone), `trim=end_frame=${n}`, 'setpts=PTS-STARTPTS'];
    if (crop) {
      if (pic.info.width < cropW) throw new Error(`The ${camName} picture is ${pic.info.width}x${pic.info.height}, too narrow for an upright reel.`);
      chain.push(`crop=${cropW}:${pic.info.height}:'${windowExpr(s.window, s.start, pic.info.width - cropW)}':0`, `scale=${size[0]}:${size[1]}:flags=lanczos`, 'setsar=1');
    } else chain.push('scale=64:36:flags=area:in_range=tv:in_color_matrix=bt709', 'format=rgb24');
    g.push(`[${cur}]${chain.join(',')}[s${i}]`);
    labels.push(`[s${i}]`);
  });
  g.push(`${labels.join('')}concat=n=${shots.length}:v=1:a=0[vc]`);
  return { inputs, g, frames };
}

// First pass of the colour steadying: one small frame per output frame, reduced to the surface's mean colour.
async function measureSurface(edit, shots, pic, camName, fps, fpsStr, box, work) {
  const means = [];
  for (const [k, part] of chunkShots(shots).entries()) means.push(...await measureChunk(edit, part, pic, camName, fps, fpsStr, box, work, k));
  return means;
}

async function measureChunk(edit, shots, pic, camName, fps, fpsStr, box, work, k) {
  const { inputs, g } = videoGraph({ edit, shots, pic, fps, fpsStr, size: [0, 0], camName, crop: false });
  const script = writeFilterScript(work, `measure ${k}.filter`, g);
  const args = ['-v', 'error', '-nostdin', ...inputs.flat(), '-/filter_complex', script, '-map', '[vc]', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'];
  const bytes = 64 * 36 * 3, means = [];
  await new Promise((res, rej) => {
    const c = spawn('ffmpeg', args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let err = '', pending = Buffer.alloc(0);
    c.stderr.on('data', (d) => (err += d));
    c.stdout.on('data', (d) => {
      pending = pending.length ? Buffer.concat([pending, d]) : d;
      while (pending.length >= bytes) { means.push(surfaceMean(pending.subarray(0, bytes), 64, 36, box)); pending = pending.subarray(bytes); }
    });
    c.on('error', (e) => rej(new Error(`ffmpeg could not start: ${e.message}`)));
    c.on('close', (code) => (code === 0 ? res() : rej(new Error(`I couldn't measure the table colour: ${err.slice(-300)}`))));
  });
  return means;
}

export async function renderAsmr({ edit: editPath = 'edit.json', plan: planFile, draft = false, steady: steadyArg = null, log = console.log } = {}) {
  editPath = resolve(editPath);
  if (!planFile) throw new Error('--plan <asmr_plan.json> is required: the shot list for the reel.');
  planFile = resolve(planFile);
  if (!existsSync(planFile)) throw new Error(`I can't find the ASMR plan: ${planFile}. It's the shot list (asmr_plan.json) that says which stretches to use.`);
  let raw;
  try { raw = readJson(planFile); } catch { throw new Error(`The ASMR plan ${planFile} isn't valid JSON, so I can't read it.`); }
  const { edit, base } = await loadEdit(editPath);
  // footage lengths for the range check
  const durations = {}; // by role, so a camera used for both picture and sound is measured for each
  // on each camera's corrected clock (a recorder sped up by its clock fix lasts 1/speed as long)
  if (raw?.cam && edit.cams[raw.cam]) durations.cam = (await probeOrExplain(edit.cams[raw.cam].cfr ?? edit.cams[raw.cam].file, `${raw.cam} camera's picture`)).duration / camSpeed(edit, raw.cam);
  if (raw?.audio && edit.cams[raw.audio]) durations.audio = (await probeOrExplain(edit.cams[raw.audio].audio ?? edit.cams[raw.audio].file, `${raw.audio} camera's sound`)).duration / camSpeed(edit, raw.audio);
  const p = validatePlan(raw, { edit, durations });
  if (steadyArg) {
    const box = String(steadyArg).split(',').map(Number);
    p.steady = validatePlan({ ...raw, steady: { box } }, { edit, durations }).steady;
  }
  const snd = await soundFile(edit, p.audio);
  const pic = await pictureSetup(edit, p.cam);
  const { fps, fpsStr } = fpsOf(edit);
  const size = draft ? [540, 960] : [1080, 1920];
  const work = join(base, '.work', 'asmr');
  rmSync(work, { recursive: true, force: true });
  mkdirSync(work, { recursive: true });
  const title = safeTitle(edit.title ?? 'Unboxing');
  const out = join(base, `${title} ASMR - ${draft ? 'DRAFT' : 'FINAL'}.mp4`);

  // 1. Sound: the one mic, light touch (compress the transients, limit, two-pass loudness). No denoise, gate or high-pass.
  // The mic's sound is decoded once from the start (seeking some OBS .mov audio on the input misreads it) to a wav on
  // the master's clock (its clock fix applied), shared with the long video; each shot reads its own stretch of it.
  const wav = (await decodedSounds(edit, [p.audio], join(base, '.work', 'sound')))[p.audio];
  const soundIn = [], sg = [];
  p.shots.forEach((s, i) => {
    const n = shotFrames(s, fps), dur = n / fps; // exactly as long as its picture
    const from = Math.max(0, camTime(edit, p.audio, s.start));
    soundIn.push(['-ss', n6(from), '-t', n6(dur), '-i', wav]);
    sg.push(`[${i}:a]asetpts=PTS-STARTPTS,apad=whole_dur=${n6(dur)},atrim=end=${n6(dur)},afade=t=in:d=0.015,afade=t=out:st=${n6(Math.max(0, dur - 0.015))}:d=0.015[a${i}]`);
  });
  sg.push(`${p.shots.map((_, i) => `[a${i}]`).join('')}concat=n=${p.shots.length}:v=0:a=1,acompressor=threshold=-30dB:ratio=3,alimiter=limit=0.95[ac]`);
  const raw1 = join(work, 'sound raw.wav'), sound = join(work, 'sound.wav');
  log('Building the sound...');
  await runStep(['-y', '-hide_banner', '-loglevel', 'error', '-nostdin', ...soundIn.flat(), '-/filter_complex', writeFilterScript(work, 'sound.filter', sg), '-map', '[ac]', '-c:a', 'pcm_f32le', raw1], 'building the sound', {});
  const m = await loudness(raw1).catch(() => { throw new Error('The sound in those shots is silent, so there is nothing to build an ASMR reel from. Pick shots where the microphone picked something up.'); });
  const ln = `loudnorm=I=-16:TP=-1.5:LRA=11:measured_I=${m.I}:measured_TP=${m.TP}:measured_LRA=${m.LRA}:measured_thresh=${m.thresh}:offset=${m.offset}:linear=true,aresample=48000`;
  await runStep(['-y', '-hide_banner', '-loglevel', 'error', '-nostdin', '-i', raw1, '-af', ln, '-c:a', 'pcm_f32le', sound], 'levelling the sound', {});

  // 2. Colour steadying (optional): measure, work out gains, apply per frame.
  let gains = null;
  if (p.steady) {
    log('Measuring the table colour frame by frame...');
    gains = steadyGains(await measureSurface(edit, p.shots, pic, p.cam, fps, fpsStr, p.steady.box, work), { fps });
  }
  // 3. Picture in chunks of a few shots (each shot is a live decoder), at final quality with closed GOPs, then joined by stream copy.
  const parts = chunkShots(p.shots);
  const vq = draft ? ['-preset', 'veryfast', '-crf', '22'] : ['-preset', 'slow', '-crf', '12'];
  const total = p.shots.reduce((a, s) => a + shotFrames(s, fps), 0);
  log(`Rendering the picture (${p.shots.length} shot${p.shots.length === 1 ? '' : 's'} in ${parts.length} part${parts.length === 1 ? '' : 's'}, ${(total / fps).toFixed(1)} s${draft ? ', draft' : ''})...`);
  const files = [];
  let at = 0;
  for (const [k, part] of parts.entries()) {
    const { inputs, g, frames } = videoGraph({ edit, shots: part, pic, fps, fpsStr, size, camName: p.cam });
    const n = frames.reduce((x, y) => x + y, 0);
    let last = '[vc]null[v]';
    if (gains) {
      const mine = gains.slice(at, at + n);
      writeFileSync(join(work, `steady ${k}.cmd`), sendcmdScript(mine, fps));
      const [r, gg, bb] = mine[0].map((x) => x.toFixed(5));
      last = `[vc]sendcmd=f='steady ${k}.cmd',scale=in_range=tv:in_color_matrix=bt709:out_range=full,format=gbrp,colorchannelmixer@st=rr=${r}:gg=${gg}:bb=${bb},scale=in_range=full:out_range=tv:out_color_matrix=bt709,format=yuv420p[v]`;
    }
    g.push(last);
    const file = join(work, `part ${k}.mp4`);
    await runStep([
      '-y', '-hide_banner', '-loglevel', 'error', '-nostdin', ...inputs.flat(),
      '-/filter_complex', writeFilterScript(work, `video ${k}.filter`, g), '-map', '[v]', '-frames:v', String(n), '-an',
      '-c:v', 'libx264', ...vq, '-profile:v', 'high', '-pix_fmt', 'yuv420p', '-x264-params', 'open-gop=0',
      '-color_primaries', 'bt709', '-color_trc', 'bt709', '-colorspace', 'bt709', '-color_range', 'tv', file,
    ], `rendering part ${k + 1} of ${parts.length}`, { cwd: work });
    files.push(file);
    at += n;
  }
  writeFileSync(join(work, 'parts.txt'), concatList(files));
  await runStep([
    '-y', '-hide_banner', '-loglevel', 'error', '-nostdin', '-f', 'concat', '-safe', '0', '-i', join(work, 'parts.txt'), '-i', sound,
    '-map', '0:v', '-map', '1:a', '-c:v', 'copy', '-c:a', 'aac', '-b:a', '320k', '-ar', '48000', '-t', n6(total / fps), '-movflags', '+faststart', out,
  ], 'joining the parts', {});
  rmSync(raw1, { force: true });
  log(`wrote ${out} (${size[0]}x${size[1]}, ${(total / fps).toFixed(1)} s${draft ? ', DRAFT quality' : ''})`);
  return { out, width: size[0], height: size[1], chunks: parts.length, frames: total, seconds: total / fps, steady: Boolean(p.steady) };
}

// ---- check -----------------------------------------------------------------------------------------------------

export async function check({ file, log = console.log, analyse: analyseFn = analyse } = {}) {
  if (!file) throw new Error('Give me the reel to check, e.g. asmr check "My Reel ASMR - FINAL.mp4".');
  file = resolve(file);
  if (!existsSync(file)) throw new Error(`I can't find ${file}.`);
  const info = await probeOrExplain(file, 'reel');
  if (!info.hasAudio) throw new Error('That file has no sound, so there is nothing to listen to.');
  const { voiced } = await analyseSafely(analyseFn, file);
  if (!voiced.length) log("I can't hear any talking in it.");
  else {
    log(`${voiced.length} moment${voiced.length === 1 ? '' : 's'} with talking:`);
    for (const r of voiced) log(talkingLine(r));
  }
  return voiced;
}

// ---- command line ------------------------------------------------------------------------------------------------

export async function main(argv) {
  const [sub, ...rest] = argv;
  let parsed;
  try {
    parsed = parseArgs({
      args: rest,
      options: { cam: { type: 'string' }, audio: { type: 'string' }, edit: { type: 'string' }, plan: { type: 'string' }, draft: { type: 'boolean' }, steady: { type: 'string' }, brand: { type: 'string' }, help: { type: 'boolean' } },
      allowPositionals: sub === 'check',
    });
  } catch (e) { console.error(`${e.message}\n${USAGE}`); return 1; }
  const v = parsed.values;
  if (v.help || !sub) { console.log(USAGE); return v.help ? 0 : 1; }
  const editPath = resolve(v.edit ?? 'edit.json');
  try {
    if (sub === 'plan') await plan({ edit: editPath, cam: v.cam, audio: v.audio, prefs: readPrefs(loadBrand(v.brand).dir) });
    else if (sub === 'render') await renderAsmr({ edit: editPath, plan: v.plan, draft: v.draft, steady: v.steady });
    else if (sub === 'check') await check({ file: parsed.positionals[0] });
    else { console.error(USAGE); return 1; }
    return 0;
  } catch (e) { console.error(e.message); return 1; }
}

if (isMain(import.meta.url)) process.exitCode = await main(process.argv.slice(2));
