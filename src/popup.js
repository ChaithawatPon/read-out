import {
  normalizeSettings,
  setVoice,
  clampRate,
  buttonStates,
  uiStatus,
  progressText,
  GENERATING,
} from "./popup-state.js";
import { GEMINI_VOICES, voiceLabel } from "./voices.js";

const $ = (id) => document.getElementById(id);
const KEY_NAME = "geminiApiKey"; // chrome.storage.local, never synced, never shown back

let settings = normalizeSettings();
let status = "idle";

function render() {
  const s = buttonStates(status);
  $("play").disabled = !s.playEnabled;
  $("pause").disabled = !s.pauseEnabled;
  $("pause").textContent = s.pauseLabel;
  $("stop").disabled = !s.stopEnabled;
}

function say(text) {
  $("status").textContent = text;
}

function send(type) {
  if (type === "play") say(GENERATING); // immediate feedback, before the first sentence arrives
  return chrome.runtime
    .sendMessage({ type, voice: settings.voice, rate: settings.rate })
    .then((res) => {
      if (res && res.ok === false) say(res.error);
    }, () => say("Could not reach the reader. Reload the page and try again."));
}

function saveSettings() {
  chrome.storage.sync.set({ settings });
}

// One menu for every sentence, Thai or English, listing the official Gemini voices.
function fillVoices() {
  $("voice").replaceChildren(...GEMINI_VOICES.map((v) => {
    const option = document.createElement("option");
    option.value = v.name;
    option.textContent = voiceLabel(v);
    return option;
  }));
  $("voice").value = settings.voice;
}

async function refreshKeyState() {
  const saved = Boolean((await chrome.storage.local.get(KEY_NAME))[KEY_NAME]);
  $("key-status").textContent = saved ? "Key saved" : "No key saved";
  $("key-remove").disabled = !saved;
}

// Shows the playback state the background reports (also used when the popup reopens mid-read).
function showState(msg) {
  status = uiStatus(msg.status);
  if (msg.error) say(msg.error);
  else say(progressText(msg, status));
  render();
}

function showRate() {
  $("rate").value = String(settings.rate);
  $("rate-out").textContent = `${settings.rate.toFixed(1)}x`;
  $("rate").setAttribute("aria-valuetext", `${settings.rate.toFixed(1)} times speed`);
}

async function init() {
  const stored = await chrome.storage.sync.get("settings");
  settings = normalizeSettings(stored.settings);
  showRate();
  fillVoices();
  refreshKeyState();
  render();
  chrome.runtime.sendMessage({ type: "status" }).then(showState, () => {});
}

$("play").addEventListener("click", () => send("play"));
$("pause").addEventListener("click", () => send(status === "paused" ? "resume" : "pause"));
$("stop").addEventListener("click", () => send("stop"));

$("voice").addEventListener("change", (e) => {
  settings = setVoice(settings, e.target.value);
  saveSettings();
});

$("rate").addEventListener("input", (e) => {
  settings = { ...settings, rate: clampRate(e.target.value) };
  showRate();
  saveSettings();
});

$("key-save").addEventListener("click", async () => {
  const input = $("api-key");
  const key = input.value.trim();
  if (!key) return say("Paste a Gemini API key first.");
  await chrome.storage.local.set({ [KEY_NAME]: key });
  input.value = "";
  say("Key saved.");
  refreshKeyState();
});

$("key-remove").addEventListener("click", async () => {
  await chrome.storage.local.remove(KEY_NAME);
  say("Key removed.");
  refreshKeyState();
});

chrome.runtime.onMessage.addListener((msg) => {
  if (msg?.type === "state") showState(msg);
});

init();
