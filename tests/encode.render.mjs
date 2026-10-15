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
  const script = readFileSync(join(R.dir, 'out', 'TEST REEL - FINAL_filter.txt'), 'utf8');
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
  const out = join(R.dir, 'BAND - FINAL.mp4');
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

test('HLG footage is converted to SDR bt709 (zscale, or colorspace fallback with a warning)', { timeout: 300_000 }, async () => {
  const hlg = join(R.dir, 'hlg clip.mp4');
  await run(['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=size=1080x1920:rate=30:duration=4', '-c:v', 'libx265', '-pix_fmt', 'yuv420p10le',
    '-x265-params', 'log-level=error:colorprim=bt2020:transfer=arib-std-b67:colormatrix=bt2020nc', '-tag:v', 'hvc1', hlg]);
  assert.equal(streams(hlg).v.color_transfer, 'arib-std-b67');
  const out = join(R.dir, 'HLG - FINAL.mp4');
  const tlFree = join(R.dir, 'plain.json');
  assert.equal(await dispatch(['encode', '--source', hlg, '--cutlist', R.cutlist, '--audio', R.audio, '--timeline', tlFree, '--no-graphics', '--draft', '--out', out]), 0);
  const { v } = streams(out);
  assert.equal(v.pix_fmt, 'yuv420p');
  assert.equal(v.color_transfer, 'bt709');
  assert.equal(v.color_range, 'tv');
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
  } finally {
    process.chdir(prev);
  }
  assert.ok(existsSync(join(R.dir, 'TEST REEL - graphics only (key colour, for CapCut).mp4')));
});

test('render sample: first seconds as alpha + a grey composite', { timeout: 600_000 }, async () => {
  assert.equal(await dispatch(['render', 'sample', '--project', R.gfx, '--seconds', '1.5']), 0);
  const a = streams(join(R.gfx, 'renders', 'sample-alpha.mov'));
  assert.equal(a.v.codec_name, 'prores');
  assert.ok(Math.abs(a.duration - 1.5) < 0.1, `sample ${a.duration}`);
  assert.ok(existsSync(join(R.gfx, 'renders', 'sample-grey.mp4')));
  assert.equal(readdirSync(R.gfx).some((f) => f.endsWith('-sample.json')), false, 'temp sample timeline removed');
});
