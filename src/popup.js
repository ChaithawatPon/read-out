import {
  normalizeSettings,
  setVoice,
  clampRate,
  buttonStates,
  uiStatus,
  progressText,
  GENERATING,
  LOADING,
} from "./popup-state.js";
import { VOICES } from "./voices.js";

const $ = (id) => document.getElementById(id);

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
    .sendMessage({ type, engine: settings.engine, voice: settings.voice, rate: settings.rate })
    .then((res) => {
      if (res && res.ok === false) say(res.error);
    }, () => say("Could not reach the reader. Reload the page and try again."));
}

function saveSettings() {
  chrome.storage.sync.set({ settings });
}

function fillVoices() {
  $("voice").replaceChildren(...VOICES.map((v) => {
    const option = document.createElement("option");
    option.value = v.name;
    option.textContent = v.label;
    return option;
  }));
  $("voice").value = settings.voice;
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
  render();
  chrome.runtime.sendMessage({ type: "status" }).then(showState, () => {});
  say(LOADING);
  chrome.runtime.sendMessage({ type: "warm", voice: settings.voice }).catch(() => {});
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

chrome.runtime.onMessage.addListener((msg) => {
  if (msg?.type === "state") showState(msg);
  if (msg?.type === "voice") say(msg.state === "ready" ? "Voice ready" : msg.error);
});

init();
