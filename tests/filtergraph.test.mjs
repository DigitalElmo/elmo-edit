import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildFinalGraph, fpsExpr, hdrChain, splitSpans, ZSCALE_TONEMAP, encodeArgs,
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

test('plain cut: one split of the camera original, trims with setpts, concat at the source fps, full->tv range', () => {
  const r = g();
  assert.deepEqual(r.inputs, [['-i', base.source], ['-i', base.audio], ['-i', base.alpha]]);
  assert.equal(r.graph[0], '[0:v]split=2[r0][r1]');
  assert.equal(r.graph[1], '[r0]trim=start=0:end=1.5,setpts=PTS-STARTPTS[v0]');
  assert.equal(r.graph[2], '[r1]trim=start=2.2:end=4,setpts=PTS-STARTPTS[v1]');
  assert.equal(r.graph[3], '[v0][v1]concat=n=2:v=1:a=0,fps=30,scale=in_range=full:out_range=tv,format=yuv420p[base]');
  assert.equal(find(r, /\[2:v\]/), '[2:v]format=yuva444p[fg]');
  assert.equal(r.graph.at(-2), `[base][fg]overlay=0:0:format=auto:eof_action=pass,format=yuv420p,${TAGS}[v]`);
  assert.equal(r.graph.at(-1), '[1:a]alimiter=limit=0.89:level=false[a]');
  assert.ok(Math.abs(r.total - 3.3) < 1e-9);
  assert.equal(joined().includes('fps=30,'), true);
});

test('a single segment skips the split', () => {
  const r = g({ segments: [[0.5, 3]] });
  assert.equal(r.graph[0], '[0:v]trim=start=0.5:end=3,setpts=PTS-STARTPTS[v0]');
  assert.match(r.graph[1], /^\[v0\]concat=n=1:v=1:a=0,/);
});

test('tv-range source keeps tv range (no level stretch)', () => {
  assert.match(joined({ range: 'tv' }), /scale=in_range=tv:out_range=tv/);
});

