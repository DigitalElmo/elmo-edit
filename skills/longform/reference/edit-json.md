# edit.json: every field the long-form tools read

`edit.json` lives in the edit folder and describes the whole video. `longform init` writes the first version; later
steps add to it (`normalise`, `drift`, `clean`, `match`, `movement`, `segments`, `cards`, `music-level`) and you write
the story parts by hand (segments, layouts, blurs, cards, music, chapters). Re-read it before every hand edit: the
tools rewrite it. File paths are absolute, or relative to the edit folder.

## Three clocks

| Clock | What it is | Used by |
|---|---|---|
| **master time** | seconds into the master camera's own file (its `offset` is 0) | `segments`, `words.json`, `cut/cutlist.json`, `asmr_plan.json` shots, `--offset` |
| **edit time** | the finished video's clock: segments laid end to end from 0 | `skips`, `cardPlan`, `cards`, `music`, `sfx`, `mutes`, `chapters`, `clip --from/--to`, `words.final.json` |
| **camera clip time** | seconds into one camera's own file | `blurs`, `trackPoints`, the white time on contact sheets |

- Camera clip time = master time minus that camera's `offset` (a camera with `anchors` uses the offset measured
  nearest that moment). Contact sheets print both: white = that camera's clip time, yellow `M` = master time.
- Edit time of a master-time moment: `longform show` prints each segment's edit start; inside a segment,
  edit time = its edit start + (master time - its `start`) / (its `speed`, or 1).
- Snap every segment boundary to the frame grid: `Math.round(t * fps) / fps` with the exact fps (29.97 is
  30000/1001, not 29.97), or tiny offsets build up across joins.

## Top level

| Field | Meaning |
|---|---|
| `title` | the video's title; names the outputs (`<TITLE> - DRAFT.mp4`, `<TITLE> - FINAL.mp4`, `<TITLE>.srt`, `<TITLE> - chapters.txt`) |
| `width`, `height` | final size. `init` writes the master camera's own size (an upright master gets a 1920 x 1080 frame); never upscale. The draft is always 1920 x 1080 |
| `fps` | frames per second: a number (`25`) or an exact fraction string (`"30000/1001"` for 29.97, `"24000/1001"` for 23.976, `"60000/1001"` for 59.94). `init` writes the standard rate nearest the master camera's |
| `master` | the camera whose clock every segment uses |
| `cams` | every camera and recorder (below) |
| `mic` | the camera whose sound `clean` picked (or the one their `mic` setting names). Every segment without its own `audio` uses it (else the master camera) |
| `segments` | the video, in the order it plays (below) |
| `skips` | time-skip cards: `[{ "at": <edit time>, "label": "3 hours later" }]`; the `cards` step draws each as an `lf-skip` card (2.5 s, label default "Later") |
| `blurs` | privacy blurs: `[{ "cam", "from", "to", "box": [x, y, w, h] }]`, `from`/`to` in that camera's clip time, `box` as 0-1 of its upright picture (soft-edged, heavy blur) |
| `cardPlan` | the cards you plan: `[{ "type": "lf-...", "start": <edit time>, "dur": <seconds>, "props": {...} }]`; types and props in [../../reel/reference/components.md](../../reel/reference/components.md) |
| `cards` | drawn card clips the encoder lays on top: `[{ "start", "file" }]`. The `cards` step fills it from `cardPlan` and `skips` (files `cards/NN-<type>-<hash>.mov`); a hand-made transparent clip (ProRes 4444) can be added too and is kept |
| `music` | music beds: `[{ "file", "start", "end", "from", "db", "fadeIn", "fadeOut", "duck", "lockDb" }]` (below) |
| `sfx` | sound effects: `[{ "t": <edit time>, "file", "db" }]`; a bare name (`whoosh_soft.wav`) comes from the kit's sounds (`sfx list`), anything else is a path |
| `mutes` | `[{ "start", "end" }]` in edit time: the voice is silenced there (for example under a bleep) |
| `chapters` | `[{ "t": <edit time>, "title" }]`; YouTube needs the first at 0, at least 3, each 10 s or longer (`subs` warns otherwise) |
| `encode` | `{ "crf": 14, "preset": "slow", "chunk": 60, "jobs": 3 }`: `crf` = quality (lower is better and bigger), `preset` = x264 speed preset, `chunk` = seconds per picture chunk, `jobs` = chunks rendered at once |

