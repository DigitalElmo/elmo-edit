# Sound effects: licences

All files are 48 kHz stereo 16-bit WAV, leading silence trimmed, 2 ms fade-in, short fade-out, sample peak -3 dBFS.

## Shipped files

| File | Length | Use | Source | Licence |
|---|---|---|---|---|
| whoosh_soft.wav | 0.41 s | soft move | Synthesised by the Elmo Edit author | MIT with this repository |
| scratch.wav | 0.54 s | record scratch | Synthesised by the Elmo Edit author | MIT with this repository |
| riser_drop.wav | 0.94 s | build and drop | Synthesised by the Elmo Edit author | MIT with this repository |
| boom.wav | 1.00 s | hook, punchline (vine boom style) | Synthesised by the Elmo Edit author | MIT with this repository |
| cash.wav | 0.80 s | money, big numbers | Synthesised by the Elmo Edit author | MIT with this repository |
| alarm.wav | 0.47 s | warning buzzer | Synthesised by the Elmo Edit author | MIT with this repository |
| shutter.wav | 0.19 s | screenshot appears | Synthesised by the Elmo Edit author | MIT with this repository |
| swoosh_big.wav | 0.57 s | big transition (swell) | Synthesised by the Elmo Edit author | MIT with this repository |
| suspense.wav | 1.20 s | uh-oh stab | Synthesised by the Elmo Edit author | MIT with this repository |

## Extras (not shipped)

`node kit/tools/elmo.mjs sfx extras` builds seven more effects (whoosh_fast, pop, hit_low, click, ding, tick_count, notification) into `kit/sfx/extras/`. They are built locally from your own HyperFrames media-use sound library, which is under the Pixabay Content License (commercial use, no attribution required). They are never redistributed with this repository: `kit/sfx/extras/` is gitignored.
