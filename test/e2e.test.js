// End-to-end: the REAL background.js, offscreen.js, content.js and popup.js run together against a fake
// chrome.*, a fake fetch (Gemini) and a fake <audio>. No browser, no network, no real API call.
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import { dirname, join } from "node:path";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const abs = (p) => join(ROOT, p);
const url = (p) => pathToFileURL(abs(p)).href;
let seq = 0;
// Real timers, not just ticks: content.js loads extract.js from disk, which takes real I/O time.
const settle = async () => { for (let i = 0; i < 8; i++) await new Promise((r) => setTimeout(r, 5)); };

// ---------- fake DOM (page) ----------
const SCROLLS = [];
const text = (data) => ({ nodeType: 3, data, parentElement: null, get textContent() { return this.data; } });
function el(tag, attrs = {}, ...kids) {
  const node = {
    nodeType: 1, tagName: tag.toUpperCase(), attrs, childNodes: [], parentElement: null,
    hidden: attrs.hidden !== undefined, id: attrs.id ?? "", shadowRoot: null,
    style: { display: attrs.style?.display ?? "", visibility: attrs.style?.visibility ?? "" },
    getAttribute: (n) => attrs[n] ?? null,
    get textContent() { return this.childNodes.map((c) => c.textContent).join(""); },
    append(...nodes) { for (const n of nodes) { n.parentElement = this; this.childNodes.push(n); } },
    remove() { if (this.parentElement) this.parentElement.childNodes = this.parentElement.childNodes.filter((c) => c !== this); },
    scrollIntoView() { SCROLLS.push(this); },
  };
  node.append(...kids.map((k) => (typeof k === "string" ? text(k) : k)));
  return node;
}
function texts(root, out = []) {
  for (const c of root.childNodes) (c.nodeType === 3 ? out.push(c) : texts(c, out));
  return out;
}
class Range {
  constructor(doc) { this.doc = doc; this.startContainer = null; this.startOffset = 0; this.endContainer = null; this.endOffset = 0; }
  setStart(n, o) { this.startContainer = n; this.startOffset = o; }
  setEnd(n, o) { this.endContainer = n; this.endOffset = o; }
  cloneRange() { const r = new Range(this.doc); r.setStart(this.startContainer, this.startOffset); r.setEnd(this.endContainer, this.endOffset); return r; }
  get commonAncestorContainer() {
    const chain = (n) => { const out = []; for (let x = n; x; x = x.parentElement) out.push(x); return out; };
    const end = chain(this.endContainer);
    return chain(this.startContainer).find((x) => end.includes(x));
  }
  intersectsNode(node) {
    const all = texts(this.doc.body);
    const i = all.indexOf(node), a = all.indexOf(this.startContainer), b = all.indexOf(this.endContainer);
    return i >= a && i <= b;
  }
}
const rangeText = (r) => {
  const all = texts(r.doc.body);
  let out = "";
  for (let i = all.indexOf(r.startContainer); i <= all.indexOf(r.endContainer); i++) {
    const d = all[i].data;
    const from = i === all.indexOf(r.startContainer) ? r.startOffset : 0;
    const to = i === all.indexOf(r.endContainer) ? r.endOffset : d.length;
    out += d.slice(from, to);
  }
  return out;
};
function makePage(...kids) {
  const doc = { body: el("body", {}, ...kids), head: el("head"), selection: null, nodeType: 9 };
  doc.defaultView = { getComputedStyle: (e) => ({ display: e.style?.display ?? "", visibility: e.style?.visibility ?? "" }) };
  doc.getElementById = (id) => {
    const walk = (n) => (n.id === id ? n : (n.childNodes ?? []).map(walk).find(Boolean) ?? null);
    return walk(doc.head) || walk(doc.body);
  };
  doc.createElement = (tag) => el(tag);
  doc.createRange = () => new Range(doc);
  doc.createTreeWalker = (root) => { const list = texts(root); let i = 0; return { nextNode: () => list[i++] ?? null }; };
  const adopt = (n) => { n.ownerDocument = doc; (n.childNodes ?? []).forEach(adopt); };
  adopt(doc.body); adopt(doc.head);
  return doc;
}
// Select from one text node to another (offsets into each text node).
function select(doc, startNode, startOffset, endNode, endOffset) {
  const r = new Range(doc);
  r.setStart(startNode, startOffset);
  r.setEnd(endNode, endOffset);
  doc.selection = r;
}
const textNodeContaining = (doc, s) => texts(doc.body).find((t) => t.data.includes(s));

