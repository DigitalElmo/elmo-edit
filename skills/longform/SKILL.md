---
name: longform
description: Edit a long-form YouTube video (16:9, one camera or several, with or without separate sound recorders) from raw footage into a finished video in the creator's own look - cameras lined up by sound, clean sound, an accurate transcript, a story edit with camera switches, privacy blurs, fact-checked cards, music, subtitles and chapters - plus short-form clip suggestions and an ASMR reel from the same shoot. Use when the user says "edit my YouTube video", "long-form edit", "edit this unboxing", "multicam edit", "edit my podcast video", "I filmed with a face cam and overhead", "face cam and overhead", "sync my cameras", "make a YouTube video from this footage", or gives a folder of footage for a long video. Not for short vertical reels (that is /elmo-edit:reel).
---

# Edit a long-form video

You turn a shoot (any setup: phone only, a mirrorless face cam plus an overhead phone, GoPro, DJI, separate mics) into
`<TITLE> - FINAL.mp4`, `<TITLE>.srt` (subtitles) and `<TITLE> - chapters.txt` in an edit folder, then suggest short
clips and, when there is enough quiet handling sound, an ASMR reel. The kit does the heavy lifting, one step at a time;
your job is the story edit, the checks and talking to the person in plain words.

Read before you start: [reference/steps.md](reference/steps.md) (every step command by command, what it writes, what to
check and what to say), [reference/settings.md](reference/settings.md) (every saved setting and the step that uses it),
[reference/edit-json.md](reference/edit-json.md) (every edit.json field the tools read) and, for card props,
[../reel/reference/components.md](../reel/reference/components.md) (the `lf-` cards).

## Non-negotiables

1. **Settings first, never re-ask.** Read the saved settings before anything else. Never ask about something that is
   saved. If the person changes a setting during the edit, apply it, save it with `prefs learn ... --brand <brand>` and say so in one line.
   Only ask when something new turns up (a camera the kit has never seen, not enough quiet sound for ASMR).
2. **The original clips are never changed, moved or re-encoded.** Everything the kit makes goes in the edit folder.
3. **Their own look.** Cards use the person's own long-form look. The example brand counts as "no look yet": they
   design their own before any card is drawn. Never reuse another person's look.
4. **One mic per moment.** Every segment uses one sound source (normally the mic `clean` picked). Never blend two mics
   unless they are lined up to the sample: two mics a few milliseconds apart double the voice into an echo.
5. **Every on-screen line is fact-checked by an independent agent** before cards are drawn. Never invent a fact.
6. **Privacy scan** of every camera every 2 seconds; every blur is listed for the person.
7. **Review stops follow their `review` setting.** Never start the big final render before the stops they chose.
8. **QA the finished mix** (`qa`) before calling anything final: it catches half-words left at cuts.
9. **Plain English.** The person may not know what a codec, LUT or frame rate is: explain any such word in one line.
   Whenever you point to a file, give the **full path of the folder** it is in and name the file.
10. **One render at a time per edit.** Long renders run in the background; say how long they take. Paid services:
    never without a yes for that job.
11. **Mac only for now.** Face tracking needs a Mac, and the first Windows test run (Dec 2026) found long-form problems
    there (cards missing, ASMR sound drifting). On Windows, say plainly that long-form isn't supported yet before starting;
    reels, scripts, carousels and overlays work on Windows.

## How to run the kit

Every long-form step runs from inside the edit folder with the plugin's copy of the CLI, and reads and writes
`edit.json` (and `inventory.json`) in that folder. Quote every path (folders often contain spaces):

```
cd "<edit folder>" && node "${CLAUDE_PLUGIN_ROOT}/kit/tools/elmo.mjs" longform <step> ... --brand <brand>
```

`<brand>` is their brand id (the folder name under `~/.elmo-edit/brands/`). Pass `--brand` on every step that reads
settings or the look. Each step writes its own file, so an edit can stop and pick up again at any step. If a step
fails, it says why in plain words: fix that and run the same step again (ffmpeg sometimes crashes on very long jobs;
just run it again). If a tool is missing, run `/elmo-edit:setup` (or
`node "${CLAUDE_PLUGIN_ROOT}/kit/tools/elmo.mjs" doctor --json`) and come back.

## 0. Before you start

