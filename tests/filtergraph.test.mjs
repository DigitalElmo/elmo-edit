import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildFinalGraph, fpsExpr, fpsValue, hdrChain, chooseHdrTier, splitSpans, ZSCALE_TONEMAP, VT_TONEMAP,
  encodeArgs, offGrid, safeTitle,
} from '../kit/tools/lib/filtergraph.mjs';

// ffmpeg 9 takes colour tags from the frames, so the graph itself must tag bt709 tv.
const TAGS = 'setparams=color_primaries=bt709:color_trc=bt709:colorspace=bt709:range=tv';

const base = {
  source: 'in dir/RAW.MP4',
  audio: 'cut/cut_audio.wav',
  alpha: 'graphics/renders/graphics-alpha.mov',
  width: 1080,
  height: 1920,
  fps: 30,
  range: 'pc',
  segments: [[0, 1.5], [2.2, 4]],
  duration: 3.3,
};
const g = (o = {}) => buildFinalGraph({ ...base, ...o });
const joined = (o) => g(o).graph.join(';\n');
const find = (r, re) => r.graph.find((l) => re.test(l));
// half a frame at 30 fps
const H30 = 1 / 60;
const n6 = (x) => String(Number(x.toFixed(6)));

test('plain cut: split of the original, trims with a half-frame margin, concat at the source fps, full->tv range', () => {
  const r = g();
  assert.deepEqual(r.inputs, [['-i', base.source], ['-i', base.audio], ['-i', base.alpha]]);
  assert.equal(r.graph[0], '[0:v]split=2[r0][r1]');
  assert.equal(r.graph[1], `[r0]trim=start=0:end=${n6(1.5 - H30)},setpts=PTS-STARTPTS[v0]`);
  assert.equal(r.graph[2], `[r1]trim=start=${n6(2.2 - H30)}:end=${n6(4 - H30)},setpts=PTS-STARTPTS[v1]`);
  assert.equal(r.graph[3], '[v0][v1]concat=n=2:v=1:a=0,fps=30,scale=in_range=full:out_range=tv,format=yuv420p[base]');
  assert.equal(find(r, /\[2:v\]/), '[2:v]format=yuva444p[fg]');
  assert.equal(r.graph.at(-2), `[base][fg]overlay=0:0:format=auto:eof_action=pass,format=yuv420p,${TAGS}[v]`);
  assert.equal(r.graph.at(-1), '[1:a]alimiter=limit=0.89:level=false:latency=1[a]');
  assert.ok(Math.abs(r.total - 3.3) < 1e-9);
});

test('a single segment skips the split', () => {
  const r = g({ segments: [[0.5, 3]] });
  assert.equal(r.graph[0], `[0:v]trim=start=${n6(0.5 - H30)}:end=${n6(3 - H30)},setpts=PTS-STARTPTS[v0]`);
  assert.match(r.graph[1], /^\[v0\]concat=n=1:v=1:a=0,/);
});

test('tv-range source keeps tv range (no level stretch)', () => {
  assert.match(joined({ range: 'tv' }), /scale=in_range=tv:out_range=tv/);
});

test('bt601 sources are converted to bt709 with colorspace; bt709 and untagged are not', () => {
  assert.match(joined({ matrix: 'smpte170m', range: 'tv' }), /fps=30,colorspace=all=bt709:iall=bt601-6-525:irange=tv:range=tv:format=yuv420p\[base\]/);
  assert.match(joined({ matrix: 'bt470bg' }), /colorspace=all=bt709:iall=bt601-6-625:irange=pc:range=tv:format=yuv420p/);
  assert.ok(!joined({ matrix: 'bt709' }).includes('colorspace=all'));
  assert.ok(!joined({ matrix: 'unknown' }).includes('colorspace=all'));
});

