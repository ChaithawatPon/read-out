# Read Aloud: build spec (v2, owner decision 22-12-2026)

A Chrome extension (MV3) that reads the current page aloud with Google Gemini TTS voices.
No build step, no dependencies, plain ES modules. Page text is sent to Google to make the speech.

## Behaviour
- Toolbar popup: Play, Pause/Resume, Stop, speed slider (0.8 to 2.0), one "Voice" menu.
  It lists only five Gemini voices as "Name - Style": Kore - Firm, Sulafat - Warm, Charon - Informative,
  Puck - Upbeat, Aoede - Breezy. The same voice reads Thai and English (Gemini detects the language).
  Default Kore. Remembered. A saved voice outside these five falls back to Kore.
- API key field (password type) with Save and Remove. Status reads "Key saved" or "No key saved".
  The key lives in `chrome.storage.local` only (never sync, never logged, never shown back), and is sent
  only to Google, in the `x-goog-api-key` header.
- With no key saved, the key section (label, status line, input, Save, Remove) is shown.
  With a key saved, the whole section is hidden and only a small "Change key" button shows. Change key reveals
  the section again, with Remove available, and moves focus to the input. Keyboard and screen reader users get
  the same controls; the hidden section is removed from the accessibility tree.
- A bad-key error from playback (or from starting a read) reveals the key section again, so the key can be replaced.
- The popup says in one line that page text is sent to Google. That line stays visible in every state.
- Play reads the selected text if there is one, otherwise the page's main article text.
- The sentence being heard is highlighted when its audio starts, and scrolled into view; the highlight is
  removed on stop or finish.
- Speed is the audio `playbackRate`. Pause, resume and stop act on the audio at once; stop takes effect
  within one second and aborts in-flight requests.
- One sentence is fetched ahead of the one playing. Nothing else is requested.
- Popup messages: no key ("No Gemini API key..."), bad key (401/403, or 400 naming the key), quota (429),
  offline (network failure), any other failure (HTTP status).
- Context menu "Read selection aloud" uses the same settings.
- Not in v1: PDFs, images, canvas, cross-origin frames, Mac/Chrome voices.

## Gemini request (source: https://aistudio.google.com/docs/speech-generation)
- `POST https://generativelanguage.googleapis.com/v1beta/interactions`
- Headers: `Content-Type: application/json`, `x-goog-api-key: <key>`.
- Body: `{model: "gemini-3.8-flash-tts", input: [{type: "user_input", content: [{type: "text", text}]}],
  response_format: {type: "audio"}, generation_config: {speech_config: [{voice}]}}`.
- Response: audio is in `steps[]` with `type: "model_output"`, then `content[]` with `type: "audio"` and `data`
  (base64). Unary audio is WAV (24 kHz mono 16-bit). Raw `audio/l16` is wrapped in a WAV header.
- Thai is supported by the model; the language is detected automatically, so one voice serves every sentence.

## Contracts (each file has one owner)
- `src/chunk.js`: `chunk(text, maxLen = 200) -> [{text, lang}]`. Sentences via `Intl.Segmenter`. Bounds the text per request.
- `src/extract.js`: `extract(root) -> [{text, node}]` readable blocks in page order.
- `src/player.js`: `createPlayer(tts, onState)`. `play(chunks, {voice, rate})`, `pause()`, `resume()`, `stop()`.
  `tts.speak(text, {item, voice, rate, onEnd, onError})`, `tts.prefetch(text, voice)` (optional, one ahead),
  `tts.stop()`, `tts.pause()`, `tts.resume()`. A stale event from a stopped run never advances a new run.
- `src/gemini.js`: `requestSpeech({text, voice, apiKey, signal})` returns `{mime, data}` or throws `SpeechError`;
  `toPlayableUrl({mime, data})` returns a data URL.
- `src/voices.js`: `GEMINI_VOICES` (the five menu voices), `DEFAULT_VOICE = "Kore"`, `voiceLabel`, `isGeminiVoice`.
- `src/popup-state.js`: pure popup logic (`normalizeSettings` -> `{voice, rate}`, `setVoice`, `clampRate`, button states,
  `keyPanel({saved, editing})` for the key section, `isBadKeyError`).
  Settings are `{voice, rate}`. An older `voiceByLang.en` carries over as `voice`; the Thai pick is dropped.
- `src/background.js`: service worker. The `tts` adapter fetches (Gemini) and hands audio to the offscreen document.
- `src/offscreen.html` / `src/offscreen.js`: the only place audio plays. Gets `speak|pause|resume|stop` from
  background (`target: "offscreen"`), sends back `audio-started|audio-ended|audio-error`.
- `popup.html`, `src/popup.js`, `src/content.js`: UI, extraction call, highlighting, messages.
  Popup ids for the key section: `key-form` (label, status, input, Save, Remove), `key-change-row` (Change key).

## Messages
popup -> background: `{type: "play"|"pause"|"resume"|"stop", voice, rate}`, `{type: "status"}`
background -> content: `{type: "collect"}` -> `{selection, blocks: [string]}`; `{type: "highlight", block, text}`; `{type: "clear"}`
background -> offscreen: `{target: "offscreen", type: "speak", src, rate, play}`, `{type: "pause"|"resume"|"stop"}`
offscreen -> background: `{type: "audio-started"|"audio-ended"|"audio-error", error?}`
background -> popup: `{type: "state", status, index, total, error?}`

## Permissions
`storage`, `activeTab`, `scripting`, `contextMenus`, `offscreen`; host `https://generativelanguage.googleapis.com/*`.
No `tts`.

## Proof
- `node --test`: chunking, extraction, Gemini request/response/errors/WAV header, player queue and stale events,
  popup logic (five voices, voice fallback, key panel states, bad-key detection), and an end-to-end run of the real background, offscreen, content and popup scripts against a fake
  chrome, fake fetch and fake audio.
- Not proven by tests: a real Gemini call (request and response format, audio MIME, key handling), a real
  offscreen document playing audio, the real highlight timing, the real CSS of the key section (the `[hidden]` rule
  is checked by reading, not rendered), screen reader behaviour. Needs a real run with a real key: the owner
  listens once in English and Thai, and checks a bad key, a 429 and offline messages.
