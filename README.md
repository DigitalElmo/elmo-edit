# Elmo Edit

Edit short-form reels, write scripts and build carousels in one brand look, straight from Claude Code.

You give Claude a raw talking-head clip. It cuts the pauses, adds word-by-word captions, drops in animated cards and sound
effects, checks everything, and hands you a finished reel for Instagram Reels, TikTok or YouTube Shorts. The same look
carries over to your scripts, carousels and overlays.

## Install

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
| `/elmo-edit:script` | Writes a reel script in your own spoken voice, from an idea, notes, an article or a reference reel |
| `/elmo-edit:carousel` | Makes an Instagram carousel (1080x1350) as images or short animated slides |
| `/elmo-edit:overlay` | Makes a stand-alone animated graphic (lower third, countdown, title and more) to lay over any video |

You can also just ask in plain words ("edit this reel", "make my brand", "make a carousel") and Claude picks the right one.

### The cards

Every reel, carousel and overlay is built from the same set of animated cards, all in your brand colours and fonts:

- **Titles:** hook (the big opening line), toptitle (pinned headline), stamp (slammed-down hook), gtatitle (game-style title)
- **Words:** sticker (punchline), quote (pull quote), tag (small credit or source chip), series (series badge)
- **Numbers and lists:** stat (number that counts up), chart (bar chart), checklist (ticks in line by line), versus (this vs
  that), appgrid (app tiles), step (section label), beat (numbered point with an optional b-roll window)
- **Proof and media:** receipt (screenshot with its source), igpost (Instagram post card), cutaway (full-screen b-roll),
  wave (voice clip with a live waveform)
- **How-tos:** ios (iPhone Settings panel that changes on cue), tap (tap highlight for screen recordings), timer (countdown)
- **Game style:** wanted (stars that fill), mission (passed or failed banner)
- **Endings and extras:** endcard (comment-a-keyword call to action), poll (A or B), lowerthird (follow lower third)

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

## Using a phone editor (CapCut, Edits)

Elmo Edit also gives you the graphics on their own, on a solid **key colour** (magenta unless your brand picks another).
Phone editors cannot read transparent video: a transparent `.mov` shows up black in CapCut and Edits. So:

1. Add the key-colour file as an overlay on top of your video.
2. Use **Chroma Key** on it (in CapCut it sits under Remove BG; menus move between app versions).
3. Pick the key colour and raise the strength until the colour disappears.

Desktop editors (Premiere, Final Cut, DaVinci) can use the transparent `.mov` directly.

## Requirements

- A Mac. Windows support is in testing.
- [Claude Code](https://claude.com/claude-code).
- About 2 GB of free disk space for the renderer's browser and the transcription model.
- Node 22 or newer and ffmpeg 7 or newer. You do not need to install these yourself: `/elmo-edit:setup` installs them
  (with your OK) using Homebrew on a Mac or winget on Windows.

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

If something fails, ask Claude to "check my setup", or run:

```
node "<plugin folder>/kit/tools/elmo.mjs" doctor
```

It lists every piece Elmo Edit needs (Node, ffmpeg, the HyperFrames renderer and its browser, transcription, HDR support,
telemetry), says what is missing and prints the command to fix it. Then run `/elmo-edit:setup` again.

Common ones:

- **"This looks compressed"**: the clip was probably saved from a messaging app. Use the camera original for a sharp result.
- **HDR clips from an iPhone look a little off**: doctor's `hdr` line says `fallback`. Your ffmpeg lacks zscale; the
  edit still works, the colours are approximated.
- **A new install is not found** after setup installs Node or ffmpeg on Windows: restart Claude Code.

## Licence

MIT. See [LICENSE](LICENSE). Third-party software, fonts and media are listed in [THIRD_PARTY.md](THIRD_PARTY.md).

## Credits

- [HyperFrames](https://github.com/heygen-com/hyperframes) by HeyGen renders the graphics and does the transcription.
- [GSAP](https://gsap.com) drives the animation.
- Fonts from [Fontsource](https://fontsource.org): Inter Tight, Inter, JetBrains Mono and Anton.
- Demo clip: "Message from Ibrahim for Wiki and Educon 2019" by Afifa Afrin, Wikimedia Commons, licensed CC BY-SA 4.0

<!-- KOFI -->
Support: Ko-fi link coming soon

Made by Digital Elmo: [Instagram](https://www.instagram.com/digital_elmo) and [YouTube](https://www.youtube.com/@digital_elmo).