// ---------- fake popup DOM, built from the real popup.html ids ----------
class Ctl {
  constructor(tag, attrs) {
    this.tagName = tag.toUpperCase(); this.children = []; this.listeners = {};
    this.disabled = /\bdisabled\b/.test(attrs); this.attrs = {}; this.textContent = "";
    const v = attrs.match(/\bvalue="([^"]*)"/); this.value = v ? v[1] : "";
  }
  addEventListener(type, fn) { (this.listeners[type] ??= []).push(fn); }
  dispatch(type, extra = {}) { for (const fn of this.listeners[type] ?? []) fn({ target: this, ...extra }); }
  append(...n) { this.children.push(...n); }
  replaceChildren(...n) { this.children = [...n]; }
  setAttribute(k, v) { this.attrs[k] = v; }
  focus() {}
  get childElementCount() { return this.children.length; }
  get options() { const flat = (xs) => xs.flatMap((c) => (c.tagName === "OPTGROUP" ? flat(c.children) : [c])); return flat(this.children).filter((c) => c.tagName === "OPTION"); }
}
function makePopup() {
  const html = readFileSync(abs("popup.html"), "utf8");
  const byId = {};
  for (const m of html.matchAll(/<(\w+)([^>]*?)\bid="([^"]+)"([^>]*)>/g)) byId[m[3]] = new Ctl(m[1], m[2] + " " + m[4]);
  return { getElementById: (id) => byId[id] ?? null, createElement: (tag) => new Ctl(tag, ""), byId };
}

// ---------- fake chrome: messages, storage, offscreen document, fetch and audio ----------
const liveAudio = []; // every fake <audio>; afterEach pauses them so no timer leaks into the next test
const liveSources = []; // every fake Web Audio source; afterEach stops them the same way
const waitFor = async (fn, ms = 3000) => {
  const t0 = Date.now();
  while (!fn()) {
    if (Date.now() - t0 > ms) throw new Error("timed out waiting for condition");
    await new Promise((r) => setTimeout(r, 3));
  }
};

function makeAudio(env) {
  return class FakeAudio {
    constructor() { this.src = ""; this.playbackRate = 1; this.paused = true; this.timer = null; this.listeners = {}; liveAudio.push(this); }
    addEventListener(type, fn) { (this.listeners[type] ??= []).push(fn); }
    emit(type) { for (const fn of this.listeners[type] ?? []) fn({ type }); }
    play() {
      if (!this.src) return Promise.reject(new Error("no source"));
      return new Promise((resolve) => setImmediate(() => {
        if (this.paused) { this.paused = false; env.playCount++; env.rates.push(this.playbackRate); this.emit("playing"); }
        this.arm();
        resolve();
      }));
    }
    arm() {
      clearTimeout(this.timer);
      this.timer = setTimeout(() => {
        this.timer = null;
        this.paused = true;
        env.heard.push(highlightText()); // what the page shows as the sentence ends
        this.emit("ended");
      }, env.duration);
    }
    pause() { clearTimeout(this.timer); this.timer = null; this.paused = true; }
    load() {}
    removeAttribute(name) { if (name === "src") this.src = ""; }
  };
}

// Fake Web Audio: each streamed sentence plays for env.duration ms, then its last source ends like a real one.
function makeAudioContext(env) {
  return class FakeAudioContext {
    constructor() { this.state = "running"; this.t0 = Date.now(); this.destination = {}; }
    get currentTime() { return (Date.now() - this.t0) / 1000; } // a real clock, like the audio device
    suspend() { this.state = "suspended"; }
    resume() { this.state = "running"; }
    createBuffer(ch, length, rate) { return { length, duration: length / rate, getChannelData: () => new Float32Array(length) }; }
    createBufferSource() {
      const src = {
        buffer: null, playbackRate: { value: 1 }, onended: null, timer: null,
        connect() {},
        start() {
          env.playCount++; // counted at start, like the <audio> fake
          env.rates.push(this.playbackRate.value);
          this.timer = setTimeout(() => {
            this.timer = null;
            env.heard.push(highlightText());
            this.onended?.();
          }, env.duration);
        },
        stop() { clearTimeout(this.timer); this.timer = null; this.onended = null; },
      };
      env.sources.push(src);
      liveSources.push(src);
      return src;
    }
  };
}