## cams.<name>

Camera names are short words the person recognises (`face`, `top`, `phone`, `gopro`, `mic`). If their `mic` setting is
a name, the recorder's camera must be called exactly that.

| Field | Written by | Meaning |
|---|---|---|
| `file` | `init` | the original clip (never changed). A sound recorder's own sound file is fine: it can be any segment's `audio`, but never its `video`, `layout` camera or `fitWith` (the kit refuses that with a plain message) |
| `offset` | `init`, `drift` | master time of this camera's first frame (master = 0). Edit by hand to fix a line-up |
| `confidence` | `init` | how sure the sound line-up was: above 20 good, 8 to 20 check by eye, below 8 stopped |
| `speed` | `drift` | a camera or recorder whose clock runs steadily fast or slow (with `offset` re-measured): everything from it is put back on the master's clock by this factor, everywhere it is used. Its sound is resampled; its picture is read on its own clock and stretched to match, so picture and sound stay together (long video, short clips, the ASMR reel, contact-sheet times, colour match and the footage-length check). Remove it and both go back to as shot |
| `anchors` | `drift` | a recorder that wanders unevenly: `[{ "at": <master time>, "offset" }]`, the offset is taken from the nearest anchors at each moment. A recording that lost a moment of sound gets two anchors 0.2 s apart at the jump; anchors that close are one instant jump, and any segment using that recording is split there on the frame grid, so picture and sound line up again from that moment |
| `audio` | `clean` | a repaired copy of this camera's sound (`clean/<name>.wav`, same timing as the clip). Used for its sound everywhere |
| `cfr` | `normalise` | a steady-frame-rate copy of a phone clip (`cfr/<name>-cfr.mov`) used for its picture |
| `family` | `normalise` | camera maker family from the inventory (`sony`, `iphone`, `android`, `dji`, `gopro` ...), used to point to the right LUT download page |
| `lut` | `normalise` or you | full path to the person's own colour file (.cube) for flat log footage, applied before any match or grade. `normalise` takes it from `gear.luts` by exact model, family, or maker name (`apple`, `samsung`, `google`, `sony`, `dji`, `gopro`) |
| `match` | `match` | colour-match gains to the reference camera (an ffmpeg `colorchannelmixer`), applied before `grade`; re-running `match` replaces it |
| `grade` | you | extra ffmpeg colour filters for this camera, e.g. `"eq=saturation=1.05"` |

## segments

Each segment is `{ "start", "end", "video", "audio" }` in master time, listed in the order they play (a gap or a jump
between two segments is a cut). Any order works: a cold open (a later moment first), a reordered story. A range used
twice plays twice; the encoder warns in case that wasn't meant.

