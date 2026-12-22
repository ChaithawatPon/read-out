# Read Aloud

A Chrome extension (Manifest V3) that reads the current page, or the text you select, aloud.
It is free and works offline: Kokoro-82M runs inside the browser (WebAssembly). No key, no account,
and nothing leaves your computer.

Features: Play, Pause/Resume, Stop, speed slider (0.8 to 2.0), voice menu, sentence highlight that follows the audio,
and a right-click "Read selection aloud" menu item. Thai pages are read with the system Thai voice (chrome.tts).

## Install

Requirements: Node.js and npm, Chrome (or a Chromium browser with extension support), and internet access once,
for the setup download (about 400 MB of model files, measured on disk).

```sh
npm install --ignore-scripts   # installs kokoro-js; --ignore-scripts skips any install hooks
scripts/setup.sh               # copies the Kokoro library and WASM into vendor/, downloads the model and five voices into models/
```

Then load the extension:

1. Open `chrome://extensions`.
2. Turn on **Developer mode**.
3. Click **Load unpacked** and choose this folder.

`vendor/` and `models/` are generated and git-ignored. Run `scripts/setup.sh` again after a fresh clone.
Without them, the extension does not speak English.

## Using it

1. Open a page. Optionally select some text.
2. Click the toolbar icon, choose a **Voice**, then press **Play**.

Play reads the selection if there is one, otherwise the page's main article text.
An older version's Gemini key, if one was saved, is removed when the extension updates.

## Privacy

- Speech is made on your computer. The model is read from the local `models/` folder.
- The extension makes no network requests and asks for no host access. It uses `activeTab` and `scripting`
  for the page you click on.

## Limits

- Not supported in v1: PDFs, images, canvas content, cross-origin iframes, and Mac or Chrome system voices.
- Speech is heavy: the first run loads the model into memory and can take a while. It uses WebGPU
  when the browser has it, otherwise WebAssembly with a quantized model. Quality and speed depend on the machine.
- Long words (for example, a long Thai word) can be cut in the middle when a sentence is split into chunks.
- Only tested with the automated test suite (`npm test`). Browser behaviour on other sites is not guaranteed.

## Develop

```sh
npm test    # runs node --test over test/
```

Layout: `src/` (background service worker, popup, offscreen audio player, Kokoro engine),
`test/`, `docs/spec.md` (the build spec), `mockup/` (the reading panel design mockup and its decision note).

## Licence

MIT. See `LICENSE`. Third-party components and their licences: see `THIRD_PARTY.md`.