// One streamed SSE delta per request, as the real Interactions API sends it (audio/l16, 24 kHz).
function sseBody() {
  const pcm = Buffer.alloc(240).toString("base64"); // 120 samples
  const sse = `data: ${JSON.stringify({ event_type: "step.delta", delta: { type: "audio", data: pcm } })}\n\n`;
  return new ReadableStream({
    async pull(controller) {
      await new Promise((r) => setTimeout(r, 5));
      controller.enqueue(new TextEncoder().encode(sse));
      controller.close();
    },
  });
}

function makeFetch(env) {
  return async (url, init) => {
    env.requests.push({ url, headers: init.headers, body: JSON.parse(init.body) });
    await new Promise((resolve, reject) => {
      const t = setTimeout(resolve, 5);
      init.signal?.addEventListener("abort", () => {
        clearTimeout(t);
        reject(Object.assign(new Error("aborted"), { name: "AbortError" }));
      });
    });
    if (env.streamFail) return { ok: true, status: 200, json: async () => ({ steps: [{ type: "model_output", content: [{ type: "audio", data: "UklGRg==", mime_type: "audio/wav" }] }] }) };
    return { ok: true, status: 200, body: sseBody(), json: async () => ({ steps: [{ type: "model_output", content: [{ type: "audio", data: "UklGRg==", mime_type: "audio/wav" }] }] }) };
  };
}

function makeChrome(env) {
  const registry = { background: [], popup: [], content: [], offscreen: [] };
  const events = { installed: [], menuClicked: [] };
  const area = (store) => ({
    async get(keys) {
      if (keys === undefined) return JSON.parse(JSON.stringify(store));
      const out = {};
      const list = typeof keys === "string" ? [keys] : Array.isArray(keys) ? keys : Object.keys(keys);
      for (const k of list) out[k] = k in store ? JSON.parse(JSON.stringify(store[k])) : undefined;
      return out;
    },
    async set(obj) { Object.assign(store, JSON.parse(JSON.stringify(obj))); },
    async remove(keys) { for (const k of [].concat(keys)) delete store[k]; },
  });
  // Delivers a message to listeners; rejects when nobody is there, like Chrome does.
  function deliver(list, msg, sender) {
    return new Promise((resolve, reject) => {
      if (!list.length) return reject(new Error("Could not establish connection. Receiving end does not exist."));
      let answered = false, async = false;
      for (const fn of list) {
        const r = fn(msg, sender, (resp) => { if (!answered) { answered = true; resolve(resp); } });
        if (r === true) async = true;
      }
      if (!async && !answered) resolve(undefined);
    });
  }
  // Like runtime.sendMessage: "offscreen"-targeted messages go to the offscreen page, popup status to the popup.
  const route = (msg) => (msg.target === "offscreen" ? registry.offscreen : msg.type === "state" ? registry.popup : registry.background);
  const sendToTab = (tabId, msg) => deliver(registry.content, msg, { tab: { id: tabId } });
  async function loadPage(path, slot) {
    env.registering = slot;
    await import(`${url(path)}?n=${++seq}`);
    env.registering = null;
  }
  const chrome = {
    _registry: registry, _events: events,
    // Offline Thai goes through chrome.tts: start, then end, a few ms later.
    tts: {
      speak: (text, opts) => {
        env.thai.push({ text, voiceName: opts.voiceName, lang: opts.lang });
        setTimeout(() => { opts.onEvent({ type: "start" }); setTimeout(() => opts.onEvent({ type: "end" }), 2); }, 1);
      },
      stop: () => {}, pause: () => {}, resume: () => {},
    },
    runtime: {
      id: "ext-id",
      getURL: (p) => url(p),
      onMessage: { addListener: (fn) => registry[env.registering].push(fn) },
      onInstalled: { addListener: (fn) => events.installed.push(fn) },
      sendMessage: (msg) => deliver(route(msg), msg, { id: "ext-id" }),
    },
    offscreen: {
      hasDocument: async () => env.offscreenOpen,
      createDocument: async () => {
        if (env.offscreenOpen) throw new Error("Only a single offscreen document may be created.");
        await new Promise((r) => setTimeout(r, 2)); // the page loads before the promise resolves
        env.offscreenOpen = true;
        await loadPage("src/offscreen.js", "offscreen");
      },
    },
    contextMenus: {
      create: (o) => env.menus.push(o),
      onClicked: { addListener: (fn) => events.menuClicked.push(fn) },
    },
    tabs: {
      query: async () => [env.activeTab],
      sendMessage: (tabId, msg) => sendToTab(tabId, msg),
    },
    scripting: {
      executeScript: async ({ target, files }) => {
        if (env.failInject) throw new Error(env.failInject);
        for (const f of files) if (f === "src/content.js") runContent(target.tabId);
        return [{ result: null }];
      },
    },
    storage: { sync: area(env.sync), local: area(env.local), session: area(env.session) },
  };
  function runContent() {
    const src = readFileSync(abs("src/content.js"), "utf8");
    const contentChrome = {
      runtime: { getURL: (p) => url(p), onMessage: { addListener: (fn) => registry.content.push(fn) } },
    };
    const run = new Function("chrome", "document", "window", src);
    run(contentChrome, env.page, env.window);
  }
  return { chrome };
}

