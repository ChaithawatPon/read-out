// Offscreen document: the only place speech audio plays (service workers have no Audio).
// Commands come from background.js with target "offscreen"; events go back as "audio-*" messages.
// Kokoro synthesises each sentence here and plays it through Web Audio.
import { createPcmQueue } from "./pcm-queue.js";
import { createSynth, localModelUrl, pickBackend, MODEL_ID } from "./kokoro-engine.js";

const notify = (type, error) => chrome.runtime.sendMessage({ type, error }).catch(() => {});

// Audio clock for the reading panel's word highlight: ~10 messages a second, only while a sentence plays.
// A paused element or suspended context sends nothing, so the word holds still.
let ticker = null;
const startTicker = () => { ticker ??= setInterval(tick, 100); };
function stopTicker() { clearInterval(ticker); ticker = null; }
function tick() {
  if (queue && ctx?.state === "running") {
    const { t, duration } = queue.progress();
    chrome.runtime.sendMessage({ type: "audio-progress", t, duration }).catch(() => {});
  }
}

// Created on first streamed sentence (needs a user-gesture-started page; the popup click provides it).
let ctx = null;
let queue = null;
function getQueue() {
  if (!queue) {
    ctx = new AudioContext();
    queue = createPcmQueue(ctx, {
      onStart: (delay) => setTimeout(() => notify("audio-started"), Math.max(0, delay * 1000)),
      onEnded: () => { stopTicker(); notify("audio-ended"); },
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
  // shortcut: no WebGPU in this browser falls back to q8 WASM; a GPU that fails at load is not retried.
  const hasGpu = Boolean(await navigator.gpu?.requestAdapter().catch(() => null));
  return lib.KokoroTTS.from_pretrained(MODEL_ID, pickBackend(hasGpu));
}
const synth = createSynth({ load: loadKokoro, onLoading: () => notify("audio-loading") });
let kokoroRun = 0; // stop bumps this; a sentence that finishes after a stop is dropped

// Loads the model and runs one throwaway sentence so the first Play is fast; the popup hears the result.
async function warmVoice(voice) {
  try {
    await synth.take("Ready.", voice, 1);
    chrome.runtime.sendMessage({ type: "voice", state: "ready" }).catch(() => {});
  } catch (e) {
    chrome.runtime.sendMessage({ type: "voice", state: "error", error: e?.message || String(e) }).catch(() => {});
  }
}

async function speakKokoro({ text, voice, speed, play }) {
  const run = ++kokoroRun;
  const q = getQueue();
  try {
    const { bytes } = await synth.take(text, voice, speed);
    if (run !== kokoroRun) return;
    q.begin({ rate: 1, play }); // speed is applied by the model, not by playbackRate
    q.push(bytes);
    q.end();
    startTicker();
  } catch (e) {
    if (run === kokoroRun) notify("audio-error", e?.message || String(e));
  }
}

chrome.runtime.onMessage.addListener((msg) => {
  if (msg?.target !== "offscreen") return false;
  switch (msg.type) {
    case "kokoro-speak": speakKokoro(msg); break;
    case "kokoro-prefetch": synth.prefetch(msg.text, msg.voice, msg.speed); break;
    case "kokoro-warm": warmVoice(msg.voice); break;
    case "pause": ctx?.suspend(); break;
    case "resume": ctx?.resume(); break;
    case "stop":
      queue?.cancel();
      kokoroRun++;
      stopTicker();
      synth.reset();
      ctx?.suspend();
      break;
  }
  return false;
});
