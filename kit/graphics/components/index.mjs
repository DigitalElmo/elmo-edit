// Component registry. Later components add one import and one entry here.
//
// Component module contract (every file in this folder):
//   export default {
//     name: 'hook',             // same as the registry key and the timeline item's "component"
//     track: 2,                 // HyperFrames data-track-index for the item's clip
//     requires: ['line1'],      // props that must be present (validation error names item + component)
//     defaults: {},             // non-copy defaults merged under item.props; never reel-specific text
//     validate(props, T),       // optional: extra checks, returns string[] (prefixed with item + component)
//     pack: 'accent',          // optional: shared style pack (styles/packs/<pack>.css), loaded once when any user is on the page
//     broll: 'window' | 'full', // optional: how item.broll is staged ('full' = cropped to the canvas)
//     brollRequired: true,      // optional: the item must carry a b-roll file (cutaway)
//     assets(props) -> [paths], // optional: image files named in props (receipt image, igpost slides); validated
//                               //   to exist, staged once, and looked up in render with ctx.asset(path)
//     orientation: 'landscape', // optional: a 16:9 long-form card (lf-*): refused on vertical timelines, and
//                               //   every card without it is refused on landscape timelines
//     file: 'landscape/x.mjs',  // optional: source file under components/ when it is not <name>.mjs (docs)
//     render(item, ctx) -> { html, js, warnings? },
//   }
//   item = {component, start, end, props (defaults merged), idx, broll?, brollStart?, credit?, hideCaptions?}
//   ctx  = {K, u(px), q(t), T, brand, W, H, SAFE_L, SAFE_W, zones, idx, esc(str), icons,
//           id ('it<idx>'), sel ('#it<idx>'), media() (b-roll html), credit() (credit chip html),
//           placeholder(label), colorVar(name), jsLiteral(value), asset(path) (staged image path or undefined)}
//   jsLiteral(v): JSON for inline script that is safe against </script> (escapes < > & and U+2028/9);
//         use it for any user text that goes into js. oddRepeat(n) (engine/html.mjs): yoyo repeat count
//         rounded to odd, so a looping tween ends at rest.
//   Generic UI labels are props with neutral defaults, never reel copy: poll orLabel ("OR"), versus
//         vsLabel ("VS"), stat sourceLabel ("", none), endcard verb/sub from brand.endcard.
//   Brand colour names for props: ink primary highlight alert good paper key text
//         (legacy aliases navy cobalt yellow orange green white also accepted).
//   warnings: optional string[] returned by render (never console.warn inside render); the engine
//         prints each as "  ! <text>". Start messages with "item <idx> (<component>): ".
//   html: the item's inner markup. The engine wraps it in <div id="it<idx>" class="clip layer" ...>
//         with the timing and track (left untimed when the item owns a b-roll <video>).
//   js:   GSAP statements on the shared paused timeline `tl`, times snapped with q(). Select
//         inside the item with ctx.sel. Colours only via CSS vars; JS that needs a colour value
//         calls cssVar('--highlight') (defined by the page).
//         Exit tweens (the item leaving at its end) MUST be written tl.exit(sel, vars, pos): same arguments
//         as tl.to, a plain tl.to on the page. Carousel slide 1 renders in "instant" mode (build instantAll):
//         every other fromTo/to/set that does not repeat is applied as its END state at t=0, so the first frame
//         shows each component's final state (count-ups finished, timers done, lists complete); tl.exit and
//         repeating (looping) tweens stay as written. Never use tl.to for an exit, and never loop without `repeat`.
//   Units: SIZE props (size, captions.size, zone size, font sizes, any design spacing) are
//         1080-grid design px and always go through ctx.u(). POSITION props (x, y, zones,
//         captions.y) are canvas px used exactly as written. A default position the component
//         makes up itself is a design value, so it goes through u() (e.g. tag x/y default u(40)).
//   Hex colours: components never contain hex literals. The one exception is a style pack's own
//         palette: styles/packs/accent.css declares the GTA-style accent palette once, as named custom
//         properties in one :root block (--accent-sunset-1..5, --accent-outline, --accent-gold ...).
//         Components use them by name (var(--accent-...)); a brand can later override the names
//         (planned: optional brand.colors.accentPalette). The accent font is brand.fonts.accent
//         (--f-accent); with no accent font the pack falls back to --f-display and returns a warning.
//   CSS:  styles/components/<name>.css, authored on the 1080 grid (px are multiplied by K),
//         colours and fonts only from brand tokens. Loaded only when the component is used.
import hook from './hook.mjs';
import sticker from './sticker.mjs';
import toptitle from './toptitle.mjs';
import tag from './tag.mjs';
import stamp from './stamp.mjs';
import stat from './stat.mjs';
import quote from './quote.mjs';
import series from './series.mjs';
import versus from './versus.mjs';
import checklist from './checklist.mjs';
import endcard from './endcard.mjs';
import poll from './poll.mjs';
import step from './step.mjs';
import beat from './beat.mjs';
import proofclip from './proofclip.mjs';
import receipt from './receipt.mjs';
import chart from './chart.mjs';
import cutaway from './cutaway.mjs';
import appgrid from './appgrid.mjs';
import ios from './ios.mjs';
import igpost from './igpost.mjs';
import wave from './wave.mjs';
import tap from './tap.mjs';
import gtatitle from './gtatitle.mjs';
import wanted from './wanted.mjs';
import mission from './mission.mjs';
import lowerthird from './lowerthird.mjs';
import timer from './timer.mjs';
import lfName from './landscape/name.mjs';
import lfCallout from './landscape/callout.mjs';
import lfChapter from './landscape/chapter.mjs';
import lfBignum from './landscape/bignum.mjs';
import lfSpec from './landscape/spec.mjs';
import lfCompare from './landscape/compare.mjs';
import lfCorrection from './landscape/correction.mjs';
import lfPrice from './landscape/price.mjs';
import lfSkip from './landscape/skip.mjs';
import lfEndscreen from './landscape/endscreen.mjs';

export const COMPONENTS = { hook, sticker, toptitle, tag, stamp, stat, quote, series, versus, checklist, endcard, poll, step,
  beat, proofclip, receipt, chart, cutaway, appgrid, ios, igpost, wave, tap,
  gtatitle, wanted, mission, lowerthird, timer,
  // Landscape (16:9 long-form) cards: only on timelines with "orientation": "landscape"; they read the
  // brand's long-form look (ctx.look, --lf-* CSS variables in styles/landscape.css). Files in landscape/.
  'lf-name': lfName, 'lf-callout': lfCallout, 'lf-chapter': lfChapter, 'lf-bignum': lfBignum, 'lf-spec': lfSpec,
  'lf-compare': lfCompare, 'lf-correction': lfCorrection, 'lf-price': lfPrice, 'lf-skip': lfSkip, 'lf-endscreen': lfEndscreen };