// Builds the three contexts with one shared fake chrome and reloads background fresh.
async function boot(env) {
  const { chrome } = makeChrome(env);
  globalThis.chrome = chrome;
  globalThis.fetch = makeFetch(env);
  globalThis.Audio = makeAudio(env);
  globalThis.AudioContext = makeAudioContext(env);
  globalThis.NodeFilter = { SHOW_TEXT: 4 };
  globalThis.Node = { TEXT_NODE: 3, ELEMENT_NODE: 1 };
  globalThis.CSS = { highlights: new Map() };
  globalThis.Highlight = class { constructor(range) { this.range = range; } };
  delete globalThis.__readAloudLoaded;
  env.registering = "background";
  await import(`${url("src/background.js")}?n=${++seq}`);
  env.registering = null;
  for (const fn of chrome._events.installed) fn();
  return chrome;
}
async function openPopup(env) {
  const popup = makePopup();
  globalThis.document = popup;
  env.registering = "popup";
  await import(`${url("src/popup.js")}?n=${++seq}`);
  env.registering = null;
  await settle();
  return popup;
}
function newEnv(pageDoc) {
  const env = {
    registering: null, menus: [], requests: [], heard: [], thai: [], rates: [], playCount: 0, sources: [],
    duration: 15, offscreenOpen: false,
    sync: { settings: { engine: "gemini", voice: "Kore", rate: 1 } }, local: { geminiApiKey: "test-key-123" }, session: {}, failInject: null,
    activeTab: { id: 7, url: "https://example.test/" },
    page: pageDoc,
    window: { getSelection: () => ({ isCollapsed: !pageDoc.selection, toString: () => (pageDoc.selection ? rangeText(pageDoc.selection) : ""), getRangeAt: () => pageDoc.selection }) },
  };
  return env;
}
const click = (popup, id) => popup.byId[id].dispatch("click");
const highlightText = () => (globalThis.CSS.highlights.has("read-aloud") ? rangeText(globalThis.CSS.highlights.get("read-aloud").range) : null);
const voiceOf = (req) => req.body.generation_config.speech_config[0].voice;

beforeEach(() => { SCROLLS.length = 0; globalThis.CSS = { highlights: new Map() }; });
afterEach(async () => {
  // Stop the offscreen player the way the Stop button does: its progress ticker must not outlive the test.
  for (const fn of globalThis.chrome?._registry?.offscreen ?? []) fn({ target: "offscreen", type: "stop" }, { id: "ext-id" }, () => {});
  for (const a of liveAudio) a.pause();
  liveAudio.length = 0;
  for (const src of liveSources) src.stop();
  liveSources.length = 0;
  await settle();
});

