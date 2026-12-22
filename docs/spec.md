# Read Aloud: build spec (v1)

A Chrome extension that reads the current page aloud with the voices already on the Mac.
No network, no API key, no dependencies, no build step. Plain ES modules.

## Behaviour
- Toolbar popup: Play, Pause/Resume, Stop, speed slider (0.8 to 2.0), voice dropdown (Thai and English voices only).
- Play reads the selected text if there is one, otherwise the page's main article text.
- The sentence being read is highlighted and scrolled into view; the highlight is removed on stop or finish.
- Long pages read to the end. Stop takes effect within one second.
- Voice and speed are remembered (`chrome.storage.sync`).
- Context menu "Read selection aloud".
- Not in v1: PDFs, images, canvas, cross-origin frames.

## Contracts (each file has one owner)
- `src/chunk.js` (owner A): `chunk(text, maxLen = 200) -> [{text, lang}]`. Sentences via `Intl.Segmenter`
  (Thai works without spaces), no chunk longer than `maxLen`, `lang` is "th" when the chunk contains Thai, else "en".
- `src/extract.js` (owner A): `extract(root) -> [{text, node}]` readable blocks in page order; skips nav, header,
  footer, aside, script, style, hidden elements; walks open shadow roots. `root` needs only `tagName`,
  `childNodes`, `nodeType`, `textContent`, `shadowRoot`, so tests use plain objects.
- `src/player.js` (owner B): `createPlayer(tts, onState)` with `play(chunks, {voiceByLang, rate})`, `pause()`,
  `resume()`, `stop()`. `tts` is injected (`speak(text, options)`, `stop()`, `pause()`, `resume()`), so tests use a fake.
  `onState({status, index, total})`. A stale event from a stopped run must never advance a new run.
- `manifest.json`, `src/background.js` (owner B): service worker; wires popup and content script to the player.
- `popup.html`, `src/popup.js`, `src/content.js` (owner C): UI, extraction call, highlighting, messages.

## Messages
popup -> background: `{type: "play"|"pause"|"resume"|"stop", voiceByLang, rate}`
background -> content: `{type: "collect"}` -> reply `{selection, blocks: [string]}`
background -> content: `{type: "highlight", block, text}` / `{type: "clear"}`
background -> popup: `{type: "state", status, index, total}`

`src/content.js` is injected with `chrome.scripting.executeScript`; it loads `extract.js` with a dynamic
`import(chrome.runtime.getURL("src/extract.js"))`, listed under `web_accessible_resources`.

## Proof
- `node --test` passes: chunking (Thai and English), extraction, player queue and stale events, popup logic.
- A real Chrome run with the unpacked extension on an English page, a Thai page and a page with a selection.
  Record which voice spoke and any error. Human check: the owner listens once.