test('fps follows the source and NTSC rates become exact rationals', () => {
  assert.equal(fpsExpr(30), '30');
  assert.equal(fpsExpr(25), '25');
  assert.equal(fpsExpr(29.97), '30000/1001');
  assert.equal(fpsExpr(23.976), '24000/1001');
  assert.equal(fpsExpr(59.94), '60000/1001');
  assert.equal(fpsExpr(60), '60');
  assert.match(joined({ fps: 29.97 }), /concat=n=2:v=1:a=0,fps=30000\/1001,/);
  assert.match(joined({ fps: 60 }), /fps=60,/);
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
  // audio is padded with silence to the frozen length
  assert.match(r.graph.at(-1), /alimiter=limit=0\.89:level=false,apad=whole_dur=5\.3\[a\]$/);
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

test('narrow split: spans become between() enables; blurred darkened frame + 864x1080 inset at 108,840', () => {
  const r = g({ split: { layout: 'narrow', spans: [[0.5, 1.2], [2, 3]] } });
  const s = r.graph.join('\n');
  assert.match(s, /\[base\]split=3\[bm\]\[bs1\]\[bs2\]/);
  assert.match(s, /\[bs1\]scale=540:960,boxblur=20:2,scale=1080:1920,eq=brightness=-0\.10\[blur\]/);
  assert.match(s, /\[bs2\]crop=1080:1350:0:330,scale=864:1080:flags=lanczos\[sm\]/);
  assert.match(s, /\[blur\]\[sm\]overlay=108:840\[splitv\]/);
  assert.match(s, /\[bm\]\[splitv\]overlay=0:0:enable='between\(t,0\.5000,1\.1990\)\+between\(t,2\.0000,2\.9990\)'\[base2\]/);
  assert.match(s, /\[base2\]\[fg\]overlay/);
});

test('full split: crop 1080x1160 at y440 padded under a 760 px panel', () => {
  const s = joined({ split: { layout: 'full', spans: [[1, 2]] } });
  assert.match(s, /\[base\]split=2\[bm\]\[bs1\]/);
  assert.match(s, /\[bs1\]crop=1080:1160:0:440,pad=1080:1920:0:760\[splitv\]/);
  assert.match(s, /enable='between\(t,1\.0000,1\.9990\)'/);
});

test('split crop values scale by W/1080 (4K source)', () => {
  const n = joined({ width: 2160, height: 3840, split: { layout: 'narrow', spans: [[1, 2]] } });
  assert.match(n, /scale=1080:1920,boxblur=40:2,scale=2160:3840/);
  assert.match(n, /crop=2160:2700:0:660,scale=1728:2160:flags=lanczos/);
  assert.match(n, /overlay=216:1680\[splitv\]/);
  const f = joined({ width: 2160, height: 3840, split: { layout: 'full', spans: [[1, 2]] } });
  assert.match(f, /crop=2160:2320:0:880,pad=2160:3840:0:1520/);
  // 720-wide: odd results round to even
  const s = joined({ width: 720, height: 1280, split: { layout: 'narrow', spans: [[1, 2]] } });
  assert.match(s, /crop=720:900:0:220,scale=576:720/);
  assert.match(s, /overlay=72:560\[splitv\]/);
});

test('split with no spans does nothing', () => {
  assert.ok(!joined({ split: { layout: 'narrow', spans: [] } }).includes('splitv'));
});

test('splitSpans: items with props.split, snapped to frames', () => {
  const items = [
    { start: 0.51, end: 1.22, props: { split: true } },
    { start: 2, end: 3, props: {} },
    { start: 4.004, end: 5, props: { split: true } },
  ];
  assert.deepEqual(splitSpans(items, 30), [[0.5, 1.2333], [4, 5]]);
});

test('band split: canvas in the brand colour, video band at y120 scaled, png band, full-fit band, face crop', () => {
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
  assert.match(s, /\[base\]split=2\[full\]\[f2\]/);
  assert.match(s, /\[f2\]crop=1080:960:0:500\[face\]/);
  assert.match(s, /color=c=0x0E1A3A:s=1080x960:r=30:d=3\.3,format=yuv420p\[t0\]/);
  assert.match(s, /\[3:v\]fps=30,scale=1080:608:force_original_aspect_ratio=increase:flags=lanczos,crop=1080:608,setsar=1,format=yuv420p,setpts=PTS-STARTPTS\+0\.5\/TB\[b0\]/);
  assert.match(s, /\[t0\]\[b0\]overlay=0:120:enable='between\(t,0\.5,1\.499\)':eof_action=pass\[t1\]/);
  assert.match(s, /\[4:v\]fps=30,scale=1080:-2:flags=lanczos,format=yuv420p,setpts=PTS-STARTPTS\+1\.5\/TB\[b1\]/);
  assert.match(s, /\[t1\]\[b1\]overlay=0:0:/);
  assert.match(s, /\[5:v\]fps=30,scale=1080:960:force_original_aspect_ratio=increase:flags=lanczos,crop=1080:960,setsar=1,format=yuv420p,tpad=stop_mode=clone:stop_duration=10,setpts=PTS-STARTPTS\+2\.5\/TB\[b2\]/);
  assert.match(s, /\[t3\]\[face\]vstack\[split\]/);
  assert.match(s, /\[full\]\[split\]overlay=0:0:enable='between\(t,0\.5,1\.499\)\+between\(t,1\.5,2\.499\)\+between\(t,2\.5,3\.199\)'\[base2\]/);
  // the alpha is still input 2 and goes over the split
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

test('blur boxes go on the footage before split and graphics, even-aligned, radius clamped for small boxes', () => {
  const r = g({
    blur: [{ start: 1, end: 2, x: 101, y: 201, w: 301, h: 99 }, { start: 2.5, end: 3, x: 10, y: 10, w: 24, h: 24 }],
    split: { layout: 'full', spans: [[0, 1]] },
  });
  const s = r.graph.join('\n');
  assert.match(s, /\[base\]split\[bm0\]\[bs0\]/);
  assert.match(s, /\[bs0\]crop=302:100:100:200,boxblur=luma_radius=28:luma_power=3:chroma_radius=14:chroma_power=3\[bb0\]/);
  assert.match(s, /\[bm0\]\[bb0\]overlay=100:200:enable='between\(t,1\.000,2\.000\)'\[bo0\]/);
  assert.match(s, /\[bs1\]crop=24:24:10:10,boxblur=luma_radius=12:luma_power=3:chroma_radius=6:chroma_power=3\[bb1\]/);
  assert.ok(s.indexOf('[bo1]') < s.indexOf('[bo1]split=2[bm][bs1]'));
  assert.ok(s.indexOf('boxblur=luma') < s.indexOf('[fg]overlay'));
});

test('blur boxes are clamped inside the frame', () => {
  const s = joined({ blur: [{ start: 0, end: 1, x: 1000, y: 1880, w: 200, h: 100 }] });
  assert.match(s, /crop=80:40:1000:1880/);
});

test('sfx: each is resampled, set in dB (default -12), delayed in ms, mixed without normalise, then limited', () => {
  const r = g({ sfx: [{ t: 0.5, file: 'sfx/pop.wav', db: -6 }, { t: 1.234, file: 'sfx/whoosh.wav' }] });
  assert.deepEqual(r.inputs.slice(3), [['-i', 'sfx/pop.wav'], ['-i', 'sfx/whoosh.wav']]);
  assert.equal(find(r, /\[3:a\]/), '[3:a]aresample=48000,volume=-6dB,adelay=500:all=1[s0]');
  assert.equal(find(r, /\[4:a\]/), '[4:a]aresample=48000,volume=-12dB,adelay=1234:all=1[s1]');
  assert.equal(r.graph.at(-1), '[1:a][s0][s1]amix=inputs=3:normalize=0:duration=first,alimiter=limit=0.89:level=false[a]');
});

test('hdr none adds no tone mapping', () => {
  assert.equal(hdrChain('none', { zscale: true }), null);
  assert.ok(!joined({ hdr: 'none' }).includes('zscale'));
});

test('HDR with zscale: the exact tone-map chain replaces the range scale', () => {
  assert.equal(ZSCALE_TONEMAP, 'zscale=t=linear:npl=100,format=gbrpf32le,zscale=p=bt709,tonemap=hable,zscale=t=bt709:m=bt709:r=tv,format=yuv420p');
  const r = g({ hdr: 'hlg', zscale: true });
  const l = find(r, /concat/);
  assert.equal(l, `[v0][v1]concat=n=2:v=1:a=0,fps=30,${ZSCALE_TONEMAP}[base]`);
  assert.deepEqual(r.warnings, []);
  assert.match(joined({ hdr: 'pq', zscale: true }), /tonemap=hable/);
});

test('HDR without zscale: colorspace fallback with a warning', () => {
  const r = g({ hdr: 'hlg', zscale: false, range: 'tv' });
  assert.equal(find(r, /concat/), '[v0][v1]concat=n=2:v=1:a=0,fps=30,colorspace=all=bt709:iall=bt2020:itrc=bt2020-10:irange=tv:range=tv:format=yuv420p[base]');
  assert.equal(r.warnings.length, 1);
  assert.match(r.warnings[0], /zscale/);
  assert.ok(!r.graph.join('').includes('tonemap'));
  assert.match(g({ hdr: 'pq', zscale: false }).warnings[0], /PQ/);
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
  assert.match(r.graph.at(-1), /amix=inputs=2:normalize=0:duration=first,alimiter=limit=0\.89:level=false,apad=whole_dur=4\.3\[a\]/);
  // every label consumed exactly once as an input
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
