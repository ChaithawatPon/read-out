# Third-party components

Checked from `node_modules/*/package.json` and the files in this repo on 2026-12-22.
Items marked **unverified** were not confirmed from a file in this repo.

| Component | Used for | Version | Licence | Source of the check |
|---|---|---|---|---|
| kokoro-js | Kokoro TTS JS library, copied to `vendor/kokoro.web.js` | 1.2.1 | Apache-2.0 | `node_modules/kokoro-js/package.json`, `LICENSE` file present |
| @huggingface/transformers | Pulled in by kokoro-js | 3.8.1 | Apache-2.0 | `node_modules/@huggingface/transformers/package.json` |
| onnxruntime-web | ONNX WASM runtime, copied to `vendor/ort-wasm-simd-threaded.jsep.{mjs,wasm}` | 1.22.0-dev.20250409-89f8206ba4 | MIT | `node_modules/onnxruntime-web/package.json` |
| phonemizer | Text to phoneme step used by kokoro-js | 1.2.1 | Apache-2.0 (package) | `node_modules/phonemizer/package.json` |
| Kokoro-82M-v1.0-ONNX (model and five voices in `models/`) | Offline voice model | Hugging Face `onnx-community/Kokoro-82M-v1.0-ONNX` | **unverified**: believed Apache-2.0 (the upstream hexgrad/Kokoro-82M model card). No licence file is in `models/`. Check the model card on Hugging Face before publishing. | Not in node_modules |
| espeak-ng (inside phonemizer) | Phonemes for the offline voice | not separately bundled | **GPL-3.0-or-later (upstream espeak-ng project); see note below** | `node_modules/phonemizer/dist/phonemizer.js` loads `espeakng.worker.data`; `espeakng` is in the file names |

## espeak-ng GPL question (open)

- `phonemizer` ships an Emscripten build of espeak-ng. Its JS glue is in `node_modules/phonemizer/dist/phonemizer.js`.
  The `espeakng.worker.data` file it loads is **not** in `node_modules/phonemizer/dist/`. The loader does refer
  to it by name, so it must come from somewhere else (not checked here).
- `vendor/kokoro.web.js` (copied from kokoro-js) contains the phonemizer code. It contains the espeak-ng string
  matches only at the loader level, not the data.
- espeak-ng is GPL-3.0 upstream. If this repo ships the WASM or data (as in `vendor/` or a release package),
  the GPL terms may apply to that distributed part. Whether the MIT licence of this repo can stand next to it is an
  open question. This is **not legal advice**. Options to settle it before a public release:
  1. Ask a lawyer or check the phonemizer and kokoro-js authors' notes on this point.
  2. Ship without the espeak-ng data and tell users to run `scripts/setup.sh` on their own machine.
  3. Ship a GPL notice and a link to the espeak-ng source next to the bundled files.
- Until this is settled, do not claim in the release notes that everything is MIT.

## Gemini

The Gemini engine calls the Google Generative Language API. No Google code is bundled.
Use is governed by Google's API terms, and the key belongs to the user.
