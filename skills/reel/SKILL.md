---
name: reel
description: Edit a raw talking-head clip into a finished short-form reel (Instagram Reels, TikTok, YouTube Shorts) in the creator's brand look - gentle pause cuts, word-by-word captions, cards, b-roll, sound effects and one high-quality final encode. Use when the user says "edit this reel", "edit my video", "cut my video", "cut this clip", "add captions", "add captions and graphics", "make this a reel", or gives a video file and asks for an edit, re-edit or variant.
---

# Edit a reel

You turn the creator's raw clip into `<TITLE> - FINAL.mp4` plus a key-colour graphics file for phone editors. The kit does
the heavy lifting; your job is the edit plan (cuts, cards, timing, copy) and following the house rules exactly.

Read before planning: [reference/house-rules.md](reference/house-rules.md) (every rule, with the Full and Light styles),
[reference/timeline.md](reference/timeline.md) (the timeline JSON) and [reference/components.md](reference/components.md)
(every card and its props).

## Non-negotiables (summary of the house rules)

1. Ask **Full or Light** at the start of every edit.
2. Cuts are gentle (only pauses over 0.5 s, padded). Show the cut list with the words either side of each cut and the edit
   plan, then **wait for OK** before rendering. If the take is already tight, do not cut.
3. The opening title is centred, with centred text, and visible on frame 0 (`instant: true`).
4. Nothing big over the face: every receipt or screenshot, and any big card that would cover the face, gets `"split": true`
   (no `y`: the kit centres it in a top panel). Full-screen cutaways stay full screen. Small cards above the head are fine.
5. Graphics are symmetric. Captions are hidden over full-screen cutaways (`hideCaptions`); nothing crosses the captions.
6. Never put words in a company's or person's mouth: the creator's own line goes on a `quote` with `"mark": false`.
7. Every b-roll clip is at least as long as its slot. Credit every clip.
8. Never modify the original clip or an existing reel's outputs. Variants go in a copy of the reel folder.
9. Keep source resolution; one final encode. Low bitrate warning: ask for the camera original.
10. One render at a time per reel. Run proof, fix every failure, then deliver FINAL and the key-colour version.
11. Paid services (dubbing, translation, paid APIs): never start without the user's explicit yes for that job.

## Commands

Two copies of the CLI exist. Make a reel with the plugin's copy:

```
node "${CLAUDE_PLUGIN_ROOT}/kit/tools/elmo.mjs" new "<clip>" --title "<TITLE>" [--out "<folder>"]
```

Every other step uses the reel folder's own copy (`<reel>/tools/elmo.mjs`), run from inside the reel folder so the default
paths (`cut/`, `graphics/`, `sfx_plan.json`) resolve. Quote every path: folders often contain spaces.

```
cd "<reel>" && node tools/elmo.mjs <command> ...
```

If a command fails because ffmpeg, HyperFrames or its browser is missing, run `/elmo-edit:setup` (or
`node "${CLAUDE_PLUGIN_ROOT}/kit/tools/elmo.mjs" doctor`) and come back.

**Example brand check.** If a command prints `NOTICE: You're using the example Digital Elmo brand`, no brand of their own
has been chosen: the reel will show @digital_elmo. Tell the user this in plain words and ask, **before rendering**,
whether to make their own brand first (`/elmo-edit:brand`) or to carry on with the example on purpose (then
`node "${CLAUDE_PLUGIN_ROOT}/kit/tools/elmo.mjs" brand use digital-elmo` records the choice and silences the notice).

## The pipeline

### 1. Prepare

- Ask Full or Light now (with the clip path and a working title if you do not have them).
- Run `new`. It prints the reel folder (`<clip folder>/<slug>-edit/`), the clip size, fps, length and HDR. It never touches
  the clip. When the clip's folder should not be written to (a `raw/` or camera-card folder, someone else's project, a
  read-only drive), add `--out "<folder>"` to make the reel folder inside another folder instead (for example the project's
  `work/` folder); the clip is still read from where it is. If it prints `This looks compressed`, ask for the camera original before going on.
