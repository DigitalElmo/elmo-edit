// Long-form inventory: what is every file the creator pointed us at (which camera or recorder,
// what is special about it), so later steps can handle any setup. classify / groupChapters /
// markTests take plain probe-shaped objects, so they are testable from saved ffprobe JSON.
import { readdirSync, statSync } from 'node:fs';
import { basename, extname, join, resolve } from 'node:path';
import { probeAny } from './ffmpeg.mjs';

export const EXPORT_FIRST_MESSAGE =
  "This is a 360 camera file, and I can't edit those directly yet. Open it in the camera's own app (for example Insta360 Studio or the DJI app), "
  + 'export it as a normal flat video (an MP4), then give me that exported file instead.';

const VIDEO_EXT = new Set(['.mp4', '.mov', '.m4v', '.mts', '.m2ts', '.mxf', '.avi', '.mkv']);
// Low-resolution copies and thumbnails cameras write next to every clip (GoPro, DJI).
const PROXY_EXT = new Set(['.lrv', '.thm', '.lrf']);
const AUDIO_EXT = new Set(['.wav', '.mp3', '.m4a', '.aac', '.flac', '.aif', '.aiff']);
const STILL_EXT = new Set(['.jpg', '.jpeg', '.heic', '.heif', '.png', '.dng', '.tif', '.tiff', '.webp']);
const THREE60_EXT = { '.insv': 'insta360', '.insp': 'insta360', '.osv': 'osmo360', '.360': 'gopro' };

const isMediaExt = (e) => VIDEO_EXT.has(e) || AUDIO_EXT.has(e) || STILL_EXT.has(e) || e in THREE60_EXT;

// Files and folders -> media files (folders are searched all the way down). Hidden files and the
// ._ AppleDouble copies macOS leaves on external drives are skipped.
export function scanPaths(paths) {
  const out = [];
  let proxies = 0;
  const walk = (p) => {
    const name = basename(p);
    if (name.startsWith('.')) return;
    if (statSync(p).isDirectory()) {
      for (const f of readdirSync(p).sort()) walk(join(p, f));
    } else if (PROXY_EXT.has(extname(name).toLowerCase())) proxies++;
    else if (isMediaExt(extname(name).toLowerCase())) out.push(p);
  };
  for (const p of paths) walk(resolve(p));
  return { files: out, proxies };
}

export const expandPaths = (paths) => scanPaths(paths).files;

// Screen recorders name their files in a recognisable way; a bare QuickTime file is not enough.
const SCREEN_NAME = /^(Screen ?Recording|Screen ?Shot|Bildschirmaufnahme|Enregistrement de l.?écran|Simulator Screen|Kooha|Recording)|^\d{4}-\d{2}-\d{2}[ _]\d{2}-\d{2}-\d{2}\.(mkv|mov|mp4)$/i;

export function classify(name, info) {
  const ext = extname(name).toLowerCase();
  const flags = [];
  const done = (family, role) => ({ family, flags, role });
  if (ext in THREE60_EXT) { flags.push('360-export-first'); return done(THREE60_EXT[ext], 'unsupported'); }
  if (STILL_EXT.has(ext)) return done('unknown', 'still');
  const audioOnly = info.hasVideo === false || AUDIO_EXT.has(ext);
  if (audioOnly) {
    if (/^(flt|fltp|dbl|dblp)$/.test(info.audio?.sampleFmt ?? '') || /f32|f64/.test(info.audio?.codec ?? '')) flags.push('float-audio');
    return done('recorder', 'recorder');
  }
  const make = String(info.make ?? '');
  let family = 'unknown';
  const otherMake = make && !/apple/i.test(make);
  if (/apple/i.test(make) || (!otherMake && /^IMG_\d+\.(mov|mp4)$/i.test(name))) family = 'iphone';
  else if (/^DJI_/i.test(name)) family = 'dji';
  else if (/^G[HXL]\d{6}\./i.test(name)) family = 'gopro';
  else if (/sony/i.test(make) || /^C\d{4}\.mp4$/i.test(name) || info.brand === 'XAVC') family = 'sony';
  else if (/^(PXL|MVIMG)_|^VID_\d{8}_\d{6}\.mp4$/i.test(name) || /google|samsung|oneplus|xiaomi|motorola/i.test(make)) family = 'android';
  else if (SCREEN_NAME.test(name)) family = 'screen';

  if (info.codec === 'h264' && info.chroma === '422' && info.bitDepth >= 10) flags.push('hw-decode-fails');
  if (info.rotation) flags.push('rotated');
  if (info.hdr && info.hdr !== 'none') flags.push('hdr');
  if (info.vfr) flags.push('vfr');
  if (family === 'iphone' && info.codec === 'prores') flags.push('log-possible');
  if (info.hasAudio === false) flags.push('no-audio');
  return done(family, 'camera');
}

