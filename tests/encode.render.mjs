import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { makeClip, tmpdir } from './helpers/fixtures.mjs';
import { run, loudness } from '../kit/tools/lib/ffmpeg.mjs';
import { acquireLock } from '../kit/tools/lib/lock.mjs';
import { dispatch } from '../kit/tools/elmo.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const EXAMPLES = join(ROOT, 'kit', 'examples');
const KIT_SFX = join(ROOT, 'kit', 'sfx');

function streams(file) {
  const r = spawnSync('ffprobe', ['-v', 'error', '-print_format', 'json', '-show_streams', '-show_format', file], { encoding: 'utf8' });
  const j = JSON.parse(r.stdout);
  return { v: j.streams.find((s) => s.codec_type === 'video'), a: j.streams.find((s) => s.codec_type === 'audio'), duration: Number(j.format.duration) };
}

// One reel folder (with spaces) shared by the tests: 4 s clip with tone, a 2-segment cut list
// (3.3 s kept), -14 LUFS cut audio, one SFX, and a graphics project from examples/hook.json.
const R = {};
const SEGMENTS = [[0, 1.5], [2.2, 4]];
const CUT = 3.3;
const FREEZE = 0.5;

before(async () => {
  R.dir = join(tmpdir(), 'reel folder');
  mkdirSync(join(R.dir, 'cut'), { recursive: true });
  mkdirSync(join(R.dir, 'sfx'), { recursive: true });
  R.clip = makeClip(R.dir, { seconds: 4, name: 'RAW clip.mp4' });
  R.cutlist = join(R.dir, 'cut', 'cutlist.json');
  writeFileSync(R.cutlist, JSON.stringify({ source: 'RAW clip.mp4', segments: SEGMENTS, removed: [] }));
  assert.equal(await dispatch(['cut', 'render', R.clip, '--cutlist', R.cutlist]), 0);
  R.audio = join(R.dir, 'cut', 'cut_audio.wav');

  // One SFX: the kit's bundled one if there is any, else a generated beep.
  const bundled = existsSync(KIT_SFX) ? readdirSync(KIT_SFX).find((f) => /\.(wav|mp3)$/i.test(f)) : null;
  const sfxFile = bundled ?? 'beep.wav';
  if (bundled) copyFileSync(join(KIT_SFX, bundled), join(R.dir, 'sfx', bundled));
  else await run(['-v', 'error', '-y', '-f', 'lavfi', '-i', 'sine=frequency=1200:sample_rate=48000:duration=0.25', '-af', 'afade=t=out:st=0.15:d=0.1', join(R.dir, 'sfx', sfxFile)]);
  R.sfx = join(R.dir, 'sfx_plan.json');
  writeFileSync(R.sfx, JSON.stringify([{ t: 1.0, file: sfxFile }]));

  // Graphics project: the hook example, trimmed to cut length + freeze, with every encode option on.
  R.gfx = join(R.dir, 'graphics');
  mkdirSync(R.gfx, { recursive: true });
  copyFileSync(join(EXAMPLES, 'captions-words.json'), join(R.gfx, 'captions-words.json'));
  const tl = JSON.parse(readFileSync(join(EXAMPLES, 'hook.json'), 'utf8'));
  tl.title = 'TEST REEL';
  tl.duration = CUT + FREEZE;
  tl.items = tl.items.map((it) => ({ ...it, end: Math.min(it.end, tl.duration) }));
  tl.items[3].props.split = true; // tag item (0.2-2 s) doubles as the narrow split span
  tl.ending = { freeze: FREEZE, grey: true };
  tl.mirror = true;
  tl.blur = [{ start: 0.5, end: 2.5, x: 100, y: 1500, w: 300, h: 200 }];
  R.timeline = join(R.gfx, 'timeline.json');
  writeFileSync(R.timeline, JSON.stringify(tl, null, 1));
  R.alpha = join(R.gfx, 'renders', 'graphics-alpha.mov');
});

