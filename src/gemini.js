// Gemini TTS over REST. Request and response shape from https://aistudio.google.com/docs/speech-generation
// (Interactions API, v1beta). The key goes in the x-goog-api-key header, never in the URL.
export const TTS_MODEL = "gemini-3.8-flash-tts";
export const ENDPOINT = "https://generativelanguage.googleapis.com/v1beta/interactions";

export const MESSAGES = {
  noKey: "No Gemini API key. Add one in the popup first.",
  badKey: "Gemini rejected the API key. Check it and save it again.",
  quota: "Gemini quota reached (HTTP 429). Wait a bit and try again.",
  offline: "You are offline. Check the connection and try again.",
  failed: "Gemini could not make speech for this text.",
};

export class SpeechError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

// Returns {mime, data} where data is base64 audio. Throws SpeechError, or the AbortError from a cancelled signal.
export async function requestSpeech({ text, voice, apiKey, signal, fetchImpl = globalThis.fetch }) {
  let res;
  try {
    res = await fetchImpl(ENDPOINT, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
      body: JSON.stringify({
        model: TTS_MODEL,
        input: [{ type: "user_input", content: [{ type: "text", text }] }],
        response_format: { type: "audio" },
        generation_config: { speech_config: [{ voice }] },
      }),
      signal,
    });
  } catch (err) {
    if (err?.name === "AbortError") throw err;
    throw new SpeechError("offline", MESSAGES.offline);
  }
  const body = await res.json().catch(() => ({}));
  if (res.status === 429) throw new SpeechError("quota", MESSAGES.quota);
  if (res.status === 401 || res.status === 403) throw new SpeechError("badKey", MESSAGES.badKey);
  if (!res.ok) {
    const detail = String(body?.error?.message ?? "");
    if (res.status === 400 && /key/i.test(detail)) throw new SpeechError("badKey", MESSAGES.badKey);
    throw new SpeechError("failed", `${MESSAGES.failed} (HTTP ${res.status})`);
  }
  const audio = (body.steps ?? [])
    .filter((s) => s.type === "model_output")
    .flatMap((s) => s.content ?? [])
    .find((c) => c.type === "audio" && c.data);
  if (!audio) throw new SpeechError("failed", MESSAGES.failed);
  return { mime: audio.mime_type ?? "audio/wav", data: audio.data };
}

// A data: URL the offscreen <audio> element can play. Raw PCM (audio/l16) gets a 16-bit mono WAV header.
export function toPlayableUrl({ mime, data }) {
  if (!/l16/i.test(mime)) return `data:${mime};base64,${data}`;
  const pcm = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
  const rate = Number(/rate=(\d+)/i.exec(mime)?.[1]) || 24000;
  const h = new DataView(new ArrayBuffer(44));
  const ascii = (offset, s) => [...s].forEach((c, i) => h.setUint8(offset + i, c.charCodeAt(0)));
  ascii(0, "RIFF"); h.setUint32(4, 36 + pcm.length, true); ascii(8, "WAVE");
  ascii(12, "fmt "); h.setUint32(16, 16, true); h.setUint16(20, 1, true); h.setUint16(22, 1, true);
  h.setUint32(24, rate, true); h.setUint32(28, rate * 2, true); h.setUint16(32, 2, true); h.setUint16(34, 16, true);
  ascii(36, "data"); h.setUint32(40, pcm.length, true);
  const wav = new Uint8Array(44 + pcm.length);
  wav.set(new Uint8Array(h.buffer), 0);
  wav.set(pcm, 44);
  let bin = "";
  for (const b of wav) bin += String.fromCharCode(b);
  return `data:audio/wav;base64,${btoa(bin)}`;
}
