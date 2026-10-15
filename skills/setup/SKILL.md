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

The JSON has `node`, `ffmpeg`, `ffprobe`, `hyperframes`, `browser`, `transcribe`, `hdr`, `telemetry`, each
`{ "ok": true|false, "detail": "..." }`. Required: node, ffmpeg, ffprobe, hyperframes, browser. Advisory: transcribe (a
transcription engine, downloaded on first use if possible), hdr (how well iPhone HDR footage is converted) and telemetry.

Report as a short table in plain words: what is ready, what is missing, what each missing piece is for.

## 2. Install what is missing (only with a yes)

Ask once, listing exactly what will be installed. Then, by system (`node -p process.platform`: `darwin` = Mac,
`win32` = Windows):

| Missing | Mac (Homebrew) | Windows (winget) |
|---|---|---|
| Node 22+ and/or ffmpeg 7+ | `brew install node ffmpeg` | `winget install OpenJS.NodeJS.LTS` and `winget install Gyan.FFmpeg` |
| HyperFrames renderer | `npx --yes hyperframes@0.8.159 doctor` (downloads the pinned version) | same |
| Its browser | `npx --yes hyperframes@0.8.159 browser ensure` | same |
| Kit packages | `cd "${CLAUDE_PLUGIN_ROOT}/kit" && npm ci --no-audit --no-fund` | same |

- No Homebrew on a Mac: it comes from https://brew.sh; the user runs its installer themselves (it asks for their password).
- After winget installs, a new terminal (or restarting Claude Code) may be needed before `node` and `ffmpeg` are found.
- Other systems: Node from https://nodejs.org and ffmpeg from the package manager; Linux is not officially supported yet.
- Always install the kit packages (the last row): carousels, overlays and brand checks render from the plugin's kit folder.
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

Re-run doctor first; only start the demo when everything required is ok. The demo downloads a free 34 s clip (about
22 MB, once), then runs a full Light edit on its first 21 seconds: transcribe, gentle cut, captions and section cards,
proof, final encode. It takes a few minutes. It prints the FINAL path and a credit line at the end.

Tell the user:
- Where the FINAL is (the path the demo printed) and that it is worth opening to see the Light style.
- The demo clip's credit (printed as `Demo clip: ...`). The clip is licensed CC BY-SA 4.0: if they share the demo FINAL,
  they must credit that line and share it under the same licence. Their own reels are theirs.

If the demo fails, it names the step. Fix that piece (re-run doctor) and run it again.

## 6. Next

Point to `/elmo-edit:brand` to set up their own look (colours, fonts, face position, voice). Until then the example brand
is used. After that: `/elmo-edit:reel` to edit, `/elmo-edit:script` to write, `/elmo-edit:carousel` and
`/elmo-edit:overlay` for graphics.
