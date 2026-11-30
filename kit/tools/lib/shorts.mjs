// Short-form picks from a long video: maps a range of the finished edit back to the source cameras.
import { camTime, segAudio } from './longform.mjs';

const n6 = (x) => Math.round(x * 1e6) / 1e6;
const secs = (x) => `${n6(x)}s`;

// Which camera shows in a segment: its video camera, or the left camera of a split.
function camOf(s) {
  if (typeof s.video === 'string') return s.video;
  if (s.layout?.type === 'split') return s.layout.left;
  return null;
}

// Edit seconds [from, to] -> { pieces, notes }. `laid` is layout(edit, fps).
// Each piece = { cam, srcStart, srcEnd (the camera's own clock, camTime: its file's seconds are these times its clock
// fix, cams.<x>.speed), masterStart (master clock, for the sound), dur, audio? }.
// Ends snap to the edit's frame grid so every piece boundary is frame-exact. Sped-up parts and b-roll can't
// be cut from a camera, so they are left out and named in `notes`.
export function mapRange(edit, laid, from, to, fps) {
  const total = laid.at(-1).editEnd;
  if (!Number.isFinite(from) || !Number.isFinite(to)) throw new Error('--from and --to need to be times in seconds on the finished video, like --from 125 --to 160.');
  if (from < -1e-6) throw new Error(`--from ${from} is before the start of the video.`);
  if (to > total + 1e-6) throw new Error(`--to ${to} is past the end: the finished video is only ${secs(total)} long.`);
  if (to < from) throw new Error(`--to (${to}) has to be after the start (${from}).`);
  const fa = Math.round(from * fps);
  const fb = Math.min(Math.round(to * fps), Math.round(total * fps));
  if (fb <= fa) throw new Error(`That range is empty (${from} to ${to} is less than one frame). Pick a moment with some length.`);
  const pieces = [];
  const notes = [];
  for (const s of laid) {
    const sa = Math.round(s.editStart * fps);
    const sb = Math.round(s.editEnd * fps);
    const a = Math.max(fa, sa);
    const b = Math.min(fb, sb);
    if (b <= a) continue;
    const when = `${secs(a / fps)} to ${secs(b / fps)}`;
    if (s.speed) { notes.push(`Left out ${when}: that part of the video is sped up, so there is no normal-speed picture to cut.`); continue; }
    const cam = camOf(s);
    if (!cam) { notes.push(`Left out ${when}: that part is b-roll (not one of your cameras), so there is nothing to crop.`); continue; }
    const masterStart = n6(s.start + (a - sa) / fps);
    const dur = n6((b - a) / fps);
    const srcStart = n6(camTime(edit, cam, masterStart, fps));
    // audio (only when it isn't the master's) = the sound the long video plays here, so the short sounds the same
    const audio = segAudio(edit, s);
    pieces.push({ cam, srcStart, srcEnd: n6(srcStart + dur), masterStart, dur, ...(audio !== edit.master ? { audio } : {}) });
  }
  if (!pieces.length) throw new Error(`There is nothing I can cut from ${secs(fa / fps)} to ${secs(fb / fps)}: it is all sped-up or b-roll footage. ${notes.join(' ')}`.trim());
  return { pieces, notes, from: fa / fps, to: fb / fps };
}
