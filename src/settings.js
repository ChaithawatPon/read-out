// Pure settings logic: no DOM, no chrome.* calls, so node --test can run it.
import { VOICES, DEFAULT_VOICE } from "./voices.js";

export const RATE_MIN = 0.8;
export const RATE_MAX = 2;
const RATE_DEFAULT = 1;

export function clampRate(rate) {
  const n = Number(rate);
  if (!Number.isFinite(n)) return RATE_DEFAULT;
  return Math.min(RATE_MAX, Math.max(RATE_MIN, n));
}

// The only engine is the free offline one. Anything else saved (older versions) falls back to it.
export const ENGINES = ["offline"];

export function normalizeSettings(raw) {
  const engine = ENGINES.includes(raw?.engine) ? raw.engine : "offline";
  const voice = VOICES.some((v) => v.name === raw?.voice) ? raw.voice : DEFAULT_VOICE;
  return { engine, voice, rate: clampRate(raw?.rate) };
}

// Kokoro cannot speak Thai, so the system Thai voice does.
export function speechRoute(item) {
  return item?.lang === "th" ? "thai" : "kokoro";
}
