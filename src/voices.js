// The five Gemini TTS voices the menu offers (official voices, gemini-3.8-flash-tts). A saved voice outside these falls back to Kore.
export const GEMINI_VOICES = [
  ["Kore", "Firm"], ["Sulafat", "Warm"], ["Charon", "Informative"], ["Puck", "Upbeat"], ["Aoede", "Breezy"],
].map(([name, style]) => ({ name, style }));

export const DEFAULT_VOICE = "Kore";
export const voiceLabel = ({ name, style }) => `${name} - ${style}`;
export const isGeminiVoice = (name) => GEMINI_VOICES.some((v) => v.name === name);
