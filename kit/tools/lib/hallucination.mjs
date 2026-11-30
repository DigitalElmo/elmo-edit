// Whisper invents text over silence ("So, let's go." x14, "Thank you."). These filters remove it.
import { homedir } from 'node:os';
import { join } from 'node:path';

export const ACCURATE_MODEL = 'ggml-large-v3-turbo.bin';

// Where the accurate model lives: ELMO_WHISPER_MODEL first, then the shared whisper.cpp cache. null = not chosen.
export function modelPath(env = process.env, home = homedir()) {
  if (env.ELMO_WHISPER_MODEL) return env.ELMO_WHISPER_MODEL;
  return join(home, '.cache', 'whisper-cpp', ACCURATE_MODEL);
}

export const MODEL_QUESTION = 'Long videos use a more accurate speech-to-text model (1.5 GB, downloaded once). Want me to download it?';

const norm = (s) => String(s).toLowerCase().replace(/[^\p{L}\p{N}']+/gu, ' ').trim().replace(/\s+/g, ' ');
const mid = (w) => (w.start + w.end) / 2;
const inSilence = (t, silences) => silences.some((s) => t >= s.start && t <= s.end);
const r3 = (n) => Math.round(n * 1000) / 1000;

// A sentence = run of words up to . ! ? or a gap > 1 s.
function sentences(words) {
  const out = [];
  let cur = [];
  words.forEach((w, i) => {
    cur.push(i);
    const last = i === words.length - 1;
    if (/[.!?]["')\]]*$/.test(w.w) || last || words[i + 1].start - w.end > 1) { out.push(cur); cur = []; }
  });
  return out;
}

// The same sentence minRun or more times in a row: keep the first (only if its middle is outside every silence), drop the rest.
export function dropRepeats(words, { minRun = 3, silences = [] } = {}) {
  const sents = sentences(words);
  const text = sents.map((ix) => norm(ix.map((i) => words[i].w).join(' ')));
  const drop = new Map();
  for (let a = 0; a < sents.length;) {
    let b = a + 1;
    while (b < sents.length && text[b] && text[b] === text[a]) b++;
    if (b - a >= minRun && text[a]) {
      const first = sents[a];
      const ws = first.map((i) => words[i]);
      const middle = (ws[0].start + ws.at(-1).end) / 2;
      for (let k = inSilence(middle, silences) ? a : a + 1; k < b; k++) {
        drop.set(k, `the same sentence said ${b - a} times in a row (a speech-to-text glitch)`);
      }
    }
    a = b;
  }
  const kept = [];
  const dropped = [];
  sents.forEach((ix, k) => {
    if (!drop.has(k)) { ix.forEach((i) => kept.push(words[i])); return; }
    const ws = ix.map((i) => words[i]);
    dropped.push({ text: ws.map((w) => w.w).join(' '), start: ws[0].start, end: ws.at(-1).end, reason: drop.get(k) });
  });
  return { words: kept, dropped };
}

// A word whose midpoint is inside a silence is invented text.
export function dropOverSilence(words, silences) {
  const kept = [];
  const dropped = [];
  for (const w of words) {
    if (inSilence(mid(w), silences)) dropped.push({ text: w.w, start: w.start, end: w.end, reason: 'spoken over silence (a speech-to-text glitch)' });
    else kept.push(w);
  }
  return { words: kept, dropped };
}

// Both filters, silence first. Returns { words, dropped } with dropped in time order.
export function filterHallucinations(words, silences, opts = {}) {
  const a = dropOverSilence(words, silences);
  const b = dropRepeats(a.words, { ...opts, silences });
  return { words: b.words, dropped: [...a.dropped, ...b.dropped].sort((x, y) => x.start - y.start) };
}

// Languages written without spaces: whisper's tokens are the units, so each token becomes a word.
export const UNSPACED = new Set(['zh', 'ja', 'th', 'ko', 'lo', 'my', 'km']);

// --language wins, then the brand's locale ('en-AU' -> 'en'), else 'auto'.
export function resolveLanguage({ language, brand } = {}) {
  const pick = language ?? brand?.locale;
  if (!pick) return 'auto';
  const code = String(pick).split(/[-_]/)[0].toLowerCase();
  return code || 'auto';
}

// [BLANK_AUDIO], [MUSIC], (music), [Applause]: not speech.
export const isMarker = (w) => /^(\[[^\]]*\]|\([^)]*\)|\*[^*]*\*)$/.test(String(w).trim());

// whisper.cpp `-ojf` JSON -> [{w,start,end}]. A token starting with a space begins a word; others (punctuation, word pieces)
// join the previous one. For unspaced languages (or when no token carries a leading space) every token is its own word.
export function wordsFromWhisperJson(json, { language = 'auto' } = {}) {
  const toks = [];
  for (const seg of json.transcription ?? []) {
    for (const t of seg.tokens ?? []) {
      const text = String(t.text);
      if (/^\[_.*\]$/.test(text) || !t.offsets) continue;
      toks.push({ text, start: t.offsets.from / 1000, end: t.offsets.to / 1000 });
    }
  }
  const spaced = toks.some((t) => /^\s/.test(t.text));
  const perToken = UNSPACED.has(language) || (toks.length > 3 && !spaced);
  const out = [];
  for (const t of toks) {
    const { text, start } = t;
    const end = Math.max(t.end, start);
    if (perToken) { if (text.trim()) out.push({ w: text.trim(), start: r3(start), end: r3(end) }); continue; }
    if (/^\s/.test(text) || !out.length) { if (text.trim()) out.push({ w: text.trim(), start: r3(start), end: r3(end) }); }
    else { out.at(-1).w += text; out.at(-1).end = r3(Math.max(out.at(-1).end, end)); }
  }
  return out.filter((w) => !isMarker(w.w));
}

// Plain-English check on how much survived. { fatal } when nothing was heard, { warning } when over half was dropped.
export function transcriptCheck(rawCount, keptCount, language = 'auto') {
  const causes = `Likely causes: the language setting is wrong (it was "${language}"; try --language <code>), the sound is silent, or this is the wrong file.`;
  if (rawCount === 0) return { fatal: `I didn't hear any speech. ${causes}` };
  if (keptCount === 0) return { fatal: `Every word looked invented, so I kept none. ${causes}` };
  if (keptCount < rawCount / 2) return { warning: `I removed more than half of the words (${rawCount - keptCount} of ${rawCount}). ${causes}` };
  return {};
}

const stamp = (s) => `[${String(Math.floor(s / 60)).padStart(2, '0')}:${String(Math.floor(s % 60)).padStart(2, '0')}]`;

// Readable lines with [mm:ss] stamps: a new line at each sentence end or pause over 1 s.
export function transcriptText(words) {
  return sentences(words).map((ix) => `${stamp(words[ix[0]].start)} ${ix.map((i) => words[i].w).join(' ')}`).join('\n') + '\n';
}
