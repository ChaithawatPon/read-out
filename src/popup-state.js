// Pure popup logic: no DOM, no chrome.* calls, so node --test can run it.
import { defaultVoice, voicesFor } from "./voices.js";
import { MESSAGES } from "./gemini.js";

export const RATE_MIN = 0.8;
export const RATE_MAX = 2;
const RATE_DEFAULT = 1;

export function clampRate(rate) {
  const n = Number(rate);
  if (!Number.isFinite(n)) return RATE_DEFAULT;
  return Math.min(RATE_MAX, Math.max(RATE_MIN, n));
}

export const ENGINES = ["offline", "gemini"];

// Settings without an engine (older versions) start on the offline engine.
export function normalizeSettings(raw) {
  const engine = ENGINES.includes(raw?.engine) ? raw.engine : "offline";
  const voice = voicesFor(engine).some((v) => v.name === raw?.voice) ? raw.voice : defaultVoice(engine);
  return { engine, voice, rate: clampRate(raw?.rate) };
}

export function setVoice(settings, name) {
  return { ...settings, voice: name };
}

// Switching engine picks that engine's default voice (the two menus do not share names).
export function setEngine(settings, engine) {
  return { ...settings, engine, voice: defaultVoice(engine) };
}

// Which path speaks a sentence: Gemini for everything when chosen; offline Kokoro, except Thai
// (Kokoro cannot speak Thai, so the system Thai voice does).
export function speechRoute(engine, item) {
  if (engine === "gemini") return "gemini";
  return item?.lang === "th" ? "thai" : "kokoro";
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

// Status line while reading. Before the first audio arrives it says so; after, it shows the measured
// time to first audio in ms so the owner can read the real number.
export const GENERATING = "Generating audio...";
export const LOADING = "Loading voice...";
export function progressText(msg, status) {
  if (status === "idle" || !(msg.total > 0)) return "";
  if (msg.loading) return LOADING;
  const where = `${status === "paused" ? "Paused" : "Reading"} ${msg.index + 1} of ${msg.total}`;
  if (msg.ttfaMs == null) return status === "paused" ? where : GENERATING;
  return `${where} · first audio ${msg.ttfaMs} ms`;
}

// A playback error that means the saved key was rejected: the popup shows the key form again.
export const isBadKeyError = (message) => message === MESSAGES.badKey;

// With a key saved the form hides and only "Change key" shows; Change key reveals the form (Remove included).
export function keyPanel({ saved, editing }) {
  const showForm = !saved || editing;
  return {
    formHidden: !showForm,
    changeHidden: showForm,
    statusText: saved ? "Key saved" : "No key saved",
    removeDisabled: !saved,
  };
}