// ---------- tests ----------

test("English page: highlights each sentence as its audio starts, clears at the end", async () => {
  const page = makePage(el("h1", {}, "Title"), el("p", {}, "First sentence here. Second one there."), el("p", {}, "Another paragraph."));
  const env = newEnv(page);
  await boot(env);
  const popup = await openPopup(env);

  click(popup, "play");
  await waitFor(() => env.heard.length === 4 && highlightText() === null && popup.byId.play.disabled === false);
  assert.deepEqual(env.heard, ["Title", "First sentence here.", "Second one there.", "Another paragraph."]);
  assert.equal(popup.byId.stop.disabled, true);
  assert.ok(env.requests.every((r) => voiceOf(r) === "Kore"), "default voice");
});

test("Thai page: Thai sentences use the saved Thai voice and highlight the sentence being heard", async () => {
  const page = makePage(el("p", {}, "ฉันชอบกินข้าวผัดมาก ราคาไม่แพง. วันนี้อากาศดี."));
  const env = newEnv(page);
  env.sync.settings = { engine: "gemini", voice: "Puck", rate: 1 };
  await boot(env);
  const popup = await openPopup(env);

  click(popup, "play");
  await waitFor(() => env.heard.length >= 2);
  const thai = env.requests.filter((r) => /[\u0E00-\u0E7F]/.test(r.body.input[0].content[0].text));
  assert.ok(thai.length >= 2);
  assert.ok(thai.every((r) => voiceOf(r) === "Puck"));
  assert.equal(env.heard[0], thai[0].body.input[0].content[0].text);
});

test("selection: reads only the selected text and highlights exactly that", async () => {
  const page = makePage(el("p", {}, "First sentence here. Second one there."), el("p", {}, "Another paragraph."));
  const node = textNodeContaining(page, "Second");
  const start = node.data.indexOf("Second");
  select(page, node, start, node, start + "Second one there.".length);
  const env = newEnv(page);
  await boot(env);
  const popup = await openPopup(env);

  click(popup, "play");
  await waitFor(() => env.heard.length === 1 && highlightText() === null);
  assert.deepEqual(env.heard, ["Second one there."]);
  assert.equal(env.requests.length, 1);
});

test("context menu reads with the saved voice and speed", async () => {
  const env = newEnv(makePage(el("p", {}, "Hello there friend.")));
  env.sync.settings = { engine: "gemini", voice: "Puck", rate: 1.5 };
  const chrome = await boot(env);
  await settle();
  for (const fn of chrome._events.menuClicked) fn({ menuItemId: "read-selection" }, env.activeTab);
  await waitFor(() => env.heard.length === 1);
  assert.equal(voiceOf(env.requests[0]), "Puck");
  assert.equal(env.rates[0], 1.5);
});

test("no API key: the popup says so and nothing is requested", async () => {
  const env = newEnv(makePage(el("p", {}, "Hi there.")));
  env.local = {};
  await boot(env);
  const popup = await openPopup(env);
  click(popup, "play");
  await waitFor(() => popup.byId.status.textContent.startsWith("No Gemini API key"));
  assert.equal(env.requests.length, 0);
});

test("reopened popup asks for the current state and shows Pause and Stop", async () => {
  const env = newEnv(makePage(el("p", {}, "Hello there friend. Bye now.")));
  env.duration = 4000; // long enough that the popup reopens while sentence 1 is still playing; afterEach stops it
  await boot(env);
  const first = await openPopup(env);
  click(first, "play");
  await waitFor(() => env.playCount >= 1);

  const reopened = await openPopup(env);
  await waitFor(() => reopened.byId.pause.disabled === false);
  assert.equal(reopened.byId.play.disabled, true);
  assert.equal(reopened.byId.stop.disabled, false);
  await waitFor(() => /Reading 1 of 2/.test(reopened.byId.status.textContent));
  assert.match(reopened.byId.status.textContent, /^Reading 1 of 2 · first audio \d+ ms$/);
});

