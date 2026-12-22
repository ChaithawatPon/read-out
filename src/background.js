// Service worker: wires popup, context menu and content script to the player.
// chrome.tts is used (not speechSynthesis) because service workers have no speechSynthesis.
import { chunk } from "./chunk.js";
import { createPlayer } from "./player.js";
import { normalizeSettings } from "./popup-state.js";

const MENU_ID = "read-selection";

// chrome.tts adapter: the player's injected tts interface.
const tts = {
  speak(text, { lang, voice, rate, onEnd, onError }) {
    chrome.tts.speak(text, {
      lang,
      voiceName: voice,
      rate,
      enqueue: false,
      onEvent(event) {
        if (event.type === "end") onEnd();
        else if (event.type === "error") onError(event.errorMessage || "speech error");
        else if (event.type === "interrupted" || event.type === "cancelled") onError(event.type);
      },
    });
  },
  stop: () => chrome.tts.stop(),
  pause: () => chrome.tts.pause(),
  resume: () => chrome.tts.resume(),
};

const player = createPlayer(tts, onState);

function clampRate(rate) {
  return Math.min(2, Math.max(0.8, Number(rate) || 1));
}

async function sendToContent(tabId, message) {
  return chrome.tabs.sendMessage(tabId, message);
}

let queue = []; // chunks of the current run, for highlighting

async function startPlayback(tab, { voiceByLang, rate }) {
  await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ["src/content.js"] });
  const { selection, blocks } = await sendToContent(tab.id, { type: "collect" });
  const texts = selection && selection.trim() ? [selection] : blocks;
  const list = texts.flatMap((text, block) => chunk(text).map((c) => ({ ...c, block })));
  await chrome.storage.session.set({ tabId: tab.id });
  queue = list;
  player.play(list, { voiceByLang: voiceByLang || {}, rate: clampRate(rate) });
}

let lastState = { status: "idle", index: 0, total: 0 }; // lets a reopened popup show the current run

function onState(state) {
  lastState = state;
  chrome.runtime.sendMessage({ type: "state", ...state }).catch(() => {}); // popup may be closed
  chrome.storage.session.get("tabId").then(({ tabId }) => {
    if (tabId == null) return;
    if (state.status === "speaking") {
      const item = queue[state.index];
      if (item) sendToContent(tabId, { type: "highlight", block: item.block, text: item.text }).catch(() => {});
    } else if (state.status === "idle" || state.status === "done" || state.status === "error") {
      sendToContent(tabId, { type: "clear" }).catch(() => {});
    }
  });
}

chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.create({ id: MENU_ID, title: "Read selection aloud", contexts: ["selection"] });
});

chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  if (info.menuItemId !== MENU_ID || !tab) return;
  const stored = await chrome.storage.sync.get("settings"); // same key the popup writes
  await startPlayback(tab, normalizeSettings(stored.settings));
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  // Only the extension's own popup may control playback.
  if (sender.id !== chrome.runtime.id || sender.tab) return false;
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
    }
    sendResponse({ ok: true });
  })().catch((error) => sendResponse({ ok: false, error: String(error) }));
  return true; // async reply
});
