---
name: script
description: Write a short-form reel script (Instagram Reels, TikTok, Shorts) in the creator's own spoken voice, from an idea, notes, an article or a reference reel, with a hook, beats, a comment call to action and on-screen card suggestions. Use when the user says "write a reel script", "script a reel", "script this", "turn this article into a reel", "write what I should say", "give me a hook", or pastes a reel URL and asks for a script like it.
---

# Write a reel script

The script must sound like the creator talking to a mate, not like writing. The voice rules come from the active brand's
`voice.md`; the rules below are the defaults every brand starts from.

## 1. Load the voice

- Find the brand: `--brand` the user named, else `activeBrand` in `~/.elmo-edit/config.json`, else the example brand at
  `${CLAUDE_PLUGIN_ROOT}/brands/digital-elmo`. Read `voice.md` in that brand folder. Its rules override the defaults below.
- If the user has a real transcript of themselves (a reel folder's `cut/words.json`, or a pasted transcript), read one first
  for cadence: how long their sentences run, the words they repeat, how they open and close.

Default voice rules:
1. Complete spoken sentences that flow, joined the way people talk ("and", "then", "now", "so").
2. Say something: an opinion or a story, never a bare list of facts.
3. Rhetorical questions pull the viewer along ("so why does nobody talk about this?").
4. Hype-first and positive. A caveat only when leaving it out would make a line false.
5. Hook in the very first line; the viewer decides in about two seconds.
6. End with a call to comment one keyword.
7. Never clipped fragments ("Big news. Huge. Game changer.") and never comma-list compression ("faster, cheaper, better,
   done"). To cut length, drop whole ideas; never squash sentences.

## 2. Inputs

- **Idea or notes**: ask one question if the angle is unclear (who is it for, what should they do after watching).
- **Article or URL**: read it (WebFetch). Keep only claims the source supports; note the source for a receipt card.
- **Reference reel (optional extra)**: only when both `APIFY_API_TOKEN` and `GEMINI_API_KEY` are set in the environment
  (check with `node -e "console.log(!!process.env.APIFY_API_TOKEN, !!process.env.GEMINI_API_KEY)"`; never print the values).
  If either is missing, say the reference-reel extra is off and work from the reel's caption or the user's description.
  Both services bill the user's own accounts: say so and get a yes before the first call.

### Reference reel calls

Write a small Node script in a scratch folder (plain `fetch`, no packages), keys read from `process.env`, never logged:

1. **Apify** (fetch the reel): `POST https://api.apify.com/v2/acts/apify~instagram-scraper/run-sync-get-dataset-items`
   with header `Authorization: Bearer <APIFY_API_TOKEN>` and JSON body
   `{ "directUrls": ["<reel url>"], "resultsType": "posts", "resultsLimit": 1 }`. The response is a list of items; take
   `videoUrl` (plus `caption`, `ownerUsername`, `videoPlayCount` if present). If the response is not 2xx, or the list is empty,
   or the item has no `videoUrl`, retry once with actor `apify~instagram-reel-scraper` and body
   `{ "directUrls": ["<reel url>"], "resultsLimit": 1 }`. If that fails too, say so and stop. Download `videoUrl` to the
   scratch folder.
2. **Gemini** (analyse it): `POST https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent`
   with header `x-goog-api-key: <GEMINI_API_KEY>` and body
   `{ "contents": [{ "parts": [{ "inline_data": { "mime_type": "video/mp4", "data": "<base64 of the video>" } }, { "text": "<prompt>" }] }] }`.
   Prompt for: the full transcript with timestamps, the hook (first 3 seconds, words and visuals), the structure beat by
   beat, the on-screen text, and the call to action. Inline data suits clips under about 20 MB; for larger files use the
   Gemini Files API upload first. If the model name is rejected, ask the user which Gemini model to use.

Use the analysis for structure and pacing only. Never copy the reference's lines, and never invent its view counts.

## 3. Output format

```
TITLE: <working title, used later as the reel title>
LENGTH: about <n> seconds (<word count> words at about 2.7 words per second)

HOOK (0-3 s): <the first line, said out loud>

BEATS:
1. <a few flowing spoken sentences>
2. ...

CTA: <the comment line with the keyword, e.g. "comment GUIDE and I will send it over">

ON-SCREEN CARDS (for /elmo-edit:reel):
- 0.0 s  hook      line1 "<2-4 words>"  line2 "<2-4 words>"
- beat 1 beat      n 1, name "<label>", line "<short line>"
- <moment> receipt  <what screenshot to grab, and its source>
- <number> chart/stat  <the numbers, with source>
- end    endcard   keyword "<KEYWORD>"
SOURCES: <links for every fact>
```

Card suggestions use real component names and props from
`${CLAUDE_PLUGIN_ROOT}/skills/reel/reference/components.md` so the edit can use them directly. For a Light reel suggest a
`toptitle` and 4 to 5 `step` labels instead of hook, beats and end card.

## 4. Read-aloud test (do it before showing the script)

Read every line as if saying it to camera:
- Could a person say it in one breath without sounding like a robot? If not, rewrite it as a spoken sentence.
- Any fragment, list or headline-speak? Rewrite.
- Over the target length? Drop a whole beat, not words.
- Is every fact true and sourced? If a line would be false, fix it and say so once.
- Does the hook land in the first line and the keyword in the last?

Then show the script. Offer one alternative hook. Do not film, post or send anything for the user.