test("popup has one Voice menu of the five chosen Gemini voices and saves the pick", async () => {
  const env = newEnv(makePage(el("p", {}, "Hi.")));
  await boot(env);
  const popup = await openPopup(env);
  const voice = popup.byId.voice;
  assert.deepEqual(voice.options.map((o) => o.textContent), [
    "Kore - Firm", "Sulafat - Warm", "Charon - Informative", "Puck - Upbeat", "Aoede - Breezy",
  ]);
  assert.equal(voice.value, "Kore");
  assert.equal(popup.byId["voice-th"], undefined, "no Thai menu");

  voice.value = "Puck";
  voice.dispatch("change");
  await waitFor(() => env.sync.settings?.voice === "Puck");
  assert.deepEqual(env.sync.settings, { engine: "gemini", voice: "Puck", rate: 1 });
});

test("API key: saved to local storage only, never shown back, and removable", async () => {
  const env = newEnv(makePage(el("p", {}, "Hi.")));
  env.local = {};
  await boot(env);
  const popup = await openPopup(env);
  assert.equal(popup.byId["key-status"].textContent, "No key saved");
  popup.byId["api-key"].value = "  AIza-secret  ";
  click(popup, "key-save");
  await waitFor(() => popup.byId["key-status"].textContent === "Key saved");
  assert.equal(env.local.geminiApiKey, "AIza-secret");
  assert.equal(popup.byId["api-key"].value, "");
  assert.ok(!JSON.stringify(env.sync).includes("AIza"), "never synced");
  click(popup, "key-remove");
  await waitFor(() => popup.byId["key-status"].textContent === "No key saved");
  assert.equal(env.local.geminiApiKey, undefined);
});

test("saved key: the form is hidden, Change key reveals it with Remove, and a bad key reveals it again", async () => {
  const { MESSAGES } = await import(url("src/gemini.js"));
  const env = newEnv(makePage(el("p", {}, "Hi.")));
  const chrome = await boot(env);
  const popup = await openPopup(env);
  await waitFor(() => popup.byId["key-change-row"].hidden === false);
  assert.equal(popup.byId["key-form"].hidden, true, "key form hidden while a key is saved");
  assert.equal(popup.byId["key-change-row"].hidden, false);
  assert.equal(popup.byId["key-remove"].disabled, false);
  click(popup, "key-change");
  await waitFor(() => popup.byId["key-form"].hidden === false);
  assert.equal(popup.byId["key-change-row"].hidden, true);
  assert.equal(popup.byId["key-remove"].disabled, false, "Remove available after Change key");
  const reopened = await openPopup(env);
  await waitFor(() => reopened.byId["key-change-row"].hidden === false);
  assert.equal(reopened.byId["key-form"].hidden, true);
  for (const fn of chrome._registry.popup) fn({ type: "state", status: "error", index: 0, total: 1, error: MESSAGES.badKey });
  await waitFor(() => reopened.byId["key-form"].hidden === false);
  assert.equal(reopened.byId["key-change-row"].hidden, true);
});

test("a start that fails (restricted page) shows the reason in the popup", async () => {
  const env = newEnv(makePage(el("p", {}, "Hi.")));
  env.failInject = "Cannot access contents of the page";
  await boot(env);
  const popup = await openPopup(env);
  click(popup, "play");
  await waitFor(() => /Cannot access/.test(popup.byId.status.textContent));
});

test("stop halts speech within the second, clears the highlight and returns the popup to idle", async () => {
  const env = newEnv(makePage(el("p", {}, "Hello there friend. Bye now.")));
  env.duration = 300;
  await boot(env);
  const popup = await openPopup(env);
  click(popup, "play");
  await waitFor(() => highlightText() !== null);
  const t0 = Date.now();
  click(popup, "stop");
  await waitFor(() => highlightText() === null && popup.byId.play.disabled === false);
  assert.ok(Date.now() - t0 < 1000);
  assert.equal(popup.byId.stop.disabled, true);
  await settle();
  assert.equal(env.heard.length, 0, "the cut sentence never reports its end");
});

