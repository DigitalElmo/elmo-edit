# House rules

These rules come from edits creators approved and edits they sent back. Follow every one on every reel. When a rule
and a user request conflict, follow the user, but say once, briefly, what the rule protects against.

## Style: ask Full or Light, every edit

Ask at the start of every edit: "Full or Light?" If they are unsure, describe both in one line each, and offer to make
both side by side (two copies of the reel folder, one per style; see Variants).

| | Full ("news breakdown") | Light |
|---|---|---|
| Frame 0 | Hook card (`hook`, `instant: true`), centred, on screen from the first frame | Pinned title (`toptitle`, `instant: true`) from 0 to the end |
| Points | Numbered beat cards (`beat`, n 1, 2, 3 ... with `total`), each with a credited clip window (`broll` + `credit`) when there is footage | 4 to 5 small cards (`step` or `tag`) labelling the sections, above the head |
| Proof | Screenshot receipts (`receipt`) as a split screen (`"split": true`): receipt in the top panel, face below | One `cutaway` where the speaker describes something the viewer should see |
| Punchlines | Tilted `sticker`, one at a time | none |
| Numbers | `chart` or `stat` count-up at the moment the number is said | none |
| End | `endcard` asking for a comment with a keyword, nothing else on screen | none: the reel ends on the speaker |
| Sound | About 15 subtle effects under the voice | About 5 quiet effects |
| Captions | Word-by-word, active word in the highlight colour | Same |

The presets in `presets/full.json` and `presets/light.json` (inside the reel folder) list the same rules for the timeline.

## Captions

- Word-by-word chunks (the brand sets words per chunk, usually 3), the active word in the highlight colour. Captions come from
  `cut/words.json` after `cut render`, so set `"words": "../cut/words.json"` in the timeline.
- Hide captions over full-screen b-roll: put `"hideCaptions": true` on cutaways. Split items do not need it: the captions move
  to the seam under the panel by themselves.
- B-roll and cards sit above the captions (or below them), never across them. The proof caption check fails on any overlap.
- Fix misheard words in `cut/words.source.json` before `cut render` (brand names, slang). Recurring ones go in the brand's
  `wordFixes` so the next transcript is right.

## Cuts are gentle

- Only remove pauses over 0.5 s, with generous padding (0.15 s before speech, 0.25 s after). These are the defaults of `cut plan`.
- If the take is already tight (few cuts, all short), do not cut inside it: re-plan with `--trim-only`, which keeps the whole
  take and removes only the silence before the first word and after the last.
- Retakes and false starts: propose them from the transcript (quote the repeated words), never remove them silently.
- Always show the cut list with the words either side of each cut and wait for OK before rendering anything big.
- Over-tight cuts ruin delivery. When unsure, keep the pause.

## Layout

- The opening title (hook or toptitle) is centred horizontally, its text is centred, and it is fully visible on frame 0
  (`instant: true`, start 0). The proof frame-0 check enforces it.
- Nothing big goes over the face. Every receipt or screenshot, and any other big card that would cover the face zone (carousel
  post, chart, beat with a clip window, anything that will not fit above the head), uses a split screen: `"split": true` on that
  item. This newer rule replaces the old habit of full-screen receipts with captions hidden. The kit draws a brand panel across
  the top for the item's time, centres the card in it when you leave out `y` (a receipt is shrunk to fit), the footage goes
  below it and the captions move to the seam. Leave `y` out on split items. Full-screen b-roll cutaways stay full screen (the
  face is not shown then). Small cards above the head are fine.
- Cards below the captions start at y 1450 or lower on the 1080 grid (the caption row is about 1250 to 1415); the default
  `lower` card zone is 1450, so leaving `y` out on a lower card is safe.
- Graphics are symmetric: equal margins left and right. Never left-leaning. The proof symmetry check measures it (4 px).
- Every position is in canvas pixels. On a clip wider than 1080, multiply 1080-grid positions by width / 1080.

## Words on screen

- Hype-first, positive copy on cards: lead with what is exciting or useful.
- Facts must be true. If a line the user wants would be false or unsupported, say so once, briefly, and offer a true version.
- Never put words in a company's or a person's mouth. A `quote` card with a quote mark is only for words they really said or
  wrote (with `attribution`). To show the creator's own line as a card, use `quote` with `"mark": false` and no attribution.
- Credit every clip you show (`credit` on the item, or a `tag`).

## Footage and quality

- Never modify, move or re-encode the creator's original clip. The reel folder only reads it.
- Keep the source resolution and frame rate: the timeline uses the clip's own width, height and fps (`new` sets them).
- If `new` warns that the clip looks compressed (low bitrate), ask for the camera original before going further.
- Graphics render as ProRes 4444 alpha; the footage is encoded exactly once, in `encode`. Do not make intermediate re-encodes.
- Every b-roll clip must be at least as long as its slot (plus `brollStart`). Validation and proof both check it; use a longer
  clip or a shorter item.

## Safety of the creator's work

- Never overwrite an existing reel's outputs. Re-edits, other-language captions and style variants go in a COPY of the reel
  folder (copy the whole folder, then work in the copy) with new output names (`--out "<TITLE> - <variant> - FINAL.mp4"`).
- One render at a time per reel: never start `render`, `proof` or `encode` while another is running for the same folder.
- For dubbing, translation or any paid service (including API calls that cost money): never start without the user's explicit
  yes for that specific job.

## Delivery

- Run `proof` before delivering. Fix every failed check and re-render; never deliver with a failing check unless the user
  has seen the failure and said to go ahead.
- Deliver two files from the reel folder:
  1. `<TITLE> - FINAL.mp4`, the finished reel.
  2. `<TITLE> - graphics only (key colour, for CapCut).mp4`, the graphics on the brand key colour, for phone editors
     (CapCut or Edits: overlay it, then use Chroma Key on the key colour). A transparent .mov shows black on phones, which is why
     the key-colour file exists.
- Say what you checked (proof result, resolution, length) and anything you could not check.