test('fps follows the source and NTSC rates become exact rationals', () => {
  assert.equal(fpsExpr(30), '30');
  assert.equal(fpsExpr(25), '25');
  assert.equal(fpsExpr(29.97), '30000/1001');
  assert.equal(fpsExpr(23.976), '24000/1001');
  assert.equal(fpsExpr(59.94), '60000/1001');
  assert.equal(fpsValue(29.97), 30000 / 1001);
  assert.equal(fpsValue(30), 30);
  assert.match(joined({ fps: 29.97 }), /concat=n=2:v=1:a=0,fps=30000\/1001,/);
  // half-frame margin uses the exact source rate
  assert.match(joined({ fps: 29.97 }), new RegExp(`end=${n6(1.5 - 0.5 / (30000 / 1001)).replace('.', '\\.')},`));
});

test('offGrid lists cut boundaries more than 1 ms off the source frame grid (file end allowed)', () => {
  const F = 30000 / 1001;
  assert.deepEqual(offGrid([[0, 30 / F], [60 / F, 90 / F]], 29.97, 10), []);
  assert.deepEqual(offGrid([[0, 1.0]], 29.97, 10), [1.0]); // 1.0 s is between frames at 29.97
  assert.deepEqual(offGrid([[0, 9.98765]], 30, 9.98765), []); // end of file
});

test('no graphics: no alpha input and the base goes straight to yuv420p', () => {
  const r = g({ alpha: null });
  assert.deepEqual(r.inputs, [['-i', base.source], ['-i', base.audio]]);
  assert.equal(find(r, /\[fg\]/), undefined);
  assert.equal(r.graph.at(-2), `[base]format=yuv420p,${TAGS}[v]`);
});

test('graphics rendered at another size are scaled to the source size', () => {
  const r = g({ width: 2160, height: 3840, alphaSize: { width: 1080, height: 1920 } });
  assert.equal(find(r, /\[2:v\]/), '[2:v]scale=2160:3840:flags=lanczos,format=yuva444p[fg]');
  assert.equal(find(g({ alphaSize: { width: 1080, height: 1920 } }), /\[2:v\]/), '[2:v]format=yuva444p[fg]');
});

test('hflip is inserted on the footage before the graphics overlay', () => {
  const s = joined({ hflip: true });
  assert.match(s, /fps=30,hflip,scale=in_range=full/);
  assert.ok(s.indexOf('hflip') < s.indexOf('[fg]overlay'));
  assert.ok(!joined().includes('hflip'));
});

test('ending: freeze clones the last frame and greys from the timeline duration minus the freeze', () => {
  const r = g({ duration: 5.3, ending: { freeze: 2, grey: true } });
  const l = find(r, /tpad/);
  assert.match(l, /tpad=stop_mode=clone:stop_duration=2,hue=s='if\(lt\(t,3\.3\),1,max\(0,1-\(t-3\.3\)\/0\.35\)\)'/);
  assert.ok(Math.abs(r.total - 5.3) < 1e-9);
  assert.match(r.graph.at(-1), /alimiter=limit=0\.89:level=false:latency=1,apad=whole_dur=5\.3\[a\]$/);
});

test('ending: "at" is not hard-coded, it moves with the timeline duration', () => {
  assert.match(joined({ duration: 10, ending: { freeze: 1.5, grey: true } }), /lt\(t,8\.5\)/);
  assert.match(joined({ duration: 10, ending: { freeze: 1.5, grey: true, at: 7.25 } }), /lt\(t,7\.25\)/);
});

test('ending: freeze without grey has no hue drain; no ending has neither', () => {
  const s = joined({ ending: { freeze: 1, grey: false } });
  assert.match(s, /tpad=stop_mode=clone:stop_duration=1/);
  assert.ok(!s.includes('hue='));
  assert.ok(!joined().includes('tpad'));
  assert.ok(!joined().includes('apad'));
});

test('narrow split (default panel 840): spans are unrounded with a half-frame margin; inset 864x1080 at 108,840', () => {
  const r = g({ split: { layout: 'narrow', spans: [[0.51, 1.22], [2, 3]] } });
  const s = r.graph.join('\n');
  assert.match(s, /\[base\]split=3\[bm\]\[bs1\]\[bs2\]/);
  assert.match(s, /\[bs1\]scale=540:960,boxblur=20:2,scale=1080:1920,eq=brightness=-0\.10\[blur\]/);
  assert.match(s, /\[bs2\]crop=1080:1350:0:330,scale=864:1080:flags=lanczos\[sm\]/);
  assert.match(s, /\[blur\]\[sm\]overlay=108:840\[splitv\]/);
  const en = `between(t,${n6(0.51 - H30)},${n6(1.22 - H30)})+between(t,${n6(2 - H30)},${n6(3 - H30)})`;
  assert.ok(s.includes(`[bm][splitv]overlay=0:0:enable='${en}'[base2]`), s);
  assert.match(s, /\[base2\]\[fg\]overlay/);
});