// Plain-English words for each flag (shown in the table).
export const FLAG_WORDS = {
  'hw-decode-fails': "10-bit 4:2:2 (the Mac can't speed this one up, so it's slower to process)",
  rotated: 'filmed rotated',
  hdr: 'HDR',
  vfr: 'variable frame rate',
  'log-possible': 'might be a flat "log" look',
  'same-lr': 'same recording on both channels',
  '360-export-first': 'a 360 file: export it flat first',
  'no-audio': 'no sound',
  'float-audio': '32-bit float sound (very quiet-safe)',
};

export function entryFromProbe(file, info, { size = 0 } = {}) {
  const name = basename(file);
  const c = classify(name, info);
  const e = {
    file, name, files: [file], size,
    family: c.family, role: c.role, flags: c.flags,
    duration: Number.isFinite(info.duration) ? info.duration : 0,
    width: info.width, height: info.height, fps: info.fps,
    codec: info.codec, bitDepth: info.bitDepth, chroma: info.chroma,
    hasAudio: info.hasAudio, audio: info.audio, timecode: info.timecode ?? null,
    startTime: info.createdAt ?? null,
  };
  if (info.make) e.make = info.make;
  if (info.model) e.model = info.model;
  if (c.flags.includes('360-export-first')) e.note = EXPORT_FIRST_MESSAGE;
  return e;
}

function unreadable(file, size, detail) {
  return {
    file, name: basename(file), files: [file], size, family: 'unknown', role: 'unsupported', flags: ['unreadable'], duration: 0,
    note: "I couldn't open this file. It may be damaged, or it may still be copying from the card.",
    detail: String(detail).split('\n')[0].slice(0, 200),
  };
}

// Where a camera cuts one long take into several files.
const SPLIT_BYTES = 3.9e9;
const SPLIT_SECONDS = [1200, 1800, 3600];
const nearSplit = (e) => (e.size ?? 0) >= SPLIT_BYTES || SPLIT_SECONDS.some((s) => Math.abs(e.duration - s) <= 1);
const seconds = (iso) => (iso ? Date.parse(iso) / 1000 : NaN);

function chapterKey(e) {
  let m = /^(G[HXL])(\d{2})(\d{4})\.[^.]+$/i.exec(e.name);
  if (m && e.family === 'gopro') return { kind: 'gopro', group: `${m[1].toUpperCase()}${m[3]}`, order: Number(m[2]) };
  m = /^(.*?)(\d{4})((?:_[A-Za-z])?)\.[^.]+$/.exec(e.name);
  if (m && e.family === 'dji') return { kind: 'dji', group: `${m[1]}|${m[3]}|${e.family}`, order: Number(m[2]) };
  return null;
}

const merge = (chain) => {
  const first = chain[0];
  if (chain.length === 1) return first;
  const flags = [...new Set(chain.flatMap((e) => e.flags))];
  return {
    ...first, files: chain.flatMap((e) => e.files), chapters: chain.length, flags,
    duration: chain.reduce((a, e) => a + e.duration, 0), size: chain.reduce((a, e) => a + (e.size ?? 0), 0),
  };
};

// GoPro: chapters of one recording share the last four digits, ordered by digits 3-4.
// DJI: consecutive numbers where the earlier file stopped at the 4 GB / time split and the next one
// starts within a second of where it ended. Anything else stays a separate file.
export function groupChapters(entries) {
  const used = new Set();
  const out = [];
  entries.forEach((e, i) => {
    if (used.has(i)) return;
    const k = chapterKey(e);
    if (!k) { out.push(e); return; }
    const mates = entries.map((x, j) => ({ x, j, k: chapterKey(x) })).filter((m) => m.k && m.k.kind === k.kind && m.k.group === k.group && !used.has(m.j));
    mates.sort((a, b) => a.k.order - b.k.order);
    let chain = [];
    const flush = () => { if (chain.length) out.push(merge(chain.map((m) => m.x))); chain = []; };
    for (const m of mates) {
      const prev = chain.at(-1);
      let joins = true;
      if (prev && k.kind === 'dji') {
        const gap = seconds(m.x.startTime) - (seconds(prev.x.startTime) + prev.x.duration);
        joins = m.k.order === prev.k.order + 1 && nearSplit(prev.x) && (Number.isNaN(gap) || Math.abs(gap) <= 1);
      }
      if (!joins) flush();
      chain.push(m);
      used.add(m.j);
    }
    flush();
  });
  return out;
}

const cameraKey = (e) => `${e.family}|${e.name.replace(/\d+\.[^.]*$/, '')}`;

