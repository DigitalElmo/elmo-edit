---
name: brand
description: Make or change the creator's Elmo Edit brand - name, handle, colours, fonts, where their face sits in frame, end-card wording and a voice guide written from one of their transcripts - so every reel, script, carousel and overlay comes out in their look and voice. Use when the user says "make my brand", "set up my brand", "change my colours", "use my fonts", "my face is covered by the cards", "write my voice guide" or "switch brand".
---

# Make a brand

A brand is a folder: `~/.elmo-edit/brands/<id>/` with `brand.json` (the look), `voice.md` (how they talk) and optional
`fonts/` and a logo. If the environment variable `ELMO_HOME` is set, use `$ELMO_HOME/brands/<id>/` instead. Always write
the full absolute path in commands (expand `~` yourself). Every field, default and rule:
[reference/brand-schema.md](reference/brand-schema.md). The worked example is
`${CLAUDE_PLUGIN_ROOT}/brands/digital-elmo` (read its `brand.json` and `voice.md` before starting).

Changing a brand only affects new reels: each reel keeps its own copy of the brand it was made with.

## 1. Interview (short, a few questions at a time)

1. Name, social handle, links (Instagram, TikTok, YouTube) and country (sets number formatting, e.g. `en-AU`).
2. Colours as hex codes. Ask for a main colour, a dark colour and a loud highlight; suggest the rest (alert, good, paper)
   to match and show the full set back as a table. Keep the key colour `#FF00FF` unless magenta is one of their colours,
   then pick another colour that never appears in their videos (for example `#00FF00`).
3. Fonts: a heavy headline font and a body font, from Google Fonts (all on Fontsource). Mono and accent can stay as the
   defaults. If they have no idea, keep the defaults (Inter Tight, Inter, JetBrains Mono, Anton).
4. End card: the verb before the keyword (`COMMENT` by default, e.g. `DM ME` or `TYPE`) and an optional sub-line.
5. Captions: all caps (default) or as spoken; words per chunk (3).
6. Brand words the transcriber gets wrong (product names, their name, slang) for `wordFixes`.

Pick the brand `id` from the name: lower-case, dashes (`jane-cooks`). If that folder already exists, ask before changing it
and keep a copy (`brand.json.bak`) of the old file.

## 2. Fonts the kit does not ship

The kit ships `inter-tight`, `inter`, `jetbrains-mono` and `anton`. For any other font, fetch its file into the brand
folder (Fontsource id = the family in lower case with dashes, e.g. `Space Grotesk` -> `space-grotesk`):

```
cd "<scratch folder>" && npm pack @fontsource/<id>
tar -xzf fontsource-<id>-<version>.tgz
```

Copy `package/files/<id>-latin-<weight>-normal.woff2` to `<brand>/fonts/` and set the font to
`{ "family": "<Family Name>", "weights": [<weight>], "file": "fonts/<id>-latin-<weight>-normal.woff2" }`. If the package
or weight does not exist, say so and offer the nearest weight or a similar font.

## 3. Voice guide from a transcript

Get one real transcript of the creator talking (30 seconds or more):
- a reel folder's `cut/words.json` or `cut/words.source.json`, or
- a clip of theirs: `node "${CLAUDE_PLUGIN_ROOT}/kit/tools/elmo.mjs" transcribe "<clip>" --out "<scratch folder>/words.json"`, or
- a transcript they paste.

Write `voice.md` in the same shape as the example brand's: a one-paragraph description of how they sound, 5 to 8 numbered
rules (sentence length, joining words, opinion or story, questions, positivity, how they open and how they ask for
comments), and 3 example lines. Base every rule on what the transcript shows; quote short phrases from it word for word
where they show a habit. Keep the defaults that fit them: complete spoken sentences that flow, never clipped fragments, drop
whole ideas to cut length, hook first, call to comment at the end. Show it to the user and adjust.

## 4. Face position (confirmed on a picture)

Ask for one of their usual clips (filmed the way they normally film). Draw the proposed face zone on a frame:

```
node "${CLAUDE_PLUGIN_ROOT}/kit/tools/elmo.mjs" brand face "<clip>" --zone 600,1230 --out "<scratch folder>/face-check.jpg"
```

The picture is the frame scaled to 1080 wide with the face zone shaded red and the caption row as a yellow line. Look at
it yourself (open the image), then adjust `--zone top,bottom` until the red box runs from the top of the hair to the chin
(include the shoulders if they gesture high), and move the yellow caption line with `--caption-y <row>` until it sits just
under the chin. Use `--at <seconds>` for
a frame where they are in their usual position. Show the final picture to the user and ask: "Is your face inside the red
box?" Only then write `layout.faceZone` (and `layout.captionY` if the caption line moved; keep `layout.cardZone.top` above
the face zone).

## 5. Write, check and switch

1. Write `<brand>/brand.json` (only the fields that differ from the defaults are needed, plus `id`, `name`, `handle`) and
   `<brand>/voice.md`.
2. Check it:
   ```
   node "${CLAUDE_PLUGIN_ROOT}/kit/tools/elmo.mjs" brand validate "<brand folder>"
   ```
   Fix every problem it lists. (Font files of the kit's own packages are only found once the kit packages are installed:
   if it reports those missing, run `/elmo-edit:setup` step 2, last row.)
3. Make it the active brand (new reels, carousels, overlays and scripts use it from now on):
   ```
   node "${CLAUDE_PLUGIN_ROOT}/kit/tools/elmo.mjs" brand use <id>
   ```
4. Show the look: make a two-slide test carousel (a `hook` and a `quote`, see `/elmo-edit:carousel`) in a scratch
   folder with `carousel images ... --brand <id>`, open the PNGs and show them. Adjust colours or fonts if the user wants.

To switch between brands later: `brand use <id>`. To use a brand for one job only, pass `--brand <id>` to the command.

## Long-form look (16:9 videos)

Landscape cards for long YouTube videos (`lf-name`, `lf-chapter`, `lf-bignum` ...) are drawn in the brand's own
long-form look (`longform.look` in brand.json). No look ships as anyone's default, so each person picks or designs one:

1. Show the six starting looks on a still from their own video (ask for one; without `--frame` a plain background is used):
   ```
   node "${CLAUDE_PLUGIN_ROOT}/kit/tools/elmo.mjs" looks preview --frame "<still.jpg>" --out "<scratch folder>/looks"
   ```
   Open `contact-sheet.png` and the single pictures and show them.
2. Save the one they pick into their brand, with any tweaks they ask for:
   ```
   node "${CLAUDE_PLUGIN_ROOT}/kit/tools/elmo.mjs" looks save look-c --brand <id> --set colours.accent=#FF3D7F
   ```
3. To build a look from their description or a YouTube video they like instead, read the settings and allowed values with
   `node "${CLAUDE_PLUGIN_ROOT}/kit/tools/elmo.mjs" looks describe`, write a look file (JSON) and save it the same way
   (`looks save "<look file>" --brand <id>`). Preview it on their still before saving.

`looks save` never changes the example Digital Elmo brand unless `--brand digital-elmo` is given.
