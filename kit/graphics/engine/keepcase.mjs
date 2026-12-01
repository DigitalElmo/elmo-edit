// Words that keep their own casing when captions or the hook are forced to uppercase (CSS text-transform),
// so "PS5s" does not become "PS5S" and "iPhone" does not become "IPHONE".
// Kept automatically: a plural "s" straight after a number ("PS5s", "90s", "2000s": the rest goes uppercase,
// the s stays small). Kept as listed: DEFAULT_KEEP_CASE, the brand's captions.keepCase and the timeline's
// keepCase (matched ignoring case, shown in the listed spelling).
export const DEFAULT_KEEP_CASE = ['iPhone', 'iPhones', 'iPad', 'iPads', 'iPod', 'iOS', 'iPadOS', 'macOS', 'watchOS', 'iCloud', 'iMac', 'eBay', 'eSIM'];

export const KC_OPEN = '<span class="kc" style="text-transform:none">';
const PLURAL_AFTER_NUMBER = /^[A-Za-z]*\d+s$/;
const EDGE = /^([^\p{L}\p{N}]*)(.*?)([^\p{L}\p{N}]*)$/u; // leading punctuation, the word, trailing punctuation

export function keepCaseList(T, brand) {
  const lists = [DEFAULT_KEEP_CASE, brand?.captions?.keepCase, T?.keepCase].filter(Array.isArray);
  return [...new Set(lists.flat().filter((w) => typeof w === 'string' && w.trim()).map((w) => w.trim()))];
}

// The spelling to show for one word (no spaces, no punctuation), or null when uppercase is fine.
export function keepCaseWord(word, list = DEFAULT_KEEP_CASE) {
  const w = String(word);
  if (!w) return null;
  const listed = list.find((k) => k.toLowerCase() === w.toLowerCase());
  if (listed) return listed;
  if (PLURAL_AFTER_NUMBER.test(w)) return `${w.slice(0, -1).toUpperCase()}s`;
  return null;
}

// Escaped HTML for a piece of copy, with each kept word wrapped in <span class="kc"> with an inline
// text-transform: none (inline, so pages without kept words are byte-for-byte unchanged).
export function caseHtml(text, list, esc) {
  return String(text).split(/(\s+)/).map((tok) => {
    if (!tok || /^\s+$/.test(tok)) return tok;
    const [, pre, core, post] = tok.match(EDGE);
    const kept = core ? keepCaseWord(core, list) : null;
    return kept ? `${esc(pre)}${KC_OPEN}${esc(kept)}</span>${esc(post)}` : esc(tok);
  }).join('');
}