test('narrow split follows panelH (one source of truth with the igpost panel)', () => {
  const s = joined({ split: { layout: 'narrow', panelH: 760, spans: [[1, 2]] } });
  // inset fills 760..1920: 1160 high, 928 wide (0.8), centred at x 76
  assert.match(s, /crop=1080:1350:0:330,scale=928:1160:flags=lanczos\[sm\]/);
  assert.match(s, /overlay=76:760\[splitv\]/);
});

test('full split: footage fills under the panel; panelH 760 gives the legacy crop 1080x1160 at y440', () => {
  const s = joined({ split: { layout: 'full', panelH: 760, spans: [[1, 2]] } });
  assert.match(s, /\[base\]split=2\[bm\]\[bs1\]/);
  assert.match(s, /\[bs1\]crop=1080:1160:0:440,pad=1080:1920:0:760\[splitv\]/);
  assert.ok(s.includes(`enable='between(t,${n6(1 - H30)},${n6(2 - H30)})'`));
  // default panel 840: footage starts at 840, no overlap with the panel
  assert.match(joined({ split: { layout: 'full', spans: [[1, 2]] } }), /crop=1080:1080:0:440,pad=1080:1920:0:840/);
});

test('panelH outside the frame is rejected', () => {
  assert.throws(() => g({ split: { layout: 'full', panelH: 1920, spans: [[1, 2]] } }), /panelH/);
  assert.throws(() => g({ split: { layout: 'narrow', panelH: -5, spans: [[1, 2]] } }), /panelH/);
});

test('split values scale by W/1080 (4K and 720 sources)', () => {
  const n = joined({ width: 2160, height: 3840, split: { layout: 'narrow', spans: [[1, 2]] } });
  assert.match(n, /scale=1080:1920,boxblur=40:2,scale=2160:3840/);
  assert.match(n, /crop=2160:2700:0:660,scale=1728:2160:flags=lanczos/);
  assert.match(n, /overlay=216:1680\[splitv\]/);
  const f = joined({ width: 2160, height: 3840, split: { layout: 'full', panelH: 1520, spans: [[1, 2]] } });
  assert.match(f, /crop=2160:2320:0:880,pad=2160:3840:0:1520/);
  const s = joined({ width: 720, height: 1280, split: { layout: 'narrow', spans: [[1, 2]] } });
  assert.match(s, /crop=720:900:0:220,scale=576:720/);
  assert.match(s, /overlay=72:560\[splitv\]/);
});

test('split with no spans does nothing', () => {
  assert.ok(!joined({ split: { layout: 'narrow', spans: [] } }).includes('splitv'));
});

test('splitSpans: items with props.split, times kept as written', () => {
  const items = [
    { start: 0.51, end: 1.22, props: { split: true } },
    { start: 2, end: 3, props: {} },
    { start: 4.004, end: 5, props: { split: true } },
  ];
  assert.deepEqual(splitSpans(items), [[0.51, 1.22], [4.004, 5]]);
});