- Then write the style into the new folder's `reel.json` (`"style": "full"` or `"light"`).
- An existing folder for this clip means an earlier edit: do not overwrite it. Use `--suffix` or a new title for a fresh
  edit, or copy the folder for a variant (step 10).

### 2. Transcribe

```
cd "<reel>" && node tools/elmo.mjs transcribe "<clip>"
```

Writes `cut/words.json` (`[{ "w", "start", "end" }]`, source time). Read the whole transcript. Fix misheard names in
`cut/words.json` now (after `cut render` the untouched copy is `cut/words.source.json`; edit that one instead).

### 3. Cut plan

```
cd "<reel>" && node tools/elmo.mjs cut plan "<clip>" --words cut/words.json --out cut/cutlist.json
cd "<reel>" && node tools/elmo.mjs cut render "<clip>" --cutlist cut/cutlist.json
```

`cut plan` prints each cut: source time, length removed and the words either side. Judge it:
- Already tight (a handful of short cuts)? Re-plan with `--trim-only`: the whole take stays and only the silence before the
  first word and after the last goes.
- Retakes or false starts in the transcript? List them for the checkpoint (quote the repeated words). Only after the user
  agrees, edit `cut/cutlist.json` by hand: split the segment around the retake with times snapped to the frame grid
  (`Math.round(t * fps) / fps`) and add a `removed` entry with `"reason": "retake"`. Check with `cut show cut/cutlist.json`.

`cut render` makes the cut audio (loudness -14 LUFS) and rewrites `cut/words.json` in cut time. It is cheap and only touches
files inside the reel folder, so run it now and plan the graphics on the cut clock. If the cut changes later, run `cut plan`
and `cut render` again and re-time the timeline from the new `cut/words.json`.

### 4. Edit plan

Read the preset (`<reel>/presets/full.json` or `light.json`), then write `graphics/timeline.json` (keep the `title`,
`width`, `height`, `fps` that `new` wrote):
- `duration` = the kept seconds from `cut show` (plus `ending.freeze`). `"words": "../cut/words.json"`.
- Place each card on the words it belongs to (use word start times from `cut/words.json`). Leave 0.2 s or more between cards
  on the same spot (receipts and proof clips back to back in the split panel can touch: the panel stays up). Receipts, proof clips, screenshots and other big cards get `"split": true` and no `y`. Build warnings that start with
  `!` (a card shrunk or running past the panel) need a look.
