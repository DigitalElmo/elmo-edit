// Real-world regression: re-make an approved legacy reel ("Fair Work GTA 6") from its raw footage with
// this kit and compare it frame by frame to the approved final. Owner's machine only: it needs the
// legacy project folder, which holds the creator's footage and is never committed.
//
//   ELMO_FAIRWORK_DIR=<legacy fairwork-gta-reel folder> node --test tests/regression/fairwork.local.mjs
//
// Optional: ELMO_FAIRWORK_OUT   work folder (default: a new temp folder, kept so the FINAL can be inspected)
//           ELMO_FAIRWORK_NOTES folder for the contact sheet and results.json (default: the work folder)
//           ELMO_FAIRWORK_LAYOUT narrow (default) | full
//
// The legacy folder is only read. The raw clip is reached through a symlink made inside the work folder,
// so `new` puts the reel folder there (never next to the camera original). Steps: new -> copy the legacy
// cut list, cut audio, cut-time words and slides -> port timeline + sfx plan -> sfx extras -> render
// alpha -> proof (recorded, not asserted) -> encode -> 12 evenly spaced frames, ffmpeg ssim + psnr ->
// side-by-side contact sheet (approved | new).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const ELMO = join(ROOT, 'kit', 'tools', 'elmo.mjs');
const LEGACY = process.env.ELMO_FAIRWORK_DIR;
const LAYOUT = process.env.ELMO_FAIRWORK_LAYOUT === 'full' ? 'full' : 'narrow';
const TITLE = 'FAIR WORK GTA 6';
const FRAMES = 12;
// Why the thresholds are split: the kit changes some graphics ON PURPOSE versus the approved legacy reel, so a
// whole-frame match cannot reach 0.95. The igpost card is centred together with its shadow (13 px left of the
// legacy card), the igpost border/avatar use brand ink instead of the legacy purple-black, and gtatitle/wanted
// are centred on the canvas (7 px right of the legacy). These are intentional symmetry/colour fixes. So:
//   (a) duration within one frame,
//   (b) footage-only region (below the split panel, y >= 900 on the 1080 grid) mean SSIM >= 0.95: catches any
//       regression in the cut, split inset, blur, colour conversion, freeze and grey ending,
//   (c) whole-frame mean SSIM >= 0.90 (graphics still broadly the same; per-frame table printed),
//   (d) proof passes.
const FOOTAGE_SSIM = 0.95;
const WHOLE_SSIM = 0.90;