test('render alpha: ProRes 4444 with alpha, timeline length, lock released', { timeout: 600_000 }, async () => {
  assert.equal(await dispatch(['render', 'alpha', '--project', R.gfx]), 0);
  assert.ok(existsSync(R.alpha));
  const { v, duration } = streams(R.alpha);
  assert.equal(v.codec_name, 'prores');
  assert.equal(v.pix_fmt, 'yuva444p12le');
  assert.equal(v.width, 1080);
  assert.equal(v.height, 1920);
  assert.ok(Math.abs(duration - (CUT + FREEZE)) < 0.1, `alpha duration ${duration}`);
  assert.equal(existsSync(join(R.gfx, '.render.lock')), false);
});

test('render fails fast while another render holds the lock', async () => {
  const release = acquireLock(R.gfx);
  try {
    const t = Date.now();
    assert.equal(await dispatch(['render', 'alpha', '--project', R.gfx]), 1);
    assert.ok(Date.now() - t < 5000);
  } finally {
    release();
  }
});

test('FINAL: source resolution, cut length + freeze, -14 LUFS, h264 yuv420p tv range bt709', { timeout: 600_000 }, async () => {
  assert.ok(existsSync(R.alpha), 'needs the alpha render from the first test');
  const out = join(R.dir, 'TEST REEL - FINAL.mp4');
  const code = await dispatch(['encode', '--source', R.clip, '--cutlist', R.cutlist, '--audio', R.audio, '--alpha', R.alpha,
    '--timeline', R.timeline, '--sfx', R.sfx, '--out', out]);
  assert.equal(code, 0);
  const { v, a, duration } = streams(out);
  assert.equal(v.width, 1080);
  assert.equal(v.height, 1920);
  assert.equal(v.codec_name, 'h264');
  assert.equal(v.profile, 'High');
  assert.equal(v.pix_fmt, 'yuv420p');
  assert.equal(v.color_range, 'tv');
  assert.equal(v.color_primaries, 'bt709');
  assert.equal(v.color_transfer, 'bt709');
  assert.equal(v.r_frame_rate, '30/1');
  assert.equal(a.codec_name, 'aac');
  assert.equal(a.sample_rate, '48000');
  assert.ok(Math.abs(duration - (CUT + FREEZE)) < 0.1, `duration ${duration}`);
  const m = await loudness(out);
  assert.ok(Math.abs(m.I + 14) <= 1.5, `integrated loudness ${m.I}`);
  assert.ok(m.TP <= -0.5, `true peak ${m.TP}`);
  // x264 settings in the stream: CRF 8 with the slow preset (subme=8, ref=5)
  const sei = readFileSync(out).toString('latin1');
  assert.match(sei, /crf=8\.0/);
  assert.match(sei, /subme=8 /);
  assert.match(sei, / ref=5 /);
  const script = readFileSync(join(R.dir, 'graphics', '.work', 'TEST REEL - FINAL_filter.txt'), 'utf8');
  assert.equal(existsSync(join(R.dir, 'out')), false, 'no out/ folder in the reel root');
  for (const k of ['hflip', 'tpad=stop_mode=clone:stop_duration=0.5', 'hue=s=', 'boxblur=luma', 'split=3', 'adelay=1000:all=1']) {
    assert.ok(script.includes(k), `filter script lacks ${k}`);
  }
  if (process.env.ELMO_KEEP_FINAL) copyFileSync(out, process.env.ELMO_KEEP_FINAL);
});

