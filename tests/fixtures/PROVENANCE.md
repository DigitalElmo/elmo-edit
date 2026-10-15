# Test fixtures

## speech.m4a

- Generated once (15 Oct 2026) with `hyperframes tts` 0.8.159 (Kokoro-82M, default voice af_heart) and compressed with ffmpeg to mono 24 kHz AAC 32 kbps.
- Model licence: Apache-2.0 (Kokoro-82M; kokoro-onnx runtime is MIT). Synthetic speech, no recorded person.
- Text: "This is the first sentence of the test. And here is the second sentence."
- Used by `tests/transcribe.render.mjs`. Tests never run TTS.