test('band split: canvas colour, video band at y120, png band, full-fit band, face crop, half-frame enables', () => {
  const r = g({
    split: {
      layout: 'band',
      color: '#0E1A3A',
      faceCropY: 500,
      bands: [
        { start: 0.5, end: 1.5, src: 'b roll/a.mp4', from: 3 },
        { start: 1.5, end: 2.5, src: 'cards/r.png' },
        { start: 2.5, end: 3.2, src: 'b roll/b.mp4', from: 0, fit: 'full' },
      ],
    },
  });
  assert.deepEqual(r.inputs.slice(3), [
    ['-ss', '3', '-t', '1.100', '-i', 'b roll/a.mp4'],
    ['-loop', '1', '-t', '1.100', '-i', 'cards/r.png'],
    ['-ss', '0', '-t', '0.800', '-i', 'b roll/b.mp4'],
  ]);
  const s = r.graph.join('\n');
  const en = (a, b) => `between(t,${n6(a - H30)},${n6(b - H30)})`;
  assert.match(s, /\[base\]split=2\[full\]\[f2\]/);
  assert.match(s, /\[f2\]crop=1080:960:0:500\[face\]/);
  assert.match(s, /color=c=0x0E1A3A:s=1080x960:r=30:d=3\.3,format=yuv420p\[t0\]/);
  assert.match(s, /\[3:v\]fps=30,scale=1080:608:force_original_aspect_ratio=increase:flags=lanczos,crop=1080:608,setsar=1,format=yuv420p,setpts=PTS-STARTPTS\+0\.5\/TB\[b0\]/);
  assert.ok(s.includes(`[t0][b0]overlay=0:120:enable='${en(0.5, 1.5)}':eof_action=pass[t1]`));
  assert.match(s, /\[4:v\]fps=30,scale=1080:-2:flags=lanczos,format=yuv420p,setpts=PTS-STARTPTS\+1\.5\/TB\[b1\]/);
  assert.match(s, /\[t1\]\[b1\]overlay=0:0:/);
  assert.match(s, /\[5:v\]fps=30,scale=1080:960:force_original_aspect_ratio=increase:flags=lanczos,crop=1080:960,setsar=1,format=yuv420p,tpad=stop_mode=clone:stop_duration=10,setpts=PTS-STARTPTS\+2\.5\/TB\[b2\]/);
  assert.match(s, /\[t3\]\[face\]vstack\[split\]/);
  assert.ok(s.includes(`[full][split]overlay=0:0:enable='${en(0.5, 1.5)}+${en(1.5, 2.5)}+${en(2.5, 3.2)}'[base2]`));
  assert.match(s, /\[2:v\]format=yuva444p\[fg\]/);
  assert.match(s, /\[base2\]\[fg\]overlay/);
});

test('band split scales legacy numbers and clamps the face crop', () => {
  const s = joined({
    width: 2160, height: 3840,
    split: { layout: 'band', faceCropY: 5000, bands: [{ start: 0, end: 1, src: 'a.mp4', from: 0 }] },
  });
  assert.match(s, /crop=2160:1920:0:1920\[face\]/);
  assert.match(s, /scale=2160:1216:force_original_aspect_ratio=increase/);
  assert.match(s, /overlay=0:240:/);
  assert.match(s, /color=c=black:s=2160x1920/);
});

test('blur boxes go on the footage before split and graphics, even-aligned, radius clamped, half-frame enables', () => {
  const r = g({
    blur: [{ start: 1, end: 2, x: 101, y: 201, w: 301, h: 99 }, { start: 2.5, end: 3, x: 10, y: 10, w: 24, h: 24 }],
    split: { layout: 'full', spans: [[0, 1]] },
  });
  const s = r.graph.join('\n');
  assert.match(s, /\[base\]split\[bm0\]\[bs0\]/);
  assert.match(s, /\[bs0\]crop=302:100:100:200,boxblur=luma_radius=28:luma_power=3:chroma_radius=14:chroma_power=3\[bb0\]/);
  assert.ok(s.includes(`[bm0][bb0]overlay=100:200:enable='between(t,${n6(1 - H30)},${n6(2 - H30)})'[bo0]`));
  assert.match(s, /\[bs1\]crop=24:24:10:10,boxblur=luma_radius=12:luma_power=3:chroma_radius=6:chroma_power=3\[bb1\]/);
  assert.ok(s.indexOf('[bo1]') < s.indexOf('[bo1]split=2[bm][bs1]'));
  assert.ok(s.indexOf('boxblur=luma') < s.indexOf('[fg]overlay'));
});

test('blur boxes are clamped inside the frame', () => {
  assert.match(joined({ blur: [{ start: 0, end: 1, x: 1000, y: 1880, w: 200, h: 100 }] }), /crop=80:40:1000:1880/);
});

