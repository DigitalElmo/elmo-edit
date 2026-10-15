import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runChecks, parseFfmpegVersion, exitCode, installHints, KEYS, REQUIRED } from '../kit/tools/doctor.mjs';

const ELMO = join(dirname(fileURLToPath(import.meta.url)), '..', 'kit', 'tools', 'elmo.mjs');

const HF_DOCTOR = JSON.stringify({
  ok: false,
  checks: [
    { name: 'Version', ok: true, detail: '0.8.159' },
    { name: 'whisper-cpp', ok: true, detail: '/usr/bin/whisper-cli' },
    { name: 'Chrome', ok: true, detail: 'cache: /x/chrome' },
    { name: 'Docker', ok: false, detail: 'Not found' },
  ],
});

// Fake programs: everything present and new enough unless `missing`/`over` say otherwise.
function fakes({ missing = [], over = {} } = {}) {
  const out = {
    'ffmpeg -version': 'ffmpeg version 7.1.1 Copyright (c) 2000-2025 the FFmpeg developers\n',
    'ffprobe -version': 'ffprobe version 7.1.1 Copyright\n',
    'ffmpeg -hide_banner -encoders': ' V....D libx264              libx264 H.264\n V..... prores_ks            Apple ProRes (iCodec Pro)\n',
    'ffmpeg -hide_banner -filters': ' ... zscale            V->V       Apply resizing\n',
    'ffmpeg -hide_banner -hwaccels': 'Hardware acceleration methods:\nvideotoolbox\n',
    ...over,
  };
  const exec = async (bin, args) => {
    if (missing.includes(bin)) return { code: -1, stdout: '', stderr: `${bin} could not start` };
    const k = [bin, ...args].join(' ');
    return k in out ? { code: 0, stdout: out[k], stderr: '' } : { code: 1, stdout: '', stderr: `no fake for ${k}` };
  };
  const hfOut = {
    'doctor --json': HF_DOCTOR,
    'browser path': '/x/chrome\n',
    'telemetry status': '\n  Status:     disabled\n  Source:     env\n',
    ...over.hf,
  };
  const hfRun = async (args) => {
    if (missing.includes('hyperframes')) return { code: 1, stdout: '', stderr: 'npm ERR! 404' };
    const k = args.join(' ');
    if (missing.includes(k)) return { code: 1, stdout: '', stderr: 'not found' };
    return k in hfOut ? { code: 0, stdout: hfOut[k], stderr: '' } : { code: 1, stdout: '', stderr: `no fake for ${k}` };
  };
  return { exec, hfRun };
}

test('parseFfmpegVersion reads release, n-prefixed, static and git builds', () => {
  assert.deepEqual(parseFfmpegVersion('ffmpeg version 7.1.1 Copyright'), { version: '7.1.1', major: 7 });
  assert.deepEqual(parseFfmpegVersion('ffmpeg version n6.0 Copyright'), { version: 'n6.0', major: 6 });
  assert.deepEqual(parseFfmpegVersion('ffmpeg version 7.0.2-static https://johnvansickle.com'), { version: '7.0.2-static', major: 7 });
  assert.deepEqual(parseFfmpegVersion('ffmpeg version N-118000-gabc123 Copyright'), { version: 'N-118000-gabc123', major: null });
  assert.equal(parseFfmpegVersion('garbage'), null);
});

test('all present: every key ok, exit 0, hdr tier and telemetry reported', async () => {
  const r = await runChecks({ ...fakes(), nodeVersion: '22.12.0' });
  assert.deepEqual(Object.keys(r), KEYS);
  for (const k of KEYS) assert.equal(typeof r[k].ok, 'boolean', k);
  for (const k of REQUIRED) assert.equal(r[k].ok, true, `${k}: ${r[k].detail}`);
  assert.equal(r.ffmpeg.version, '7.1.1');
  assert.equal(r.transcribe.ok, true);
  assert.equal(r.hdr.detail.split(' ')[0], 'zscale');
  assert.match(r.telemetry.detail, /disabled/);
  assert.equal(exitCode(r), 0);
});

test('old node, old ffmpeg, missing encoders and missing browser each fail', async () => {
  assert.equal((await runChecks({ ...fakes(), nodeVersion: '20.11.0' })).node.ok, false);
  const old = await runChecks({ ...fakes({ over: { 'ffmpeg -version': 'ffmpeg version 6.1.1 Copyright\n' } }), nodeVersion: '22.1.0' });
  assert.equal(old.ffmpeg.ok, false);
  assert.match(old.ffmpeg.detail, /7/);
  const noProres = await runChecks({ ...fakes({ over: { 'ffmpeg -hide_banner -encoders': ' V....D libx264  H.264\n' } }), nodeVersion: '22.1.0' });
  assert.equal(noProres.ffmpeg.ok, false);
  assert.match(noProres.ffmpeg.detail, /prores_ks/);
  const noBrowser = await runChecks({ ...fakes({ missing: ['browser path'] }), nodeVersion: '22.1.0' });
  assert.equal(noBrowser.browser.ok, false);
  assert.equal(exitCode(noBrowser), 1);
});

test('missing ffmpeg/ffprobe/hyperframes fail with install hints per OS; hdr falls back', async () => {
  const r = await runChecks({ ...fakes({ missing: ['ffmpeg', 'ffprobe'] }), nodeVersion: '22.1.0' });
  assert.equal(r.ffmpeg.ok, false);
  assert.equal(r.ffprobe.ok, false);
  assert.equal(exitCode(r), 1);
  assert.ok(installHints(r, 'darwin').some((h) => h.includes('brew install node ffmpeg')));
  assert.ok(installHints(r, 'win32').some((h) => h.includes('winget install Gyan.FFmpeg')));
  const noHf = await runChecks({ ...fakes({ missing: ['hyperframes'] }), nodeVersion: '22.1.0' });
  assert.equal(noHf.hyperframes.ok, false);
  assert.equal(exitCode(noHf), 1);
  const plain = await runChecks({ ...fakes({ over: { 'ffmpeg -hide_banner -filters': '', 'ffmpeg -hide_banner -hwaccels': '' } }), nodeVersion: '22.1.0' });
  assert.equal(plain.hdr.detail.split(' ')[0], 'fallback');
  assert.equal(exitCode(plain), 0); // hdr and transcribe are advisory
});

test('doctor --json prints the required keys (real machine)', { timeout: 120_000 }, () => {
  const r = spawnSync(process.execPath, [ELMO, 'doctor', '--json'], { encoding: 'utf8' });
  const j = JSON.parse(r.stdout);
  for (const k of ['node', 'ffmpeg', 'ffprobe', 'hyperframes', 'browser', 'transcribe', 'hdr', 'telemetry']) {
    assert.ok(j[k] && typeof j[k].ok === 'boolean', k);
  }
  assert.equal(r.status, REQUIRED.every((k) => j[k].ok) ? 0 : 1);
});
