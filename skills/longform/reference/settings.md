# Long-form settings

Saved per person in their brand folder as `longform.json` (beside `brand.json`), so they travel with the brand. They
are asked once, in the setup skill's section "6. Long-form editing (asked once)", and never again. Read them at the
start of every edit:

```
node "${CLAUDE_PLUGIN_ROOT}/kit/tools/elmo.mjs" longform prefs get --brand <brand>
node "${CLAUDE_PLUGIN_ROOT}/kit/tools/elmo.mjs" longform prefs get review --brand <brand>
```

The first prints everything, the second one setting. Unsaved settings read as the recommended value (first in each
list below), so an edit can always run.

## Every setting

| Setting | Values (recommended first) | What it means | Used in |
|---|---|---|---|
| `asked` | `true` / `false` | `false` until the once-only questions have been asked. `false` at the start of an edit: run setup section 6 now, once | before step 1 |
| `gear` | the group below | the cameras, mics and colour files they own | steps 1, 3, 4 |
| `gear.cameras` | a list, e.g. `["Sony ZV-E10", "iPhone"]` | the cameras they shoot with. Once it lists any, the inventory stops asking about cameras it can't name (it assumes they're among these). Ask once only about a file clearly not covered, then add it here; never re-ask a saved camera | step 1 |
| `gear.mics` | a list, e.g. `["DJI Mic 2"]` | their microphones and recorders | step 1 |
| `gear.luts` | an object, e.g. `{"sony": "<full path to the .cube file>"}` | their own colour file (LUT) for flat log footage, keyed by the maker (`apple`, `samsung`, `google`, `sony`, `dji`, `gopro`), the camera family the inventory shows (`iphone`, `android` ...) or the exact `model` in inventory.json. Full paths, no `~`. LUTs are never bundled: they download them from their camera maker | step 3 (`normalise` adds `lut` to each camera) |
| `deadTime` | `skip-card`, `cut`, `timelapse` | long silences and waits (a download, someone leaving the room): replaced by a small "time skip" card (`skip-card`), simply cut out (`cut`), or sped up (`timelapse`, no voice) | step 9 |
| `review` | `plan+draft`, `plan`, `draft`, `none` | where you stop and show the work: the plan check (free, catches wrong cuts before any render), the 1080p draft (about 10 minutes for an 11-minute video on a fast Mac, catches what only shows in motion), both, or straight to the final (an 11-minute 4K final took about 48 minutes on a fast Mac). `plan` and `none` make no draft at all; QA then runs on the final | steps 12, 13, 14 |
| `mic` | `auto` or a camera name, e.g. `mic` | `auto`: `clean` picks the cleanest sound and says which. A name: always that one; the camera or recorder must be called exactly that in step 4 | step 5 |
| `movement` | `subtle`, `lively`, `none` | one-camera stretches: slow push-ins (`subtle`), quicker punch-ins (`lively`) or none, so a single camera doesn't feel static | step 9 (`movement`) |
| `uprightFit` | `blur`, `side`, `track`, `brand` | upright phone footage inside the wide video: a soft blurred copy behind it (`blur`), side by side with another camera (`side`), a crop that follows the face (`track`, Mac only), or their brand colour behind it (`brand`). The encoder uses it for every upright picture without its own `fit`; `side` needs `fitWith` per segment (without it, blur is used) | step 9, encode |
| `shortForm` | the group below | short clips suggested from every long video | step 16 |
| `shortForm.count` | a whole number, `5` | how many short-clip suggestions to give | step 16 |
| `asmr` | `when-quiet`, `ask`, `never` | an ASMR reel from the quiet handling sound: make one when there is enough quiet (`when-quiet`), ask each time (`ask`), or never (`never`) | step 17 |
| `talkOver` | `separate`, `skip` | when they talk over handling sound and there is under 30 s of quiet: take the voice out with the voice-removal tool (`separate`) or skip those moments (`skip`) | step 17 |
| `separator` | `demucs-mlx`, `audio-separator` or `null` | the voice-removal tool installed in setup (`null` = none yet). `demucs-mlx` is fast and Apple Silicon only; `audio-separator` is slower and works anywhere | step 17 (`separate`) |
| `music` | `own`, `none` | music beds from their own files (`own`) or no music (`none`). The kit never supplies music | step 9 |
| `colourMatch` | `auto`, `off` | match the other cameras' colour to the face camera (`auto`) or leave them as shot (`off`) | step 8 (`match`) |

`version` and `history` are kept by the kit: `history` records every learned change (what, from, to, why, when).

## Saving a change they make during an edit

Always pass `--brand <brand>` on `prefs set` and `prefs learn`. Without it, on the example brand, the kit refuses
("Your active brand is the example Digital Elmo brand ... I won't change its settings"): make their own brand with
`/elmo-edit:brand` and run it again with `--brand <their brand>`; add `--brand digital-elmo` only if they really are
the example's owner.

Apply it, then:

```
node "${CLAUDE_PLUGIN_ROOT}/kit/tools/elmo.mjs" longform prefs learn music none --note "said: no music on my videos" --brand <brand>
```

and tell them in one line: "Saved: no music from now on. If that was just for this video, say so and I'll put it
back." Putting it back is `prefs set` with the old value (`node "${CLAUDE_PLUGIN_ROOT}/kit/tools/elmo.mjs" longform prefs set music own --brand <brand>`). Values that are lists or objects are passed as JSON in single
quotes, and replace the whole value, so include what was there:

```
node "${CLAUDE_PLUGIN_ROOT}/kit/tools/elmo.mjs" longform prefs learn gear.cameras '["Sony ZV-E10","iPhone","Canon R50"]' --note "new camera in this shoot" --brand <brand>
```

Usual wording and what to save:

| They say | Save |
|---|---|
| "just cut the waiting" / "no skip cards" | `deadTime cut` |
| "speed up the boring bits" | `deadTime timelapse` |
| "don't show me a plan, just the draft" | `review draft` |
| "skip the draft" | `review plan` |
| "just render it" / "no stops" | `review none` |
| "always use my DJI mic" | `mic <that camera's name>` |
| "stop zooming" / "no push-ins" | `movement none` |
| "more movement" / "punchier" | `movement lively` |
| "put the phone shots side by side" | `uprightFit side` |
| "give me 10 clip ideas" | `shortForm.count 10` |
| "no ASMR" | `asmr never` |
| "ask me before doing ASMR" | `asmr ask` |
| "don't remove my voice, just skip those bits" | `talkOver skip` |
| "no music" | `music none` |
| "leave the colours alone" | `colourMatch off` |

A choice about this one video's content ("no music in the intro", "use the wide shot here") is not a setting: do it
without saving. When unsure which they meant, apply it to this video and ask in one line whether to keep it for next
time.

## Changing the settings on purpose

"Change my long-form settings": go back through setup section 6 and save each answer with `prefs set ... --brand <brand>`. Show what is
saved with `prefs get`.
