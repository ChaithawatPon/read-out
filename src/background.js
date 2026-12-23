// Service worker: wires the toolbar icon, context menus and content script to the player.
// Speech: offline Kokoro (offscreen document synthesises and plays it), and chrome.tts for Thai.
import { chunk } from "./chunk.js";
import { createPlayer } from "./player.js";
import { normalizeSettings, speechRoute, clampRate } from "./settings.js";
import { VOICES } from "./voices.js";
import { splitWords, wordTimeline, wordIndexAt, wordIndexAtChar } from "./word-timing.js";
import { isAllowed } from "./panel-guard.js";
import { speakThai } from "./thai-tts.js";

const MENU_ID = "read-selection";
const VOICE_MENU = "voice:";
const OFFSCREEN_URL = "src/offscreen.html";

let current = null; // {id, item, onEnd, onError}: the sentence being fetched or played
let paused = false;
let seq = 0;
let creatingOffscreen = null;
let readingTabId = null; // the tab being read; the panel may drive only this tab
let currentRate = 1;
let audioOn = false; // audio has started for the current sentence (the panel says "Loading voice" until then)
let panelChunks = null; // the sentence list, sent once with the first panel state of a run
let clock = null; // {item, duration, rate, charIndex}: the word clock for the sentence being spoken
let wordItem = null; // the item whose word is highlighted now
let wordIdx = -1;
let wall = null; // Thai: chrome.tts has no audio clock, so a wall clock stands in until its word events arrive
async function ensureOffscreen() {
  if (await chrome.offscreen.hasDocument()) return;
  // WORKERS keeps the document open: AUDIO_PLAYBACK alone closes it after 30 s of silence, which unloads the model.
  creatingOffscreen ??= chrome.offscreen
    .createDocument({ url: OFFSCREEN_URL, reasons: ["AUDIO_PLAYBACK", "WORKERS"], justification: "Play the speech for read-out" })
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
    onStart: () => { if (live()) { startWall(); audioStarted(); } },
    onWord: (charIndex) => { if (live()) thaiWord(item, charIndex); },
    onEnd: () => { if (live()) { stopWall(); current = null; onEnd(); } },
    onError: (error) => { if (live()) { stopWall(); current = null; onError(error); } },
  });
}

const tts = {
  speak(text, opts) {
    audioOn = false;
    wordItem = null;
    wordIdx = -1;
    currentRate = opts.rate;
    pushPanel(lastState);
    if (speechRoute(opts.item) === "kokoro") return speakKokoro(text, opts);
    return speakThaiSentence(text, opts);
  },
  prefetch(item, { voice, rate }) {
    if (speechRoute(item) === "kokoro") post({ type: "kokoro-prefetch", text: item.text, voice, speed: rate });
  },
  stop() {
    current = null;
    paused = false;
    chrome.tts.stop();
    stopWall();
    clock = null;
    toOffscreen({ type: "stop" });
  },
  pause() { paused = true; chrome.tts.pause(); holdWall(true); toOffscreen({ type: "pause" }); },
  resume() { paused = false; chrome.tts.resume(); holdWall(false); toOffscreen({ type: "resume" }); },
};

// Audio events from the offscreen document.
function audioStarted() {
  audioOn = true;
  pushPanel(lastState);
  return highlightCurrent();
}

// Audio clock from offscreen (about 10 a second while playing): where the word is in the current sentence.
function onProgress(msg) {
  const item = current?.item;
  if (!item || !audioOn) return;
  if (!clock || clock.item !== item) clock = { item, duration: null, rate: currentRate, charIndex: null };
  if (clock.charIndex != null) return; // Thai word events are exact; the clock is only a fallback
  if (Number.isFinite(msg.duration) && msg.duration > 0) clock.duration = msg.duration;
  setWord(wordIndexAt(wordTimeline(item.text, clock), msg.t), item);
}

// chrome.tts word event: exact word start in characters.
function thaiWord(item, charIndex) {
  clock = { item, duration: null, rate: currentRate, charIndex };
  setWord(wordIndexAtChar(splitWords(item.text), charIndex), item);
}

function setWord(index, item) {
  if (index < 0 || (item === wordItem && index === wordIdx)) return;
  const w = splitWords(item.text)[index];
  if (!w) return;
  wordItem = item;
  wordIdx = index;
  if (readingTabId != null) sendToContent(readingTabId, { type: "word", start: w.start, end: w.end });
  pushPanel(lastState);
}

function startWall() {
  stopWall();
  wall = { t0: Date.now(), held: 0, heldAt: null };
  wall.timer = setInterval(() => onProgress({ t: wallTime(), duration: null }), 100);
}
function wallTime() { return wall ? ((wall.heldAt ?? Date.now()) - wall.t0 - wall.held) / 1000 : 0; }
function holdWall(on) {
  if (!wall) return;
  if (on) wall.heldAt ??= Date.now();
  else { wall.held += Date.now() - wall.heldAt; wall.heldAt = null; }
}
function stopWall() { if (wall) clearInterval(wall.timer); wall = null; }

