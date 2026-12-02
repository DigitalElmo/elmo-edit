# Elmo Edit

Edit short-form reels, write scripts and build carousels in one brand look, straight from Claude Code.

You give Claude a raw talking-head clip. It cuts the pauses, adds word-by-word captions, drops in animated cards and sound
effects, checks everything, and hands you a finished reel for Instagram Reels, TikTok or YouTube Shorts. The same look
carries over to your scripts, carousels and overlays.

## Install

**New to Claude Code? Follow the step-by-step [setup guide](INSTALL.md).**

Elmo Edit runs on your own computer, so use Claude Code in the Terminal or in the Claude desktop app's Code tab with a
**Local** session. It does not work in normal Claude chat, Claude Code on the web or cloud sessions, because those can't
reach your footage.

In Claude Code, run these two commands:

```
/plugin marketplace add DigitalElmo/elmo-edit
/plugin install elmo-edit@elmo-edit
```

Then run the setup once:

```
/elmo-edit:setup
```

Setup checks what your computer has, asks before installing anything that is missing, then runs a short demo edit so you
can see it working.

## What you get

| Command | What it does |
|---|---|
| `/elmo-edit:setup` | Checks and installs what Elmo Edit needs, then runs a demo edit |
| `/elmo-edit:brand` | Makes your brand: name, handle, colours, fonts, where your face sits, end-card wording and a voice guide |
| `/elmo-edit:reel` | Edits a raw clip into a finished reel |
| `/elmo-edit:longform` | Edits a long YouTube video from one camera or several (plus separate mics) into a finished 16:9 video with subtitles and chapters, then suggests short clips and an ASMR reel from the same shoot |
| `/elmo-edit:script` | Writes a reel script in your own spoken voice, from an idea, notes, an article or a reference reel |
| `/elmo-edit:carousel` | Makes an Instagram carousel (1080x1350) as images or short animated slides |
| `/elmo-edit:overlay` | Makes a stand-alone animated graphic (lower third, countdown, title and more) to lay over any video |

You can also just ask in plain words ("edit this reel", "edit my YouTube video", "make my brand", "make a carousel") and
Claude picks the right one.

### The cards

Every reel, carousel and overlay is built from the same set of animated cards, all in your brand colours and fonts:

- **Titles:** hook (the big opening line), toptitle (pinned headline), stamp (slammed-down hook), gtatitle (game-style title)
- **Words:** sticker (punchline), quote (pull quote), tag (small credit or source chip), series (series badge)
- **Numbers and lists:** stat (number that counts up), chart (bar chart), checklist (ticks in line by line), versus (this vs
  that), appgrid (app tiles), step (section label), beat (numbered point with an optional b-roll window)
- **Proof and media:** receipt (screenshot with its source, or 2 to 4 stacked), proofclip (credited proof video in the split panel), igpost (Instagram post card), cutaway (full-screen b-roll),
  wave (voice clip with a live waveform)
- **How-tos:** ios (iPhone Settings panel that changes on cue), tap (tap highlight for screen recordings), timer (countdown)
- **Game style:** wanted (stars that fill), mission (passed or failed banner)
- **Endings and extras:** endcard (comment-a-keyword call to action), poll (A or B), lowerthird (follow lower third)

`elmo shot <link>` takes the screenshots for you (Reddit, X and web pages; Instagram and TikTok need a phone screenshot).

Nine sound effects ship with it (whoosh, scratch, riser, boom, cash, alarm, shutter, big swoosh, suspense).

## How an edit goes

1. **You start it.** Say "edit this reel" and give the clip. Claude asks **Full** (lots of cards and sound) or **Light**
   (captions, a title and a few section cards).
2. **It listens.** The clip is transcribed on your computer, word by word.
3. **It plans.** Claude works out gentle cuts (only pauses over half a second) and an edit plan: which card goes where,
   what it says, and which sound plays.
4. **Checkpoint.** Before anything is rendered, Claude shows you the cut list (with the words either side of every cut) and
   the edit plan as a table. Nothing happens until you say OK. Ask for changes here.
5. **It renders and checks.** The graphics are rendered and checked automatically (nothing big over your face, nothing
   crossing the captions, centred cards really centred, the title visible on the first frame, b-roll long enough), then
   the reel is encoded once at high quality.
6. **You get two files:** `<TITLE> - FINAL.mp4`, ready to post, and a graphics-only file for phone editors (see below).

Your original clip is never changed, moved or re-encoded. Each edit lives in its own folder next to the clip.

## Long videos for YouTube

Say "edit my YouTube video" (or run `/elmo-edit:longform`) and point Claude at the folder of footage. It works with any
setup: a phone on its own, a face cam plus an overhead phone, GoPro, DJI, mirrorless cameras and separate sound
recorders, one camera or several.

1. **Your choices, asked once.** The first time, setup asks how you like long videos done (dead time: a "time skip"
   card, a plain cut or a speed-up; where to stop and show you the work; music; how many short clips to suggest, and
   more) and you design your own look for name cards, chapter titles and big numbers. Every edit after that uses your
   answers. Change your mind mid-edit and it remembers the new answer.
2. **It lines everything up.** Cameras and recorders are matched by sound, clipped sound is repaired, phone clips with a
   changing frame rate get steady copies, your own colour file (LUT) is applied to flat "log" footage, and the whole
   thing is transcribed with a careful speech model.