test("replaying while a run is going: the old run's audio never advances the new run", async () => {
  const env = newEnv(makePage(el("p", {}, "Alpha one. Beta two.")));
  env.duration = 300;
  await boot(env);
  const popup = await openPopup(env);
  click(popup, "play");
  await waitFor(() => env.playCount >= 1);
  env.duration = 15;
  click(popup, "play");
  await waitFor(() => env.heard.length === 2 && popup.byId.play.disabled === false);
  assert.deepEqual(env.heard, ["Alpha one.", "Beta two."]);
});

test("popup closed: playback still runs to the end", async () => {
  const env = newEnv(makePage(el("p", {}, "Alpha one. Beta two.")));
  const chrome = await boot(env);
  const popup = await openPopup(env);
  chrome._registry.popup.length = 0; // popup closed
  click(popup, "play");
  await waitFor(() => env.heard.length === 2);
  assert.deepEqual(env.heard, ["Alpha one.", "Beta two."]);
});

test("a finished run (player status done) shows the popup as idle, not playing", async () => {
  const { uiStatus } = await import(url("src/popup-state.js"));
  assert.equal(uiStatus("done"), "idle");
});

test("extract: a line break separates words instead of gluing them", async () => {
  const { extract } = await import(url("src/extract.js"));
  const out = extract(el("body", {}, el("p", {}, "One", el("br"), "Two.")));
  assert.deepEqual(out.map((b) => b.text), ["One Two."]);
});

test("manifest is valid for MV3: offscreen audio, tts for Thai, Gemini host only, wasm allowed", async () => {
  const m = JSON.parse(readFileSync(abs("manifest.json"), "utf8"));
  assert.equal(m.manifest_version, 3);
  assert.equal(m.background.type, "module");
  assert.equal(m.background.service_worker, "src/background.js");
  assert.deepEqual(m.permissions.sort(), ["activeTab", "contextMenus", "offscreen", "scripting", "storage", "tts"]);
  assert.match(m.content_security_policy.extension_pages, /'wasm-unsafe-eval'/);
  assert.deepEqual(m.host_permissions, ["https://generativelanguage.googleapis.com/*"]);
  assert.ok(m.web_accessible_resources.some((r) => r.resources.includes("src/extract.js")));
  assert.equal(m.action.default_popup, "popup.html");
});

test("popup tells the user page text goes to Google", () => {
  assert.match(readFileSync(abs("popup.html"), "utf8"), /Page text is sent to Google/);
});

test("stream error: that sentence falls back to the whole file and the page still reads to the end", async () => {
  const page = makePage(el("p", {}, "First sentence here. Second one there."));
  const env = newEnv(page);
  env.duration = 15;
  env.streamFail = true;
  await boot(env);
  const popup = await openPopup(env);
  click(popup, "play");
  await waitFor(() => env.heard.length === 2 && popup.byId.play.disabled === false);
  assert.deepEqual(env.heard, ["First sentence here.", "Second one there."]);
  assert.ok(env.requests.length >= 2, "streamed request, then whole-file request per sentence");
});

test("offline engine (default, no key): Thai sentences go to chrome.tts as Kanya, never to Gemini", async () => {
  const page = makePage(el("p", {}, "ฉันชอบกินข้าวผัดมาก ราคาไม่แพง. วันนี้อากาศดี."));
  const env = newEnv(page);
  env.sync.settings = { engine: "offline", voice: "af_heart", rate: 1 };
  env.local = {};
  await boot(env);
  const popup = await openPopup(env);

  click(popup, "play");
  await waitFor(() => env.thai.length === 2 && popup.byId.play.disabled === false);
  assert.ok(env.thai.every((t) => t.voiceName === "Kanya" && t.lang === "th-TH"));
  assert.equal(env.requests.length, 0, "no Gemini request");
  assert.equal(popup.byId.status.textContent, "");
});

test("Play shows Generating audio... at once, before any audio", async () => {
  const page = makePage(el("p", {}, "One sentence only."));
  const env = newEnv(page);
  env.duration = 200;
  await boot(env);
  const popup = await openPopup(env);
  click(popup, "play");
  assert.equal(popup.byId.status.textContent, "Generating audio...");
  await waitFor(() => popup.byId.stop.disabled === false || popup.byId.play.disabled === false);
  popup.byId.stop && click(popup, "stop");
});
