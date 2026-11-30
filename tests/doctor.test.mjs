import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runChecks, parseFfmpegVersion, exitCode, installHints, checkKit, table, KEYS, REQUIRED } from '../kit/tools/doctor.mjs';

const HF_DOCTOR = JSON.stringify({
  ok: false,
  checks: [
    { name: 'Version', ok: true, detail: '0.8.159' },
    { name: 'whisper-cpp', ok: true, detail: '/usr/bin/whisper-cli' },
    { name: 'Chrome', ok: true, detail: 'cache: /x/chrome' },
    { name: 'Docker', ok: false, detail: 'Not found' },
  ],
});

const KIT_OK = { kitRoot: '/kit', exists: () => true, env: {} };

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
    'models list --json': JSON.stringify({ ok: true, models: [{ engine: 'whisper', model: 'small.en', installed: true }, { engine: 'parakeet', model: 'parakeet-tdt-0.6b-v3', installed: false }] }),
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
  const r = await runChecks({ ...fakes(), ...KIT_OK, nodeVersion: '22.12.0' });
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
  assert.equal((await runChecks({ ...fakes(), ...KIT_OK, nodeVersion: '20.11.0' })).node.ok, false);
  const old = await runChecks({ ...fakes({ over: { 'ffmpeg -version': 'ffmpeg version 6.1.1 Copyright\n' } }), ...KIT_OK, nodeVersion: '22.1.0' });
  assert.equal(old.ffmpeg.ok, false);
  assert.match(old.ffmpeg.detail, /7/);
  const noProres = await runChecks({ ...fakes({ over: { 'ffmpeg -hide_banner -encoders': ' V....D libx264  H.264\n' } }), ...KIT_OK, nodeVersion: '22.1.0' });
  assert.equal(noProres.ffmpeg.ok, false);
  assert.match(noProres.ffmpeg.detail, /prores_ks/);
  const noBrowser = await runChecks({ ...fakes({ missing: ['browser path'] }), ...KIT_OK, nodeVersion: '22.1.0' });
  assert.equal(noBrowser.browser.ok, false);
  assert.equal(exitCode(noBrowser), 1);
});

test('missing ffmpeg/ffprobe/hyperframes fail with install hints per OS; hdr falls back', async () => {
  const r = await runChecks({ ...fakes({ missing: ['ffmpeg', 'ffprobe'] }), ...KIT_OK, nodeVersion: '22.1.0' });
  assert.equal(r.ffmpeg.ok, false);
  assert.equal(r.ffprobe.ok, false);
  assert.equal(exitCode(r), 1);
  assert.ok(installHints(r, 'darwin').some((h) => h.includes('brew install node ffmpeg')));
  assert.ok(installHints(r, 'win32').some((h) => h.includes('winget install Gyan.FFmpeg')));
  const noHf = await runChecks({ ...fakes({ missing: ['hyperframes'] }), ...KIT_OK, nodeVersion: '22.1.0' });
  assert.equal(noHf.hyperframes.ok, false);
  assert.equal(exitCode(noHf), 1);
  const plain = await runChecks({ ...fakes({ over: { 'ffmpeg -hide_banner -filters': '', 'ffmpeg -hide_banner -hwaccels': '' } }), ...KIT_OK, nodeVersion: '22.1.0' });
  assert.equal(plain.hdr.detail.split(' ')[0], 'fallback');
  assert.equal(exitCode(plain), 0); // hdr is advisory
});

const NO_WHISPER = JSON.stringify({ ok: false, checks: [{ name: 'Version', ok: true, detail: '0.8.159' }, { name: 'whisper-cpp', ok: false, detail: 'Not found' }] });
const noWhisper = (over = {}) => fakes({ over: { hf: { 'doctor --json': NO_WHISPER, ...over } } });

