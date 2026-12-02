# Elmo Edit setup guide

About 15 minutes. Give Claude a raw clip of you talking and it hands back a finished reel with captions and animated
cards in your colours. Give it a folder of footage from a longer shoot and it makes a YouTube video, plus short clips
and an ASMR reel from the same footage. It all runs on your own computer and it's free.

## Before you start

| You need | Details |
|---|---|
| **Claude Code** | Installed and signed in, with a paid Claude plan. Get it at [claude.com/claude-code](https://claude.com/claude-code). You can use it in the Terminal or in the Claude desktop app. |
| **A Mac or a Windows PC** | Mac is the most tested. Reels work on Windows too. YouTube videos need a Mac for now. |
| **Free space** | 2 GB for reels. YouTube videos need about 1.5 GB more, plus room for your footage. |

### Where it works (and where it doesn't)

Elmo Edit edits the video files on your computer with tools it installs there, so it has to run **on your computer**:

- **Works:** Claude Code in the Terminal, or the Claude desktop app's **Code** tab in a **Local** session.
- **Doesn't work:** normal Claude chat (claude.ai or the chat in the desktop app), Claude Code on the web, cloud
  sessions in the desktop app, or Cowork. Those run on Anthropic's computers, so they can't see your footage or use
  the editing tools on your machine.

## 1. Open Claude Code

Pick one:

- **Terminal.** On a Mac open the Terminal app; on Windows open Terminal (or PowerShell). Type `claude` and press Enter.
- **Desktop app.** Open the Claude app and go to the **Code** tab. In the row under the message box, set the environment
  to **Local** (not Cloud) and choose a folder to work in.

## 2. Add Elmo Edit

Type these two lines into Claude Code exactly as shown, pressing Enter after each one. It downloads Elmo Edit from
GitHub, so you don't need any files:

```
/plugin marketplace add DigitalElmo/elmo-edit
/plugin install elmo-edit@elmo-edit
```

- On a Mac, if a box pops up asking to install developer tools, click **Install**, wait for it to finish, then type the
  first line again.
- Then restart Claude Code to load it. In the Terminal: type `/exit`, press Enter, then type `claude` again. In the
  desktop app: start a new session.
- **Desktop app says it doesn't know `/plugin`?** Add it once from the Terminal instead (this needs the Claude Code
  Terminal command, from [claude.com/claude-code](https://claude.com/claude-code)):

  ```
  claude plugin marketplace add DigitalElmo/elmo-edit
  claude plugin install elmo-edit@elmo-edit
  ```

  The Terminal and the desktop app's Local sessions share the same settings, so Elmo Edit then shows up in the app too.

## 3. Run the setup (Claude does most of it)

```
/elmo-edit:setup
```

Claude checks your computer, lists anything that's missing (a video engine, a speech-to-text tool and so on) and asks
before installing anything. At the end it edits a short demo reel so you can see it working.

If you'll make YouTube videos, it also asks a few questions once: what cameras and mics you use, how to handle dead
time, whether you want an ASMR reel, and so on. It saves your answers and remembers when you change your mind during an
edit, so you're never asked twice.

- **Mac: if it asks for Homebrew.** Go to [brew.sh](https://brew.sh), copy the line on that page, paste it into
  Terminal and press Enter. Type your Mac password when asked (nothing shows as you type, and that's normal).
- **Windows: the speech-to-text step.** This one is a download you do yourself. Claude gives you the link, tells you
  where to unzip it and what to type next. Restart Claude Code when it says to.

## 4. Make it yours

```
/elmo-edit:brand
```

Claude asks for your name, handle, colours and fonts. You only do this once. For YouTube videos you also design your
own look for the on-screen cards: pick from six very different starting looks shown on your own footage, or describe
the look you want.

## 5. Edit your first reel

```
/elmo-edit:reel
```

Drag your clip into the window when it asks for one. Claude asks whether you want a **Full** edit (all the cards and
effects) or a **Light** one (captions and clean cuts), then makes it.

## 6. Or a YouTube video

```
/elmo-edit:longform
```

Drag in the folder with everything from the shoot: one camera or several, phone, GoPro, DJI, a separate mic recorder.
Claude lines the cameras up by sound, cleans the sound, cuts the story, adds your cards, music, subtitles and chapters.
It shows you the plan and a draft before the final, then suggests short clips you can post from the same video.

> **Tip: you can just talk to it.** No need to remember commands. Type what you want in plain words, like "edit this
> reel", "make a YouTube video from this folder" or "make a carousel about my top 5 apps", and Claude picks the right
> tool.

## Everything it can do

| Type this | What it does |
|---|---|
| `/elmo-edit:reel` | Turns a raw clip into a finished reel with captions, cards and cuts. Paste a link and it screenshots the proof for a split-screen "receipts" panel |
| `/elmo-edit:longform` | Turns a shoot from any setup into a finished YouTube video, plus short clips and an ASMR reel from the same footage (Mac only for now) |
| `/elmo-edit:script` | Writes a reel script that sounds like you talking, from an idea, notes or an article |
| `/elmo-edit:carousel` | Makes an Instagram carousel, as still images or short animated slides |
| `/elmo-edit:overlay` | Makes one animated graphic (title, countdown, name tag) to put over any video |
| `/elmo-edit:brand` | Change your look any time |
| `/elmo-edit:setup` | Re-check that everything still works |

## What computer do I need?

| For | You need |
|---|---|
| **Reels, scripts, carousels** | A Mac or a Windows PC with 2 GB free. Light work: most computers from the last few years are fine. |
| **YouTube videos** | A Mac. Long 4K videos are heavy work, so an Apple Silicon Mac (M1 or newer) is the safe choice. It's tested on an M4 Max and not yet on smaller Macs, where it will be slower. Not on Windows yet: a test run found problems there. |
| **Space for YouTube videos** | About 1.5 GB for the accurate speech model (downloaded once, only with your OK), plus about 1.5 GB per hour of footage per camera while editing, plus room for the finished video. |
| **Voice removal (optional)** | Only for the ASMR reel, when you talk over the sounds. Apple Silicon Mac, about 1 GB, installed only if you say yes. |

## If something goes wrong

| Problem | What to do |
|---|---|
| **"Unknown command"** | Restart Claude Code (or start a new session in the desktop app). Still there? Do step 2 again. |
| **Nothing can see my files** | Check you're in the Terminal or a **Local** session in the desktop app, not a cloud session or normal chat. |
| **Anything else** | Tell Claude what happened in plain words, like "setup failed, what do I do?". It can fix most problems itself. |
| **Getting a new version** | Type `/plugin marketplace update elmo-edit`, restart Claude Code, then run `/elmo-edit:setup` once more. |

More detail (requirements, privacy, troubleshooting) is in the [README](README.md).