| Field | Meaning |
|---|---|
| `start`, `end` | master time, snapped to the frame grid |
| `video` | a camera name, or b-roll `{ "file", "from", "grade" }` (`from` = seconds into that file; it must be long enough) |
| `audio` | a camera name. Leave it out to use `edit.mic` (else the master camera): one mic per moment. `{ "face": 0, "top": -4 }` mixes cameras in dB: only for sound lined up to the sample, or it echoes |
| `layout` | `{ "type": "pip", "cam", "corner": "tl"/"tr"/"bl"/"br", "size": 0.28, "focus": 0.5 }` (a camera in a rounded box; size = share of the width, 0.1 to 0.6) or `{ "type": "split", "left", "right", "ratio": 0.5, "focus": { "left": 0.5, "right": 0.5 } }` (two side by side, ratio 0.25 to 0.75); `focus` = where to crop across the source, 0 left edge, 1 right edge |
| `zoom` | full-frame segments only: `{ "from": 1, "to": 1.06, "cx": 0.5, "cy": 0.5 }` slow eased push-in, 1 to 1.5 (keep it at 1.1 or less), centre as 0-1. `movement` writes these |
| `speed` | time-lapse: `8` plays eight times faster (lasts 1/8 as long) with no voice; music keeps playing. Below 1 (slow motion) also plays without sound |
| `fit` | upright phone footage in the 16:9 frame: `"blur"` (blurred copy behind), `"brand"` (brand colour behind), `"side"` (needs `fitWith`), `"track"` (a landscape window that follows the subject, needs `trackPoints`). Without `fit`, the saved `uprightFit` setting is used for upright pictures (`side` falls back to blur there) |
| `fitWith` | the camera shown beside an upright shot for `"fit": "side"` (not with a `layout`) |
| `trackPoints` | for `"fit": "track"`: the face tracker's output `[{ "t", "x", "y" }]`, `t` in that camera's clip time, `x`/`y` 0-1 (steps.md, "Upright footage") |

## music beds

| Field | Meaning |
|---|---|
| `file` | the person's own track: a name beside edit.json, or a path |
| `start`, `end` | where the bed plays, in edit time |
| `from` | where in the track to start, in seconds |
| `db` | its level. `music-level` sets it from the track's own loudness at `from` so it sits under the voice |
| `lockDb` | `true` keeps your hand-set `db` when `music-level` runs |
| `fadeIn`, `fadeOut` | seconds (default 1 and 2) |
| `duck` | `false` stops it dipping under speech (default: it dips) |

## Example

