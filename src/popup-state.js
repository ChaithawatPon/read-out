// Pure popup logic: no DOM, no chrome.* calls, so node --test can run it.
import { DEFAULT_VOICE, isGeminiVoice } from "./voices.js";

export const RATE_MIN = 0.8;
export const RATE_MAX = 2;
const RATE_DEFAULT = 1;

// Voice language is the BCP 47 prefix ("th-TH" -> "th"). Only Thai and English menus exist.
const langOf = (voiceLang) => {
  const prefix = String(voiceLang ?? "").slice(0, 2).toLowerCase();
  return prefix === "th" || prefix === "en" ? prefix : null;
};

// The voice to use for a language: the saved Gemini voice, else the default.
export function voiceFor(settings, lang) {
  const name = settings.voiceByLang?.[lang];
  return isGeminiVoice(name) ? name : DEFAULT_VOICE;
}

export function clampRate(rate) {
  const n = Number(rate);
  if (!Number.isFinite(n)) return RATE_DEFAULT;
  return Math.min(RATE_MAX, Math.max(RATE_MIN, n));
}

export function normalizeSettings(raw) {
  const voiceByLang = {};
  for (const lang of ["th", "en"]) {
    const name = raw?.voiceByLang?.[lang];
    if (typeof name === "string" && name) voiceByLang[lang] = name;
  }
  return { voiceByLang, rate: clampRate(raw?.rate) };
}

export function setVoice(settings, voiceLang, name) {
  const lang = langOf(voiceLang);
  if (!lang) return settings;
  return { ...settings, voiceByLang: { ...settings.voiceByLang, [lang]: name } };
}

// Dropdown values carry both language and name; "|" separates them (names do not contain it in practice).
export const voiceValue = (lang, name) => `${lang}|${name}`;

export function parseVoiceValue(value) {
  const i = String(value).indexOf("|");
  if (i < 0) return null;
  const lang = langOf(value.slice(0, i));
  return lang ? { lang, name: value.slice(i + 1) } : null;
}

// status is "idle" | "playing" | "paused".
export function buttonStates(status) {
  const playing = status === "playing";
  const paused = status === "paused";
  return {
    playEnabled: !playing && !paused,
    pauseEnabled: playing || paused,
    pauseLabel: paused ? "Resume" : "Pause",
    stopEnabled: playing || paused,
  };
}

// Player statuses from background: "paused" pauses; stopped/finished/idle/error go idle; anything else is playing.
export function uiStatus(playerStatus) {
  if (playerStatus === "paused") return "paused";
  if (["stopped", "finished", "done", "idle", "error"].includes(playerStatus)) return "idle";
  return "playing";
}
