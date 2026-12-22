// Two engines, one voice menu each. Offline (Kokoro, on this device, free) is the default; Gemini needs the user's key.
// The five Gemini TTS voices (official, gemini-3.8-flash-tts). A saved voice outside a menu falls back to that engine's default.
export const GEMINI_VOICES = [
  ["Kore", "Firm"], ["Sulafat", "Warm"], ["Charon", "Informative"], ["Puck", "Upbeat"], ["Aoede", "Breezy"],
].map(([name, style]) => ({ name, style }));

// The five Kokoro voices we ship (af_/bf_/am_ prefixes are American female, British female, American male).
export const KOKORO_VOICES = [
  ["af_heart", "Heart"], ["af_bella", "Bella"], ["af_nicole", "Nicole"], ["bf_emma", "Emma (British)"], ["am_michael", "Michael"],
].map(([name, label]) => ({ name, label }));

export const DEFAULT_VOICE = "Kore";
export const DEFAULT_KOKORO_VOICE = "af_heart";
export const voiceLabel = ({ name, style }) => `${name} - ${style}`;
export const voicesFor = (engine) => (engine === "gemini"
  ? GEMINI_VOICES.map((v) => ({ name: v.name, label: voiceLabel(v) }))
  : KOKORO_VOICES);
export const defaultVoice = (engine) => (engine === "gemini" ? DEFAULT_VOICE : DEFAULT_KOKORO_VOICE);
