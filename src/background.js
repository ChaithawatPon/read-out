// Service worker: wires popup, context menu and content script to the player.
// Speech: offline Kokoro (offscreen document synthesises it), Gemini TTS (fetched here, played by the
// offscreen document; service workers cannot play audio), and chrome.tts for Thai in offline mode.
import { chunk } from "./chunk.js";
import { createPlayer } from "./player.js";
import { toBase64 } from "./pcm-queue.js";
import { normalizeSettings, speechRoute } from "./popup-state.js";
import { speakThai } from "./thai-tts.js";
import { requestSpeech, streamSpeech, toPlayableUrl, SpeechError, MESSAGES } from "./gemini.js";

const MENU_ID = "read-selection";
const KEY_NAME = "geminiApiKey"; // chrome.storage.local only: never synced
const OFFSCREEN_URL = "src/offscreen.html";

let current = null; // {id, item, onEnd, onError}: the sentence being fetched or played
let paused = false;
let seq = 0;
let creatingOffscreen = null;
const controllers = new Set(); // in-flight Gemini requests; stop aborts them
const prefetched = new Map(); // "voice\ntext" -> open stream of the next sentence (at most one ahead)
let playStart = 0; // when Play was pressed; time-to-first-audio is measured from here
let firstAudioMs = null;
const keyOf = (text, voice) => `${voice}\n${text}`;

async function getApiKey() {
  return (await chrome.storage.local.get(KEY_NAME))[KEY_NAME] || "";
}

function fetchSpeech(text, voice) {
  const ctl = new AbortController();
  controllers.add(ctl);
  return getApiKey()
    .then((apiKey) => {
      if (!apiKey) throw new SpeechError("noKey", MESSAGES.noKey);
      return requestSpeech({ text, voice, apiKey, signal: ctl.signal });
    })
    .then(toPlayableUrl)
    .finally(() => controllers.delete(ctl));
}

async function ensureOffscreen() {
  if (await chrome.offscreen.hasDocument()) return;
  creatingOffscreen ??= chrome.offscreen
    .createDocument({ url: OFFSCREEN_URL, reasons: ["AUDIO_PLAYBACK"], justification: "Play the speech for Read Aloud" })
    .finally(() => { creatingOffscreen = null; });
  await creatingOffscreen;
}

// Commands to the offscreen player. Pause, resume and stop never create the document.
async function toOffscreen(msg, { create = false } = {}) {
  if (create) await ensureOffscreen();
  else if (!(await chrome.offscreen.hasDocument())) return;
  await chrome.runtime.sendMessage({ target: "offscreen", ...msg }).catch(() => {});
}

async function sendToContent(tabId, message) {
  return chrome.tabs.sendMessage(tabId, message).catch(() => {});
}

// Highlight only when the audio actually starts, so the text stays in step with the voice.
async function highlightCurrent() {
  const item = current?.item;
  if (!item) return;
  const { tabId } = await chrome.storage.session.get("tabId");
  if (tabId != null && current?.item === item) sendToContent(tabId, { type: "highlight", block: item.block, text: item.text });
}

async function clearHighlight() {
  const { tabId } = await chrome.storage.session.get("tabId");
  if (tabId != null) sendToContent(tabId, { type: "clear" });
}

// One sentence's stream: audio pieces go to `sink` once attached, else wait in `parts` (prefetch).
function openStream(text, voice) {
  const ctl = new AbortController();
  controllers.add(ctl);
  const s = { parts: [], sink: null, done: null };
  s.attach = (fn) => { for (const p of s.parts) fn(p); s.parts = []; s.sink = fn; };
  s.done = getApiKey()
    .then((apiKey) => {
      if (!apiKey) throw new SpeechError("noKey", MESSAGES.noKey);
      return streamSpeech({
        text, voice, apiKey, signal: ctl.signal,
        onAudio: (bytes) => (s.sink ? s.sink(bytes) : s.parts.push(bytes)),
      });
    })
    .finally(() => controllers.delete(ctl));
  return s;
}

// Serial outbox for audio pieces, so they reach the offscreen document in order.
let outbox = Promise.resolve();
const post = (msg) => { outbox = outbox.then(() => toOffscreen(msg, { create: true })); return outbox; };

// Offline Kokoro: the offscreen document synthesises and plays; audio events come back the usual way.
function speakKokoro(text, { item, voice, rate, onEnd, onError }) {
  current = { id: ++seq, item, onEnd, onError };
  post({ type: "kokoro-speak", text, voice, speed: rate, play: !paused });
}

// Thai in offline mode: chrome.tts speaks it, and its start/end events stand in for the audio events.
function speakThaiSentence(text, { item, rate, onEnd, onError }) {
  const id = ++seq;
  current = { id, item, onEnd, onError };
  const live = () => current?.id === id;
  speakThai(text, {
    rate,
    onStart: () => { if (live()) audioStarted(); },
    onEnd: () => { if (live()) { current = null; onEnd(); } },
    onError: (error) => { if (live()) { current = null; onError(error); } },
  });
}

