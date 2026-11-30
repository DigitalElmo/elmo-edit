---
name: setup
description: Set up Elmo Edit on this computer - check and install what it needs (Node, ffmpeg, the HyperFrames renderer and its browser, a transcription engine, the HyperFrames skills), run a short demo edit to prove it works, then point to brand setup. Use when the user says "set up elmo edit", "install elmo edit", "elmo edit setup", "check my setup", "is everything installed", or when an Elmo Edit command fails because something is missing.
---

# Set up Elmo Edit

Speak plainly: the user may not know what ffmpeg or a CLI is. For each missing piece, say what it does in one line
("ffmpeg is the video engine that cuts and encodes the reel"), then ask before installing anything.

## 1. Check

```
node "${CLAUDE_PLUGIN_ROOT}/kit/tools/elmo.mjs" doctor --json
```

If `node` itself is missing, the command cannot run: go straight to installing Node (step 2).

The JSON has `node`, `ffmpeg`, `ffprobe`, `hyperframes`, `browser`, `kit`, `transcribe`, `hdr`, `telemetry`, `swift`, `videotoolbox`, `accurateModel`, `separator`, `luts`, each
`{ "ok": true|false, "detail": "..." }`. Required: node, ffmpeg, ffprobe, hyperframes, browser, kit (the fonts and
animation library in the plugin's kit folder) and transcribe (the speech-to-text engine the demo and every edit need).
Advisory: hdr (how well iPhone HDR footage is converted), telemetry, and the long-form extras swift, videotoolbox, accurateModel, separator and luts (see step 6).

Report as a short table in plain words: what is ready, what is missing, what each missing piece is for.

## 2. Install what is missing (only with a yes)

Ask once, listing exactly what will be installed. Then, by system (`node -p process.platform`: `darwin` = Mac,
`win32` = Windows):

| Missing | Mac (Homebrew) | Windows (winget) |
|---|---|---|
| Node 22+ and/or ffmpeg 7+ | `brew install node ffmpeg` | `winget install OpenJS.NodeJS.LTS` and `winget install Gyan.FFmpeg` |
| HyperFrames renderer | `npx --yes hyperframes@0.8.159 doctor` (downloads the pinned version) | same |
| Its browser | `npx --yes hyperframes@0.8.159 browser ensure` | same |
| Kit packages (`kit` not ok) | `cd "${CLAUDE_PLUGIN_ROOT}/kit" && npm ci --no-audit --no-fund` | same |
| Transcription (`transcribe` not ok): whisper.cpp, the speech-to-text engine | `brew install whisper-cpp` | Download `whisper-bin-x64.zip` from https://github.com/ggml-org/whisper.cpp/releases/download/b5454/whisper-bin-x64.zip (the official build; the plain "latest" release page has no Windows files), unzip it to `%LOCALAPPDATA%\elmo-edit\whisper`, then set `HYPERFRAMES_WHISPER_PATH` to the `whisper-cli.exe` inside it (`setx HYPERFRAMES_WHISPER_PATH "<full path>"`, then restart Claude Code) |

- No Homebrew on a Mac: it comes from https://brew.sh; the user runs its installer themselves (it asks for their password).
- After winget installs, a new terminal (or restarting Claude Code) may be needed before `node` and `ffmpeg` are found.
- Other systems: Node from https://nodejs.org and ffmpeg from the package manager; Linux is not officially supported yet.
- Kit packages come first: carousels, overlays and brand checks render from the plugin's kit folder, and doctor reports
  `kit` as not ok until `npm ci` has run there. Run it as soon as `kit` is not ok, before anything else that renders.
- Transcription needs a yes too (it downloads and sets up a program). The Windows route is the same one the project's own
  tests use. Alternative on either system: `npx --yes hyperframes@0.8.159 models install parakeet` (about 640 MB; tested
  on a Mac, not yet on Windows, so prefer whisper.cpp there). The speech model itself downloads on first use.
- Re-run doctor after installing: `transcribe` must read ok before the demo.
- `hdr` reporting `fallback` means iPhone HDR clips are only approximated. Mention it; a full fix is an ffmpeg built with
  zscale (libzimg). Do not block on it.

## 3. HyperFrames skills (optional, ask)

The renderer ships its own Claude skills that help with custom animation work. They install for every AI coding tool on the
machine, so ask first:

```
npx --yes hyperframes@0.8.159 skills
```

The kit's optional extra sound effects (`node "${CLAUDE_PLUGIN_ROOT}/kit/tools/elmo.mjs" sfx extras`) are rebuilt from
the media library these skills include, so offer that after this step.

## 4. Telemetry (offer)

HyperFrames sends anonymous usage data by default. Offer to turn it off:

```
npx --yes hyperframes@0.8.159 telemetry disable
```

## 5. Demo edit (proof it works)

```
node "${CLAUDE_PLUGIN_ROOT}/kit/tools/elmo.mjs" doctor
node "${CLAUDE_PLUGIN_ROOT}/kit/tools/elmo.mjs" demo
```

Re-run doctor first; only start the demo when everything required is ok, in particular `kit` and `transcribe`. The demo
also checks both itself and stops at once, naming the fix, if either is missing. The demo downloads a free 34 s clip (about
22 MB, once), then runs a full Light edit on its first 21 seconds: transcribe, gentle cut, captions and section cards,
proof, final encode. It takes a few minutes. It prints the FINAL path and a credit line at the end.

Tell the user:
- Where the FINAL is (the path the demo printed) and that it is worth opening to see the Light style.
- The demo clip's credit (printed as `Demo clip: ...`). The clip is licensed CC BY-SA 4.0: if they share the demo FINAL,
  they must credit that line and share it under the same licence. Their own reels are theirs.

If the demo fails, it names the step. Fix that piece (re-run doctor) and run it again.

## 6. Long-form editing (asked once)

Long videos (a talk, a podcast, a multi-camera shoot) use a few extras and a set of choices. Everything here is
optional and asked ONE time; after that every long edit just uses the answers. Run the doctor first: its advisory
lines `swift`, `videotoolbox`, `accurateModel`, `separator` and `luts` say what is already in place (none of them are
errors). Use `<brand>` below for the person's brand id; if they have not made one yet, do `/elmo-edit:brand` first, so
the answers have somewhere to live.

### 6a. Optional installs (each only with a yes, one plain line each)

1. **Accurate speech model** (`accurateModel` not ok). "Long videos use a more careful speech-to-text model, so the
   captions and cuts are right. It is a 1.5 GB download, once." On a yes:
   ```
   mkdir -p ~/.cache/whisper-cpp && curl -L -o ~/.cache/whisper-cpp/ggml-large-v3-turbo.bin https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-large-v3-turbo.bin
   ```
   That is the whisper.cpp project's own model page (the same place its `models/download-ggml-model.sh large-v3-turbo`
   script downloads from); say so, and if the link ever fails, use that script from a copy of the whisper.cpp project
   instead. Re-run doctor: `accurateModel` should read ok.
