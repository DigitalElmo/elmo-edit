---
name: carousel
description: Make an Instagram carousel (1080x1350 slides) in the creator's brand look, as PNG images or short animated MP4 slides, from the same cards the reels use - hooks, receipts, charts, quotes, checklists. Use when the user says "make a carousel", "make carousel slides", "turn this into a carousel", "swipe post", "IG carousel", "animated carousel" or "carousel images".
---

# Make a carousel

Slides are built by the same graphics engine as the reels, so they match the creator's reels exactly. You write one
`carousel.json`; the kit renders every slide.

## 0. Once per machine

The kit's packages must be installed in the plugin's kit folder. If `${CLAUDE_PLUGIN_ROOT}/kit` has no `node_modules`
folder, run (this installs the pinned graphics library and fonts, nothing else):

```
cd "${CLAUDE_PLUGIN_ROOT}/kit" && npm ci --no-audit --no-fund
```

If rendering fails because HyperFrames or its browser is missing, run `/elmo-edit:setup`.

**Example brand check.** If a command prints `NOTICE: You're using the example Digital Elmo brand`, no brand of their own
has been chosen: the slides will show @digital_elmo. Tell the user this in plain words and ask, **before rendering**,
whether to make their own brand first (`/elmo-edit:brand`) or to carry on with the example on purpose (then
`node "${CLAUDE_PLUGIN_ROOT}/kit/tools/elmo.mjs" brand use digital-elmo` records the choice and silences the notice).

## 1. Plan the slides

- Ask: images or animated video slides? (Images by default. Video slides loop each card's animation; slide 1 is always drawn
  complete on frame 0 because it is the cover in the grid.)
- 5 to 8 slides is typical: a cover that states the promise, one idea per slide, a final slide with the call to comment.
- Copy follows the brand voice (`voice.md` in the brand folder): hype-first, true, short. Never put words in a company's or
  person's mouth; the creator's own line goes on a `quote` with `"mark": false`. Every screenshot carries its source.
- Show the slide plan (slide, cards, text) and wait for OK before rendering.

## 2. Write carousel.json

Make a folder for the job (for example next to the user's images: `<folder>/<slug>-carousel/`) and put `carousel.json`
and any images in it. Paths in props are relative to `carousel.json`.

```json
{
  "width": 1080, "height": 1350, "fps": 30, "background": "paper",
  "duration": 6, "settle": 2.5,
  "slides": [
    { "title": "Cover", "items": [
      { "component": "hook", "props": { "line1": "Three settings", "line2": "to change today", "tag": "Swipe", "y": 420 } } ] },
    { "title": "The proof", "items": [
      { "component": "toptitle", "props": { "text": "The proof", "y": 110 } },
      { "component": "receipt", "props": { "image": "article.png", "title": "What they found", "band": [100, 500],
        "source": "example.com", "sourceLabel": "Source:", "y": 300 } } ] },
    { "title": "Comment", "items": [
      { "component": "endcard", "props": { "keyword": "GUIDE", "y": 500 } } ] }
  ]
}
```

- `background`: `paper`, `primary` or `ink` (brand colours).
- `duration` (video length per slide) and `settle` (the moment an image slide is captured, after cards finish animating) can
  be set per slide too. An item without `start` and `end` stays up for the whole slide.
- Always give every item a `y` (canvas px). The slide is 1350 tall, so the reel's default lower zone is off the slide.
- `receipt` `band: [y0, y1]` picks the rows of the screenshot to show, fitted without cropping the sides.
- Card props: `${CLAUDE_PLUGIN_ROOT}/skills/reel/reference/components.md`. Good carousel cards: hook, stamp, toptitle,
  receipt, chart, stat, quote, checklist, versus, appgrid, endcard, poll. An example file:
  `${CLAUDE_PLUGIN_ROOT}/kit/examples/carousel.json`.

## 3. Render

```
node "${CLAUDE_PLUGIN_ROOT}/kit/tools/elmo.mjs" carousel images "<job>/carousel.json" --out "<job>/slides"
node "${CLAUDE_PLUGIN_ROOT}/kit/tools/elmo.mjs" carousel video "<job>/carousel.json" --out "<job>/slides-video"
```

- Output: `01-<slide-title>.png` (or `.mp4`) per slide, numbered in order.
- The output folder must be new or empty; never pass `--force` over a folder of delivered slides. Make a new folder for a
  new version (`slides-v2`).
- `--brand <id>` uses another brand; without it the active brand is used.
- Validation errors name the slide item and component: fix `carousel.json` and run again. One render at a time.

## 4. Check and deliver

- Open every PNG (or a frame of each MP4) and check: text fits, nothing touches the edges, cards are centred, the cover reads
  at thumbnail size.
- Deliver the folder path and the slide order. These are finished files: no key-colour version is needed. (Key-colour files
  are for overlays laid on top of video in phone editors; see `/elmo-edit:overlay`.)