// A clip under 120 s that comes right before a clip over 600 s from the same camera is a test take.
export function markTests(entries) {
  const byCam = new Map();
  for (const e of entries) {
    if (e.role !== 'camera') continue;
    const k = cameraKey(e);
    if (!byCam.has(k)) byCam.set(k, []);
    byCam.get(k).push(e);
  }
  const tests = new Set();
  for (const list of byCam.values()) {
    list.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
    list.forEach((e, i) => { if (i + 1 < list.length && e.duration < 120 && list[i + 1].duration > 600) tests.add(e); });
  }
  return entries.map((e) => (tests.has(e) ? { ...e, test: true } : e));
}

// One plain question per camera we could not recognise. When the saved gear (prefs gear.cameras)
// already lists the user's cameras, an unknown file is assumed to be one of them and not asked about again.
export function questionsFor(entries, { gear } = {}) {
  const seen = new Map();
  const saved = (gear?.cameras ?? []).filter(Boolean);
  for (const e of entries) {
    if (e.family !== 'unknown' || e.role !== 'camera') continue;
    if (saved.length) { e.assumed = true; continue; }
    const k = cameraKey(e);
    if (!seen.has(k)) seen.set(k, []);
    seen.get(k).push(e.name);
  }
  return [...seen.values()].map((names) => {
    const shown = names.length > 2 ? `${names.slice(0, 2).join(', ')} and ${names.length - 2} more` : names.join(' and ');
    return `I don't recognise the camera that shot ${shown}. What did you film it on (for example a phone, a Canon, a Panasonic, a webcam), and did you record it in a flat "log" look?`;
  });
}

export const gearLine = (gear) => `Using your saved gear: ${(gear?.cameras ?? []).join(', ')}.`;

export async function inventory(paths, { prefs } = {}) {
  const { files, proxies } = scanPaths(paths);
  const entries = [];
  for (const f of files) {
    const size = statSync(f).size;
    const ext = extname(f).toLowerCase();
    try {
      if (ext in THREE60_EXT) entries.push(entryFromProbe(f, { hasVideo: true }, { size }));
      else if (STILL_EXT.has(ext)) entries.push(entryFromProbe(f, { hasVideo: true, hasAudio: false }, { size }));
      else entries.push(entryFromProbe(f, await probeAny(f), { size }));
    } catch (e) {
      // ffprobe itself missing is a setup problem, not a bad file.
      if (/ffprobe could not start/.test(e.message)) throw new Error("ffprobe isn't installed, so I can't look inside your files. Run /elmo-edit:setup and try again.");
      entries.push(unreadable(f, size, e.message));
    }
  }
  const list = markTests(groupChapters(entries));
  const gear = prefs?.gear;
  const questions = questionsFor(list, { gear });
  const assumed = list.some((e) => e.assumed);
  return { files: list, questions, skippedProxies: proxies, ...(assumed ? { gearNote: gearLine(gear) } : {}) };
}

const CAMERA_NAMES = {
  sony: 'Sony', iphone: 'iPhone', android: 'Android phone', dji: 'DJI', gopro: 'GoPro', insta360: 'Insta360',
  osmo360: 'DJI Osmo 360', recorder: 'sound recorder', screen: 'screen recording', unknown: 'unknown camera',
};

const clock = (s) => {
  const t = Math.round(s);
  const h = Math.floor(t / 3600);
  const m = Math.floor((t % 3600) / 60);
  return `${h ? `${h}:` : ''}${String(m).padStart(h ? 2 : 1, '0')}:${String(t % 60).padStart(2, '0')}`;
};

export function formatTable(files, { proxies = 0 } = {}) {
  const rows = files.map((e) => {
    const cam = e.role === 'still' ? 'photo' : (e.model ?? CAMERA_NAMES[e.family] ?? e.family);
    const words = e.flags.filter((f) => FLAG_WORDS[f]).map((f) => FLAG_WORDS[f]);
    if (e.test) words.unshift('looks like a test take');
    if (e.chapters) words.unshift(`${Array.isArray(e.chapters) ? e.chapters.length : e.chapters} files joined into one recording`);
    if (e.role === 'unsupported' && e.note) words.push(e.note);
    return [e.name, cam, e.role === 'still' ? '' : clock(e.duration), words.join('; ')];
  });
  const head = ['File', 'Camera', 'Length', "What's special"];
  const w = head.map((h, i) => Math.max(h.length, ...rows.map((r) => r[i].length)));
  const line = (r) => r.map((c, i) => c.padEnd(w[i])).join('  ').trimEnd();
  const foot = proxies ? [`\n(${proxies} low-quality preview file${proxies === 1 ? '' : 's'} from the camera skipped: they're only thumbnails.)`] : [];
  return [line(head), ...rows.map(line), ...foot].join('\n');
}
