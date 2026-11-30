# Changelog

## 0.3.0 (unreleased)

Better proof in reels.

- Receipts can stack 2 to 4 screenshots in one card, with one title and one source line.
- New `proofclip` card: a credited proof video in the split-screen panel (who posted it and when, shown on screen).
  Muted by default; keep its sound and your voice drops under it.
- `elmo shot <link>` takes the screenshot for you: Reddit posts and comments, X posts and ordinary web pages (no login).
  Instagram and TikTok are refused with a plain message; screenshot those on your phone.
- The reel skill asks the proof panel word and the clip-sound choice while you make the reel, offers your last answer first
  and saves it in your brand (`brand set reel.proofLabel` / `reel.clipSound`).

## 0.2.0 (1 Dec 2026)

Long-form editing.

- New skill `longform` (`/elmo-edit:longform`): turns a shoot from any setup (phone only, face cam plus overhead,
  GoPro, DJI, mirrorless, separate sound recorders, one camera or several) into a finished 16:9 YouTube video.
- Steps, each one tool call that writes one file so an edit can stop and pick up again: inventory, lossless join of
  split files, steady copies of variable-frame-rate clips, your own LUT on log footage, sync by sound with drift
  correction, sound clean-up (only where it clips), accurate transcription with a filter for invented lines,
  previews and contact sheets, camera colour match, story edit with camera switches, push-ins, cold open and
  time-skip cards, privacy blurs, music levelled from the voice, QA on the finished mix, 4K final, subtitles and chapters.
- Landscape cards in each person's own look: six very different starting looks rendered on their own footage, or one
  described from scratch. Nobody's look is copied.
- Short-form suggestions from every long video, reframed to 9:16 with face tracking (Mac) and the long video's blurs.
- ASMR reel from the talk-free handling sounds, with optional voice removal (Demucs, installed only with a yes).
- Setup asks the long-form questions once, saves the answers in your brand folder (`longform.json`) and learns when you
  change something during an edit.
- `doctor` also checks the Swift compiler, VideoToolbox, the accurate speech model, the voice-removal tool and your LUTs.
- Fix: audio is decoded from the start of each file everywhere timing matters (seeking first misread some OBS
  recordings by about 0.74 seconds).

## 0.1.0 (21 Oct 2026)

First version.

- Skills: `setup`, `brand`, `reel`, `script`, `carousel` and `overlay`.
- Reel pipeline: transcribe on your computer (HyperFrames whisper), gentle pause cuts, word-by-word captions, Full and
  Light styles, a mandatory checkpoint before rendering, automatic proof checks, one final high-quality encode at the
  clip's own resolution, and a key-colour graphics file for phone editors.
- 27 animated cards built from brand tokens (colours and fonts from `brand.json`), with split-screen panels for anything
  that would cover the face.
- Brands: interview-driven brand folders with colours, fonts, face position, end-card wording and a voice guide; the
  Digital Elmo brand as the worked example.
- Instagram carousels as PNG images or animated MP4 slides; stand-alone overlays as transparent ProRes 4444 plus a
  key-colour MP4.
- Nine synthesised sound effects (MIT); seven optional extras built locally.
- `doctor` checks Node, ffmpeg, HyperFrames, its browser, transcription, HDR support and telemetry, with install hints for
  macOS and Windows.
- `demo` runs a full Light edit on a CC BY-SA 4.0 Wikimedia Commons clip.
- Tests: unit, render and end-to-end suites. CI workflow for macOS and Windows (Node 22).
- Plugin manifest validation (`claude plugin validate . --strict`) passes locally.

Known gaps:

- Windows support is in testing: the CI workflow is written but has not run yet.
- Plugin validation also runs headless in CI (`npx --yes @anthropic-ai/claude-code plugin validate . --strict` needs no
  login; checked locally with an empty home folder).
- Likely Windows gap (from reading HyperFrames 0.8.159, not yet run): when it builds whisper.cpp itself it looks for
  `build/bin/whisper-cli` without `.exe` or the `Release` folder that Windows builds use, so it may not find it. The CI
  workflow uses the prebuilt `whisper-cli.exe` from the whisper.cpp releases with `HYPERFRAMES_WHISPER_PATH` pointing at
  it.