A face cam, an overhead phone, a separate mic and a second phone, with every kind of segment (it is checked by the
plugin's tests, so it stays correct):

```json
{
 "title": "Desk tour",
 "width": 3840,
 "height": 2160,
 "fps": "30000/1001",
 "master": "face",
 "mic": "mic",
 "cams": {
  "face": { "file": "../Desk tour/C0001.MP4", "offset": 0, "audio": "clean/face.wav", "family": "sony", "lut": "../LUTs/slog3-to-709.cube" },
  "top": { "file": "../Desk tour/IMG_0412.MOV", "offset": 12.48, "confidence": 41.2, "cfr": "cfr/IMG_0412-cfr.mov", "family": "iphone", "match": "colorchannelmixer=rr=1.03:gg=1:bb=0.95", "grade": "eq=saturation=1.05" },
  "mic": { "file": "../Desk tour/DJI_MIC_0001.WAV", "offset": -3.2, "confidence": 63.5, "speed": 1.000021 },
  "phone": { "file": "../Desk tour/PXL_20261101_0930.mp4", "offset": 40.5, "confidence": 22.8, "anchors": [{ "at": 420, "offset": 40.51 }, { "at": 600, "offset": 40.53 }] }
 },
 "segments": [
  { "start": 1.835, "end": 14.181, "video": "face", "audio": "mic" },
  { "start": 14.181, "end": 40.073, "video": "top", "audio": "mic", "layout": { "type": "pip", "cam": "face", "corner": "tr", "size": 0.28 } },
  { "start": 41.008, "end": 60.06, "video": "face", "audio": "mic", "zoom": { "from": 1, "to": 1.06, "cx": 0.5, "cy": 0.4 } },
  { "start": 60.06, "end": 75.075, "video": "face", "audio": "mic", "layout": { "type": "split", "left": "face", "right": "top", "ratio": 0.5, "focus": { "left": 0.5, "right": 0.5 } } },
  { "start": 75.075, "end": 315.315, "video": "top", "audio": "mic", "speed": 24 },
  { "start": 400.4, "end": 420.42, "video": "phone", "audio": "mic", "fit": "side", "fitWith": "face" },
  { "start": 420.42, "end": 430.43, "video": "phone", "audio": "mic", "fit": "track", "trackPoints": [{ "t": 379.9, "x": 0.5, "y": 0.42 }, { "t": 385, "x": 0.52, "y": 0.45 }, { "t": 389.9, "x": 0.5, "y": 0.47 }] },
  { "start": 430.43, "end": 440.44, "video": { "file": "../b-roll/desk-wide.mp4", "from": 2.5 }, "audio": "mic" }
 ],
 "skips": [{ "at": 82.316, "label": "An hour later" }],
 "blurs": [{ "cam": "top", "from": 2, "to": 9.5, "box": [0.62, 0.7, 0.2, 0.12] }],
 "cardPlan": [
  { "type": "lf-name", "start": 2, "dur": 4, "props": { "text": "Sam Carter", "sub": "Desk setups, honestly reviewed" } },
  { "type": "lf-chapter", "start": 38.3, "dur": 3, "props": { "index": 2, "total": 3, "title": "The monitor arm" } },
  { "type": "lf-spec", "start": 44, "dur": 6, "props": { "title": "Monitor arm", "rows": [{ "k": "Reach", "v": "52 cm" }, { "k": "Load", "v": "2 to 9 kg" }] } },
  { "type": "lf-price", "start": 51, "dur": 4, "props": { "value": "$189", "source": "Maker's site, Nov 2026" } },
  { "type": "lf-callout", "start": 60, "dur": 4, "props": { "points": [{ "x": 900, "y": 600, "label": "Cable channel", "value": "hidden" }] } },
  { "type": "lf-correction", "start": 66, "dur": 4, "props": { "text": "It holds up to 9 kg, not 12 kg", "note": "Checked on the maker's spec sheet" } },
  { "type": "lf-bignum", "start": 85, "dur": 4, "props": { "items": [{ "value": 3, "unit": "h", "label": "Build time" }] } },
  { "type": "lf-compare", "start": 92, "dur": 5, "props": { "left": { "title": "Before", "rows": ["Cables everywhere", "Monitor too low"] }, "right": { "title": "After", "rows": ["One cable", "Eye level"] } } },
  { "type": "lf-endscreen", "start": 112.4, "dur": 10, "props": { "title": "Watch next" } }
 ],
 "cards": [],
 "music": [
  { "file": "music/Calm Desk.mp3", "start": 0, "end": 38, "from": 0, "db": -24, "fadeIn": 1, "fadeOut": 2 },
  { "file": "music/Late Build.mp3", "start": 72.3, "end": 112.4, "from": 12, "db": -26, "lockDb": true, "duck": true }
 ],
 "sfx": [{ "t": 82.3, "file": "whoosh_soft.wav", "db": -18 }],
 "mutes": [{ "start": 33.1, "end": 33.6 }],
 "chapters": [{ "t": 0, "title": "The desk" }, { "t": 38.238, "title": "The monitor arm" }, { "t": 82.316, "title": "The build" }],
 "encode": { "crf": 14, "preset": "slow", "chunk": 60, "jobs": 3 }
}
```

## asmr_plan.json (the ASMR shot list you write)

Times are master time, inside the quiet windows `asmr plan` found (`asmr/quiet.json`). `cam` = the camera whose
picture is used, `audio` = the ONE camera whose sound is used for the whole reel. `window` moves the 9:16 crop: `x` is
its left edge as 0-1 of the free travel (0 = far left, 1 = far right) at master time `t`. `steady.box` (or `null`) is a
patch of bare table as 0-1 of the whole picture, used to steady colour that pumps (a phone's auto exposure).

```json
{
 "cam": "top",
 "audio": "top",
 "shots": [
  { "start": 61.2, "end": 66.0, "window": [{ "t": 61.2, "x": 0.3 }, { "t": 66.0, "x": 0.6 }] },
  { "start": 140.5, "end": 144.0, "window": [{ "t": 140.5, "x": 0.5 }] }
 ],
 "steady": { "box": [0.05, 0.75, 0.15, 0.15] }
}
```
