# Long-form edit, step by step

Every command runs from inside the edit folder (`cd "<edit folder>" && ...`) and uses the plugin's copy of the CLI.
`<brand>` is their brand id. `<TITLE>` is the `title` in edit.json. Camera names (`face`, `top`, `mic` ...) are the
ones you give in step 4. Times: see "Three clocks" in [edit-json.md](edit-json.md).

After each step, tell the person in one or two plain lines what it did and what it found. Before each slow step, say
how long it will take. Whenever you mention a file, give the full path of its folder and the file's name.

## Before step 1: settings, brand, look

Done in SKILL.md section 0: doctor, `prefs get`, own brand (not the example), `asked`, the edit folder beside the
footage. Their look is designed later, once their own footage can be used for it.

## Their look (when the brand has no `longform.look`)

Each person designs their own look; nobody gets another person's. Do this after step 7 (it needs a still from their
footage) and before step 13 (cards). The example brand never counts as their look.

1. A still from their own footage (the previews are upright and already colour-converted, so pick a camera that
   isn't flat log footage, or one that has its LUT applied):
   ```
   cd "<edit folder>" && mkdir -p looks && ffmpeg -v error -ss 60 -i proxy/face.mp4 -frames:v 1 looks/still.jpg
   ```
2. Six very different starting looks drawn over it (name card, chapter card and big numbers):
   ```
   cd "<edit folder>" && node "${CLAUDE_PLUGIN_ROOT}/kit/tools/elmo.mjs" looks preview --frame looks/still.jpg --out looks --brand <brand>
   ```
   Writes `looks/look-a.png` to `look-f.png` and `looks/contact-sheet.png` (all six, labelled). Look at the contact
   sheet yourself, open it for them (`open` on a Mac) and give the full folder path. Ask which one is closest.
3. Save the pick into their brand, with any tweaks they ask for (colour, font, motion, corner):
   ```
   cd "<edit folder>" && node "${CLAUDE_PLUGIN_ROOT}/kit/tools/elmo.mjs" looks save look-c --brand <brand> --set colours.accent=#FF3D7F --set positions.name=br
   ```
4. If they would rather describe it or share a YouTube video whose graphics they like: read every setting and its
   allowed values with
   ```
   node "${CLAUDE_PLUGIN_ROOT}/kit/tools/elmo.mjs" looks describe
   ```
   write a look file (JSON with those settings) to `looks/my-look.json` in the edit folder, and save it the same way:
   ```
   cd "<edit folder>" && node "${CLAUDE_PLUGIN_ROOT}/kit/tools/elmo.mjs" looks save looks/my-look.json --brand <brand>
   ```
   Then show them one real card in it: after the card plan exists (step 9), draw card 1 and lay it over the still:
   ```
   cd "<edit folder>" && node "${CLAUDE_PLUGIN_ROOT}/kit/tools/elmo.mjs" longform cards --only 1 --brand <brand>
   cd "<edit folder>" && ffmpeg -v error -i looks/still.jpg -ss 1.5 -i "cards/<the card 1 file>" -filter_complex "[0]scale=1920:1080[b];[b][1]overlay" -frames:v 1 looks/check.png
   ```

`looks save` refuses the example brand unless it is named on purpose: never save into it for someone else.

## Step 1. Inventory

```
mkdir -p "<edit folder>" && cd "<edit folder>" && node "${CLAUDE_PLUGIN_ROOT}/kit/tools/elmo.mjs" longform inventory "<footage folder>"
```

You can list several folders or files. It writes `inventory.json` and prints a table: each file, which camera shot
it, its length and what is special (filmed rotated, HDR, variable frame rate, might be flat log, 10-bit 4:2:2 which
is slower to process, no sound, 32-bit float sound, a 360 file, "looks like a test take", files joined into one
recording). Low-quality preview files cameras write (.LRV, .THM) are skipped.

- Tell them what you found in plain words ("Two cameras: the Sony face cam, 23 minutes, and an iPhone overhead,
  filmed upside down in HDR. One short test take before the real one, which I'll leave out.").
- A `Question:` line means a camera it has never seen. Ask it as printed. Save the answer to their gear (lists replace
  the whole value, so include what is there):
  ```
  node "${CLAUDE_PLUGIN_ROOT}/kit/tools/elmo.mjs" longform prefs learn gear.cameras '["Sony ZV-E10","iPhone","Canon R50"]' --note "seen in the inventory" --brand <brand>
  ```
  If it was filmed flat (log) and no colour file is saved for it, see step 3.
- 360 camera files (.insv, .osv): ask them to export a normal flat video from the camera's own app first.
- Never run the inventory over the edit folder itself (it would pick up the kit's own copies).

### Sound recorders (DJI Mic, RØDE, Zoom, RØDECaster files)

Known limit: the previews and the encoder expect every source to have a picture, and stop on a sound-only file. Wrap
each recorder's sound in a tiny black picture once (the sound is copied untouched; the original file is untouched):

```
cd "<edit folder>" && mkdir -p recorders && ffmpeg -v error -f lavfi -i "color=c=black:s=64x36:r=25" -i "<recorder file>" -map 0:v -map 1:a -c:v libx264 -tune stillimage -c:a copy -shortest recorders/mic.mkv
```

Use `recorders/mic.mkv` as that recorder's file in step 4. Never pick it as the `video` of a segment. `normalise` says
it isn't in the inventory: that is expected for these. If their `mic` setting is a name, call the recorder exactly that.

## Step 2. Join

```
cd "<edit folder>" && node "${CLAUDE_PLUGIN_ROOT}/kit/tools/elmo.mjs" longform join
```

Recordings a camera split into several files (GoPro by clip number then chapter, DJI splits) are joined into one file
each in `joined/`, by copying (no re-encoding), and `inventory.json` now points at the joined file. A `WARNING` about
a sound gap at a join: tell them where. "Nothing to join" is normal for most cameras. Separate takes (a camera that
stopped and started again) are not joined: they stay separate files.

## Step 3. Normalise (first pass)

```
cd "<edit folder>" && node "${CLAUDE_PLUGIN_ROOT}/kit/tools/elmo.mjs" longform normalise --brand <brand>
```

- Phone clips recorded at a changing frame rate get a steady-rate copy in `cfr/` (`<name>-cfr.mov`, large ProRes
  files) so picture and sound stay in sync. The original is untouched.
- 360 files stop it with a plain message (export flat first).
- `might be shot in a flat 'log' look`: ask once whether it was ("did you use S-Log, D-Log, Apple Log or a 'flat'
  profile?"). If yes and their gear has no colour file for that camera, they download their own (it can't be
  bundled): Sony https://pro.sony/ue_US/support-resources, DJI https://www.dji.com/lut, Samsung
  https://developer.samsung.com/mobile/samsung-log-video.html, Apple
  https://developer.apple.com/download/all/?q=Apple%20Log, GoPro https://gopro.github.io/labs/log/. Ask where they
  saved it and save the full path (no `~`), keyed by the family the inventory shows (`sony`, `iphone`, `android`,
  `dji`, `gopro`) or the exact `model` from inventory.json, keeping any colour files already saved:
  ```
  node "${CLAUDE_PLUGIN_ROOT}/kit/tools/elmo.mjs" longform prefs learn gear.luts '{"sony":"<full path to the .cube file>"}' --note "Sony face cam is S-Log3" --brand <brand>
  ```
  For a one-off camera, put the path in that camera's `lut` in edit.json instead.

Before edit.json exists this pass only makes the copies; the second pass in step 4 writes them into edit.json.

## Step 4. Line up by sound, then check for drift

1. **Pick the master**: the camera on the person talking that runs the whole time (usually the face cam). Every time in
   the edit is on its clock. Give every source a short name they recognise.
2. **Line up**, with each file from `inventory.json` (`file`, the joined one when joined; leave test takes out):
   ```
   cd "<edit folder>" && node "${CLAUDE_PLUGIN_ROOT}/kit/tools/elmo.mjs" longform init --master face="<face cam file>" --cam top="<overhead file>" --cam mic=recorders/mic.mkv --title "<TITLE>"
   ```
   Each camera prints how sure the line-up is:
   - **above 20**, "I'm sure of it": good.
   - **8 to 20**, "only fairly sure": check by eye after step 7: a sharp sound (a clap, a tap, a lid snapping) should
     land at the same yellow `M` time on both cameras' contact sheets. If it is off, fix that camera's `offset` in
     edit.json by hand (master time of its first frame) and run `drift` again.
   - **below 8**, it stops: the two may not share the same sound. Ask if they know where it starts (a clap, a "3, 2,
     1"), then run again with `--offset top=<seconds>`, or `--force` and check by eye.
   - A camera with no sound always needs `--offset <name>=<seconds>`.
   - A second take from the master camera is its own name (`face2`) with `--offset face2=<seconds>`: it doesn't
     overlap the first take, so it can't be lined up by sound against it. Work the start out from the clocks in
     inventory.json (`timecode`, `startTime`) or the first take's length plus the gap, and check it by eye.
   `init` writes a fresh edit.json each time: never re-run it after the story edit has started.
3. **Frame rate and size**: `init` takes them from the master camera: the standard rate nearest its own (29.97 is
   written `"30000/1001"`, 23.976 `"24000/1001"`, 59.94 `"60000/1001"`, whole rates stay numbers) and its own size (an
   upright master gets a 1920 x 1080 frame). Change them only for a different delivery size; never upscale. Do this
   before step 9.
4. **Normalise again** so edit.json picks up the steady copies (`cfr`), the camera family and their colour files (`lut`):
   ```
   cd "<edit folder>" && node "${CLAUDE_PLUGIN_ROOT}/kit/tools/elmo.mjs" longform normalise --brand <brand>
   ```
5. **Drift** (a recorder or phone whose clock runs slightly fast or slow, so it slides out of sync over a long take):
   ```
   cd "<edit folder>" && node "${CLAUDE_PLUGIN_ROOT}/kit/tools/elmo.mjs" longform drift
   ```
   Checks every 60 s along each camera. "No drift" is the usual answer. "Drifts N ms ... I'll correct it" saves a
   `speed`; "wanders ... piece by piece" saves `anchors`; "One recording lost about N s of sound around M:SS" (a
   recorder dropped a moment of sound) saves two `anchors` at that moment. Checks where the sound didn't match are
   left out and named. Add `--cam mic` to check one source only, `--every 10` for a closer look.

## Step 5. Clean the sound and pick the mic

```
cd "<edit folder>" && node "${CLAUDE_PLUGIN_ROOT}/kit/tools/elmo.mjs" longform clean --brand <brand>
```

Measures every source. Only sound that clips (distorts because it was too loud) is repaired, into `clean/<name>.wav`
(a gentle repair, using a camera's quieter backup channel when it has one); clean sound is left alone. It writes
`mics.json` and `edit.mic`, and says which mic it picked and why (or, if their `mic` setting names one, that one).
Pass that line on.

**One mic per moment.** Segments without their own `audio` use `edit.mic` (step 9). Never mix two mics in one segment unless
they are lined up to the sample: lining up by sound is only about 10 ms accurate and phone clocks wander a little more,
so two mics together double the voice into an echo. If the person asks why: "Two microphones a few thousandths of a
second apart make your voice sound doubled, like an echo, so I use one at a time."

## Step 6. Transcribe (accurate model)

```
cd "<edit folder>" && node "${CLAUDE_PLUGIN_ROOT}/kit/tools/elmo.mjs" longform transcribe --brand <brand>
```

Transcribes the master camera's (cleaned) sound with the careful `large-v3-turbo` model, a few minutes for 20
minutes of footage. Add `--language <code>` if it is not their brand's language (`--language auto` to detect).

- Model missing (it says so and stops): ask before downloading it (1.5 GB, once), using the command in the setup
  skill's section 6a, then run this step again.
- Writes `words.json` (every word with master times), `transcript.txt` and `dropped.json`. Speech models invent text
  over silence ("Thank you.", the same line again and again during a long wait); those lines are removed and listed in
  `dropped.json`. Skim it: a line they really said twice (a retake) can be dropped as a repeat; if a real line was
  dropped, tell the person and plan the cuts from what they actually said.
- Read `transcript.txt` from start to finish before planning.
- A `WARNING` about very few words, or a stop: the sound may be the wrong track or mostly silent. Check the master's
  sound before going on.

## Step 7. Previews and contact sheets

```
cd "<edit folder>" && node "${CLAUDE_PLUGIN_ROOT}/kit/tools/elmo.mjs" longform proxies
cd "<edit folder>" && node "${CLAUDE_PLUGIN_ROOT}/kit/tools/elmo.mjs" longform sheets
```

- `proxies`: a 720p quick-to-scrub copy of each camera in `proxy/` (upright, HDR converted). Phone footage uses the
  Mac's hardware and is quick; 10-bit 4:2:2 camera footage (many Sony bodies) can't use it and takes a while (about
  8 minutes for 23 minutes of footage on a fast Mac).
- `sheets`: grids of 20 thumbnails (5 x 4), one every 2 seconds, in `sheets/<camera>-NNN.jpg`. Each thumbnail shows
  that camera's own clip time in white and, on cameras other than the master, the master time in yellow (`M`).
  `--every 2` is the default (keep it for the privacy scan); `--cam top` makes one camera's sheets only.
- **Read every sheet** of every camera yourself (they are images). This is how you see the footage: who is where,
  which camera shows the hands, what happens when, what is private. Check orientation: on an overhead camera, hands
  should come in from the bottom of the picture.

## Step 8. Colour match (when `colourMatch` is `auto` and there are two or more cameras)

```
cd "<edit folder>" && node "${CLAUDE_PLUGIN_ROOT}/kit/tools/elmo.mjs" longform match --ref face --box 0.4,0.1,0.2,0.2 --brand <brand>
```

`--ref` is the camera the others should match (the face cam). `--box x,y,w,h` (each 0 to 1 of the picture) must sit
on something neutral (a white or grey wall, a sheet of paper; not pure white) in the same place in both cameras'
pictures: pick it from the contact sheets. It saves each camera's `match` in edit.json; running it again replaces it.
A warning that a spot is too bright or too far off: try another spot. No shared neutral spot: skip it and say so.
When the setting is `off`, the tool says so and changes nothing. A wrapped sound recorder has no picture to match;
ignore what it says about it.

## Step 9. Story edit (you)

### 9a. Gentle pause cuts on the master

```
cd "<edit folder>" && node "${CLAUDE_PLUGIN_ROOT}/kit/tools/elmo.mjs" cut plan "<the master's file from edit.json>" --words words.json --out cut/cutlist.json
```

Removes only pauses over half a second (padded), measured from the sound itself, and prints each cut with its time,
length and the words either side. Already tight: plan again with `--trim-only` (keeps the whole take, only the
silence before the first word and after the last goes). Retakes and false starts: list them for the plan check;
after a yes, split the segment around the retake in `cut/cutlist.json` (times snapped to the frame grid) and add a
`removed` entry with `"reason": "retake"`. `cut show cut/cutlist.json` prints the list again. Do not run `cut render`:
long-form builds its own sound.

### 9b. Segments from the cut list

```
cd "<edit folder>" && node "${CLAUDE_PLUGIN_ROOT}/kit/tools/elmo.mjs" longform segments --cutlist cut/cutlist.json
```

Replaces the segments with the master's kept stretches (master camera picture and sound, snapped to the frame grid).

### 9c. Plan the video in edit.json

Write the story into edit.json by hand ([edit-json.md](edit-json.md) has every field):

- **Sound**: leave `audio` out and every segment uses `edit.mic`; set `audio` only where a moment needs another mic.
- **Cameras**: split a segment where the picture should change camera (same master time either side, so the sound
  runs on with no gap). Face cam for talking to camera and reactions; the overhead or a second angle when the hands
  or the product matter; hold each shot at least 3 to 4 seconds; switch on a sentence or an action. A switch in the
  middle of a sentence is fine: the sound is one continuous piece.
- **Layouts**: `pip` (the face in a corner over the overhead) when both matter at once; `split` for two angles side by
  side.
- **Dead time** (waiting for a download, sign-ins, someone leaving the room), per `deadTime`:
  `skip-card`: end the segment before the wait and start the next after it, and add a skip at the join
  (`"skips": [{ "at": <edit time of the join>, "label": "20 minutes later" }]`, an honest label);
  `cut`: just leave the wait out; `timelapse`: keep the wait as its own segment with `"speed": 8` or more, so it
  lasts 5 to 10 seconds (no voice there; music plays on).
- **Cold open**: list the later moment's segment first, then the story from the start; segments play in the order
  they are listed. Using the same stretch twice (the cold open and again in its place) is allowed: the encoder warns
  so it's never by accident.
- **Upright phone footage** in the wide frame: the encoder applies their `uprightFit` setting to every upright picture
  without its own `fit`. For `side`, add `"fit": "side", "fitWith": "<other camera>"` to those segments. For `track`
  (Mac only), run the face tracker on that stretch of the phone clip (clip time) and paste its output as `trackPoints`:
  ```
  swift "${CLAUDE_PLUGIN_ROOT}/kit/tools/vision/track.swift" "<phone file>" <clip start> <clip end> face 0.5
  ```
- **Push-ins**: per `movement`, on full-frame segments that have no zoom or layout yet:
  ```
  cd "<edit folder>" && node "${CLAUDE_PLUGIN_ROOT}/kit/tools/elmo.mjs" longform movement --brand <brand>
  ```
  Use it for single-camera videos and long single-camera stretches; a busy multicam cut already moves. A one-off
  for this video only: `--level none|subtle|lively`.
- **Chapters**: `chapters` in edit time, plain and specific titles, first at 0, at least 3, each 10 s or more.
- **Cards** (`cardPlan`, edit time; props in [../../reel/reference/components.md](../../reel/reference/components.md)):
  `lf-name` near the start (who they are), `lf-chapter` at chapter starts, `lf-spec`, `lf-bignum`, `lf-compare`,
  `lf-price` (always with its source), `lf-callout` (x, y on the 1920 x 1080 frame of the edit, pointing at the thing),
  `lf-correction` when they say something wrong on camera (keep them saying it, put the right fact on screen), and
  `lf-endscreen` for the last 10 to 20 seconds (solid, with spaces for YouTube's end-screen elements). Short (3 to 6
  s), never over the face, never two in the same corner at once. Facts on cards come from the transcript or a source,
  never from guesswork; the fact-check in step 11 checks every one.
- **Music** (per `music`): with `own`, ask which of their tracks to use if you don't know, and lay beds in `music`
  (edit time, `from` = where in the track to start). With `none`, no beds. Sound effects are optional and sparing
  (`sfx`, e.g. a soft whoosh on a time skip; `node "${CLAUDE_PLUGIN_ROOT}/kit/tools/elmo.mjs" sfx list` shows them).

Check the result:

```
cd "<edit folder>" && node "${CLAUDE_PLUGIN_ROOT}/kit/tools/elmo.mjs" longform show
```

It prints every segment's edit start, camera, master range and sound, and the total length (and stops with a plain
message if a segment is out of order, too short or names an unknown camera). Use it to turn master times into edit
times for cards, skips, music and chapters.

## Step 10. Privacy scan (you)

Go through every contact sheet of every camera (one picture every 2 seconds) looking for anything private: box labels
with IMEI or serial numbers, account emails and names, passwords and codes, Wi-Fi names, notifications and messages,
contact names, home addresses, other people's faces if they didn't agree, card numbers. For each, add a blur:

```
"blurs": [{ "cam": "top", "from": 41.0, "to": 47.5, "box": [0.62, 0.70, 0.20, 0.12] }]
```

`from`/`to` are that camera's clip time (the white time on its sheet), padded a second either side; `box` is x, y,
width, height as 0 to 1 of the upright picture, with a margin. Something that moves gets a bigger box or several
blurs. List every blur for them in plain words ("0:41 to 0:47, overhead: the IMEI on the box label"), using edit
times. After the draft, look at a frame at every blur to check it covers the thing.

## Step 11. Fact-check (independent agent)

Before any card is drawn, give a fresh agent (the Agent tool) every on-screen line: card texts, numbers, specs,
prices with their sources, chapter titles, corrections, plus the video's topic. Ask it to check each line against
primary sources and return pass, fix (with the right wording) or fail, with a source for each. Give it the lines, not
your own conclusions. Apply its fixes; anything it cannot support comes off the screen. Also ask it to flag wrong
claims the person makes on camera: those become `lf-correction` cards.

## Step 12. Plan check (when `review` is `plan+draft` or `plan`)

One message with:

1. The cut list: every cut with its time, length and the words either side (`cut show cut/cutlist.json`), plus every
   stretch you removed for dead time or retakes, and any you chose not to cut.
2. Cameras: which camera (and layout) for each stretch, in edit time ("0:00 to 1:12 face cam; 1:12 to 3:40 overhead
   with you in the top-right corner").
3. Dead time: what was skipped, cut or sped up, with the skip-card wording.
4. Blurs (from step 10).
5. Cards as a table: time, card, text, fact-check result.
6. Music: track, from and to, and whether it dips under speech.
7. Chapters.
8. Anything you need from them (a fact to confirm, which music, a missing file).

Say what this stop saves: changing anything here costs nothing; after the 4K render it costs the whole render again.
Wait for OK. A change that goes against a saved setting: apply it and `prefs learn` (SKILL.md). With `review` `draft`
or `none`, skip this message and carry on.

## Step 13. Cards, music levels, draft

```
cd "<edit folder>" && node "${CLAUDE_PLUGIN_ROOT}/kit/tools/elmo.mjs" longform cards --brand <brand>
cd "<edit folder>" && node "${CLAUDE_PLUGIN_ROOT}/kit/tools/elmo.mjs" longform music-level
cd "<edit folder>" && node "${CLAUDE_PLUGIN_ROOT}/kit/tools/elmo.mjs" longform encode --draft --brand <brand>
```

- `cards` draws every `cardPlan` card and every skip as a short transparent clip in `cards/` (`NN-<type>-<hash>.mov`)
  in their look and fills `edit.cards`. Unchanged cards are reused; `--only 3` redraws card 3 only. "This brand has no
  long-form look yet": run "Their look" above first.
- `music-level` sets each bed's `db` from the track's own loudness where it starts, so it sits under the voice (beds
  with `"lockDb": true` keep their number). Skip it with no music.
- `encode --draft` writes `<TITLE> - DRAFT.mp4` (1920 x 1080, quick quality) in the edit folder. About 10 minutes for
  an 11-minute video on a fast Mac: run it in the background and say so. Read every `WARNING` it prints.
- Look at frames from the draft (`ffmpeg -v error -ss <seconds> -i "<TITLE> - DRAFT.mp4" -frames:v 1 <scratch>/f.jpg`)
  at card moments, every blur, camera switches and layouts, and the first overhead shot (hands from the bottom).
- With `review` `none` there is no draft: go to step 15, then run step 14's `qa` on the final.

## Step 14. QA on the draft, then the draft stop

```
cd "<edit folder>" && node "${CLAUDE_PLUGIN_ROOT}/kit/tools/elmo.mjs" longform qa --brand <brand>
```

Listens to the finished draft with the accurate model and writes `qa.json` and `words.final.json` (the finished mix's
words in edit time, used for the subtitles).

- **Leftover half-words at cuts** (a fragment like "...ian gets you" left where a line was trimmed; speech-model word
  times can run up to a second early, so a word-snapped cut can keep a tail): move that segment's edge past the
  fragment (snapped to the frame grid), re-draft, run `qa` again. Catching it here costs a 10-minute draft; after the
  4K final it costs the whole final again.
- **End screen**: it must be solid. "See-through in the middle": fix the end card (the kit's `lf-endscreen` is solid;
  a hand-made clip must be too) and re-draft.
- **Draft stop** (when `review` is `plan+draft` or `draft`): give the full folder path and `<TITLE> - DRAFT.mp4`, say
  what you checked (QA clean, blurs cover, cards placed) and wait for OK. With `plan`, go straight on.

## Step 15. Final, subtitles, chapters

```
cd "<edit folder>" && node "${CLAUDE_PLUGIN_ROOT}/kit/tools/elmo.mjs" longform encode --brand <brand>
cd "<edit folder>" && node "${CLAUDE_PLUGIN_ROOT}/kit/tools/elmo.mjs" longform subs --words words.final.json --final
```

- `encode` writes `<TITLE> - FINAL.mp4` at `width` x `height`. Slow: an 11-minute 4K video took about 48 minutes on a
  fast Mac, longer on a laptop. Run it in the background, say how long, and never start a second render of the same
  edit meanwhile. If ffmpeg crashes partway, run it again.
- If the edit changed after the draft's QA (or there was no draft), first run
  `cd "<edit folder>" && node "${CLAUDE_PLUGIN_ROOT}/kit/tools/elmo.mjs" longform qa --file "<TITLE> - FINAL.mp4" --brand <brand>`
  so `words.final.json` matches the final.
- Fix misheard names in `words.final.json` before `subs`. `subs` writes `<TITLE>.srt` (upload it in YouTube Studio
  under Subtitles) and `<TITLE> - chapters.txt` (paste it into the description; YouTube turns it into chapters). A
  `WARNING` about chapters (fewer than 3, first not at 0:00, one under 10 s): fix `chapters` and run `subs` again.
- Pull 4 to 6 frames from the final and look at them. Then list what was made (with the folder path), what you
  checked, and anything you could not check.

## Step 16. Short-form suggestions

Suggest as many moments as their `shortForm.count`: each 20 to 60 seconds of the finished video that stands on its
own, with a strong first line and a payoff. A table: number, edit time from and to, the opening line, and why it
works (the hook, the surprise, the useful tip). They pick. For each pick:

```
cd "<edit folder>" && node "${CLAUDE_PLUGIN_ROOT}/kit/tools/elmo.mjs" longform clip --from 312.4 --to 351.0 --name hinge-test --brand <brand>
```

Writes `shorts/<name>/source.mkv` (1080 x 1920, lossless, following the face on the master camera and the most
interesting area on the others, with the master's clean sound) and a small `reel.json`. Time-lapses and b-roll in
that range are left out (it says so). Not on a Mac: add `--mode center` (crops the middle). `--force` replaces a clip
of the same name. Then hand each one to `/elmo-edit:reel` with the file `<edit folder>/shorts/<name>/source.mkv`
(its first step makes the reel folder beside it). "Give me 10 next time": `prefs learn shortForm.count 10`.

## Step 17. ASMR reel (per `asmr`)

`never`: skip it. `ask`: ask once for this video. `when-quiet`: go ahead.

1. Pick the picture camera (the one that shows the hands, usually the overhead) and ONE microphone for the whole reel
   (the source that hears the handling best, often that same camera). Find the quiet:
   ```
   cd "<edit folder>" && node "${CLAUDE_PLUGIN_ROOT}/kit/tools/elmo.mjs" asmr plan --cam top --audio top --brand <brand>
   ```
   Writes `asmr/quiet.json`: talk-free stretches in master time (with a quarter second to spare each side) and the
   total seconds.
2. **30 seconds or more**: write `asmr/asmr_plan.json` (format in [edit-json.md](edit-json.md)): shots inside the quiet
   stretches, each about 1.5 to 6 seconds, the best handling moments from the contact sheets (peel, lid, unwrap,
   taps), in story order, 30 to 60 seconds in all; window points that keep the hands in the upright crop; a `steady`
   box on bare table if the phone's colour pumps, else `null`.
   ```
   cd "<edit folder>" && node "${CLAUDE_PLUGIN_ROOT}/kit/tools/elmo.mjs" asmr render --plan asmr/asmr_plan.json --draft
   cd "<edit folder>" && node "${CLAUDE_PLUGIN_ROOT}/kit/tools/elmo.mjs" asmr check "<TITLE> ASMR - DRAFT.mp4"
   ```
   The draft (540 x 960) takes a minute or two. `check` lists any talking it hears ("You can hear talking at
   0:37-0:38, cut it?"): shorten or drop those shots and render again. Show them the draft (folder path and name),
   then the final (1080 x 1920) and check it too:
   ```
   cd "<edit folder>" && node "${CLAUDE_PLUGIN_ROOT}/kit/tools/elmo.mjs" asmr render --plan asmr/asmr_plan.json
   cd "<edit folder>" && node "${CLAUDE_PLUGIN_ROOT}/kit/tools/elmo.mjs" asmr check "<TITLE> ASMR - FINAL.mp4"
   ```
   **Light touch only**: the render only evens out the peaks and sets the loudness. Never add noise removal, gates,
   high-pass filters or mono, and never switch microphones between shots: that made the sound watery, choppy and
   uneven when it was tried. No music, no text.
3. **Under 30 seconds**: the plan step says so, per `talkOver`.
   - `skip`: tell them, plus the tip for next time (do one silent pass of the unboxing before the talking take, and
     lock the phone's exposure and white balance).
   - `separate`: offer to take their voice out of the handling moments. On a yes (the tool must be installed: if it
     says none is set up, offer setup section 6a), take that microphone's sound (its `clean/<name>.wav` if there is
     one, otherwise its file) and remove the voice:
     ```
     cd "<edit folder>" && mkdir -p asmr && ffmpeg -v error -i "<that source's sound file>" -vn -ar 48000 -c:a pcm_s24le asmr/top-sound.wav
     cd "<edit folder>" && node "${CLAUDE_PLUGIN_ROOT}/kit/tools/elmo.mjs" separate asmr/top-sound.wav --out asmr --brand <brand>
     ```
     It writes `asmr/top-sound-novoice.wav` (Demucs takes about 8 seconds per minute of sound, Audio Separator about
     a minute per minute). Copy edit.json to `edit-asmr.json` in the edit folder and add one camera to the copy:
     `"top-novoice"` with the same `file`, `offset` (and `speed`/`anchors`) as `top`, and
     `"audio": "asmr/top-sound-novoice.wav"`. Then find the quiet again with the copy, write the shot list with
     `"audio": "top-novoice"`, and render and check as in point 2, always with `--edit edit-asmr.json`:
     ```
     cd "<edit folder>" && node "${CLAUDE_PLUGIN_ROOT}/kit/tools/elmo.mjs" asmr plan --edit edit-asmr.json --cam top --audio top-novoice --brand <brand>
     cd "<edit folder>" && node "${CLAUDE_PLUGIN_ROOT}/kit/tools/elmo.mjs" asmr render --edit edit-asmr.json --plan asmr/asmr_plan.json --draft
     ```
     Run `asmr check` on every render: voice removal can leave traces of words. The voice-free sound is only for the
     ASMR reel, never the long video. Still too little: say so and give the tip.
