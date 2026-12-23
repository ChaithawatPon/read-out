# Third-party components

Checked from `node_modules/*/package.json` and the files in this repo on 2026-12-22.
Items marked **unverified** were not confirmed from a file in this repo.

| Component | Used for | Version | Licence | Source of the check |
|---|---|---|---|---|
| kokoro-js | Kokoro TTS JS library, copied to `vendor/kokoro.web.js` | 1.2.1 | Apache-2.0 | `node_modules/kokoro-js/package.json`, `LICENSE` file present |
| @huggingface/transformers | Pulled in by kokoro-js | 3.8.1 | Apache-2.0 | `node_modules/@huggingface/transformers/package.json` |
| onnxruntime-web | ONNX WASM runtime, copied to `vendor/ort-wasm-simd-threaded.jsep.{mjs,wasm}` | 1.22.0-dev.20250409-89f8206ba4 | MIT | `node_modules/onnxruntime-web/package.json` |
| phonemizer | Text to phoneme step used by kokoro-js | 1.2.1 | Apache-2.0 (package) | `node_modules/phonemizer/package.json` |
| Kokoro-82M-v1.0-ONNX (model and five voices in `models/`) | Offline voice model | Hugging Face `onnx-community/Kokoro-82M-v1.0-ONNX` | Apache-2.0, per the Hugging Face model card metadata of `onnx-community/Kokoro-82M-v1.0-ONNX` and `hexgrad/Kokoro-82M` (checked 2026-12-23). | Hugging Face API |
| espeak-ng (inside phonemizer) | Phonemes for the offline voice | built into `vendor/kokoro.web.js`, revision unknown | **GPL-3.0-or-later (upstream espeak-ng project); see note below** | `node_modules/phonemizer/dist/phonemizer.js` loads `espeakng.worker.data`; `espeakng` is in the file names |

## espeak-ng GPL question (open)

Checked 2026-12-23. This is **not legal advice**.

- `vendor/kokoro.web.js` (copied from kokoro-js) has the eSpeak NG engine and its data built in, through
  `phonemizer` 1.2.1. An earlier version of this file said the data was not included; that was wrong.
- eSpeak NG is GPL-3.0 upstream (https://github.com/espeak-ng/espeak-ng). The `phonemizer` package labels
  itself Apache-2.0; https://github.com/xenova/phonemizer.js/issues/6 disputes that and is open.
- Shipping the built engine under GPL-3.0 section 6 also needs the matching source
  (https://www.gnu.org/licenses/gpl-3.0.html). The source revision of this build is not published;
  https://github.com/xenova/phonemizer.js/issues/8 asks for it and is open. A notice alone is not enough.
- So this repository does not commit `vendor/`, and the release zip does not contain it. Users fetch the
  library themselves with `npm install` and `scripts/setup.sh`.
- A download that needs no setup waits on one of: upstream publishing the source revision and build steps,
  or replacing eSpeak NG with a permissively licensed pronunciation step (which may change pronunciation).
- Until this is settled, do not claim in release notes that everything is MIT.
