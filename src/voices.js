// The offline voices: Kokoro-82M, on this device, free. The five we ship (af_/bf_/am_ prefixes are
// American female, British female, American male).
export const VOICES = [
  ["af_heart", "Heart"], ["af_bella", "Bella"], ["af_nicole", "Nicole"], ["bf_emma", "Emma (British)"], ["am_michael", "Michael"],
].map(([name, label]) => ({ name, label }));

export const DEFAULT_VOICE = "af_heart";