2. **Face tracking** (`swift` not ok, Mac only). "Keeps your face centred when a phone shot is cropped. It needs Apple's
   free developer tools (a few GB, takes a while)." On a yes: `xcode-select --install` (a window opens; they click
   Install). On Windows say plainly that face tracking needs a Mac and everything else still works.
3. **Voice removal for ASMR sound** (`separator` not set up). "If you talk over a handling-sound or ASMR clip, this
   takes your voice out of the sound so only the sound stays." Only offer it if they make ASMR or want to talk over
   handling sound. List the tools from `kit/presets/separators.json` in plain words: **Demucs** (fast, about 8 seconds per
   minute of sound, Apple Silicon Macs only, open for anyone to share) and **Audio Separator with BS-Roformer** (slower,
   about a minute per minute of sound, works on any Mac or PC, its licence is not clearly stated by the model's authors,
   so fine for your own videos but check before sharing it with others). Recommend Demucs on an Apple Silicon Mac,
   otherwise Audio Separator. On a yes, install the one they pick (it makes its own private Python space and touches
   nothing else; it needs Python 3.10 to 3.12, and tells them how to get it if missing):
   ```
   node "${CLAUDE_PLUGIN_ROOT}/kit/tools/elmo.mjs" separate --install <id>
   node "${CLAUDE_PLUGIN_ROOT}/kit/tools/elmo.mjs" longform prefs set separator <id> --brand <brand>
   ```
   with `<id>` = `demucs-mlx` or `audio-separator`.

### 6b. The settings (asked once, recommended answer first)

Ask them in two or three short batches, not one wall of questions. Give the recommended answer first, say what each
choice means in plain words, and let "whatever you recommend" stand for the first one. Save each answer with:

```
node "${CLAUDE_PLUGIN_ROOT}/kit/tools/elmo.mjs" longform prefs set <key> <value> --brand <brand>
```