test('FINAL is not softened: a sharp test pattern survives the encode (SSIM vs source frame)', { timeout: 120_000 }, async () => {
  // Compare a frame from the first kept segment (before any split/blur/graphics, mirrored back) with the source.
  const tlFree = join(R.dir, 'plain.json');
  writeFileSync(tlFree, JSON.stringify({ width: 1080, height: 1920, fps: 30, duration: CUT }));
  const out = join(R.dir, 'PLAIN - FINAL.mp4');
  assert.equal(await dispatch(['encode', '--source', R.clip, '--cutlist', R.cutlist, '--audio', R.audio, '--timeline', tlFree, '--no-graphics', '--out', out]), 0);
  // Reference: the same 1.4 s encoded directly with the same x264 settings. The pipeline must not lose
  // anything beyond what the encoder itself does. Both sides get the same colour tags so ffmpeg 9
  // does not insert a colour conversion inside the measurement.
  const ref = join(R.dir, 'ref.mp4');
  await run(['-v', 'error', '-y', '-i', R.clip, '-t', '1.4', '-an', '-c:v', 'libx264', '-preset', 'slow', '-crf', '8', '-profile:v', 'high', '-pix_fmt', 'yuv420p', ref]);
  const T = 'setparams=color_primaries=bt709:color_trc=bt709:colorspace=bt709:range=tv';
  const ssimOf = async (file) => {
    const { stderr } = await run(['-hide_banner', '-i', file, '-i', R.clip, '-filter_complex',
      `[0:v]trim=end=1.4,setpts=PTS-STARTPTS,${T}[a];[1:v]trim=end=1.4,setpts=PTS-STARTPTS,${T}[b];[a][b]ssim`, '-f', 'null', '-']);
    return Number(stderr.match(/All:([\d.]+)/)[1]);
  };
  const [ssim, refSsim] = [await ssimOf(out), await ssimOf(ref)];
  assert.ok(ssim > 0.98, `SSIM ${ssim}`);
  assert.ok(ssim >= refSsim - 0.002, `pipeline SSIM ${ssim} vs direct CRF 8 encode ${refSsim}`);
});

test('draft mode: veryfast CRF 20, no graphics, still source resolution and cut length', { timeout: 300_000 }, async () => {
  const out = join(R.dir, 'TEST REEL - DRAFT.mp4');
  const code = await dispatch(['encode', '--source', R.clip, '--cutlist', R.cutlist, '--audio', R.audio,
    '--timeline', R.timeline, '--sfx', R.sfx, '--out', out, '--draft', '--no-graphics']);
  assert.equal(code, 0);
  const { v, duration } = streams(out);
  assert.equal(v.width, 1080);
  assert.equal(v.height, 1920);
  assert.equal(v.pix_fmt, 'yuv420p');
  assert.ok(Math.abs(duration - (CUT + FREEZE)) < 0.1, `duration ${duration}`);
  // x264 records its settings in the stream: draft = CRF 20 with veryfast's subme/ref
  const sei = readFileSync(out).toString('latin1');
  assert.match(sei, /crf=20\.0/);
  assert.match(sei, /subme=2 /);
});

test('encode refuses a missing alpha instead of silently dropping the graphics', async () => {
  const code = await dispatch(['encode', '--source', R.clip, '--cutlist', R.cutlist, '--audio', R.audio,
    '--alpha', join(R.gfx, 'renders', 'nope.mov'), '--timeline', R.timeline, '--out', join(R.dir, 'x.mp4')]);
  assert.equal(code, 1);
});

test('band split runs in ffmpeg: b-roll video + png bands over the face crop', { timeout: 300_000 }, async () => {
  const broll = makeClip(R.dir, { seconds: 2, width: 1920, height: 1080, name: 'b roll.mp4', tone: false });
  const png = join(R.dir, 'card.png');
  await run(['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=white:s=1080x960:d=1', '-frames:v', '1', png]);
  const tl = {
    width: 1080, height: 1920, fps: 30, duration: CUT,
    split: { layout: 'band', faceCropY: 480, color: 'ink', bands: [
      { start: 0.3, end: 1.3, src: '../b roll.mp4', from: 0.2 },
      { start: 1.3, end: 2.0, src: '../card.png' },
      { start: 2.0, end: 3.0, src: '../b roll.mp4', from: 0, fit: 'full' },
    ] },
  };
  const tlPath = join(R.gfx, 'band.json');
  writeFileSync(tlPath, JSON.stringify(tl));
  const out = join(R.dir, 'BAND - DRAFT.mp4');
  assert.equal(await dispatch(['encode', '--source', R.clip, '--cutlist', R.cutlist, '--audio', R.audio, '--timeline', tlPath, '--no-graphics', '--draft', '--out', out]), 0);
  const { v, duration } = streams(out);
  assert.equal(v.width, 1080);
  assert.ok(Math.abs(duration - CUT) < 0.1);
  // at 1.6 s the top half is the white card, the bottom half is not
  const grab = join(R.dir, 'band.png');
  await run(['-v', 'error', '-y', '-ss', '1.6', '-i', out, '-frames:v', '1', '-vf', 'scale=1:2:flags=area,format=gray', '-f', 'rawvideo', grab]);
  const px = readFileSync(grab);
  assert.ok(px[0] > 200, `top half luma ${px[0]}`);
});

