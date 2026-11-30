// Shared by the landscape card tests: the two test looks, a brand file holding a look, and one
// valid set of props per lf card.
import { readFileSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tmpdir } from './fixtures.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

export const LOOKS = {
  a: JSON.parse(readFileSync(join(ROOT, 'tests', 'fixtures', 'looks', 'look-a.json'), 'utf8')),
  b: JSON.parse(readFileSync(join(ROOT, 'tests', 'fixtures', 'looks', 'look-b.json'), 'utf8')),
};

// A brand.json (merged onto DEFAULT_BRAND by loadBrand) carrying `look`.
export function lookBrandFile(look) {
  const file = join(tmpdir(), 'brand.json');
  writeFileSync(file, JSON.stringify({ id: 'lf-test', name: 'LF test', longform: { look } }));
  return file;
}

export const LF_NAMES = ['lf-name', 'lf-callout', 'lf-chapter', 'lf-bignum', 'lf-spec', 'lf-compare', 'lf-correction', 'lf-price', 'lf-skip', 'lf-endscreen'];

export const SAMPLE = {
  'lf-name': { text: 'Abdul El Mir', sub: 'Tech reviewer' },
  'lf-callout': { points: [{ x: 640, y: 560, label: 'Hinge', value: '0.4 mm' }, { x: 1300, y: 420, label: 'Camera bump' }] },
  'lf-chapter': { index: 2, total: 5, title: 'The fold' },
  'lf-bignum': { items: [{ value: 11.3, unit: 'mm', label: 'Closed' }, { value: 5.2, unit: 'mm', label: 'Open' }] },
  'lf-spec': { title: 'Spec sheet', rows: [{ k: 'Screen', v: '7.6 in' }, { k: 'Weight', v: '239 g' }, { k: 'Battery', v: '4,400 mAh' }] },
  'lf-compare': { left: { title: 'Last year', rows: ['6.1 in', '187 g'] }, right: { title: 'This year', rows: ['7.6 in', '239 g'] } },
  'lf-correction': { text: 'It is 239 g, not 293 g', note: 'Misread the box' },
  'lf-price': { value: '$2,999', source: 'Apple AU' },
  'lf-skip': { label: '20 minutes later' },
  'lf-endscreen': { title: 'Watch next' },
};

// A landscape timeline with every lf card in a row, `each` seconds apiece.
export function allCardsTimeline(each = 3) {
  const items = LF_NAMES.map((name, i) => ({ component: name, start: i * each, end: (i + 1) * each, props: SAMPLE[name] }));
  return { orientation: 'landscape', duration: LF_NAMES.length * each, items };
}
