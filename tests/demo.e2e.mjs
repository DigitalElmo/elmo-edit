// End to end: `elmo demo` downloads (or reuses) the demo clip and runs a whole Light edit.
// ELMO_HOME and the download cache are temp folders, so the run never writes to ~/.elmo-edit. A
// downloaded clip already in ELMO_DEMO_CACHE or ~/.elmo-edit/demo is copied in (demo checks its
// sha256) to save the download; otherwise the demo downloads it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, dirname, extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tmpdir } from './helpers/fixtures.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const ELMO = join(ROOT, 'kit', 'tools', 'elmo.mjs');
const SOURCE = JSON.parse(readFileSync(join(ROOT, 'kit', 'demo', 'source.json'), 'utf8'));

function probe(file) {
  const r = spawnSync('ffprobe', ['-v', 'error', '-print_format', 'json', '-show_streams', '-show_format', file], { encoding: 'utf8' });
  const j = JSON.parse(r.stdout);
  return { v: j.streams.find((s) => s.codec_type === 'video'), a: j.streams.find((s) => s.codec_type === 'audio'), duration: Number(j.format.duration) };
}

test('demo runs a Light edit end to end and writes a FINAL at the clip size', { timeout: 20 * 60_000 }, () => {
  const home = tmpdir();
  const cache = join(home, 'download cache');
  mkdirSync(cache, { recursive: true });
  const name = `demo-source${extname(new URL(SOURCE.fileUrl).pathname)}`;
  const cached = [process.env.ELMO_DEMO_CACHE, join(homedir(), '.elmo-edit', 'demo')].filter(Boolean)
    .map((d) => join(d, name)).find((p) => existsSync(p));
  if (cached) copyFileSync(cached, join(cache, name));
  const r = spawnSync(process.execPath, [ELMO, 'demo'], {
    encoding: 'utf8', env: { ...process.env, ELMO_HOME: home, ELMO_DEMO_CACHE: cache }, maxBuffer: 64 * 1024 * 1024,
  });
  const log = `${r.stdout}\n${r.stderr}`;
  assert.equal(r.status, 0, log.slice(-4000));
  const final = r.stdout.match(/^FINAL: (.+)$/m)?.[1];
  assert.ok(final && existsSync(final), `no FINAL path in:\n${r.stdout.slice(-2000)}`);
  assert.ok(final.startsWith(join(home, 'demo', 'work')), final);
  const f = probe(final);
  assert.equal(f.v.width, SOURCE.width);
  assert.equal(f.v.height, SOURCE.height);
  assert.equal(f.v.codec_name, 'h264');
  assert.equal(f.a.sample_rate, '48000');
  assert.ok(f.duration > 10 && f.duration <= SOURCE.use.end - SOURCE.use.start + 0.1, `duration ${f.duration}`);
  const report = JSON.parse(readFileSync(join(home, 'demo', 'work', 'graphics', 'proof', 'report.json'), 'utf8'));
  assert.equal(report.ok, true);
});