// Mean luma (8-bit code value) of a crop in frame number n.
async function lumaAt(file, n, crop) {
  const { stderr } = await run(['-hide_banner', '-i', file, '-vf', `select=eq(n\\,${n}),crop=${crop},signalstats,metadata=print:key=lavfi.signalstats.YAVG`, '-frames:v', '1', '-f', 'null', '-']);
  return Number(stderr.match(/YAVG=([\d.]+)/)[1]);
}

// Synthetic iPhone-style HLG clip: 10-bit HEVC, bt2020 / arib-std-b67, left half a 50% HLG signal
// (10-bit Y 504), right half a 75% HLG signal (Y 724, the BT.2408 HDR reference-white level).
async function hlgClip(name, transfer = 'arib-std-b67') {
  const f = join(R.dir, name);
  await run(['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=0x808080:s=1080x1920:r=30:d=4', '-f', 'lavfi', '-i', 'color=c=0xC0C0C0:s=540x1920:r=30:d=4',
    '-filter_complex', '[0:v][1:v]overlay=540:0,format=yuv420p10le[v]', '-map', '[v]', '-c:v', 'libx265', '-pix_fmt', 'yuv420p10le',
    '-x265-params', `log-level=error:colorprim=bt2020:transfer=${transfer}:colormatrix=bt2020nc`, '-tag:v', 'hvc1', f]);
  return f;
}
const hasVT = () => {
  const f = spawnSync('ffmpeg', ['-hide_banner', '-filters'], { encoding: 'utf8' }).stdout;
  const h = spawnSync('ffmpeg', ['-hide_banner', '-hwaccels'], { encoding: 'utf8' }).stdout;
  return / scale_vt /.test(f) && /^videotoolbox$/m.test(h);
};
const hasZ = () => / zscale /.test(spawnSync('ffmpeg', ['-hide_banner', '-filters'], { encoding: 'utf8' }).stdout);

test('HLG is tone-mapped to SDR (VideoToolbox on this Mac): bt709 tv tags and sane mid-grey', { timeout: 300_000, skip: hasZ() || !hasVT() ? 'needs VideoToolbox and no zscale' : false }, async () => {
  const hlg = await hlgClip('hlg clip.mp4');
  assert.equal(streams(hlg).v.color_transfer, 'arib-std-b67');
  const plain = join(R.dir, 'plain.json');
  const out = join(R.dir, 'HLG - FINAL.mp4');
  const { encode } = await import('../kit/tools/encode.mjs');
  const r = await encode({ source: hlg, cutlist: R.cutlist, audio: R.audio, timeline: plain, noGraphics: true, out });
  assert.equal(r.hdrTier, 'videotoolbox');
  assert.deepEqual(r.warnings, []);
  const { v } = streams(out);
  assert.equal(v.pix_fmt, 'yuv420p');
  assert.equal(v.color_range, 'tv');
  assert.equal(v.color_primaries, 'bt709');
  assert.equal(v.color_transfer, 'bt709');
  assert.equal(v.color_space, 'bt709');
  // Measured on this Mac: 50% HLG -> Y 99, 75% HLG -> Y 148. Bounds: a 50% HLG signal sits just
  // above HLG mid-grey (38%, BT.2408), so in SDR it must land in the mid-tones (Y 85-115 of 16-235);
  // the reference-white patch must be brighter but not clipped (Y 130-170). The untouched
  // colorspace approximation gives Y 126 / 181, outside both ranges, so this proves a real tone map.
  const mid = await lumaAt(out, 15, '200:200:170:860');
  const white = await lumaAt(out, 15, '200:200:710:860');
  console.log(`HLG tone map: 50% -> Y ${mid}, 75% -> Y ${white}`);
  assert.ok(mid >= 85 && mid <= 115, `50% HLG mapped to Y ${mid}`);
  assert.ok(white >= 130 && white <= 170 && white > mid + 20, `75% HLG mapped to Y ${white}`);
});