3. **Claude edits the story.** Gentle pause cuts, the right camera for each moment, picture-in-picture or side by side,
   dead time handled your way, privacy blurs on anything private (box labels, emails, notifications), and cards whose
   every fact is checked by a separate fact-checker first.
4. **You check, it renders.** A plan check (every cut with the words either side) and a 1080p draft before the 4K final,
   unless you chose otherwise. The draft is listened to automatically for half-words left at cuts.
5. **You get** `<TITLE> - FINAL.mp4`, a subtitle file for YouTube and the chapter list for the description, plus short
   clip suggestions (each picked one becomes a vertical reel) and, when there is enough quiet handling sound, an ASMR
   reel.

Long-form is Mac only for now: following a face in a crop uses Apple's Vision framework, and the first Windows test run
found problems with cards and ASMR timing there. Reels, scripts, carousels and overlays work on Windows.

## Using a phone editor (CapCut, Edits)

Elmo Edit also gives you the graphics on their own, on a solid **key colour** (magenta unless your brand picks another).
Phone editors cannot read transparent video: a transparent `.mov` shows up black in CapCut and Edits. So:

1. Add the key-colour file as an overlay on top of your video.
2. Use **Chroma Key** on it (in CapCut it sits under Remove BG; menus move between app versions).
3. Pick the key colour and raise the strength until the colour disappears.

Desktop editors (Premiere, Final Cut, DaVinci) can use the transparent `.mov` directly.

## Requirements

- A Mac. macOS is the tested platform. Windows is in testing: it runs in automated tests, and we call it supported once
  those are green. On Windows the transcription engine is a manual step (setup walks you through it, see below).
  Long-form editing is Mac only for now (Windows has known problems).
- [Claude Code](https://claude.com/claude-code).
- About 2 GB of free disk space for the renderer's browser and the transcription model (long-form adds a 1.5 GB
  speech model, downloaded only with your OK, plus room for previews and renders beside your footage).
- Node 22 or newer, ffmpeg 7 or newer and a transcription engine (whisper.cpp). `/elmo-edit:setup` checks all three and,
  with your OK, installs them on a Mac with Homebrew (`brew install node ffmpeg whisper-cpp`). On Windows it installs Node
  and ffmpeg with winget, but whisper.cpp is a manual download: grab `whisper-bin-x64.zip` from the
  [official whisper.cpp build](https://github.com/ggml-org/whisper.cpp/releases/download/b5454/whisper-bin-x64.zip), unzip it to
  `%LOCALAPPDATA%\elmo-edit\whisper` and set `HYPERFRAMES_WHISPER_PATH` to the `whisper-cli.exe` inside it. Setup
  guides you through it.

## Privacy

- Everything runs on your computer. Your clips, transcripts and edits are never uploaded anywhere by Elmo Edit.
- The transcription model downloads once, the first time you transcribe, then works offline.
- The demo downloads one free clip from Wikimedia Commons, once.
- Elmo Edit renders graphics with HyperFrames, which sends anonymous usage data by default. Setup offers to turn it off.
  You can also turn it off yourself at any time:

  ```
  npx --yes hyperframes@0.8.159 telemetry disable
  ```

  or set the environment variable `HYPERFRAMES_NO_TELEMETRY=1`.
- The script skill's optional reference-reel feature uses Apify and Gemini only if you have set your own keys for them,
  and asks you first, because those services bill your own accounts.

## Troubleshooting

If something fails, ask Claude: **"check my Elmo Edit setup"**. Claude runs `/elmo-edit:setup`, which runs the doctor check.
It lists every piece Elmo Edit needs (Node, ffmpeg, the HyperFrames renderer and its browser, the kit packages,
transcription, HDR support, telemetry), says what is missing and fixes it with your OK.

Common ones:

- **"This looks compressed"**: the clip was probably saved from a messaging app. Use the camera original for a sharp result.
- **HDR clips from an iPhone look a little off**: doctor's `hdr` line says `fallback`. Your ffmpeg lacks zscale; the
  edit still works, the colours are approximated.
- **A new install is not found** after setup installs Node or ffmpeg on Windows: restart Claude Code.

## Contributing

Run the tests from a clone with `cd kit && npm ci` first (the tests use the kit's fonts and animation library; `npm test`
stops and tells you so if they are missing), then `npm test`, `npm run test:render` and `npm run scrub` from the repo root.

## Licence

MIT. See [LICENSE](LICENSE). Third-party software, fonts and media are listed in [THIRD_PARTY.md](THIRD_PARTY.md).

## Credits

- [HyperFrames](https://github.com/heygen-com/hyperframes) by HeyGen renders the graphics and does the transcription.
- [GSAP](https://gsap.com) drives the animation.
- Fonts from [Fontsource](https://fontsource.org): Inter Tight, Inter, JetBrains Mono and Anton.
- Demo clip: "Message from Ibrahim for Wiki and Educon 2019" by Afifa Afrin, Wikimedia Commons, licensed CC BY-SA 4.0

<!-- KOFI -->
If Elmo Edit saves you time, you can buy me a coffee: https://ko-fi.com/digitalelmo

Made by Digital Elmo: [Instagram](https://www.instagram.com/digital_elmo) and [YouTube](https://www.youtube.com/@digital_elmo).
