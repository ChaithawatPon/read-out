// The reading panel: a floating card (bottom right) rendered in a shadow root, so page CSS cannot reach it.
// Loaded by content.js. It shows the text being read, the current sentence and the current word, and
// its buttons send pause/resume/stop/speed to background. Pure helpers are exported for node tests.
import { splitWords } from "./word-timing.js";
import { ICON, BRUSH_FILTER } from "./icons.js";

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
/* Brush pass: the wobble filter (defined in BRUSH_FILTER, same shadow root) touches border pseudo-elements only. */
.panel { position: fixed; right: 16px; bottom: 16px; z-index: 2147483647; box-sizing: border-box; width: 320px;
  max-width: calc(100vw - 32px); max-height: 380px; display: flex; flex-direction: column; background: #fff; color: #1c1d21;
  --ink: #1f2430; --hl: #fde047; --accent: #7c3aed;
  border-radius: 14px; isolation: isolate; font: 14px/1.5 -apple-system, system-ui, sans-serif; }
.panel::before { content: ""; position: absolute; inset: -2px; border: 2.5px solid var(--ink); border-radius: inherit;
  filter: url(#ra-brush); pointer-events: none; }
header { display: flex; align-items: center; gap: 8px; padding: 10px 12px; }
header b { font: 700 17px/1.2 "Chalkboard SE", "Noteworthy", cursive; }
.ic { display: inline-flex; flex: none; }
.ic svg { width: 20px; height: 20px; }
.logo svg { width: 26px; height: 26px; }
.sub { color: #6b6f78; font-size: 12px; flex: 1; }
button { position: relative; isolation: isolate; font: inherit; color: inherit; background: none; border: 0; border-radius: 8px;
  padding: 6px 10px; cursor: pointer; display: inline-flex; align-items: center; justify-content: center; gap: 6px; }
button::before { content: ""; position: absolute; inset: -2px; border: 2px solid var(--ink); border-radius: inherit;
  filter: url(#ra-brush); pointer-events: none; }
button:focus-visible { outline: 2px solid var(--focus, #7c3aed); outline-offset: 2px; }
button:disabled { opacity: .45; cursor: default; }
.x { font-size: 18px; padding: 2px 4px; }
.bar { height: 3px; background: #eceef2; }
.bar i { display: block; height: 3px; background: var(--accent); width: 0; transition: width .15s linear; }
.text { padding: 8px 12px; overflow: auto; flex: 1; min-height: 150px; }
.text p { position: relative; isolation: isolate; margin: 0 0 8px; padding: 4px 6px; border-radius: 6px; }
/* Highlighter stroke behind the current sentence */
.now::before { content: ""; position: absolute; inset: 0 -3px 2px -3px; z-index: -1; background: var(--hl); opacity: .65;
  border-radius: 40% 8px 45% 6px / 8px 45% 6px 40%; filter: url(#ra-brush); transform: rotate(-.6deg); }
.read { color: #9a9da5; }
.w.wn { background: #ff9f1c; color: #111; border-radius: 3px; }
footer { display: flex; gap: 8px; padding: 10px 12px; border-top: 1px solid #eceef2; }
.main { flex: 1; color: #fff; font-weight: 600; }
.main::after { content: ""; position: absolute; inset: 1px; z-index: -1; background: var(--accent); border-radius: inherit;
  filter: url(#ra-brush); }
.sp { width: 58px; }
.err { background: #fdecec; border-radius: 8px; padding: 10px; color: #7a1d1d; }
@media (prefers-reduced-motion: reduce) { .bar i { transition: none; } }
@media (prefers-color-scheme: dark) {
  .panel { background: #1f2126; color: #eee; --ink: #eceef3; --hl: #6d5d00; --focus: #c4b5fd; }
  .sub { color: #aaa; } .bar { background: #33363d; }
  .read { color: #8a8e97; }
  .err { background: #4a2323; color: #ffd9d9; } footer { border-color: #33363d; }
  .main { color: #fff; }
}
`;

// A button with an icon span and a label span: label updates never wipe the icon.
function iconButton(el, cls, iconName, label) {
  const b = el("button", cls);
  const ic = el("span", "ic");
  ic.innerHTML = ICON[iconName];
  const lb = el("span", "lbl", label);
  b.append(ic, lb);
  return { b, ic, lb, icon: iconName };
}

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
  const logo = el("span", "ic logo");
  logo.innerHTML = ICON.logo;
  head.append(logo, el("b", "", "Read Aloud"));
  const sub = el("span", "sub");
  sub.setAttribute("aria-live", "polite");
  const close = el("button", "x");
  close.innerHTML = ICON.close;
  close.setAttribute("aria-label", "Close");
  head.append(sub, close);
  const bar = el("div", "bar");
  const fill = el("i");
  bar.append(fill);
  const text = el("div", "text");
  text.tabIndex = 0;
  const foot = el("footer");
  const mainBtn = iconButton(el, "main", "pause", "Pause");
  const main = mainBtn.b;
  const stopBtn = iconButton(el, "", "stop", "Stop");
  const stop = stopBtn.b;
  const speed = el("button", "sp");
  foot.append(main, stop, speed);
  root.append(head, bar, text, foot);
  const defs = el("div");
  defs.innerHTML = BRUSH_FILTER;
  shadow.append(style, defs, root);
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

  // Swaps icon and label of the main button; the icon is re-set only when it changes.
  function setMain(icon, label) {
    if (mainBtn.icon !== icon) { mainBtn.ic.innerHTML = ICON[icon]; mainBtn.icon = icon; }
    mainBtn.lb.textContent = label;
  }

  function paint() {
    const { status, index = 0 } = state;
    sub.textContent = labelFor(state);
    const sentenceWords = paras[index] ? splitWords(state.chunks[index]).length : 0;
    fill.style.width = `${Math.round(progressFraction(state, sentenceWords) * 100)}%`;

    main.disabled = status === "loading";
    if (status === "loading") setMain("wait", "Loading");
    else if (status === "paused") { setMain("play", "Resume"); main.onclick = () => sendAction("resume"); }
    else if (status === "finished" || status === "error") { setMain("close", "Close"); main.onclick = () => { sendAction("stop"); hide(); }; }
    else { setMain("pause", "Pause"); main.onclick = () => sendAction("pause"); }
    speed.textContent = speedLabel(rate);

    if (status === "error") {
      text.replaceChildren(el("div", "err", "The voice could not start. Try again."));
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