test('VideoToolbox failure retries once on the colorspace approximation, with a loud warning', { timeout: 300_000, skip: hasZ() || !hasVT() ? 'needs VideoToolbox and no zscale' : false }, async () => {
  const hlg = join(R.dir, 'hlg clip.mp4');
  if (!existsSync(hlg)) await hlgClip('hlg clip.mp4');
  const { encode } = await import('../kit/tools/encode.mjs');
  process.env.ELMO_TEST_FAIL_VT = '1';
  try {
    const r = await encode({ source: hlg, cutlist: R.cutlist, audio: R.audio, timeline: join(R.dir, 'plain.json'), noGraphics: true, draft: true, out: join(R.dir, 'HLG retry.mp4') });
    assert.equal(r.hdrTier, 'colorspace');
    assert.match(r.warnings.join('\n'), /NOT TONE-MAPPED/);
    assert.equal(streams(r.out).v.color_transfer, 'bt709');
    // PQ is refused on the approximation unless allowed
    const pq = await hlgClip('pq clip.mp4', 'smpte2084');
    const args = ['encode', '--source', pq, '--cutlist', R.cutlist, '--audio', R.audio, '--timeline', join(R.dir, 'plain.json'), '--no-graphics', '--draft', '--out', join(R.dir, 'PQ.mp4')];
    assert.equal(await dispatch(args), 1);
    assert.equal(await dispatch([...args, '--allow-approx-hdr']), 0);
  } finally {
    delete process.env.ELMO_TEST_FAIL_VT;
  }
});

test('29.97 fps: the first frame of a split span is included and the frame after its end is not', { timeout: 300_000 }, async () => {
  const F = 30000 / 1001;
  const clip = makeClip(R.dir, { seconds: 5, fps: '30000/1001', name: 'ntsc clip.mp4', tone: false });
  const cutlist = join(R.dir, 'cut', 'ntsc-cutlist.json');
  writeFileSync(cutlist, JSON.stringify({ segments: [[0, 120 / F]] }));
  const audio = join(R.dir, 'ntsc.wav');
  await run(['-v', 'error', '-y', '-f', 'lavfi', '-i', `sine=frequency=440:sample_rate=48000:duration=${120 / F}`, audio]);
  // Span written as an author would (3 decimals): frames 30..59 (1.001 s .. 2.002 s). Full layout,
  // default panel 840: while the span is on, the top of the frame is the black pad.
  const tl = join(R.dir, 'ntsc.json');
  writeFileSync(tl, JSON.stringify({ width: 1080, height: 1920, fps: 30, duration: 4, split: { layout: 'full' },
    items: [{ component: 'tag', start: 1.001, end: 2.002, props: { split: true, text: 'x' } }] }));
  const out = join(R.dir, 'NTSC - DRAFT.mp4');
  assert.equal(await dispatch(['encode', '--source', clip, '--cutlist', cutlist, '--audio', audio, '--timeline', tl, '--no-graphics', '--draft', '--out', out]), 0);
  assert.equal(streams(out).v.r_frame_rate, '30000/1001');
  const top = '1080:600:0:100';
  const [f29, f30, f59, f60] = [await lumaAt(out, 29, top), await lumaAt(out, 30, top), await lumaAt(out, 59, top), await lumaAt(out, 60, top)];
  assert.ok(f30 < 20 && f59 < 20, `span frames should be the black pad: frame 30 Y ${f30}, frame 59 Y ${f59}`);
  assert.ok(f29 > 40 && f60 > 40, `frames outside the span should be footage: frame 29 Y ${f29}, frame 60 Y ${f60}`);
});

