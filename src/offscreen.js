// Offscreen document: the only place speech audio plays (service workers have no Audio).
// Commands come from background.js with target "offscreen"; events go back as "audio-*" messages.
const audio = new Audio();
const notify = (type, error) => chrome.runtime.sendMessage({ type, error }).catch(() => {});
audio.addEventListener("playing", () => notify("audio-started"));
audio.addEventListener("ended", () => notify("audio-ended"));
audio.addEventListener("error", () => notify("audio-error", "Could not play the speech"));

const play = () => audio.play().catch((e) => notify("audio-error", e?.message || "Could not play the speech"));

chrome.runtime.onMessage.addListener((msg) => {
  if (msg?.target !== "offscreen") return false;
  switch (msg.type) {
    case "speak":
      audio.src = msg.src;
      audio.playbackRate = msg.rate;
      if (msg.play) play();
      break;
    case "pause": audio.pause(); break;
    case "resume": if (audio.src) play(); break;
    case "stop": audio.pause(); audio.removeAttribute("src"); audio.load(); break;
  }
  return false;
});