| Question (plain words) | Key and values (recommended first) |
|---|---|
| **Gear.** Which cameras and microphones do you shoot with? For flat "log" footage (it looks grey and washed out until a colour file is applied), where is your colour file? You download it free from your camera maker (it can't be bundled with this plugin): Sony https://pro.sony/ue_US/support-resources, DJI https://www.dji.com/lut, Samsung https://developer.samsung.com/mobile/samsung-log-video.html, Apple https://developer.apple.com/download/all/?q=Apple%20Log, GoPro https://gopro.github.io/labs/log/. Ask where they saved it. | `gear.cameras` a list of names, e.g. `'["Sony ZV-E10","iPhone"]'`; `gear.mics` the same; `gear.luts` keyed by the camera maker (`apple`, `samsung`, `google`, `sony`, `dji` or `gopro`), the camera family the inventory shows (`iphone`, `android` ...) or the exact model, then the full path to the file (no `~`), e.g. `'{"sony":"<full path to the .cube file>"}'` |
| **Look.** How should name cards, chapter titles and big numbers look on long videos? Only if they have a still from their own footage to hand: run the look designer on it, show the contact sheet, let them pick or describe what they want, then save it. Otherwise say it is done during their first long edit (on a still from that footage, after its previews exist) and skip this row. | `node "${CLAUDE_PLUGIN_ROOT}/kit/tools/elmo.mjs" looks preview --frame <a still from their footage> --brand <brand>`, (the pictures land in `./looks`, a folder called looks inside the folder you ran it from, with `contact-sheet.png` showing all of them labelled; tell them the full folder path and open it for them), then `node "${CLAUDE_PLUGIN_ROOT}/kit/tools/elmo.mjs" looks save <look-id> --brand <brand>` |
| **Dead time** (long silences, someone leaving the room). Replace it with a small "time skip" card, a plain cut, or a speed-up (time-lapse)? | `deadTime`: `skip-card` (viewers understand time passed), `cut`, `timelapse` |
| **Review stops.** Where should I pause and show you the work before the big render? Explain: the plan check costs nothing, it is a list of the cuts with the words either side, which camera and any cards, and it catches wrong cuts. A 1080p draft takes about 10 minutes on a fast Mac and catches what only shows in motion. A 4K final of an 11-minute video took about 48 minutes on an M4 Max and longer on a normal laptop, so it is worth catching mistakes before it. | `review`: `plan+draft` (both), `plan`, `draft`, `none` (straight to final) |
| **Mic.** Which sound should I use when several recorders heard the same thing? | `mic`: `auto` (I pick the cleanest and tell you which) or a camera name from the edit, e.g. `mic` (the name it gets when the edit is set up) |
| **One-camera movement.** When there is a single camera, slow push-ins so it doesn't feel static. | `movement`: `subtle`, `lively`, `none` |
| **Upright phone footage** inside a wide video. | `uprightFit`: `blur` (soft blurred fill behind it), `side` (side by side with another camera), `track` (crop that follows your face), `brand` (your brand colour behind it) |
| **Short clips from the long video.** How many suggestions do you want, to pick from? | `shortForm.count`: `5` (a whole number) |
| **ASMR reel** when there is enough quiet handling sound. | `asmr`: `when-quiet` (make one), `ask`, `never` |
| **Talking over handling sound.** Take your voice out of that sound (needs the voice-removal tool above) or skip those moments? | `talkOver`: `separate`, `skip` |
| **Music.** Use your own music files, or none. | `music`: `own`, `none` |
| **Camera colour.** Match the other cameras to the face camera automatically, or leave them as shot? | `colourMatch`: `auto`, `off` |

When every answer is saved, mark it done:

```
node "${CLAUDE_PLUGIN_ROOT}/kit/tools/elmo.mjs" longform prefs set asked true --brand <brand>
```

### 6c. Tell them how it works from now on

These answers are saved in their brand folder and never asked again. If they change their mind during an edit ("no
motion on this one, actually"), the change is saved automatically for next time
(`node "${CLAUDE_PLUGIN_ROOT}/kit/tools/elmo.mjs" longform prefs learn <key> <value> --brand <brand>`) and I say so.
They can also say "change my long-form settings" at any time, and I go back through this section. To see what is
saved: `node "${CLAUDE_PLUGIN_ROOT}/kit/tools/elmo.mjs" longform prefs get --brand <brand>`.

## 7. Next

Point to `/elmo-edit:brand` to set up their own look (colours, fonts, face position, voice). Until then the example brand
is used. After that: `/elmo-edit:reel` to edit, `/elmo-edit:script` to write, `/elmo-edit:carousel` and
`/elmo-edit:overlay` for graphics.
