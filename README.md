# Read Aloud

A Chrome extension (Manifest V3) that reads the current page, or the text you select, aloud.
Pick one of two voice engines in the popup:

- **Offline (free)**: Kokoro-82M runs inside the browser (WebAssembly). No key, no account. Page text stays on your computer.
- **Gemini (your key)**: Google Gemini TTS voices. You paste your own Gemini API key. Page text is sent to Google to make the speech.

Features: Play, Pause/Resume, Stop, speed slider (0.8 to 2.0), voice menu, sentence highlight that follows the audio,
and a right-click "Read selection aloud" menu item. Thai and English are both supported by the Gemini voices.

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
Without them, the offline engine does not work. The Gemini engine works without them.

## Using it

1. Open a page. Optionally select some text.
2. Click the toolbar icon, choose an **Engine** and a **Voice**, then press **Play**.
3. For Gemini, paste a key in the **Gemini API key** box and press **Save**. The key is stored in
   `chrome.storage.local` on this computer. It is never shown back, and it is sent only to Google, in the
   `x-goog-api-key` header.

Play reads the selection if there is one, otherwise the page's main article text.

## Privacy

- **Offline engine**: speech is made on your computer. The model is read from the local `models/` folder.
- **Gemini engine**: the text you play (selection or article text, split into sentences) is sent to Google's
  Generative Language API to make the audio. Google's terms apply to that request. The popup shows a line
  saying so in every state.
- The API key is kept only in local extension storage. It is not synced and not logged by this project.
- The extension asks for host access only to `generativelanguage.googleapis.com`, plus the page you click on
  (`activeTab`, `scripting`).

## Limits

- Not supported in v1: PDFs, images, canvas content, cross-origin iframes, and Mac or Chrome system voices.
- The offline engine is heavy: the first run loads the model into memory and can take a while. It uses WebGPU
  when the browser has it, otherwise WebAssembly with a quantized model. Quality and speed depend on the machine.
- The Gemini engine needs your own key and internet access. Its quota and billing are set by Google.
- Long words (for example, a long Thai word) can be cut in the middle when a sentence is split into chunks.
- Only tested with the automated test suite (`npm test`). Browser behaviour on other sites is not guaranteed.

## Develop

```sh
npm test    # runs node --test over test/
```

Layout: `src/` (background service worker, popup, offscreen audio player, Kokoro and Gemini engines),
`test/`, `docs/spec.md` (the build spec), `mockup/` (the reading panel design mockup and its decision note).

## Licence

MIT. See `LICENSE`. Third-party components and their licences: see `THIRD_PARTY.md`.