- **Proof (receipts, screenshots, clips).** When a line of the script makes a claim that has proof, offer these. Keep it short
  and give a recommendation:
  1. **Screenshots from a link.** "Give me the link and I'll screenshot it":
     `mkdir -p "<reel>/graphics/shots"` then
     `node "${CLAUDE_PLUGIN_ROOT}/kit/tools/elmo.mjs" shot "<url>" --out "<reel>/graphics/shots/<name>.png"` (add `--what post|comment`,
     `--author "<name>"` or `--dark` when it helps). Reddit posts and comments, X posts and ordinary web pages work. It never
     logs in. Instagram and TikTok block that, so for those ask them to screenshot on their phone and drop the file in
     (save it in the same `graphics/shots` folder). Image paths in `graphics/timeline.json` are read relative to that file, so
     `graphics/shots/vgc.png` is written as `"image": "shots/vgc.png"`. Do not use `graphics/assets`: the build owns it.
     **Look at every screenshot before using it as proof:** open the PNG (Read it) and check it shows the claim, not an error,
     login, cookie or "Just a moment" page. If the command warned about an HTTP error (400 or above), or the picture is not the
     real content, do not place it: retry with `--what post`, try another link, or ask them to screenshot it on their phone.
     A very long page keeps only its top part (the headline and the first few screens), which is plenty for a receipt; if
     the proof is further down, ask them to screenshot it on their phone.
  2. **Two proofs for one point.** Use one `receipt` with `"images": [{ "image": "shots/a.png" }, { "image": "shots/b.png" }]` (2 to 4,
     stacked in one card with one title and one source line), not two cards.
  3. **Proof clips.** A `proofclip` card (always split screen): `"broll"` is the clip, `"brollStart"` the second to start from,
     `"credit"` is required and says who posted it and when ("@name, 12 Nov"; it shows on screen exactly as written, in the
     label line above the clip). Add `"fit": "contain"` for an upright phone recording. When the proof is only a corner of
     the clip (a webcam inside a screen recording or a cartoon frame), add `"brollCrop": [x, y, w, h]` in the clip's own
     pixels: that box fills the window (find it by pulling a frame with ffmpeg and looking at it). When the point needs two
     or more parts of the same clip, use ONE item with `"segments": [[from, to], [from, to]]` (clip seconds; they must add
     up to the item's length) instead of two items, so the window does not blink between them. A proof clip is muted unless they choose to keep its sound
     (`"sound": true`; their voice drops under it). Keep the credit short (under about 48 characters), or the date may be cut
     off on screen; the build warns. Notes: the key-colour version of the reel bakes proof clips in muted, so kept clip sound is
     only in the finished reel; and a clip quieter than about -30 dBFS will not duck the voice much.
  Never put a download link or the name of a piracy site on screen, in a card or in a caption.
  **Ask in this edit, not at setup.** When the edit has proof, ask these two questions here, with their saved answer first
  (read them with `node "${CLAUDE_PLUGIN_ROOT}/kit/tools/elmo.mjs" brand get reel.proofLabel` and `... brand get reel.clipSound`;
  that reads the brand the kit resolves (their own saved brand, else the shipped one), not the reel's frozen copy in
  `<reel>/brand/`. It prints nothing when unset; then the answers are "Receipts" and "muted"):
  - "What word should the proof panel say? Last time you used <saved> (recommended). Or pick another, like Proof or Evidence."
    On a `proofclip` card use the answer as the `label` prop. A `receipt` has no label chip, so put the word in its
    `sourceLabel` prop (the text shown before the source line, e.g. "Receipts · VGC · 30 Jun 2026" comes from
    `"sourceLabel": "Receipts ·"` and `"source": "VGC · 30 Jun 2026"`), and give every receipt a `source`. In the split
    panel the label word becomes a chip and the source sits beside it on one line under Instagram's top bar, with the
    screenshots below as big as the panel allows. Leave `title` out of split receipts unless it adds something the voice
    does not say: it takes a strip of the panel and makes the screenshots smaller (the build warns when they get too small
    to read).
  - Only if the edit has a proof clip: "Keep the sound of the clips, or mute them? Last time: <muted|keep> (recommended)."
    Muted is the default. Keep means `"sound": true` on the clips they name.
  Then save what they chose, so it is the default next time:
  `node "${CLAUDE_PLUGIN_ROOT}/kit/tools/elmo.mjs" brand set reel.proofLabel "<word>"` and
  `node "${CLAUDE_PLUGIN_ROOT}/kit/tools/elmo.mjs" brand set reel.clipSound muted` (or `keep`). If their brand is a shipped
  one, the first save copies it into their own folder and says so in one line; pass that line on to them. If it says they have
  no brand at all, or refuses for another reason, carry on without saving and mention `/elmo-edit:brand`.
- Captions and hooks are uppercase. `PS5s`, `90s`, `iPhone` keep their casing on their own; list any other word that
  must keep its casing (brand names like `TikTok`) in the timeline's `"keepCase": [...]`.
- Copy on cards: short, hype-first, true. Facts you cannot support from the transcript or a source: ask, do not invent.
- B-roll: only files the user gave you or that exist in their folders. Check each clip's length with ffprobe against its slot.
- Sound: write `sfx_plan.json` in the reel folder (`[{ "t", "file", "db" }]`). `node tools/elmo.mjs sfx list` shows the
  effects. Full: about 15 at -14 to -20 dB, a whoosh on card entrances and a hit on punchlines, never on top of a stressed word.
  Light: about 5 soft whooshes at -18 to -22 dB.
- On a clip wider than 1080, multiply every 1080-grid position (y, x, panelH) by width / 1080.

### 5. Checkpoint (mandatory)

Show the user, in one message:
1. The cut list: each cut's time, length and the words either side (from `cut show`), plus any retakes you propose. Say if
   you chose not to cut.
2. The edit plan as a table: time, component, on-screen text, b-roll and credit, split or not, sound (proof clips: credit and
   muted or kept).
3. Anything you need: missing b-roll, a fact to confirm, the end-card keyword.

Wait for OK. Apply their changes and show the changed parts again if they were substantial.

### 6. Render the graphics

```
cd "<reel>" && node tools/elmo.mjs render sample --project graphics --seconds 6
cd "<reel>" && node tools/elmo.mjs render alpha --project graphics
```

`sample` is a quick look at the opening (`graphics/renders/sample-grey.mp4`); `alpha` is the deliverable overlay
(`graphics/renders/graphics-alpha.mov`, ProRes 4444). Validation errors name the item and component: fix the JSON and run
again. Never start a second render, proof or encode for the same reel while one is running.

### 7. Proof (automatic)

```
cd "<reel>" && node tools/elmo.mjs proof --project graphics --source "<clip>"
```

Checks symmetry, face zone, caption collisions, frame 0 and b-roll lengths (and warns when a split card reaches into
Instagram's top bar: remove its `y`), and writes `graphics/proof/report.json` and
`graphics/proof/contact.jpg` (graphics over real frames). Open the contact sheet and look at it yourself as well. For each
failure: face -> `"split": true` and remove its `y` (or, for a small card, move it above the head); caption -> move the item
(cards below the captions at y 1450 or lower), or `hideCaptions` on a full-screen cutaway; symmetry -> remove
any `x` offset or fix the text; frame 0 -> centred `instant` title at start 0. Re-render alpha and re-run proof until it passes.

### 8. Encode once

```
cd "<reel>" && node tools/elmo.mjs encode --source "<clip>" --cutlist cut/cutlist.json --audio cut/cut_audio.wav --alpha graphics/renders/graphics-alpha.mov --timeline graphics/timeline.json --sfx sfx_plan.json
cd "<reel>" && node tools/elmo.mjs render key --project graphics
cd "<reel>" && node tools/elmo.mjs encode key-version --project graphics
```

The encode reads the camera original once (HDR is tone-mapped), applies the cut, split, ending, mirror and blur from the
timeline, lays the graphics and sound on top and writes `<TITLE> - FINAL.mp4` at the source resolution. `--draft` makes a
fast low-quality preview if the user wants to see timing first: it is written as `<TITLE> - DRAFT.mp4` (never over the
FINAL); never deliver a draft. Read every WARNING it prints.

### 9. Check and deliver

- Pull 4 to 6 frames from the FINAL (ffmpeg `-ss <t> -frames:v 1` into a scratch folder) at card moments and look at them.
- Deliver both paths: `<TITLE> - FINAL.mp4` and `<TITLE> - graphics only (key colour, for CapCut).mp4`, with one line on
  the key file: in CapCut or Edits, overlay it and use Chroma Key on the key colour. If the reel uses a split screen, say the
  key file carries the graphics only, not the split layout.
- Say what you checked (proof passed, resolution, length) and anything you did not.

### 10. Changes, re-edits and variants

- Small fixes to an undelivered edit: change the timeline, re-render, re-proof, re-encode.
- Anything after delivery (re-edit, other style, other-language captions): copy the whole reel folder first
  (`<slug>-edit` to `<slug>-edit-<variant>`), work only in the copy and give outputs new names with
  `encode --out "<TITLE> - <variant> - FINAL.mp4"` and `encode key-version --out "<TITLE> - <variant> - graphics only (key colour, for CapCut).mp4"`.
- Full and Light side by side: two copies, one per style, both proofed.
