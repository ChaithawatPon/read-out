// Offscreen document: the only place speech audio plays (service workers have no Audio).
// Commands come from background.js with target "offscreen"; events go back as "audio-*" messages.
// Two paths: streamed PCM (pcm-begin / pcm / pcm-end, Web Audio) and a whole file (speak, <audio>).
import { createPcmQueue, fromBase64 } from "./pcm-queue.js";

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

chrome.runtime.onMessage.addListener((msg) => {
  if (msg?.target !== "offscreen") return false;
  switch (msg.type) {
    case "pcm-begin": getQueue().begin({ rate: msg.rate, play: msg.play }); break;
    case "pcm": queue?.push(fromBase64(msg.data)); break;
    case "pcm-end": queue?.end(); break;
    case "pcm-cancel": queue?.cancel(); break;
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
      ctx?.suspend();
      break;
  }
  return false;
});