test('A/V sync over 12 cuts at 29.97 fps: flash and beep stay within a frame to the end of the file', { timeout: 300_000 }, async () => {
  const F = 30000 / 1001;
  const events = Array.from({ length: 12 }, (_, i) => 15 + 30 * i); // source frame numbers
  const src = join(R.dir, 'sync clip.mp4');
  const flash = events.map((k) => `eq(n\\,${k})`).join('+');
  const beep = events.map((k) => `between(t,${(k / F).toFixed(6)},${(k / F + 0.1).toFixed(6)})`).join('+');
  await run(['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=black:s=1080x1920:r=30000/1001:d=13',
    '-f', 'lavfi', '-i', `aevalsrc=exprs='0.5*sin(2*PI*1000*t)*(${beep})':s=48000:d=13`,
    '-filter_complex', `[0:v]drawbox=c=white:t=fill:enable='${flash}'[v]`, '-map', '[v]', '-map', '1:a',
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'pcm_s16le', src.replace('.mp4', '.mov')]);
  const clip = src.replace('.mp4', '.mov');
  // Each kept segment runs from 6 frames before an event to 12 frames after it (on the frame grid).
  const segments = events.map((k) => [Number(((k - 6) / F).toFixed(6)), Number(((k + 12) / F).toFixed(6))]);
  const dir = join(R.dir, 'sync');
  mkdirSync(dir, { recursive: true });
  const cutlist = join(dir, 'cutlist.json');
  writeFileSync(cutlist, JSON.stringify({ segments }));
  assert.equal(await dispatch(['cut', 'render', clip, '--cutlist', cutlist]), 0);
  const out = join(R.dir, 'SYNC - FINAL.mp4');
  assert.equal(await dispatch(['encode', '--source', clip, '--cutlist', cutlist, '--audio', join(dir, 'cut_audio.wav'),
    '--timeline', join(R.dir, 'plain.json'), '--no-graphics', '--out', out]), 0);
  // video: frames whose mean luma jumps (the flash); audio: ends of silence (beep onsets)
  const meta = join(R.dir, 'sync-luma.txt');
  await run(['-v', 'error', '-i', out, '-vf', `signalstats,metadata=print:key=lavfi.signalstats.YAVG:file='${meta.replace(/\\/g, '/').replace(/:/g, '\\:')}'`, '-f', 'null', '-']);
  const lines = readFileSync(meta, 'utf8').split('\n');
  const flashes = [];
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(/pts_time:([\d.]+)/);
    const y = lines[i + 1]?.match(/YAVG=([\d.]+)/);
    if (m && y && Number(y[1]) > 100) flashes.push(Number(m[1]));
  }
  const { stderr } = await run(['-hide_banner', '-i', out, '-vn', '-af', 'silencedetect=n=-30dB:d=0.05', '-f', 'null', '-']);
  // (the closing silence at the end of the file also reports a silence_end: drop it)
  const end = streams(out).duration;
  const beeps = [...stderr.matchAll(/silence_end: ([\d.]+)/g)].map((m) => Number(m[1])).filter((t) => t < end - 0.05);
  assert.equal(flashes.length, 12, `flashes at ${flashes}`);
  assert.equal(beeps.length, 12, `beeps at ${beeps}`);
  flashes.forEach((t, i) => assert.ok(Math.abs(t - beeps[i]) < 1 / F, `event ${i}: flash ${t} beep ${beeps[i]}`));
  assert.ok(Math.abs(flashes.at(-1) - beeps.at(-1)) < 1 / F);
  // Tighter: alimiter's 5 ms lookahead used to delay all audio (legacy did too); latency=1 removes it.
  flashes.forEach((t, i) => assert.ok(Math.abs(t - beeps[i]) < 0.002, `event ${i}: offset ${((beeps[i] - t) * 1000).toFixed(2)} ms`));
  console.log(`A/V offsets (ms): ${flashes.map((t, i) => ((beeps[i] - t) * 1000).toFixed(2)).join(' ')}`);
});

test('encode warns when cut boundaries are off the source frame grid', { timeout: 120_000 }, async () => {
  const off = join(R.dir, 'cut', 'offgrid.json');
  writeFileSync(off, JSON.stringify({ segments: [[0, 1.512], [2.2, 4]] }));
  const { encode } = await import('../kit/tools/encode.mjs');
  const r = await encode({ source: R.clip, cutlist: off, audio: R.audio, timeline: join(R.dir, 'plain.json'), noGraphics: true, draft: true, out: join(R.dir, 'offgrid.mp4') });
  assert.match(r.warnings.join('\n'), /off the source frame grid \(1\.512s\)/);
});

