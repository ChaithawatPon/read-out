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
    .then((res) => {
      if (res && res.ok === false) say(`Could not read this page: ${res.error}`);
    }, () => say("Could not reach the reader. Reload the page and try again."));
}

function saveSettings() {
  chrome.storage.sync.set({ settings });
}

// chrome.tts lists the voices it will actually use; speechSynthesis may name them differently.
async function ttsVoices() {
  const all = await chrome.tts.getVoices();
  return filterVoices(all.map((v) => ({ name: v.voiceName, lang: v.lang })));
}

// One dropdown per language: a Thai page needs a Thai voice and an English page an English one.
function fillVoices(voices) {
  for (const lang of ["en", "th"]) {
    const select = $(`voice-${lang}`);
    const own = voices.filter((x) => x.lang === lang);
    select.replaceChildren();
    if (!own.length) {
      const none = document.createElement("option");
      none.textContent = `No ${LANG_LABEL[lang]} voice found`;
      none.disabled = true;
      select.append(none);
      continue;
    }
    for (const v of own) {
      const option = document.createElement("option");
      option.value = voiceValue(v.lang, v.name);
      option.textContent = v.name;
      select.append(option);
    }
    if (!own.some((v) => v.name === settings.voiceByLang[lang])) {
      settings = setVoice(settings, lang, own[0].name); // show and remember the voice actually in use
      saveSettings();
    }
    select.value = voiceValue(lang, settings.voiceByLang[lang]);
  }
}

// Shows the playback state the background reports (also used when the popup reopens mid-read).
function showState(msg) {
  status = uiStatus(msg.status);
  const reading = status !== "idle" && msg.total > 0;
  say(reading ? `${status === "paused" ? "Paused" : "Reading"} ${msg.index + 1} of ${msg.total}` : "");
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
  fillVoices(await ttsVoices());
  render();
  chrome.runtime.sendMessage({ type: "status" }).then(showState, () => {});
}

$("play").addEventListener("click", () => send("play"));
$("pause").addEventListener("click", () => send(status === "paused" ? "resume" : "pause"));
$("stop").addEventListener("click", () => send("stop"));

for (const lang of ["en", "th"]) {
  $(`voice-${lang}`).addEventListener("change", (e) => {
    const picked = parseVoiceValue(e.target.value);
    if (!picked || picked.lang !== lang) return;
    settings = setVoice(settings, picked.lang, picked.name);
    saveSettings();
  });
}

$("rate").addEventListener("input", (e) => {
  settings = { ...settings, rate: clampRate(e.target.value) };
  showRate();
  saveSettings();
});

chrome.runtime.onMessage.addListener((msg) => {
  if (msg?.type === "state") showState(msg);
});

init();