function sh(cmd, args, opts = {}) {
  const r = spawnSync(cmd, args, { encoding: 'utf8', maxBuffer: 1e8, ...opts });
  if (r.error) throw r.error;
  return r;
}
function must(cmd, args, opts = {}) {
  const r = sh(cmd, args, opts);
  if (r.status !== 0) throw new Error(`${cmd} ${args.join(' ')} failed (${r.status})\n${r.stderr}\n${r.stdout}`);
  return r;
}
const elmo = (cwd, args) => sh(process.execPath, [join(cwd, 'tools', 'elmo.mjs'), ...args], { cwd });
const duration = (f) => Number(must('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'default=nk=1:nw=1', f]).stdout.trim());

// Legacy timeline -> kit timeline: same items and timings. igpost gets the sunset panel it had; legacy
// sticker colour "yellow" is the brand highlight; the freeze ending greys from the last item (MISSION FAILED).
export function portTimeline(old, { title, cutSeconds, layout }) {
  const items = old.items.map((it) => {
    const p = structuredClone(it.props ?? {});
    if (it.component === 'igpost') {
      p.slides = p.slides.map((s) => `../slides/${s.split('/').pop()}`);
      p.panel = 'sunset';
    }
    if (it.component === 'sticker' && p.color === 'yellow') p.color = 'highlight';
    return { component: it.component, start: it.start, end: it.end, props: p };
  });
  const freeze = 2;
  const dur = Math.round((cutSeconds + freeze) * 1000) / 1000;
  for (const it of items) if (it.end > dur) it.end = dur; // legacy rounded the length up to 2 decimals
  return {
    title, width: old.width, height: old.height, fps: old.fps, duration: dur,
    words: '../cut/words.json', captions: old.captions, zones: old.zones,
    split: { layout, panelH: old.split.panelH },
    ending: { freeze, grey: true, at: items.at(-1).start },
    items,
  };
}

function frameAt(file, t, out) {
  must('ffmpeg', ['-y', '-v', 'error', '-ss', t.toFixed(3), '-i', file, '-frames:v', '1', out]);
}
function compare(a, b, crop = null) {
  const c = crop ? `crop=${crop},` : '';
  const r = must('ffmpeg', ['-hide_banner', '-i', a, '-i', b, '-lavfi', `[0:v]${c}split[a1][a2];[1:v]${c}split[b1][b2];[a1][b1]ssim;[a2][b2]psnr`, '-f', 'null', '-']);
  const ssim = Number(r.stderr.match(/SSIM .*All:([\d.]+)/)[1]);
  const m = r.stderr.match(/PSNR .*average:([\d.]+|inf)/);
  return { ssim, psnr: m[1] === 'inf' ? Infinity : Number(m[1]) };
}

test('Fair Work GTA regression: the kit re-makes the approved reel (duration, footage SSIM, whole-frame SSIM, proof)', { skip: !LEGACY && 'ELMO_FAIRWORK_DIR not set', timeout: 3_600_000 }, async () => {
  const legacy = resolve(LEGACY);
  const edit = join(legacy, 'edit');
  const approvedName = readdirSync(legacy).find((f) => f === `${TITLE} - FINAL (${LAYOUT === 'full' ? 'full width' : 'narrow split'}).mp4`)
    ?? readdirSync(legacy).find((f) => f === `${TITLE} - FINAL.mp4`);
  assert.ok(approvedName, `no approved FINAL in ${legacy}`);
  const approved = join(legacy, approvedName);
  const work = resolve(process.env.ELMO_FAIRWORK_OUT ?? mkdtempSync(join(tmpdir(), 'elmo-fairwork-')));
  const notes = resolve(process.env.ELMO_FAIRWORK_NOTES ?? work);
  mkdirSync(join(work, 'src'), { recursive: true });
  mkdirSync(notes, { recursive: true });

  // 1. New reel next to a symlink of the camera original (inside the work folder).
  const raw = join(work, 'src', 'raw.MP4');
  if (!existsSync(raw)) symlinkSync(realpathSync(join(edit, 'src', 'raw.MP4')), raw);
  const reel = join(work, 'src', 'fair-work-gta-6-edit');
  if (!existsSync(reel)) must(process.execPath, [ELMO, 'new', raw, '--title', TITLE]);
  for (const d of ['cut', 'slides']) mkdirSync(join(reel, d), { recursive: true });
  copyFileSync(join(edit, 'cut', 'cutlist.json'), join(reel, 'cut', 'cutlist.json'));
  copyFileSync(join(edit, 'cut', 'cut_audio.wav'), join(reel, 'cut', 'cut_audio.wav'));
  copyFileSync(join(edit, 'graphics', 'words.json'), join(reel, 'cut', 'words.json')); // the corrected cut-time words the legacy captions used
  for (const f of readdirSync(join(legacy, 'slides'))) copyFileSync(join(legacy, 'slides', f), join(reel, 'slides', f));

  // 2. Port the timeline and the sfx plan; build the library-derived effects into the reel.
  const old = JSON.parse(readFileSync(join(edit, 'graphics', LAYOUT === 'full' ? 'timeline-fullwidth.json' : 'timeline.json'), 'utf8'));
  const cutlist = JSON.parse(readFileSync(join(reel, 'cut', 'cutlist.json'), 'utf8'));
  const cutSeconds = cutlist.segments.reduce((t, [a, b]) => t + b - a, 0);
  writeFileSync(join(reel, 'graphics', 'timeline.json'), `${JSON.stringify(portTimeline(old, { title: TITLE, cutSeconds, layout: LAYOUT }), null, 1)}\n`);
  copyFileSync(join(edit, 'sfx_plan.json'), join(reel, 'sfx_plan.json'));
  const ex = elmo(reel, ['sfx', 'extras']);
  assert.equal(ex.status, 0, ex.stderr);

  // 3. Render, proof (recorded only), encode.
  const rd = elmo(reel, ['render', 'alpha', '--project', 'graphics']);
  assert.equal(rd.status, 0, rd.stderr + rd.stdout);
  const pf = elmo(reel, ['proof', '--project', 'graphics', '--source', raw, '--cutlist', join('cut', 'cutlist.json')]);
  const proofReport = JSON.parse(readFileSync(join(reel, 'graphics', 'proof', 'report.json'), 'utf8'));
  const final = join(work, `${TITLE} - FINAL (${LAYOUT}, kit).mp4`);
  const en = elmo(reel, ['encode', '--source', raw, '--cutlist', join('cut', 'cutlist.json'), '--audio', join('cut', 'cut_audio.wav'),
    '--alpha', join('graphics', 'renders', 'graphics-alpha.mov'), '--timeline', join('graphics', 'timeline.json'), '--sfx', 'sfx_plan.json', '--out', final]);
  assert.equal(en.status, 0, en.stderr + en.stdout);

  // 4. Compare: durations, 12 evenly spaced frames (SSIM + PSNR), contact sheet approved | new.
  const dA = duration(approved);
  const dN = duration(final);
  const fdir = join(work, 'frames');
  mkdirSync(fdir, { recursive: true });
  const rows = [];
  const W = old.width;
  const H = old.height;
  const footY = Math.max(2 * Math.round((900 * W) / 1080 / 2), 2 * Math.round(Number(old.split?.panelH ?? 840 * (W / 1080)) / 2));
  const footCrop = `${W}:${H - footY}:0:${footY}`;
  for (let i = 0; i < FRAMES; i++) {
    const t = ((i + 0.5) * Math.min(dA, dN)) / FRAMES;
    const a = join(fdir, `a${String(i).padStart(2, '0')}.png`);
    const b = join(fdir, `b${String(i).padStart(2, '0')}.png`);
    frameAt(approved, t, a);
    frameAt(final, t, b);
    rows.push({ i, t: Number(t.toFixed(3)), ...compare(a, b), footageSsim: compare(a, b, footCrop).ssim });
  }
  const meanSsim = rows.reduce((s, r) => s + r.ssim, 0) / rows.length;
  const meanFootage = rows.reduce((s, r) => s + r.footageSsim, 0) / rows.length;
  const finite = rows.filter((r) => Number.isFinite(r.psnr));
  const meanPsnr = finite.reduce((s, r) => s + r.psnr, 0) / Math.max(1, finite.length);

  // Pairs at 270x480 each (approved left, new right, 8 px gap), 4 pairs per row, 3 rows.
  const args = ['-y', '-v', 'error'];
  for (let i = 0; i < FRAMES; i++) args.push('-i', join(fdir, `a${String(i).padStart(2, '0')}.png`), '-i', join(fdir, `b${String(i).padStart(2, '0')}.png`));
  const g = [];
  for (let i = 0; i < FRAMES; i++) {
    g.push(`[${2 * i}:v]scale=270:480[a${i}]`, `[${2 * i + 1}:v]scale=270:480,pad=278:480:8:0:white[b${i}]`);
    g.push(`[a${i}][b${i}]hstack,pad=568:500:10:10:black[p${i}]`);
  }
  const layout = Array.from({ length: FRAMES }, (_, i) => `${(i % 4) * 568}_${Math.floor(i / 4) * 500}`).join('|');
  g.push(`${Array.from({ length: FRAMES }, (_, i) => `[p${i}]`).join('')}xstack=inputs=${FRAMES}:layout=${layout}[out]`);
  const contact = join(notes, 'regression-fairwork-contact.jpg');
  must('ffmpeg', [...args, '-filter_complex', g.join(';'), '-map', '[out]', '-frames:v', '1', '-q:v', '3', contact]);

  const results = {
    layout: LAYOUT, approved: approvedName, final, durations: { approved: dA, kit: dN, diff: Number((dN - dA).toFixed(4)) },
    proof: { exit: pf.status, ok: proofReport.ok, failures: proofReport.checks.filter((c) => !c.ok) },
    frames: rows, meanSsim: Number(meanSsim.toFixed(5)), meanFootageSsim: Number(meanFootage.toFixed(5)), footageFromY: footY, minSsim: Math.min(...rows.map((r) => r.ssim)), meanPsnr: Number(meanPsnr.toFixed(2)),
    targets: { footage: FOOTAGE_SSIM, whole: WHOLE_SSIM }, contact, encodeLog: en.stdout + en.stderr,
  };
  writeFileSync(join(notes, 'regression-fairwork-results.json'), `${JSON.stringify(results, null, 2)}\n`);
  console.log(['| # | t (s) | SSIM | footage SSIM | PSNR (dB) |', '|---|---|---|---|---|',
    ...rows.map((r) => `| ${r.i + 1} | ${r.t.toFixed(3)} | ${r.ssim.toFixed(4)} | ${r.footageSsim.toFixed(4)} | ${r.psnr.toFixed(2)} |`),
    `mean SSIM ${meanSsim.toFixed(4)} (>= ${WHOLE_SSIM}), footage (y >= ${footY}) ${meanFootage.toFixed(4)} (>= ${FOOTAGE_SSIM}), PSNR ${meanPsnr.toFixed(2)} dB`,
    `durations: approved ${dA}, kit ${dN}; proof ${proofReport.ok ? 'passed' : 'FAILED'}`].join('\n'));

  assert.ok(Math.abs(dN - dA) <= 1 / old.fps + 0.001, `duration ${dN} vs approved ${dA}`);
  assert.ok(meanFootage >= FOOTAGE_SSIM, `footage-region mean SSIM ${meanFootage.toFixed(4)} below ${FOOTAGE_SSIM}`);
  assert.ok(meanSsim >= WHOLE_SSIM, `whole-frame mean SSIM ${meanSsim.toFixed(4)} below ${WHOLE_SSIM}`);
  assert.ok(proofReport.ok && pf.status === 0, `proof failed: ${JSON.stringify(results.proof.failures)}`);
});
