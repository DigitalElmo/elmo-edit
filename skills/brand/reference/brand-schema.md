# brand.json

A brand lives in `~/.elmo-edit/brands/<id>/` (or `$ELMO_HOME/brands/<id>/` when `ELMO_HOME` is set):

```
<id>/
  brand.json     the look (this file)
  voice.md       how the creator talks (used by /elmo-edit:script)
  fonts/         font files for fonts the kit does not ship (optional)
  logo.svg       optional
```

Anything left out of `brand.json` is filled from the kit defaults below, so a brand only needs what differs. The merged
result must pass validation: `node "<plugin>/kit/tools/elmo.mjs" brand validate "<brand folder>"`.

Each new reel copies the brand into its own folder (`<reel>/brand/`), so changing a brand never changes existing reels.

## Fields

| Field | Meaning | Default |
|---|---|---|
| `id` | Folder name and the name used with `--brand` and `brand use`: lower-case letters, digits, dashes. | `default` |
| `name` | Display name. | `Default` |
| `handle` | Social handle with the @, used by `lowerthird` when no text is given. | `""` |
| `locale` | Number formatting for stats and charts (`en-AU`, `en-US`, `de-DE` ...). | `en-AU` |
| `links` | `{ "instagram": "...", "youtube": "...", "tiktok": "..." }` | `{}` |
| `colors.ink` | Dark colour: card fill, borders and shadows. | `#0E1A3A` |
| `colors.primary` | Main brand colour. | `#2447FF` |
| `colors.highlight` | Highlight: the active caption word, hook line 2, stickers. Must be loud against both footage and ink. | `#FFE14D` |
| `colors.alert` | Warnings, losers in versus, timer end. | `#FF4F2E` |
| `colors.good` | Ticks, winners. | `#3DD68C` |
| `colors.paper` | Light background (carousels). | `#EEF0FB` |
| `colors.key` | Chroma key colour for the phone-editor version. Must never appear in the graphics or footage. | `#FF00FF` |
| `colors.text` | Caption and light text colour. | `#FFFFFF` |
| `fonts.display` | Headlines and cards (heavy weight). | Inter Tight 800 |
| `fonts.body` | Small lines and labels. | Inter 500, 700 |
| `fonts.mono` | Tags, credits, sources. | JetBrains Mono 700 |
| `fonts.accent` | Game-style pieces (gtatitle, wanted, mission). | Anton 400 |
| `canvas` | `{ "width", "height", "fps" }` defaults for new timelines. | 1080 x 1920 at 30 |
| `layout.faceZone` | `[top, bottom]` rows (1080-wide grid) where the face usually is. Proof fails cards that cover more than 30 % of it. | `[600, 1230]` |
| `layout.captionY` | Caption row (1080 grid), normally just under the chin. | `1250` |
| `layout.splitCaptionY` | Caption row during a split screen (the seam). | `868` |
| `layout.cardZone` | `{ "top", "lower", "center" }` default card rows (1080 grid). `top` must sit above the face. | `220 / 1450 / 220` |
| `layout.safeWidth`, `layout.shadow` | Card width and shadow offset (1080 grid); keep the defaults unless cards must be narrower. | `884`, `14` |
| `captions` | `{ "maxWords": 3, "maxChars": 18, "gap": 0.4, "case": "upper", "keepCase": [] }`: words per chunk, characters per chunk, pause that starts a new chunk, `upper` or anything else for as-spoken, and words that keep their own casing in uppercase captions and hooks (e.g. `["TikTok"]`; `PS5s`, `90s`, `iPhone` are kept already). | as shown |
| `endcard` | `{ "verb": "COMMENT", "sub": "" }`: the end card reads VERB "KEYWORD", then the sub-line. | as shown |
| `wordFixes` | `{ "misheard words": "Right Words" }` applied to every transcript (brand names, slang). | none |

## Fonts

Each font is `{ "family": "<CSS family name>", "weights": [<numbers>], "package": "<fontsource id>" }` or, for a font the
kit does not ship, `{ "family": "...", "weights": [<one weight>], "file": "fonts/<file>.woff2" }` (path relative to the brand
folder; a `file` font uses that one file for its weight, so list one weight).

The kit ships these packages: `inter-tight`, `inter`, `jetbrains-mono`, `anton`. Any other font: download its woff2 into the
brand's `fonts/` folder (see the brand skill) and use `file`. Only use fonts whose licence allows embedding in videos
(Google Fonts / Fontsource fonts are OFL or Apache, which do).

## Validation rules

- Every colour is `#RRGGBB`.
- Every font role has a `family`, a non-empty `weights` list, and a `package` or a `file`; the font file must exist.
- `layout.faceZone` is `[a, b]` with `0 <= a < b <= canvas.height`.
- `canvas.width`, `canvas.height`, `canvas.fps` are positive; `layout.safeWidth` and `layout.shadow` are numbers.
- `id` is lower-case letters, digits and dashes.