// The reading panel gets the run's state; "closed" hides it.
function panelStatus(state) {
  if (state.status === "idle") return "closed";
  if (state.status === "done") return "finished";
  if (state.status === "error") return "error";
  if (state.status === "paused") return "paused";
  return state.loading || !audioOn ? "loading" : "reading";
}

function pushPanel(state) {
  if (readingTabId == null) return;
  const msg = {
    status: panelStatus(state),
    index: state.index ?? 0,
    total: state.total ?? 0,
    word: wordIdx >= 0 ? { index: wordIdx } : null,
    rate: currentRate,
    error: state.error,
  };
  if (panelChunks) { msg.chunks = panelChunks; panelChunks = null; }
  sendToContent(readingTabId, { type: "panel", state: msg });
}

function onAudioEvent(msg) {
  if (msg.type === "audio-started") return audioStarted();
  if (msg.type === "audio-progress") return onProgress(msg);
  if (msg.type === "audio-loading") return onState({ ...lastState, loading: true }); // first offline use
  const c = current;
  current = null;
  if (msg.type === "audio-ended") c?.onEnd();
  else if (msg.type === "audio-error") c?.onError(msg.error || "audio error");
}

const player = createPlayer(tts, onState);

let lastState = { status: "idle", index: 0, total: 0 }; // repainted on every word and audio event

const loadSettings = async () => normalizeSettings((await chrome.storage.sync.get("settings")).settings);
const saveSettings = async (change) => chrome.storage.sync.set({ settings: { ...(await loadSettings()), ...change } });

// Reads the tab's selection, or the whole article when nothing is selected. A new start replaces the current run.
async function startPlayback(tab) {
  player.stop();
  await clearHighlight(); // before collect: a late "clear" would wipe the new run's highlight targets
  await chrome.action.setBadgeText({ text: "", tabId: tab.id });
  try {
    const settings = await loadSettings();
    await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ["src/content.js"] });
    const { selection, blocks } = await chrome.tabs.sendMessage(tab.id, { type: "collect" });
    const texts = selection && selection.trim() ? [selection] : blocks;
    const list = texts.flatMap((text, block) => chunk(text).map((c) => ({ ...c, block })));
    await chrome.storage.session.set({ tabId: tab.id });
    readingTabId = tab.id;
    panelChunks = list.map((c) => c.text);
    player.play(list, { voice: settings.voice, rate: settings.rate });
  } catch (error) {
    // No page to draw on (chrome://, the Web Store), so the icon carries the reason.
    await chrome.action.setBadgeText({ text: "!", tabId: tab.id });
    await chrome.action.setTitle({ title: `read-out cannot read this page: ${error.message || error}`, tabId: tab.id });
  }
}

function onState(state) {
  lastState = state;
  if (state.status === "idle" || state.status === "done" || state.status === "error") clearHighlight();
  pushPanel(lastState);
}

async function createMenus() {
  const { voice } = await loadSettings();
  await chrome.contextMenus.removeAll();
  chrome.contextMenus.create({ id: MENU_ID, title: "Read selection aloud", contexts: ["selection"] });
  // Right-click on the icon. Chrome allows six such items.
  for (const v of VOICES) {
    chrome.contextMenus.create({ id: VOICE_MENU + v.name, title: v.label, type: "radio", checked: v.name === voice, contexts: ["action"] });
  }
}

chrome.runtime.onInstalled.addListener(() => {
  createMenus();
  chrome.storage.local.remove("geminiApiKey"); // the Gemini engine is gone; drop its stored key
});

chrome.action.onClicked.addListener(startPlayback);

chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  const id = String(info.menuItemId);
  if (id.startsWith(VOICE_MENU)) await saveSettings({ voice: id.slice(VOICE_MENU.length) });
  else if (id === MENU_ID && tab) await startPlayback(tab);
});

chrome.runtime.onMessage.addListener((message, sender) => {
  // Only the offscreen document (audio events) and the reading panel may talk here.
  if (sender.id !== chrome.runtime.id || !isAllowed(message, sender, readingTabId)) return false;
  if (String(message.type).startsWith("audio-")) { onAudioEvent(message); return false; }
  switch (message.type) {
    case "pause": player.pause(); break;
    case "resume": player.resume(); break;
    case "stop": player.stop(); break;
    case "speed":
      currentRate = clampRate(message.rate);
      player.setRate(currentRate);
      pushPanel(lastState);
      saveSettings({ rate: currentRate });
      break;
  }
  return false;
});