test('transcribe is required: no whisper-cli and no Parakeet fails with per-OS hints', async () => {
  const r = await runChecks({ ...noWhisper(), ...KIT_OK, nodeVersion: '22.1.0' });
  assert.equal(r.transcribe.ok, false);
  assert.ok(REQUIRED.includes('transcribe'));
  assert.equal(exitCode(r), 1);
  assert.ok(installHints(r, 'darwin').some((h) => h === 'brew install whisper-cpp'));
  const win = installHints(r, 'win32').join('\n');
  assert.match(win, /whisper-bin-x64\.zip/);
  assert.match(win, /ggml-org\/whisper\.cpp/);
  assert.match(win, /HYPERFRAMES_WHISPER_PATH/);
  assert.match(win, /elmo-edit\\whisper/);
  assert.ok(installHints(r, 'darwin').some((h) => /models install parakeet/.test(h)));
});

test('transcribe is ok through HYPERFRAMES_WHISPER_PATH or an installed Parakeet model', async () => {
  const viaEnv = await runChecks({ ...noWhisper(), kitRoot: '/kit', exists: () => true, env: { HYPERFRAMES_WHISPER_PATH: 'C:/w/whisper-cli.exe' }, nodeVersion: '22.1.0' });
  assert.equal(viaEnv.transcribe.ok, true);
  assert.match(viaEnv.transcribe.detail, /HYPERFRAMES_WHISPER_PATH/);
  const envMissing = await runChecks({ ...noWhisper(), kitRoot: '/kit', exists: (p) => !p.includes('whisper-cli'), env: { HYPERFRAMES_WHISPER_PATH: 'C:/nope/whisper-cli.exe' }, nodeVersion: '22.1.0' });
  assert.equal(envMissing.transcribe.ok, false);
  const models = JSON.stringify({ ok: true, models: [{ engine: 'parakeet', model: 'parakeet-tdt-0.6b-v3', installed: true }] });
  const viaParakeet = await runChecks({ ...noWhisper({ 'models list --json': models }), ...KIT_OK, nodeVersion: '22.1.0' });
  assert.equal(viaParakeet.transcribe.ok, true);
  assert.match(viaParakeet.transcribe.detail, /parakeet/);
});

test('kit check: needs @fontsource and gsap in kit/node_modules; hint is npm ci in the kit folder', async () => {
  assert.equal(checkKit('/k', () => true).ok, true);
  const noGsap = checkKit('/k', (p) => !p.endsWith('gsap'));
  assert.equal(noGsap.ok, false);
  assert.match(noGsap.detail, /gsap/);
  assert.equal(checkKit('/k', () => false).ok, false);
  const r = await runChecks({ ...fakes(), kitRoot: '/k', exists: () => false, env: {}, nodeVersion: '22.1.0' });
  assert.equal(r.kit.ok, false);
  assert.equal(exitCode(r), 1);
  assert.ok(installHints(r, 'darwin', { kitRoot: '/k' }).some((h) => h.includes('npm ci') && h.includes('/k')));
});


// ---- Long-form advisory checks ----
const ADVISORY = ['swift', 'videotoolbox', 'accurateModel', 'separator', 'luts'];
const lf = (extra = {}) => ({ ...fakes(extra.fakes), ...KIT_OK, nodeVersion: '22.12.0', prefs: { separator: null, gear: { cameras: [], mics: [], luts: {} } }, ...extra.opts });

test('KEYS includes the new advisory keys but REQUIRED is unchanged', async () => {
  for (const k of ADVISORY) assert.ok(KEYS.includes(k), k);
  assert.deepEqual(REQUIRED, ['node', 'ffmpeg', 'ffprobe', 'hyperframes', 'browser', 'kit', 'transcribe']);
  const r = await runChecks(lf());
  for (const k of ADVISORY) assert.equal(typeof r[k].ok, 'boolean', k);
  assert.equal(exitCode(r), 0, 'advisory failures never fail doctor');
});

test('doctor reports swift and videotoolbox in plain words on a non-Mac', async () => {
  const r = await runChecks(lf({ opts: { platform: 'win32' } }));
  assert.equal(r.swift.ok, false);
  assert.match(r.swift.detail, /Face tracking needs a Mac/);
  assert.equal(r.videotoolbox.ok, false);
  assert.match(r.videotoolbox.detail, /Mac/);
  assert.equal(exitCode(r), 0);
});

