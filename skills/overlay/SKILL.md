---
name: overlay
description: Make a stand-alone animated graphic in the creator's brand look to lay over any video - a follow lower third, a countdown timer, a title, a sticker, a stat, a checklist or any other card - delivered as a transparent ProRes file for desktop editors and a key-colour MP4 for CapCut or Edits. Use when the user says "lower third", "make a lower third", "follow button animation", "countdown timer", "make an overlay", "animated title", "green screen graphic" or "graphic I can put over my video".
---

# Make an overlay

An overlay is a short timeline with one or a few cards and no footage. The kit renders it twice: transparent (desktop
editors) and on the brand key colour (phone editors).

## 0. Once per machine

If `${CLAUDE_PLUGIN_ROOT}/kit` has no `node_modules` folder, install the pinned packages first:

```
cd "${CLAUDE_PLUGIN_ROOT}/kit" && npm ci --no-audit --no-fund
```

If rendering fails because HyperFrames or its browser is missing, run `/elmo-edit:setup`.

**Example brand check.** If a command prints `NOTICE: You're using the example Digital Elmo brand`, no brand of their own
has been chosen: the overlay will show @digital_elmo. Tell the user this in plain words and ask, **before rendering**,
whether to make their own brand first (`/elmo-edit:brand`) or to carry on with the example on purpose (then
`node "${CLAUDE_PLUGIN_ROOT}/kit/tools/elmo.mjs" brand use digital-elmo` records the choice and silences the notice).

## 1. Pick the card

| Want | Component | Key props |
|---|---|---|
| Follow lower third | `lowerthird` | `text` (default: the brand handle), `kicker`, `sub`, `followAt` |
| Countdown | `timer` | `seconds` (1 to 600), `label`, `side` |
| Title | `hook`, `toptitle`, `stamp`, `gtatitle` | `line1`/`line2`, `text`, `lines` |
| Punchline | `sticker` | `text`, `color` |
| Number | `stat` | `value`, `unit`, `sublabel` |
| List | `checklist` | `items` with `at` times |
| Series badge | `series` | `title`, `ep` |

All props: `${CLAUDE_PLUGIN_ROOT}/skills/reel/reference/components.md`. Copy is short, true and in the brand voice.

## 2. Write the timeline

Make a folder for the job (for example `<folder>/<slug>-overlay/`) with `timeline.json`:

```json
{
  "title": "FOLLOW LOWER THIRD",
  "width": 1080, "height": 1920, "fps": 30, "duration": 4,
  "items": [
    { "component": "lowerthird", "start": 0, "end": 4, "props": { "kicker": "New every week", "y": 1450 } }
  ]
}
```

- Match `width`, `height` and `fps` to the video it will go over (1080x1920 at 30 fps for most reels). Positions (`y`, `x`)
  are canvas px: on a 2160-wide video, double the 1080-grid numbers.
- `duration` = how long the graphic is on screen, plus a beat for its exit. No `words`: overlays have no captions.
- Keep it off the face (y between about 600 and 1230 on the 1080 grid is the usual face zone) unless the user says otherwise.

## 3. Render both versions

```
node "${CLAUDE_PLUGIN_ROOT}/kit/tools/elmo.mjs" render sample --project "<job>" --seconds 4
node "${CLAUDE_PLUGIN_ROOT}/kit/tools/elmo.mjs" render alpha --project "<job>"
node "${CLAUDE_PLUGIN_ROOT}/kit/tools/elmo.mjs" render key --project "<job>"
```

- `sample` writes `<job>/renders/sample-grey.mp4` (the graphic on grey) for a quick look; show a frame before the full renders
  if the design is new.
- `alpha` writes `<job>/renders/graphics-alpha.mov`: ProRes 4444 with transparency, for Premiere, Final Cut or DaVinci.
- `key` writes `<job>/renders/graphics-key.mp4`: the graphic on the brand key colour (magenta by default).
- `--brand <id>` uses another brand; without it the active brand is used. One render at a time per folder.
- Never overwrite a delivered overlay: a new version gets a new folder.

## 4. Deliver

Give both paths, with this note for phone editors: a transparent .mov shows up black in CapCut and Edits, so use the
key-colour MP4. Add it as an overlay on top of the video, then use Chroma Key on it (in CapCut it sits under Remove BG; menus move between app
versions), pick the key colour and raise the strength until the colour disappears. Desktop editors use the .mov directly; it is already transparent.
