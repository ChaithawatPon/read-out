// The reading panel: a floating card (bottom right) rendered in a shadow root, so page CSS cannot reach it.
// Loaded by content.js. It shows the text being read, the current sentence and the current word, and
// its buttons send pause/resume/stop/speed to background. Pure helpers are exported for node tests.
import { splitWords } from "./word-timing.js";

export const HOST_TAG = "read-aloud-panel";
export const SPEEDS = [0.8, 1, 1.25, 1.5, 2];

// Next speed in the cycle; an unknown rate starts from the first speed above it.
export function nextSpeed(rate) {
  let i = SPEEDS.indexOf(rate);
  if (i < 0) i = SPEEDS.findIndex((s) => s > rate) - 1;
  return SPEEDS[(i + 1) % SPEEDS.length];
}

// "1.0×" for whole speeds, "1.25×" for the others.
export const speedLabel = (rate) => (String(rate).includes(".") ? String(rate) : rate.toFixed(1)) + "×";

// Status line text. The state comes from background: status is loading | reading | paused | finished | error.
export function labelFor({ status, index = 0, total = 0 }) {
  const where = `${Math.min(index + 1, total)} of ${total}`;
  if (status === "loading") return "Loading voice…";
  if (status === "paused") return `Paused at ${where}`;
  if (status === "finished") return "Finished";
  if (status === "error") return "Could not make the audio";
  return `Reading ${where}`;
}

// Bar fill: whole sentences done, plus the share of the current sentence that the word clock has passed.
export function progressFraction({ index = 0, total = 0, word }, sentenceWords = 0) {
  if (!(total > 0)) return 0;
  const within = word && sentenceWords > 0 ? (word.index + 1) / sentenceWords : 0;
  return Math.min(1, (index + within) / total);
}

const CSS = `
:host { all: initial; }
:host([hidden]) { display: none; }
.panel { position: fixed; right: 16px; bottom: 16px; z-index: 2147483647; box-sizing: border-box; width: 320px;
  max-width: calc(100vw - 32px); max-height: 380px; display: flex; flex-direction: column; background: #fff; color: #1c1d21;
  border: 1px solid #d9dce2; border-radius: 14px; box-shadow: 0 10px 30px #0003; font: 14px/1.5 -apple-system, system-ui, sans-serif; }
header { display: flex; align-items: center; gap: 8px; padding: 10px 12px; }
header b { font-weight: 600; }
.sub { color: #6b6f78; font-size: 12px; flex: 1; }
button { font: inherit; color: inherit; background: #fff; border: 1px solid #cfd3da; border-radius: 8px; padding: 6px 10px; cursor: pointer; }
button:focus-visible { outline: 2px solid #2563eb; outline-offset: 2px; }
button:disabled { opacity: .45; cursor: default; }
.x { border: 0; font-size: 18px; padding: 0 4px; }
.bar { height: 3px; background: #eceef2; }
.bar i { display: block; height: 3px; background: #2563eb; width: 0; transition: width .15s linear; }
.text { padding: 8px 12px; overflow: auto; flex: 1; min-height: 150px; }
.text p { margin: 0 0 8px; padding: 4px 6px; border-radius: 6px; }
.now { background: #ffef7a; color: #111; }
.read { color: #9a9da5; }
.w.wn { background: #ff9f1c; color: #111; border-radius: 3px; }
footer { display: flex; gap: 8px; padding: 10px 12px; border-top: 1px solid #eceef2; }
.main { flex: 1; background: #2563eb; border-color: #2563eb; color: #fff; font-weight: 600; }
.sp { width: 58px; }
.err { background: #fdecec; border-radius: 8px; padding: 10px; color: #7a1d1d; }
@media (prefers-reduced-motion: reduce) { .bar i { transition: none; } }
@media (prefers-color-scheme: dark) {
  .panel, button { background: #1f2126; color: #eee; border-color: #3a3d45; }
  .sub { color: #aaa; } .bar { background: #33363d; }
  .now { background: #6d5d00; color: #eee; } .read { color: #8a8e97; }
  .err { background: #4a2323; color: #ffd9d9; } footer { border-color: #33363d; }
  .main { background: #2563eb; border-color: #2563eb; color: #fff; }
}
`;