test('render key + key-version: graphics on the brand key colour, copied under the CapCut name', { timeout: 600_000 }, async () => {
  assert.equal(await dispatch(['render', 'key', '--project', R.gfx]), 0);
  const key = join(R.gfx, 'renders', 'graphics-key.mp4');
  const { v, duration } = streams(key);
  assert.equal(v.codec_name, 'h264');
  assert.equal(v.width, 1080);
  assert.ok(Math.abs(duration - (CUT + FREEZE)) < 0.1);
  // a corner pixel is the default brand key colour (magenta)
  const px = join(R.dir, 'key-corner.rgb');
  await run(['-v', 'error', '-y', '-ss', '0.1', '-i', key, '-frames:v', '1', '-vf', 'crop=4:4:0:0,scale=1:1,format=rgb24', '-f', 'rawvideo', px]);
  const [r, g, b] = readFileSync(px);
  assert.ok(r > 200 && g < 60 && b > 200, `corner is rgb(${r},${g},${b}), expected the magenta key`);
  const prev = process.cwd();
  process.chdir(R.dir);
  try {
    assert.equal(await dispatch(['encode', 'key-version', '--project', 'graphics']), 0);
    assert.equal(await dispatch(['encode', 'key-version', '--project', 'graphics', '--title', 'Q/A: real?']), 0);
  } finally {
    process.chdir(prev);
  }
  assert.ok(existsSync(join(R.dir, 'TEST REEL - graphics only (key colour, for CapCut).mp4')));
  assert.ok(existsSync(join(R.dir, 'Q-A- real- - graphics only (key colour, for CapCut).mp4')));
});

test('render sample: first seconds as alpha + a grey composite', { timeout: 600_000 }, async () => {
  assert.equal(await dispatch(['render', 'sample', '--project', R.gfx, '--seconds', '1.5']), 0);
  const a = streams(join(R.gfx, 'renders', 'sample-alpha.mov'));
  assert.equal(a.v.codec_name, 'prores');
  assert.ok(Math.abs(a.duration - 1.5) < 0.1, `sample ${a.duration}`);
  assert.ok(existsSync(join(R.gfx, 'renders', 'sample-grey.mp4')));
  assert.equal(readdirSync(R.gfx).some((f) => f.endsWith('-sample.json')), false, 'temp sample timeline removed');
});

// RMS (dB) of one frequency band of a window [from, from+len) of a file's audio.
async function bandRms(file, from, len, hz) {
  const { stderr } = await run(['-hide_banner', '-nostats', '-i', file, '-vn', '-af',
    `atrim=start=${from}:end=${from + len},asetpts=PTS-STARTPTS,bandpass=f=${hz}:width_type=h:w=60,astats=metadata=1:reset=0`, '-f', 'null', '-']);
  const all = [...stderr.matchAll(/Overall[\s\S]*?RMS level dB: (-?[\d.inf]+)/g)];
  return Number(all.at(-1)[1]);
}

