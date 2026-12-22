import {
  filterVoices,
  normalizeSettings,
  setVoice,
  clampRate,
  buttonStates,
  uiStatus,
  voiceValue,
  parseVoiceValue,
} from "./popup-state.js";

const $ = (id) => document.getElementById(id);
const LANG_LABEL = { th: "Thai", en: "English" };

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
  return chrome.runtime
    .sendMessage({ type, voiceByLang: settings.voiceByLang, rate: settings.rate })
    .catch(() => say("Could not reach the reader. Reload the page and try again."));
}

function saveSettings() {
  chrome.storage.sync.set({ settings });
}

function fillVoices(voices) {
  const select = $("voice");
  select.replaceChildren();
  for (const lang of ["th", "en"]) {
    const group = document.createElement("optgroup");
    group.label = LANG_LABEL[lang];
    for (const v of voices.filter((x) => x.lang === lang)) {
      const option = document.createElement("option");
      option.value = voiceValue(v.lang, v.name);
      option.textContent = v.name;
      option.selected = settings.voiceByLang[lang] === v.name;
      group.append(option);
    }
    if (group.childElementCount) select.append(group);
  }
  if (!select.options.length) {
    const none = document.createElement("option");
    none.textContent = "No Thai or English voice found";
    none.disabled = true;
    select.append(none);
  }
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
  const loadVoices = () => fillVoices(filterVoices(speechSynthesis.getVoices()));
  loadVoices();
  speechSynthesis.onvoiceschanged = loadVoices;
  render();
}

$("play").addEventListener("click", () => send("play"));
$("pause").addEventListener("click", () => send(status === "paused" ? "resume" : "pause"));
$("stop").addEventListener("click", () => send("stop"));

$("voice").addEventListener("change", (e) => {
  const picked = parseVoiceValue(e.target.value);
  if (!picked) return;
  settings = setVoice(settings, picked.lang, picked.name);
  saveSettings();
});

$("rate").addEventListener("input", (e) => {
  settings = { ...settings, rate: clampRate(e.target.value) };
  showRate();
  saveSettings();
});

chrome.runtime.onMessage.addListener((msg) => {
  if (msg?.type !== "state") return;
  status = uiStatus(msg.status);
  const reading = status !== "idle" && msg.total > 0;
  say(reading ? `${status === "paused" ? "Paused" : "Reading"} ${msg.index + 1} of ${msg.total}` : "");
  render();
});

init();