test('sfx: each is resampled, set in dB (default -12), delayed in ms, mixed without normalise, then limited', () => {
  const r = g({ sfx: [{ t: 0.5, file: 'sfx/pop.wav', db: -6 }, { t: 1.234, file: 'sfx/whoosh.wav' }] });
  assert.deepEqual(r.inputs.slice(3), [['-i', 'sfx/pop.wav'], ['-i', 'sfx/whoosh.wav']]);
  assert.equal(find(r, /\[3:a\]/), '[3:a]aresample=48000,volume=-6dB,adelay=500:all=1[s0]');
  assert.equal(find(r, /\[4:a\]/), '[4:a]aresample=48000,volume=-12dB,adelay=1234:all=1[s1]');
  assert.equal(r.graph.at(-1), '[1:a][s0][s1]amix=inputs=3:normalize=0:duration=first,alimiter=limit=0.89:level=false:latency=1[a]');
});

test('chooseHdrTier: zscale > VideoToolbox > colorspace; PQ refused on colorspace unless allowed', () => {
  const caps = { zscale: true, scaleVt: true, videotoolbox: true };
  assert.equal(chooseHdrTier('none', caps).tier, 'none');
  assert.equal(chooseHdrTier('hlg', caps).tier, 'zscale');
  assert.equal(chooseHdrTier('hlg', { ...caps, zscale: false }).tier, 'videotoolbox');
  assert.equal(chooseHdrTier('hlg', { zscale: false, scaleVt: true, videotoolbox: false }).tier, 'colorspace');
  assert.equal(chooseHdrTier('hlg', { zscale: false, scaleVt: false, videotoolbox: true }).tier, 'colorspace');
  assert.equal(chooseHdrTier('hlg', {}).tier, 'colorspace');
  assert.throws(() => chooseHdrTier('pq', {}), /--allow-approx-hdr/);
  assert.equal(chooseHdrTier('pq', {}, { allowApprox: true }).tier, 'colorspace');
  assert.equal(chooseHdrTier('pq', { ...caps, zscale: false }).tier, 'videotoolbox');
});

test('HDR none adds no tone mapping', () => {
  assert.equal(hdrChain('none', { tier: 'zscale' }), null);
  assert.ok(!joined({ hdr: 'none', hdrTier: 'zscale' }).includes('zscale'));
});

test('HDR zscale tier: explicit input transfer/primaries/matrix per source, at the head of the graph, no range scale', () => {
  assert.equal(ZSCALE_TONEMAP('hlg', 'tv'), 'zscale=tin=arib-std-b67:pin=bt2020:min=bt2020nc:rin=limited:t=linear:npl=100,format=gbrpf32le,zscale=p=bt709,tonemap=hable,zscale=t=bt709:m=bt709:r=tv,format=yuv420p');
  assert.match(ZSCALE_TONEMAP('pq', 'pc'), /^zscale=tin=smpte2084:pin=bt2020:min=bt2020nc:rin=full:t=linear/);
  const r = g({ hdr: 'hlg', hdrTier: 'zscale', range: 'tv' });
  assert.equal(r.graph[0], `[0:v]${ZSCALE_TONEMAP('hlg', 'tv')},split=2[r0][r1]`);
  assert.equal(find(r, /concat/), '[v0][v1]concat=n=2:v=1:a=0,fps=30,format=yuv420p[base]');
  assert.deepEqual(r.warnings, []);
  assert.deepEqual(r.inputs[0], ['-i', base.source]);
});

test('HDR VideoToolbox tier: hardware decode input args, scale_vt chain first, no range scale', () => {
  assert.equal(VT_TONEMAP, 'scale_vt=color_primaries=bt709:color_transfer=bt709:color_matrix=bt709,hwdownload,format=p010le,format=yuv420p');
  const r = g({ hdr: 'hlg', hdrTier: 'videotoolbox', segments: [[0, 2]] });
  assert.deepEqual(r.inputs[0], ['-hwaccel', 'videotoolbox', '-hwaccel_output_format', 'videotoolbox_vld', '-i', base.source]);
  assert.equal(r.graph[0], `[0:v]${VT_TONEMAP},trim=start=0:end=${n6(2 - H30)},setpts=PTS-STARTPTS[v0]`);
  assert.ok(!r.graph.join('').includes('in_range'));
  assert.deepEqual(r.warnings, []);
});

