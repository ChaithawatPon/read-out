// Thai sentences in offline mode: the system voice "Kanya" through chrome.tts (Kokoro has no Thai).
export const THAI_VOICE = "Kanya";

export function speakThai(text, { rate = 1, onStart, onWord, onEnd, onError }, api = chrome.tts) {
  api.speak(text, {
    voiceName: THAI_VOICE,
    lang: "th-TH",
    rate,
    enqueue: false,
    onEvent(event) {
      if (event.type === "start") onStart?.();
      else if (event.type === "word") onWord?.(event.charIndex ?? 0);
      else if (event.type === "end") onEnd?.();
      else if (event.type === "error") onError?.(event.errorMessage || "The Thai voice failed");
    },
  });
}
