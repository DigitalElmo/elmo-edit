# Timeline format (`graphics/timeline.json`)

One JSON file holds every time and every word of on-screen copy. `node tools/elmo.mjs new` writes a skeleton sized from the
clip (`title`, `width`, `height`, `fps`, `duration`, empty `items`). All times are seconds on the CUT timeline (after pauses
are removed), the same clock as `cut/words.json` after `cut render`. Paths are relative to the timeline file.

## Top-level keys

| Key | Meaning |
|---|---|
| `title` | Reel title. Output names come from it: `<title> - FINAL.mp4`, `<title> - graphics only (key colour, for CapCut).mp4`. |
| `width`, `height`, `fps` | The clip's own size and frame rate. Keep them as `new` wrote them (source resolution). |
| `duration` | Cut length (the "kept" seconds printed by `cut show`) plus `ending.freeze` if there is one. |
| `words` | Cut-time word timings for captions, normally `"../cut/words.json"`. Without it there are no captions. |
| `brand` | Optional brand id or path. Leave it out: the reel uses its own brand snapshot in `brand/`. |
| `zones` | Optional `{ "top", "lower", "center" }` default card y positions in canvas px (defaults come from the brand). |
| `captions` | Optional caption settings, see below. |
| `split` | Optional split-screen settings, see below. Only used while an item has `"split": true` (or for `band` layouts). |
| `keepCase` | Optional list of words that keep their own casing when the captions and hook are uppercase, e.g. `["TikTok", "OpenAI"]`. A plural `s` after a number (`PS5s`, `90s`) and `iPhone`, `iPad`, `iOS`, `macOS`, `eBay` are kept without listing them; the brand can add its own in `captions.keepCase`. |
| `ending` | Optional `{ "freeze": s, "grey": true, "at": s }`: hold the last frame for `freeze` seconds; `grey` drains it to grey from `at` (default `duration - freeze`). Add `freeze` to `duration`. |
| `mirror` | Optional `true`: flip the footage left to right (the graphics are not flipped). |
| `blur` | Optional privacy blur boxes on the footage: `[{ "start", "end", "x", "y", "w", "h" }]` in canvas px. |

### captions

`{ "enabled": true, "y": <canvas px>, "size": <design px, 80>, "maxWords": 3, "maxChars": 18, "gap": 0.4, "case": "upper",
"splitY": <canvas px>, "splitSize": <design px>, "zones": [{ "start", "end", "y", "size" }] }`. Everything is optional; the brand
fills what is missing. `zones` move the captions for a time range (explicit zones win over the automatic split position).
`"enabled": false` turns captions off. Items with `"hideCaptions": true` hide every caption word that overlaps them.

### split

| Field | Meaning |
|---|---|
| `layout` | `"narrow"` (default: the footage as a 4:5 inset over a blurred copy, below the panel), `"full"` (the footage cropped full width below the panel, bigger face) or `"band"` (top half = band media on a colour, bottom half = the face). |
| `panelH` | Height of the graphics panel at the top, canvas px (default 840 on the 1080 grid). Place split items inside it. |
| `bands` | `band` layout only: `[{ "start", "end", "src": "<clip or .png>", "from": s, "fit": "full" }]`. Bands are not items, so add `captions.zones` for those ranges yourself. |
| `faceCropY` | `band` layout: the source row (canvas px) where the face crop starts. |
| `color` | `band` layout: background colour, a brand colour name (`ink`) or `#RRGGBB`. |

For `narrow` and `full`, every item with `"split": true` turns the split on for its time range: the kit draws an opaque brand
panel `panelH` tall across the top under the item (`"panel": "sunset"` in the item's props uses the accent palette instead),
the encode puts the footage below it, the captions move to `captions.splitY` (the seam) and the face check allows that item.
Leave `y` out on split items. The top 150 px of the panel (1080 grid) stay clear, because Instagram draws its name and
buttons there. A `receipt` or `proofclip` puts one label line at 150 to 194 (the label word in a chip, then the source or
credit) and the screenshots or clip below it, from 216 down to 34 px above the seam, up to 1000 px wide. Other cards are
centred below the top bar (beat knows its height). An explicit `y` that runs past the panel prints a warning, and proof
warns about any split card that reaches into the top bar. `igpost` draws its own panel.

## Items

`{ "component": "<name>", "start": s, "end": s, "props": { ... } }` plus these optional item-level fields:

| Field | Meaning |
|---|---|
| `broll` | Clip or image path for components that take b-roll (`beat`: a 16:9 window; `cutaway`: full screen, required). A clip must be at least `end - start + brollStart` long. |
| `brollStart` | Seconds into the b-roll clip where playback starts. |
| `brollCrop` | `proofclip`: `[x, y, w, h]` box in the clip's own pixels that fills the window (a webcam in the corner of a screen recording). The window takes the box's shape. |
| `segments` | `proofclip`: `[[from, to], ...]` parts of the same clip (clip seconds) played back to back in one window that stays up. They must add up to `end - start`; use instead of `brollStart`. |
| `credit` | Credit chip text shown with the b-roll, e.g. `"CLIP: @someone"`. |
| `hideCaptions` | `true` hides captions while this item is up (full-screen cutaways). Split items do not need it. |

`instant` is a prop (`hook`, `toptitle`, `gtatitle`, `wave`): `true` draws the item complete on its first frame, with no
entrance. Use it for whatever is on screen at 0. Every component's props are in [components.md](components.md).

Validation names the item index and component for every problem (`item 3 (beat): needs "name" or "line"`). Fix the JSON and
render again.

## Example (Full style, 1080x1920, 24.5 s cut)

```json
{
  "title": "THE SETTING NOBODY CHECKS",
  "width": 1080, "height": 1920, "fps": 30, "duration": 24.5,
  "words": "../cut/words.json",
  "split": { "layout": "full" },
  "items": [
    { "component": "hook", "start": 0, "end": 2.6, "props": { "line1": "Your phone", "line2": "is listening", "tag": "Privacy", "instant": true } },
    { "component": "beat", "start": 2.8, "end": 7.4, "broll": "../broll/settings.mp4", "credit": "CLIP: own screen recording",
      "props": { "split": true, "n": 1, "total": 3, "name": "Mic access", "line": "Twelve apps had it" } },
    { "component": "sticker", "start": 6.2, "end": 7.4, "props": { "text": "Twelve!", "y": 1500 } },
    { "component": "receipt", "start": 7.6, "end": 11.0,
      "props": { "split": true, "image": "../broll/article.png", "title": "What the report found", "source": "example.com", "sourceLabel": "Source:" } },
    { "component": "chart", "start": 11.2, "end": 15.0, "props": { "split": true, "title": "Apps with mic access", "bars": [
      { "label": "Before", "value": 12 }, { "label": "After", "value": 2 } ] } },
    { "component": "beat", "start": 15.2, "end": 20.6, "props": { "n": 2, "total": 3, "name": "Turn it off", "line": "Settings, Privacy, Microphone" } },
    { "component": "endcard", "start": 21.0, "end": 24.5, "props": { "keyword": "MIC" } }
  ]
}
```

`sfx_plan.json` (reel folder root, cut-time seconds, files from `sfx/` or `sfx/extras/`):

```json
[ { "t": 0.0, "file": "whoosh_soft.wav", "db": -16 }, { "t": 6.2, "file": "scratch.wav", "db": -18 } ]
```