1. **Check the computer.** `node "${CLAUDE_PLUGIN_ROOT}/kit/tools/elmo.mjs" doctor --json`. The long-form lines
   (`accurateModel`, `swift`, `videotoolbox`, `separator`, `luts`) are advisory; mention only the ones this edit needs.
2. **Find their brand, then read the settings.** Their brand id is `activeBrand` in `~/.elmo-edit/config.json` (or
   the brand they name). The long-form commands print no warning about brands, so decide it yourself:
   - **No brand of their own**: `config.json` is missing, has no `activeBrand`, or says `digital-elmo`. Then the kit
     falls back to the example brand that ships with it (`digital-elmo`, the plugin author's own channel and look).
     Unless they are Digital Elmo, treat that as no brand and no look: their settings and their look must live in a
     brand of their own. Say so plainly, run `/elmo-edit:brand`, then come back.
   - Then read the settings:
     ```
     node "${CLAUDE_PLUGIN_ROOT}/kit/tools/elmo.mjs" longform prefs get --brand <brand>
     ```
   - `prefs set` or `prefs learn` stopping with "Your active brand is the example Digital Elmo brand ... I won't change
     its settings": they are still on the example. Make their own brand with `/elmo-edit:brand` and run it again with
     `--brand <their brand>`. Never add `--brand digital-elmo` to get past it unless they really are the example's
     owner. Always pass `--brand <brand>` on `prefs set` and `prefs learn`.
   - `"asked": false`: the once-only questions have not been asked. Run the setup skill's section
     **"6. Long-form editing (asked once)"** now (in `/elmo-edit:setup`), exactly as written there, except its Look
     row: the look is designed in this edit after step 7, on a still from this footage. Then carry on. Do not ask
     them again in a later edit.
   - Otherwise: use the saved answers. Tell them in one or two lines what you will do ("I'll replace dead time with a
     small time-skip card, show you the plan and a 1080p draft before the full-size render, and suggest 5 short clips").
3. **Look check.** Their brand.json needs a `longform.look`. If it has none, run the look designer once a still from
   their own footage exists (after step 7): see "Their look" in [reference/steps.md](reference/steps.md).
4. **Footage, title, edit folder.** Ask for the footage folder (or files) and a working title if you do not have them.
   Make the edit folder **beside** the footage folder, not inside it (the inventory looks through folders all the way
   down): footage in `~/Videos/Desk tour` gives an edit folder `~/Videos/Desk tour-edit`. Tell them its full path.

## The 17 steps

Commands below are short; [reference/steps.md](reference/steps.md) has every flag, what each step writes and what to
check. `L` stands for `cd "<edit folder>" && node "${CLAUDE_PLUGIN_ROOT}/kit/tools/elmo.mjs" longform`.

1. **Inventory.** `L inventory "<footage folder>" --brand <brand>`: a plain table of every file (which camera, length, anything special)
   and `inventory.json`. Compare the cameras with their saved gear: ask once only about a file their gear clearly
   doesn't cover (then add it to their gear); never re-ask a saved camera. Sound recorders are fine as they are: they
   become sound-only sources in step 4.
2. **Join.** `L join`: recordings the camera split into several files (GoPro, DJI) become one file in `joined/`,
   without re-encoding. Tell them about any sound gap it reports at a join.
3. **Normalise.** `L normalise --brand <brand>`: steady-rate copies of phone clips with a changing frame rate (in
   `cfr/`), their own colour file (LUT) for flat "log" footage, and a plain refusal for 360 files (export them flat
   from the camera's app first). LUTs are never bundled: they download their own from the camera maker.
4. **Line up by sound.** `L init --master face="<file>" --cam top="<file>" --title "<TITLE>"` (one `--cam` per extra
   camera or recorder; `init` takes the frame rate and size from the master), run `L normalise --brand <brand>` again so
   edit.json picks up the steady copies and LUTs, then `L drift` for separate recorders and phones. Confidence: above
   20 is good, 8 to 20 means check by eye, below 8 stops (ask where it starts, then `--offset`). One long take per
   master: a second take from the master camera is not transcribed or cut automatically (steps.md, step 4).
5. **Clean the sound.** `L clean --brand <brand>`: repairs only sound that clips, picks the mic per their `mic` setting
   and says which and why (`mics.json`, `edit.mic`).
6. **Transcribe.** `L transcribe --brand <brand>` with the accurate model: `words.json`, `transcript.txt` and
   `dropped.json` (lines the speech model invented over silence, removed). Read the whole transcript.
7. **Previews and contact sheets.** `L proxies`, then `L sheets`: grids of thumbnails every 2 seconds with the time on
   each (wider for very long clips: say the spacing). Read every sheet yourself: they are how you see the footage.
8. **Colour match** (if `colourMatch` is `auto` and there are two or more cameras): `L match --ref face --box x,y,w,h --brand <brand>`.
9. **Story edit (you).** Gentle pause cuts on the master
   (`cd "<edit folder>" && node "${CLAUDE_PLUGIN_ROOT}/kit/tools/elmo.mjs" cut plan "<master file>" --words words.json --out cut/cutlist.json`),
   `L segments --cutlist cut/cutlist.json`, then plan cameras, layouts, dead time (per `deadTime`), the opening (a
   cold open works: list that segment first, steps.md 9c), upright footage (per `uprightFit`), `L movement --brand <brand>` (per `movement`), chapters, cards (`cardPlan`) and
   music (per `music`). Check with `L show`.
10. **Privacy scan (you).** Every sheet of every camera: labels, IMEI and serial numbers, emails, passwords, Wi-Fi
    names, notifications, contact names, addresses → `blurs`. List every blur for them.
11. **Fact-check.** An independent agent checks every on-screen line (cards, chapter titles, corrections, prices)
    against sources. Fix or drop anything it cannot support.
12. **Plan check** (if `review` is `plan+draft` or `plan`): the cut list with the words either side of every cut, the
    camera for each stretch, blurs, cards, music and chapters, in one message. Wait for OK.
13. **Cards, music, draft.** Always `L cards --brand <brand>` and `L music-level`. Then, only when `review` is
    `plan+draft` or `draft`, `L encode --draft --brand <brand>` (1080p, about 10 minutes for an 11-minute video on a
    fast Mac). With `plan` or `none` there is no draft: they chose to skip it.
14. **QA.** `L qa --brand <brand>`: listens to the finished draft for half-words left at cuts, checks the end screen
    is solid, and after a drift fix you check lip sync near the start, middle and end. Fix, re-draft, re-check. Then
    the **draft stop**: give the full folder path and the draft's name and wait for OK. With `plan` or `none`, run
    `qa` on the final instead (`--file "<TITLE> - FINAL.mp4"`) after step 15.
15. **Final.** `L encode --brand <brand>` (at the master camera's own size: 4K from a 4K camera, 1080p from a 1080p
    one; a 4K final takes roughly 4 to 5 times the video's length on a fast Mac, longer on a laptop), then
    `L subs --words words.final.json --final` for the subtitles and chapters.
16. **Short-form suggestions.** As many as `shortForm.count`, each with the moment, the opening line and why it works.
    For each one they pick: `L clip --from <s> --to <s> --name <name> --brand <brand>`, then hand it to `/elmo-edit:reel`.
17. **ASMR reel** (per `asmr`): `asmr plan`, you write the shot list, `asmr render --draft`, `asmr check`, then the
    final render. Under 30 seconds of quiet: offer voice removal per `talkOver`. One mic, light touch only.

## When they change a setting mid-edit

Apply the change, then save it so the next edit starts there, and say so in one line:

```
node "${CLAUDE_PLUGIN_ROOT}/kit/tools/elmo.mjs" longform prefs learn deadTime cut --note "said: just cut the waiting, no cards" --brand <brand>
```

"Saved: from now on I'll just cut dead time. If that was only for this video, say so and I'll put it back." (Putting it
back is `prefs set <key> <old value> --brand <brand>`.) [reference/settings.md](reference/settings.md) maps the usual wording ("no
music", "stop zooming", "skip the draft") to the setting and value. A one-off content choice ("no music in the intro of
this one") is not a setting: do it without saving.

## Talking to the person

- Before each long step, say what it does and how long it takes, in one line. After it, say what it found.
- Explain words like these the first time they come up: frame rate (how many pictures per second), log footage (filmed
  flat and grey so a colour file can bring it back), LUT (that colour file), sync (lining the cameras up by sound),
  clipping (sound so loud it distorts), proxy (a small quick-to-scrub copy).
- Folders: always the full path of the folder, then the file name, e.g. "In `~/Videos/Desk tour-edit` you'll find
  `Desk tour - DRAFT.mp4`." Expand `~` to their real home folder when you show it.
- When you finish: list what was made (with folders), what you checked, and anything you could not check and why.
