import test from 'node:test';
import assert from 'node:assert/strict';
import { clipRuns, micScore, sameChannels, correlation, CLEAN_CHAIN, chooseMic, repairClipped, isSafetyTrack } from '../kit/tools/lib/clipping.mjs';

test('clipRuns finds runs and fraction', () => {
  const rate = 100;
  const s = new Float32Array(rate * 4).map((_, i) => 0.3 * Math.sin(i));
  for (let i = 10; i < 15; i++) s[i] = 1; // second 0
  for (let i = 295; i < 305; i++) s[i] = -1; // spans seconds 2 and 3
  s[50] = 1; // a lone peak is not a run
  const r = clipRuns(s, { rate });
  assert.deepEqual(r.runs, [{ start: 10, length: 5 }, { start: 295, length: 10 }]);
  assert.equal(r.clippedSeconds, 3);
  assert.equal(r.fraction, 0.75);
  assert.equal(clipRuns(new Float32Array(200), { rate }).fraction, 0);
});

test('micScore ranks the clipping Sony below the clean iPhone (playbook numbers: 20 % clipped vs -29 dB clean)', () => {
  const sony = micScore({ fraction: 0.2, floorDb: -50, rmsDb: -20 });
  const iphone = micScore({ fraction: 0, floorDb: -55, rmsDb: -29 });
  assert.ok(iphone < sony, `${iphone} should be lower than ${sony}`);
  assert.equal(micScore({ fraction: 0.1, floorDb: -70, rmsDb: -10 }), 10);
});

test('sameChannels true for merged mode, false for different mics', () => {
  const a = Float32Array.from({ length: 1000 }, (_, i) => Math.sin(i / 7));
  assert.equal(sameChannels(a, a.map((x) => x)), true);
  assert.equal(sameChannels(a, a.map((x) => x / 2)), true);
  const b = Float32Array.from({ length: 1000 }, (_, i) => Math.sin(i / 3));
  assert.equal(sameChannels(a, b), false);
  assert.ok(correlation(a, b) < 0.5);
});

test('the clean chain is the playbook chain, verbatim', () => {
  assert.equal(CLEAN_CHAIN, 'aformat=sample_fmts=dbl,pan=stereo|c0=0.5*c0+0.5*c1|c1=0.5*c0+0.5*c1,adeclip=threshold=8:hsize=1000,volume=-6dB,highpass=f=70,afftdn=nr=8:nf=-55:tn=1');
});

test('chooseMic: auto names the cleanest in plain words; a named camera reports its numbers; unknown names explain', () => {
  const mics = {
    sony: { fraction: 0.2, floorDb: -50, rmsDb: -20, score: micScore({ fraction: 0.2, floorDb: -50, rmsDb: -20 }) },
    iphone: { fraction: 0, floorDb: -55, rmsDb: -29, score: micScore({ fraction: 0, floorDb: -55, rmsDb: -29 }) },
  };
  const auto = chooseMic(mics, 'auto');
  assert.equal(auto.cam, 'iphone');
  assert.equal(auto.why, "The iphone's mic sounds cleanest (no clipping, quiet background). I'll use it.");
  const named = chooseMic(mics, 'sony');
  assert.equal(named.cam, 'sony');
  assert.match(named.why, /as you asked.*20%/);
  assert.throws(() => chooseMic(mics, 'gopro'), /no camera called "gopro"/);
  assert.throws(() => chooseMic({}, 'auto'), /any sound/);
});

test('repairClipped swaps clipped channel-1 samples for channel 2 x gain; isSafetyTrack needs ~6 dB and correlation', () => {
  const b = Float32Array.from([1, 0.5, 0.3, 0.15, -1, -0.45]);
  repairClipped(b, 2);
  assert.deepEqual([...b].map((x) => Math.round(x * 100) / 100), [1, 1, 0.3, 0.3, -0.9, -0.9]);
  assert.equal(isSafetyTrack({ correlation: 0.999, gain: 2.0 }), true);
  assert.equal(isSafetyTrack({ correlation: 0.999, gain: 1.0 }), false);
  assert.equal(isSafetyTrack({ correlation: 0.8, gain: 2.0 }), false);
});