test('HDR colorspace tier: approximate conversion with a loud warning', () => {
  const r = g({ hdr: 'hlg', hdrTier: 'colorspace', range: 'tv' });
  assert.equal(r.graph[0], '[0:v]colorspace=all=bt709:iall=bt2020:itrc=bt2020-10:irange=tv:range=tv:format=yuv420p,split=2[r0][r1]');
  assert.equal(r.warnings.length, 1);
  assert.match(r.warnings[0], /NOT TONE-MAPPED/);
  assert.ok(!r.graph.join('').includes('tonemap'));
});

test('everything combined: order is cut -> hflip -> range -> ending -> blur -> split -> graphics; audio has sfx + pad', () => {
  const r = g({
    fps: 29.97,
    hflip: true,
    ending: { freeze: 1, grey: true },
    duration: 4.3,
    blur: [{ start: 0, end: 1, x: 0, y: 0, w: 200, h: 200 }],
    split: { layout: 'narrow', spans: [[1, 2]] },
    sfx: [{ t: 0.1, file: 'a.wav' }],
  });
  const s = r.graph.join(';\n');
  const order = ['concat=n=2', 'fps=30000/1001', 'hflip', 'scale=in_range=full', 'tpad=stop_mode=clone', 'hue=s=', 'boxblur=luma', 'split=3', '[splitv]overlay', '[fg]overlay'];
  let last = -1;
  for (const k of order) {
    const i = s.indexOf(k);
    assert.ok(i > last, `${k} out of order`);
    last = i;
  }
  assert.match(r.graph.at(-1), /amix=inputs=2:normalize=0:duration=first,alimiter=limit=0\.89:level=false:latency=1,apad=whole_dur=4\.3\[a\]/);
  const outs = [...s.matchAll(/\[([a-z]\w*)\](?=;|$|\n)/g)].map((m) => m[1]);
  for (const o of outs.filter((x) => x !== 'v' && x !== 'a')) {
    const used = s.split(`[${o}]`).length - 1;
    assert.equal(used, 2, `label ${o} used ${used - 1} times`);
  }
});

test('buildFinalGraph rejects empty segments and unknown layouts', () => {
  assert.throws(() => g({ segments: [] }), /segments/);
  assert.throws(() => g({ split: { layout: 'diagonal', spans: [[0, 1]] } }), /layout/);
});

test('safeTitle replaces characters that are illegal in file names', () => {
  assert.equal(safeTitle('A/B: "C" <D>|E?*\\F'), 'A-B- -C- -D--E---F');
  assert.equal(safeTitle('tab\there\nnew'), 'tab-here-new');
  assert.equal(safeTitle('  dots...  '), 'dots');
  assert.equal(safeTitle('???'), 'reel');
  assert.equal(safeTitle('FAIR WORK GTA 6'), 'FAIR WORK GTA 6');
});

test('encodeArgs: exact final settings; draft is veryfast CRF 20', () => {
  const a = encodeArgs({ script: 'out/f.txt', inputs: [['-i', 'x']], out: 'R - FINAL.mp4', total: 3.3 });
  const s = a.join(' ');
  assert.match(s, /-\/filter_complex out\/f\.txt -map \[v\] -map \[a\] -t 3\.3/);
  assert.match(s, /-c:v libx264 -preset slow -crf 8 -profile:v high -pix_fmt yuv420p/);
  assert.ok(!s.includes('-level'), 'x264 picks the level itself (5.1 is too low for 4K60)');
  assert.match(s, /-color_primaries bt709 -color_trc bt709 -colorspace bt709 -color_range tv/);
  assert.match(s, /-c:a aac -b:a 320k -ar 48000 -movflags \+faststart R - FINAL\.mp4$/);
  assert.equal(a.at(-1), 'R - FINAL.mp4');
  const d = encodeArgs({ script: 'f', inputs: [], out: 'o.mp4', total: 1, draft: true }).join(' ');
  assert.match(d, /-preset veryfast -crf 20/);
  assert.ok(!d.includes('-crf 8'));
});

