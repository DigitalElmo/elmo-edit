# Changelog

## 0.1.0 (unreleased)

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