// Streaming first. A stream error that is not a key, quota or abort problem falls back to the whole file.
const tts = {
  speak(text, opts) {
    const route = speechRoute(opts.engine, opts.item);
    if (route === "kokoro") return speakKokoro(text, opts);
    if (route === "thai") return speakThaiSentence(text, opts);
    return speakGemini(text, opts);
  },
  prefetch(item, { voice, rate, engine }) {
    if (speechRoute(engine, item) === "kokoro") post({ type: "kokoro-prefetch", text: item.text, voice, speed: rate });
    else if (engine === "gemini") prefetchGemini(item.text, voice);
  },
  stop() {
    current = null;
    paused = false;
    prefetched.clear();
    for (const ctl of controllers) ctl.abort();
    controllers.clear();
    chrome.tts.stop();
    toOffscreen({ type: "stop" });
  },
  pause() { paused = true; chrome.tts.pause(); toOffscreen({ type: "pause" }); },
  resume() { paused = false; chrome.tts.resume(); toOffscreen({ type: "resume" }); },
};

function speakGemini(text, { item, voice, rate, onEnd, onError }) {
  const id = ++seq;
  current = { id, item, onEnd, onError };
  const key = keyOf(text, voice);
  const s = prefetched.get(key) ?? openStream(text, voice);
  prefetched.delete(key);
  const live = () => current?.id === id;
  // Everything for this sentence goes through the outbox in order: begin, then the pieces, then the end.
  const begun = post({ type: "pcm-begin", rate, play: !paused });
  begun.then(() => {
    if (live()) s.attach((bytes) => post({ type: "pcm", data: toBase64(bytes) }));
  });
  s.done.then(
    () => begun.then(() => { if (live()) post({ type: "pcm-end" }); }),
    async (err) => {
      await begun;
      if (!live() || err?.name === "AbortError") return;
      if (["noKey", "badKey", "quota"].includes(err?.code)) {
        current = null;
        onError(err.message);
        return;
      }
      // Stream failed: drop what was streamed for this sentence and play the whole file instead.
      try {
        await post({ type: "pcm-cancel" });
        const src = await fetchSpeech(text, voice);
        if (!live()) return;
        await post({ type: "speak", src, rate, play: !paused });
      } catch (fallbackErr) {
        if (!live() || fallbackErr?.name === "AbortError") return;
        current = null;
        onError(fallbackErr instanceof SpeechError ? fallbackErr.message : String(fallbackErr?.message || fallbackErr));
      }
    },
  );
}

function prefetchGemini(text, voice) {
  const key = keyOf(text, voice);
  if (prefetched.has(key)) return;
  const s = openStream(text, voice);
  s.done.catch(() => {}); // a failed prefetch is reported when its sentence is spoken
  prefetched.set(key, s);
}

// Audio events from the offscreen document.
function audioStarted() {
  if (firstAudioMs === null && playStart) {
    firstAudioMs = Date.now() - playStart;
    onState({ ...lastState, loading: false }); // popup shows the measured number
  }
  return highlightCurrent();
}

function onAudioEvent(msg) {
  if (msg.type === "audio-started") return audioStarted();
  if (msg.type === "audio-loading") return onState({ ...lastState, loading: true }); // first offline use
  const c = current;
  current = null;
  if (msg.type === "audio-ended") c?.onEnd();
  else if (msg.type === "audio-error") c?.onError(msg.error || "audio error");
}

const player = createPlayer(tts, onState);

let lastState = { status: "idle", index: 0, total: 0 }; // lets a reopened popup show the current run

async function startPlayback(tab, message) {
  const settings = normalizeSettings(message);
  if (settings.engine === "gemini" && !(await getApiKey())) throw new Error(MESSAGES.noKey);
  await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ["src/content.js"] });
  const { selection, blocks } = await chrome.tabs.sendMessage(tab.id, { type: "collect" });
  const texts = selection && selection.trim() ? [selection] : blocks;
  const list = texts.flatMap((text, block) => chunk(text).map((c) => ({ ...c, block })));
  await chrome.storage.session.set({ tabId: tab.id });
  playStart = Date.now();
  firstAudioMs = null;
  player.play(list, { voice: settings.voice, rate: settings.rate, engine: settings.engine });
}

function onState(state) {
  lastState = { ...state, ttfaMs: firstAudioMs };
  chrome.runtime.sendMessage({ type: "state", ...lastState }).catch(() => {}); // popup may be closed // popup may be closed
  if (state.status === "idle" || state.status === "done" || state.status === "error") clearHighlight();
}

chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.create({ id: MENU_ID, title: "Read selection aloud", contexts: ["selection"] });
});

chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  if (info.menuItemId !== MENU_ID || !tab) return;
  const stored = await chrome.storage.sync.get("settings"); // same key the popup writes
  await startPlayback(tab, stored.settings);
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  // Only the extension's own pages (popup, offscreen document) may talk here.
  if (sender.id !== chrome.runtime.id || sender.tab) return false;
  if (String(message.type).startsWith("audio-")) { onAudioEvent(message); return false; }
  if (message.type === "status") { sendResponse({ type: "state", ...lastState }); return false; }
  (async () => {
    switch (message.type) {
      case "play": {
        const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
        if (tab) await startPlayback(tab, message);
        break;
      }
      case "pause": player.pause(); break;
      case "resume": player.resume(); break;
      case "stop": player.stop(); break;
      case "warm": await toOffscreen({ type: "kokoro-warm", voice: message.voice }, { create: true }); break;
    }
    sendResponse({ ok: true });
  })().catch((error) => sendResponse({ ok: false, error: error.message || String(error) }));
  return true; // async reply
});