test('VideoToolbox tone map turns rotated iPhone clips upright (hardware frames skip auto-rotation)', async () => {
  const { hdrChain, rotateFilter } = await import('../kit/tools/lib/filtergraph.mjs');
  assert.equal(rotateFilter(-180), 'hflip,vflip');
  assert.equal(rotateFilter(180), 'hflip,vflip');
  assert.equal(rotateFilter(-90), 'transpose=1');
  assert.equal(rotateFilter(90), 'transpose=2');
  assert.equal(rotateFilter(0), null);
  assert.match(hdrChain('hlg', { tier: 'videotoolbox', rotation: -180 }).chain, /format=yuv420p,hflip,vflip$/);
  assert.doesNotMatch(hdrChain('hlg', { tier: 'videotoolbox', rotation: 0 }).chain, /flip|transpose/);
  assert.doesNotMatch(hdrChain('hlg', { tier: 'zscale', rotation: -180 }).chain, /flip/, 'software paths are auto-rotated by ffmpeg');
});

// Kept proof-clip sound (Task 3): clip audio delayed to the item's cut time, voice ducked by it only.
const clipSound = { file: 'proof dir/clip.mp4', start: 1.25, end: 2.75, from: 0.5 };
test('clip sound: trim from file start, delay to item time, voice sidechain-ducked, limiter still last', () => {
  const r = g({ clipSounds: [clipSound], sfx: [{ t: 1, file: 'pop.wav', db: -12 }] });
  assert.deepEqual(r.inputs.at(3), ['-i', 'proof dir/clip.mp4']);
  const j = r.graph.join(';\n');
  assert.match(j, /\[3:a\]aresample=48000,asetpts=PTS-STARTPTS,atrim=start=0\.5:end=2,asetpts=PTS-STARTPTS,volume=-6dB,adelay=1250:all=1\[k0\]/);
  assert.match(j, /\[k0\]apad=whole_dur=3\.3\[kbus\]/);
  assert.match(j, /\[kbus\]asplit=2\[kkey\]\[kmix\]/);
  assert.match(j, /\[1:a\]\[kkey\]sidechaincompress=threshold=0\.03:ratio=6:attack=30:release=200:makeup=1\[vduck\]/);
  assert.equal(r.graph.at(-1), '[vduck][kmix][s0]amix=inputs=3:normalize=0:duration=first,alimiter=limit=0.89:level=false:latency=1[a]');
  assert.ok(!j.includes('-ss'));
});

test('clip sound: two clips share one key bus; no clipSounds leaves the graph exactly as before', () => {
  const two = g({ clipSounds: [clipSound, { ...clipSound, file: 'b.mp4', start: 0.1, end: 0.6, from: 0 }] });
  assert.match(two.graph.join(';\n'), /\[k0\]\[k1\]amix=inputs=2:normalize=0:duration=longest,apad=whole_dur=3\.3\[kbus\]/);
  const plain = g();
  assert.deepEqual(g({ clipSounds: [] }), plain);
  assert.ok(!plain.graph.join('').includes('sidechaincompress'));
  assert.equal(plain.graph.at(-1), '[1:a]alimiter=limit=0.89:level=false:latency=1[a]');
});

test('encode output names: a draft never takes the FINAL name', async () => {
  const { outputName, finalName, draftName } = await import('../kit/tools/encode.mjs');
  assert.equal(finalName('My Reel'), 'My Reel - FINAL.mp4');
  assert.equal(draftName('My Reel'), 'My Reel - DRAFT.mp4');
  assert.equal(outputName({ title: 'My Reel' }), 'My Reel - FINAL.mp4');
  assert.equal(outputName({ title: 'My Reel', draft: true }), 'My Reel - DRAFT.mp4');
  // an explicit --out is kept, except that a draft swaps a trailing "FINAL" for "DRAFT"
  assert.equal(outputName({ title: 'My Reel', out: 'x/R - v2 - FINAL.mp4', draft: true }), 'x/R - v2 - DRAFT.mp4');
  assert.equal(outputName({ title: 'My Reel', out: 'x/R - v2 - FINAL.mp4' }), 'x/R - v2 - FINAL.mp4');
  assert.equal(outputName({ out: 'preview.mp4', draft: true }), 'preview.mp4');
  assert.throws(() => outputName({}), /--out is required/);
});
