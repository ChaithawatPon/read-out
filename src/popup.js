import {
  normalizeSettings,
  setVoice,
  setEngine,
  isBadKeyError,
  keyPanel,
  clampRate,
  buttonStates,
  uiStatus,
  progressText,
  GENERATING,
  LOADING,
} from "./popup-state.js";
import { voicesFor } from "./voices.js";

const $ = (id) => document.getElementById(id);
const KEY_NAME = "geminiApiKey"; // chrome.storage.local, never synced, never shown back

let settings = normalizeSettings();
let status = "idle";
let keyEditing = false; // true after "Change key" or a rejected key, until the key is saved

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
    .sendMessage({ type, engine: settings.engine, voice: settings.voice, rate: settings.rate })
    .then((res) => {
      if (res && res.ok === false) showError(res.error);
    }, () => say("Could not reach the reader. Reload the page and try again."));
}

function saveSettings() {
  chrome.storage.sync.set({ settings });
}

// One menu per engine: Kokoro voices offline, the five Gemini voices with a key.
function fillVoices() {
  $("voice").replaceChildren(...voicesFor(settings.engine).map((v) => {
    const option = document.createElement("option");
    option.value = v.name;
    option.textContent = v.label;
    return option;
  }));
  $("voice").value = settings.voice;
}

async function refreshKeyState() {
  $("key-section").hidden = settings.engine !== "gemini"; // the whole key box is Gemini-only
  const saved = Boolean((await chrome.storage.local.get(KEY_NAME))[KEY_NAME]);
  const view = keyPanel({ saved, editing: keyEditing });
  $("key-form").hidden = view.formHidden;
  $("key-change-row").hidden = view.changeHidden;
  $("key-status").textContent = view.statusText;
  $("key-remove").disabled = view.removeDisabled;
}

function showError(error) {
  say(error);
  if (isBadKeyError(error)) { keyEditing = true; refreshKeyState(); }
}

// Shows the playback state the background reports (also used when the popup reopens mid-read).
function showState(msg) {
  status = uiStatus(msg.status);
  if (msg.error) showError(msg.error);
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
  $("engine").value = settings.engine;
  fillVoices();
  refreshKeyState();
  render();
  chrome.runtime.sendMessage({ type: "status" }).then(showState, () => {});
  if (settings.engine === "offline") { say(LOADING); chrome.runtime.sendMessage({ type: "warm", voice: settings.voice }).catch(() => {}); }
}

$("play").addEventListener("click", () => send("play"));
$("pause").addEventListener("click", () => send(status === "paused" ? "resume" : "pause"));
$("stop").addEventListener("click", () => send("stop"));

$("engine").addEventListener("change", (e) => {
  settings = setEngine(settings, e.target.value);
  saveSettings();
  fillVoices();
  refreshKeyState();
});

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
  keyEditing = false;
  say("Key saved.");
  refreshKeyState();
});

$("key-change").addEventListener("click", async () => {
  keyEditing = true;
  await refreshKeyState();
  $("api-key").focus();
});

$("key-remove").addEventListener("click", async () => {
  await chrome.storage.local.remove(KEY_NAME);
  keyEditing = false;
  say("Key removed.");
  refreshKeyState();
});

chrome.runtime.onMessage.addListener((msg) => {
  if (msg?.type === "state") showState(msg);
  if (msg?.type === "voice") say(msg.state === "ready" ? "Voice ready" : msg.error);
});

init();
