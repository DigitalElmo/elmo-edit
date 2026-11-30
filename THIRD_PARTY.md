# Third-party software, fonts and media

Elmo Edit's own code, presets, components and the nine shipped sound effects are MIT licensed (see [LICENSE](LICENSE)).
Everything below belongs to its authors and keeps its own licence.

## Software

| Name | Version | Licence | How it gets to your computer |
|---|---|---|---|
| [HyperFrames](https://github.com/heygen-com/hyperframes) (HeyGen) | 0.8.159 (pinned) | Apache-2.0 | Downloaded from npm by `npx` when first used. Not bundled in this repository. |
| [GSAP](https://gsap.com) | 3.15.0 (pinned) | GSAP Standard "no charge" licence: https://gsap.com/standard-license | Installed from npm into `kit/node_modules` by `npm ci`. Not bundled in this repository. |

HyperFrames downloads its own headless Chrome and, when you first transcribe, a whisper.cpp speech model. Those come
under their own licences from their own publishers and are stored in HyperFrames' cache folder, not in this repository.

## Fonts

Installed from npm (Fontsource packages) by `npm ci`; none are bundled in this repository. All are under the
[SIL Open Font License 1.1](https://openfontlicense.org), which allows using them in videos and images.

| Family | Package | Licence | Copyright |
|---|---|---|---|
| Inter Tight | `@fontsource/inter-tight` 5.3.0 | OFL-1.1 | The Inter Project Authors |
| Inter | `@fontsource/inter` 5.3.0 | OFL-1.1 | The Inter Project Authors |
| JetBrains Mono | `@fontsource/jetbrains-mono` 5.3.0 | OFL-1.1 | The JetBrains Mono Project Authors |
| Anton | `@fontsource/anton` 5.3.0 | OFL-1.1 | The Anton Project Authors |
| Oswald | `@fontsource/oswald` 5.3.0 | OFL-1.1 | The Oswald Project Authors |
| IBM Plex Mono | `@fontsource/ibm-plex-mono` 5.3.0 | OFL-1.1 | IBM Corp. |
| Playfair Display | `@fontsource/playfair-display` 5.3.0 | OFL-1.1 | The Playfair Display Project Authors |
| Plus Jakarta Sans | `@fontsource/plus-jakarta-sans` 5.3.0 | OFL-1.1 | The Plus Jakarta Sans Project Authors |
| Space Grotesk | `@fontsource/space-grotesk` 5.3.0 | OFL-1.1 | The Space Grotesk Project Authors |
| Bebas Neue | `@fontsource/bebas-neue` 5.3.0 | OFL-1.1 | The Bebas Neue Project Authors |
| Manrope | `@fontsource/manrope` 5.3.0 | OFL-1.1 | The Manrope Project Authors |
| Outfit | `@fontsource/outfit` 5.3.0 | OFL-1.1 | The Outfit Project Authors |

The fonts after Anton are used by the six starting long-form looks (`kit/presets/looks/`).

A brand can add other fonts. Use only fonts whose licence allows embedding them in videos (Google Fonts and Fontsource
fonts do).

## Media

### Test fixture: `tests/fixtures/speech.m4a`

Synthetic speech generated with HyperFrames `tts` using the Kokoro-82M model (Apache-2.0; the kokoro-onnx runtime is MIT).
No recorded person. Details in [tests/fixtures/PROVENANCE.md](tests/fixtures/PROVENANCE.md).

### Demo clip (downloaded at setup, never redistributed)

"Message from Ibrahim for Wiki and Educon 2019" by Afifa Afrin, Wikimedia Commons, licensed CC BY-SA 4.0

- Source: https://commons.wikimedia.org/wiki/File:Message_from_Ibrahim_for_Wiki_and_Educon_2019.ogv
- Licence: https://creativecommons.org/licenses/by-sa/4.0/
- The demo downloads the clip once to your computer (`kit/demo/source.json` holds its address and checksum). It is not
  part of this repository.
- ShareAlike: the demo's FINAL is an adaptation of the clip. If you share anything made from it, credit the line above and
  share it under CC BY-SA 4.0.

### Optional extra sound effects (built locally, never redistributed)

`node kit/tools/elmo.mjs sfx extras` builds seven extra effects into `kit/sfx/extras/` from the sound library that comes
with the HyperFrames skills on your own computer. That library is under the
[Pixabay Content License](https://pixabay.com/service/license-summary/). The extras are never committed or shipped with
this repository (`kit/sfx/extras/` is ignored by git). See [kit/sfx/LICENCES.md](kit/sfx/LICENCES.md).
