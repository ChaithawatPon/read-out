# read-out

A Chrome extension (Manifest V3) that reads the current page, or the text you select, aloud.
It is free and works offline: Kokoro-82M runs inside the browser (WebAssembly). No key, no account,
and nothing leaves your computer.

Features: Play, Pause/Resume, Stop, speed slider (0.8 to 2.0), voice menu, sentence highlight that follows the audio,
and a right-click "Read selection aloud" menu item. Thai pages are read with the system Thai voice (chrome.tts).

## How to use

![How to use read-out, in eight steps](docs/how-to-use.svg)

You need Node.js with npm, Chrome (or a Chromium browser with extension support), and internet access once
for the setup download (about 400 MB of model files, measured on disk).

1. Get the code (or download and unzip `read-out-v*.zip` from the
   [latest release](https://github.com/ChaithawatPon/read-out/releases/latest) and skip the two commands below):

   ```sh
   git clone https://github.com/ChaithawatPon/read-out
   cd read-out
   ```

2. Set it up once. The first command installs kokoro-js (`--ignore-scripts` skips any install hooks); the second
   copies the library into `vendor/` and downloads the model and five voices into `models/`:

   ```sh
   npm install --ignore-scripts
   scripts/setup.sh
   ```

3. Type `chrome://extensions` in Chrome's address bar.
4. Turn on **Developer mode** (top right).
5. Click **Load unpacked** (top left).
6. Choose the `read-out` folder.
7. Click the puzzle icon in the toolbar, then the pin next to **read-out**.
8. Open or refresh a page and click the purple speech bubble. Reading starts at once; the first load takes a while.

One click reads the text you highlighted. With nothing highlighted, it reads the page's main article text.
Pause, stop and change speed in the panel on the page. To change the voice, right-click the speech bubble.

`vendor/` and `models/` are generated and git-ignored. Run `scripts/setup.sh` again after a fresh clone.
Without them, the extension does not speak English.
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

Layout: `src/` (background service worker, reading panel, offscreen audio player, Kokoro engine),
`test/`, `docs/spec.md` (the build spec), `mockup/` (the reading panel design mockup and its decision note).

## Licence

MIT. See `LICENSE`. Third-party components and their licences: see `THIRD_PARTY.md`.
