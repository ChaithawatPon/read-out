// Offscreen document: the only place speech audio plays (service workers have no Audio).
// Commands come from background.js with target "offscreen"; events go back as "audio-*" messages.
// Two paths: streamed PCM (pcm-begin / pcm / pcm-end, Web Audio) and a whole file (speak, <audio>).
import { createPcmQueue, fromBase64 } from "./pcm-queue.js";
import { createSynth, localModelUrl, MODEL_ID } from "./kokoro-engine.js";

const audio = new Audio();
const notify = (type, error) => chrome.runtime.sendMessage({ type, error }).catch(() => {});
audio.addEventListener("playing", () => notify("audio-started"));
audio.addEventListener("ended", () => notify("audio-ended"));
audio.addEventListener("error", () => notify("audio-error", "Could not play the speech"));

const play = () => audio.play().catch((e) => notify("audio-error", e?.message || "Could not play the speech"));

// Created on first streamed sentence (needs a user-gesture-started page; the popup click provides it).
let ctx = null;
let queue = null;
function getQueue() {
  if (!queue) {
    ctx = new AudioContext();
    queue = createPcmQueue(ctx, {
      onStart: (delay) => setTimeout(() => notify("audio-started"), Math.max(0, delay * 1000)),
      onEnded: () => notify("audio-ended"),
    });
  }
  return queue;
}

// Offline voice. The library and its WASM live in vendor/, the model in models/ (see scripts/setup.sh).
// Loaded on first use; every Hugging Face address is pointed at the local copy, so no request leaves the device.
async function loadKokoro() {
  const lib = await import(chrome.runtime.getURL("vendor/kokoro.web.js"));
  lib.env.wasmPaths = chrome.runtime.getURL("vendor/");
  const base = chrome.runtime.getURL("");
  const realFetch = globalThis.fetch;
  globalThis.fetch = (input, init) => {
    const url = typeof input === "string" ? input : input.url;
    const local = localModelUrl(url, base);
    return realFetch(local ?? input, init);
  };
  return lib.KokoroTTS.from_pretrained(MODEL_ID, { dtype: "q8", device: "wasm" });
}
const synth = createSynth({ load: loadKokoro, onLoading: () => notify("audio-loading") });
let kokoroRun = 0; // stop bumps this; a sentence that finishes after a stop is dropped

async function speakKokoro({ text, voice, speed, play }) {
  const run = ++kokoroRun;
  const q = getQueue();
  try {
    const { bytes } = await synth.take(text, voice, speed);
    if (run !== kokoroRun) return;
    q.begin({ rate: 1, play }); // speed is applied by the model, not by playbackRate
    q.push(bytes);
    q.end();
  } catch (e) {
    if (run === kokoroRun) notify("audio-error", e?.message || String(e));
  }
}

chrome.runtime.onMessage.addListener((msg) => {
  if (msg?.target !== "offscreen") return false;
  switch (msg.type) {
    case "pcm-begin": getQueue().begin({ rate: msg.rate, play: msg.play }); break;
    case "pcm": queue?.push(fromBase64(msg.data)); break;
    case "pcm-end": queue?.end(); break;
    case "pcm-cancel": queue?.cancel(); break;
    case "kokoro-speak": speakKokoro(msg); break;
    case "kokoro-prefetch": synth.prefetch(msg.text, msg.voice, msg.speed); break;
    case "speak":
      audio.src = msg.src;
      audio.playbackRate = msg.rate;
      if (msg.play) play();
      break;
    case "pause": audio.pause(); ctx?.suspend(); break;
    case "resume":
      if (audio.src) play();
      ctx?.resume();
      break;
    case "stop":
      audio.pause(); audio.removeAttribute("src"); audio.load();
      queue?.cancel();
      kokoroRun++;
      synth.reset();
      ctx?.suspend();
      break;
  }
  return false;
});