export function createPanel({ doc = globalThis.document, send = () => {} } = {}) {
  const host = doc.createElement(HOST_TAG);
  host.setAttribute("data-read-aloud-ui", "");
  host.hidden = true;
  const shadow = host.attachShadow({ mode: "open" });
  const style = doc.createElement("style");
  style.textContent = CSS;

  const el = (tag, cls, text) => {
    const n = doc.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined) n.textContent = text;
    return n;
  };
  const root = el("section");
  root.className = "panel";
  root.setAttribute("role", "dialog");
  root.setAttribute("aria-label", "Read Aloud");
  const head = el("header");
  head.append(el("b", "", "Read Aloud"));
  const sub = el("span", "sub");
  sub.setAttribute("aria-live", "polite");
  const close = el("button", "x", "×");
  close.setAttribute("aria-label", "Close");
  head.append(sub, close);
  const bar = el("div", "bar");
  const fill = el("i");
  bar.append(fill);
  const text = el("div", "text");
  text.tabIndex = 0;
  const foot = el("footer");
  const main = el("button", "main");
  const stop = el("button", "", "■ Stop");
  const speed = el("button", "sp");
  foot.append(main, stop, speed);
  root.append(head, bar, text, foot);
  shadow.append(style, root);
  doc.body.append(host);

  let state = { status: "idle", index: 0, total: 0, rate: 1 };
  let paras = [];
  let shown = { index: -1, word: -2 }; // what the sentence markup currently shows, to avoid rebuilding at 10 Hz
  let rate = 1;

  const sendAction = (type, extra) => send(type, extra);
  const hide = () => { host.hidden = true; };

  function buildChunks(chunks) {
    text.replaceChildren();
    paras = chunks.map((c) => {
      const p = el("p");
      p.textContent = c;
      text.append(p);
      return p;
    });
    shown = { index: -1, word: -2 };
  }

  // The current sentence as word spans; the word being spoken gets the stronger highlight.
  function markWords(index, wordIndex) {
    const p = paras[index];
    if (!p) return;
    const source = state.chunks?.[index] ?? "";
    const list = splitWords(source);
    if (!list.length) { p.textContent = source; return; }
    const nodes = [];
    let at = 0;
    list.forEach((w, i) => {
      if (w.start > at) nodes.push(doc.createTextNode(source.slice(at, w.start)));
      const span = el("span", i === wordIndex ? "w wn" : "w", w.text);
      nodes.push(span);
      at = w.end;
    });
    if (at < source.length) nodes.push(doc.createTextNode(source.slice(at)));
    p.replaceChildren(...nodes);
  }

  function paint() {
    const { status, index = 0 } = state;
    sub.textContent = labelFor(state);
    const sentenceWords = paras[index] ? splitWords(state.chunks[index]).length : 0;
    fill.style.width = `${Math.round(progressFraction(state, sentenceWords) * 100)}%`;

    main.disabled = status === "loading";
    if (status === "paused") { main.textContent = "▶ Resume"; main.onclick = () => sendAction("resume"); }
    else if (status === "finished" || status === "error") { main.textContent = "Close"; main.onclick = () => { sendAction("stop"); hide(); }; }
    else { main.textContent = "❚❚ Pause"; main.onclick = () => sendAction("pause"); }
    speed.textContent = speedLabel(rate);

    if (status === "error") {
      text.replaceChildren(el("div", "err", "The voice could not start. Try again, or switch the engine in the toolbar popup."));
      paras = [];
      return;
    }
    if (!paras.length && state.chunks?.length) buildChunks(state.chunks);
    const wordIndex = state.word ? state.word.index : -1;
    if (index !== shown.index || wordIndex !== shown.word) {
      paras.forEach((p, i) => { p.className = i < index ? "read" : i === index ? "now" : ""; });
      if (paras[index]) markWords(index, wordIndex);
      if (index !== shown.index && paras[index]) paras[index].scrollIntoView?.({ block: "nearest" });
      shown = { index, word: wordIndex };
    }
  }

  stop.onclick = () => { sendAction("stop"); hide(); };
  close.onclick = () => { sendAction("stop"); hide(); };
  speed.onclick = () => { rate = nextSpeed(rate); sendAction("speed", { rate }); paint(); };
  root.addEventListener("keydown", (e) => { if (e.key === "Escape") { sendAction("stop"); hide(); } });

  return {
    // state: {status, index, total, chunks?, word?: {index}, rate?, }. chunks arrive once per run.
    render(next) {
      if (next.status === "closed") return hide();
      host.hidden = false;
      if (next.chunks) { paras = []; state = { ...state, chunks: next.chunks }; }
      state = { ...state, ...next, chunks: next.chunks ?? state.chunks };
      if (next.rate) rate = next.rate;
      paint();
    },
    hide,
    host,
  };
}