test('kept clip sound: the 1000 Hz clip tone sits only inside the item window, the voice ducks only there, no clipping', { timeout: 300_000 }, async () => {
  const tone = join(R.dir, 'proof tone.mp4');
  const r0 = spawnSync('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=30:duration=3',
    '-f', 'lavfi', '-i', 'sine=frequency=1000:sample_rate=48000:duration=3', '-af', 'volume=4', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', tone], { encoding: 'utf8' });
  assert.equal(r0.status, 0, r0.stderr);
  const silent = makeClip(R.dir, { seconds: 2, width: 640, height: 360, name: 'proof silent.mp4', tone: false });
  const mk = (items, name) => {
    const p = join(R.gfx, name);
    writeFileSync(p, JSON.stringify({ width: 1080, height: 1920, fps: 30, duration: CUT, items }));
    return p;
  };
  const item = (broll, sound) => ({ component: 'proofclip', start: 1.0, end: 2.0, broll, brollStart: 0.5, credit: '@someone on X · 24 Nov 2026', props: { sound } });
  const enc = async (tl, out) => dispatch(['encode', '--source', R.clip, '--cutlist', R.cutlist, '--audio', R.audio, '--timeline', tl, '--no-graphics', '--draft', '--out', out]);

  const withSound = join(R.dir, 'CLIP SOUND - DRAFT.mp4');
  assert.equal(await enc(mk([item('../proof tone.mp4', true)], 'cs.json'), withSound), 0);
  const base = join(R.dir, 'CLIP MUTED - DRAFT.mp4');
  assert.equal(await enc(mk([item('../proof tone.mp4', false)], 'cm.json'), base), 0);

  // Clip tone: present inside [1.0, 2.0), absent before and well after; muted version has none.
  const inside = await bandRms(withSound, 1.1, 0.8, 1000);
  const before = await bandRms(withSound, 0.1, 0.7, 1000);
  const after = await bandRms(withSound, 2.5, 0.7, 1000);
  const mutedInside = await bandRms(base, 1.1, 0.8, 1000);
  console.log(`# clip tone 1000 Hz RMS dB: inside ${inside}, before ${before}, after ${after}, muted-reel inside ${mutedInside}`);
  assert.ok(inside > -25, `clip tone inside window ${inside}`);
  assert.ok(inside - before > 15 && inside - after > 15, `clip tone only inside: ${before} / ${inside} / ${after}`);
  assert.ok(inside - mutedInside > 15, `muted reel has no clip tone (${mutedInside})`);

  // Voice (440 Hz) ducked inside the window, back to the same level outside (before 0.9 s and after 2.5 s).
  const vIn = await bandRms(withSound, 1.1, 0.8, 440);
  const vInBase = await bandRms(base, 1.1, 0.8, 440);
  const vBefore = [await bandRms(withSound, 0.1, 0.7, 440), await bandRms(base, 0.1, 0.7, 440)];
  const vAfter = [await bandRms(withSound, 2.6, 0.6, 440), await bandRms(base, 2.6, 0.6, 440)];
  console.log(`# voice 440 Hz RMS dB: inside ${vIn} (undocked ${vInBase}), before ${vBefore}, after ${vAfter}`);
  assert.ok(vInBase - vIn > 6, `voice is ducked under the clip: ${vIn} vs ${vInBase}`);
  assert.ok(Math.abs(vBefore[0] - vBefore[1]) < 0.5, `voice untouched before the window ${vBefore}`);
  assert.ok(Math.abs(vAfter[0] - vAfter[1]) < 0.5, `voice untouched after the window ${vAfter}`);
  assert.ok(Math.abs(streams(withSound).duration - CUT) < 0.1, 'reel length unchanged');
  const m = await loudness(withSound);
  assert.ok(m.TP <= -0.5, `true peak ${m.TP}`);

  // A clip with no audio stream is skipped, not a failure; no ducking in its graph.
  const quiet = join(R.dir, 'CLIP NOAUDIO - DRAFT.mp4');
  assert.equal(await enc(mk([item('../proof silent.mp4', true)], 'cn.json'), quiet), 0);
  const gs = readFileSync(join(R.dir, 'graphics', '.work', 'CLIP NOAUDIO - DRAFT_filter.txt'), 'utf8');
  assert.ok(!gs.includes('sidechaincompress'));

  // A missing sound clip is a loud failure, not a silent mute.
  const errs = [];
  const origErr = console.error;
  console.error = (m) => errs.push(String(m));
  let code;
  try { code = await enc(mk([item('../gone.mp4', true)], 'cg.json'), join(R.dir, 'CLIP GONE - DRAFT.mp4')); } finally { console.error = origErr; }
  assert.equal(code, 1);
  assert.match(errs.join('\n'), /Cannot keep the sound of the proof clip at 1s: "gone\.mp4" was not found/);

  // segments with sound: one clip-sound entry per part, each cut from its own place and laid at its place in the item.
  const segItem = { component: 'proofclip', start: 1.0, end: 2.0, broll: '../proof tone.mp4', segments: [[0.2, 0.6], [1.0, 1.6]], credit: '@someone, 24 Nov', props: { sound: true } };
  const segOut = join(R.dir, 'CLIP SEGMENTS - DRAFT.mp4');
  assert.equal(await enc(mk([segItem], 'cseg.json'), segOut), 0);
  const gseg = readFileSync(join(R.dir, 'graphics', '.work', 'CLIP SEGMENTS - DRAFT_filter.txt'), 'utf8');
  assert.match(gseg, /atrim=start=0\.2:end=0\.6,asetpts=PTS-STARTPTS,volume=[^,]+,adelay=1000:all=1/);
  assert.match(gseg, /atrim=start=1:end=1\.6,asetpts=PTS-STARTPTS,volume=[^,]+,adelay=1400:all=1/);
});