test('on a Mac: swift found, videotoolbox listed, swift missing explains the fix', async () => {
  const good = await runChecks(lf({ opts: { platform: 'darwin' }, fakes: { over: { 'swiftc --version': 'Apple Swift version 6.0\n' } } }));
  assert.equal(good.swift.ok, true);
  assert.equal(good.videotoolbox.ok, true);
  const bad = await runChecks(lf({ opts: { platform: 'darwin' } }));
  assert.equal(bad.swift.ok, false);
  assert.match(bad.swift.detail, /xcode-select --install/);
});

test('accurateModel: reports the 1.5 GB download when missing, ok when the file exists', async () => {
  const missing = await runChecks(lf({ opts: { exists: () => false } }));
  assert.equal(missing.accurateModel.ok, false);
  assert.match(missing.accurateModel.detail, /1\.5 GB/);
  assert.match(missing.accurateModel.detail, /setup can download it/);
  const have = await runChecks(lf({ opts: { exists: () => true, sizeOf: () => 1.6e9 } }));
  assert.equal(have.accurateModel.ok, true);
});

test('separator status wording: none chosen, installed, not installed, unknown', async () => {
  const none = await runChecks(lf());
  assert.equal(none.separator.ok, false);
  assert.equal(none.separator.detail, 'not set up (only needed to remove your voice from ASMR sound)');
  const st = (o) => ({ prefs: { separator: 'demucs-mlx', gear: {} }, sepStatus: () => ({ known: true, installed: true, platformOk: true, licence: { shareable: true }, ...o }) });
  const ok = await runChecks(lf({ opts: st({}) }));
  assert.equal(ok.separator.ok, true);
  assert.match(ok.separator.detail, /demucs-mlx/);
  const not = await runChecks(lf({ opts: st({ installed: false }) }));
  assert.equal(not.separator.ok, false);
  assert.match(not.separator.detail, /not installed yet.*setup/);
  const unk = await runChecks(lf({ opts: { prefs: { separator: 'zzz', gear: {} }, sepStatus: () => ({ known: false }) } }));
  assert.equal(unk.separator.ok, false);
  assert.match(unk.separator.detail, /zzz/);
});

test('luts lists missing LUT files from the brand gear, by camera, with the vendor page', async () => {
  const prefs = { separator: null, gear: { luts: { sony: '/luts/sony.cube', 'ZV-E10': '/luts/zv.cube', dji: '/luts/dji.cube' } } };
  const r = await runChecks(lf({ opts: { prefs, exists: (p) => !p.startsWith('/luts/') || p === '/luts/dji.cube' } }));
  assert.equal(r.luts.ok, false);
  assert.match(r.luts.detail, /sony: \/luts\/sony\.cube.*https:\/\/pro\.sony/);
  assert.match(r.luts.detail, /ZV-E10: \/luts\/zv\.cube/);
  assert.doesNotMatch(r.luts.detail, /dji/);
  const none = await runChecks(lf());
  assert.equal(none.luts.ok, true);
  assert.match(none.luts.detail, /no colour files/i);
  const allOk = await runChecks(lf({ opts: { prefs, exists: () => true } }));
  assert.equal(allOk.luts.ok, true);
});

test('doctor tolerates no brand and no prefs without throwing', async () => {
  const r = await runChecks({ ...fakes(), ...KIT_OK, nodeVersion: '22.12.0', loadPrefs: () => { throw new Error('no brand'); } });
  assert.equal(r.separator.ok, false);
  assert.equal(r.luts.ok, true);
});

test('accurateModel fails when the file is too small (incomplete download)', async () => {
  const r = await runChecks(lf({ opts: { exists: () => true, sizeOf: () => 2e8 } }));
  assert.equal(r.accurateModel.ok, false);
  assert.match(r.accurateModel.detail, /incomplete.*run setup again/);
});

test('table: every detail starts at the same column, even for the longest key', async () => {
  const r = await runChecks(lf());
  const rows = table(r).split('\n');
  const cols = rows.map((row, i) => row.indexOf(r[KEYS[i]].detail));
  assert.equal(new Set(cols).size, 1, cols.join());
  for (const [i, k] of KEYS.entries()) assert.match(rows[i], new RegExp(`${k}  +\\S`));
});
