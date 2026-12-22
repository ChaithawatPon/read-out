# Read Aloud: build spec (v3, offline only)

A Chrome extension (MV3) that reads the current page or the selected text aloud with Kokoro-82M, on this device.
No build step, no network, no API key. Plain ES modules. The Gemini engine was removed on the owner's order.

## Behaviour
- Toolbar popup: Engine (one choice, "Free (offline)"), Voice (five Kokoro voices, default Heart `af_heart`),
  Play, Pause/Resume, Stop, speed slider (0.8 to 2.0). Settings are remembered in `chrome.storage.sync`.
  A saved engine or voice outside these falls back to the default.
- Play reads the selected text if there is one, otherwise the page's main article text.
- Thai sentences are read by `chrome.tts` (system Thai voice); all other sentences by Kokoro.
- The sentence being heard is highlighted when its audio starts and scrolled into view; the highlight is
  removed on stop or finish. The reading panel follows the audio clock.
- Speed is applied by the model for Kokoro. Two sentences are prepared ahead. Stop takes effect within one second.
- Context menu "Read selection aloud" uses the same settings.
- On install or update, the old `geminiApiKey` in `chrome.storage.local` is removed.
- The popup says in one line that speech is made on this device.
- Not in v1: PDFs, images, canvas, cross-origin frames, Mac/Chrome voices other than the Thai one.

## Contracts (each file has one owner)
- `src/chunk.js`: `chunk(text, maxLen = 200) -> [{text, lang}]`.
- `src/extract.js`: `extract(root) -> [{text, node}]` readable blocks in page order.
- `src/player.js`: `createPlayer(tts, onState)`. `play(chunks, {voice, rate})`, `pause()`, `resume()`, `stop()`.
  A stale event from a stopped run never advances a new run.
- `src/kokoro-engine.js`: model loading (local files only), `createSynth`, PCM conversion.
- `src/pcm-queue.js`: schedules PCM on a Web Audio context (`push`, `begin`, `end`, `cancel`, `progress`).
- `src/voices.js`: `VOICES` (five Kokoro voices), `DEFAULT_VOICE = "af_heart"`.
- `src/popup-state.js`: pure popup logic (`normalizeSettings`, `setVoice`, `clampRate`, `speechRoute`, button states).
- `src/background.js`: service worker. Routes Kokoro sentences to the offscreen document and Thai to `chrome.tts`.
- `src/offscreen.html` / `src/offscreen.js`: the only place audio plays (Kokoro sentences through Web Audio).
- `popup.html`, `src/popup.js`, `src/content.js`, `src/panel.js`: UI, extraction call, highlighting, messages.

## Messages
popup -> background: `{type: "play"|"pause"|"resume"|"stop"|"warm"|"status"|"speed", voice, rate}`
background -> offscreen: `{target: "offscreen", type: "kokoro-speak"|"kokoro-prefetch"|"kokoro-warm"|"pause"|"resume"|"stop"}`
offscreen -> background: `{type: "audio-started"|"audio-ended"|"audio-error"|"audio-progress"|"audio-loading", error?}`
background -> content: `{type: "collect"}`, `{type: "highlight"|"word"|"panel"|"clear"}`
background -> popup: `{type: "state", status, index, total, error?}`

## Permissions
`storage`, `activeTab`, `scripting`, `contextMenus`, `offscreen`, `tts`. No host permissions.

## Proof
- `node --test`: chunking, extraction, Kokoro engine helpers, PCM queue, player queue and stale events,
  popup logic (five voices, fallback from Gemini settings), and an end-to-end run of the real background,
  offscreen, content and popup scripts against a fake chrome, a fake Kokoro module and fake Web Audio.
- Not proven by tests: real Kokoro synthesis speed and quality, a real offscreen document playing audio,
  the real highlight timing, Thai playback by the system voice, and screen reader behaviour.
