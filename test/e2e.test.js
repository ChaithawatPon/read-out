// End-to-end: the REAL background.js, offscreen.js, content.js run together against a fake
// chrome.*, a fake Kokoro model and fake Web Audio. No browser, no network, no real model is loaded.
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

// ---------- fake chrome: messages, storage, offscreen document, Kokoro and audio ----------
const liveSources = []; // every fake Web Audio source; afterEach stops them the same way
const waitFor = async (fn, ms = 3000) => {
  const t0 = Date.now();
  while (!fn()) {
    if (Date.now() - t0 > ms) throw new Error("timed out waiting for condition");
    await new Promise((r) => setTimeout(r, 3));
  }
};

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

// Stands in for vendor/kokoro.web.js: every sentence the offscreen player asks for is recorded in
// globalThis.__kokoroCalls (the test's env.requests) and gets a short silent result.
const FAKE_KOKORO = `export const env = {};
export const KokoroTTS = { from_pretrained: async () => ({ generate: async (text, opts) => {
  globalThis.__kokoroCalls?.push({ text, voice: opts.voice, speed: opts.speed });
  return { audio: new Float32Array(120) };
} }) };`;
const FAKE_KOKORO_URL = `data:text/javascript,${encodeURIComponent(FAKE_KOKORO)}`;

function makeChrome(env) {
  const registry = { background: [], content: [], offscreen: [] };
  const events = { installed: [], menuClicked: [], clicked: [] };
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
  // Like runtime.sendMessage: "offscreen"-targeted messages go to the offscreen page, the rest to background.
  const route = (msg) => (msg.target === "offscreen" ? registry.offscreen : registry.background);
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
      getURL: (p) => (p === "vendor/kokoro.web.js" ? FAKE_KOKORO_URL : url(p)),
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
      removeAll: async () => { env.menus.length = 0; },
      onClicked: { addListener: (fn) => events.menuClicked.push(fn) },
    },
    action: {
      onClicked: { addListener: (fn) => events.clicked.push(fn) },
      setBadgeText: async ({ text }) => { env.badge = text; },
      setTitle: async ({ title }) => { env.title = title; },
    },
    tabs: {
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
  globalThis.__kokoroCalls = env.requests;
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
// A click on the toolbar icon, and a button press in the on-page panel.
const press = (chrome, env) => { for (const fn of chrome._events.clicked) fn(env.activeTab); };
const panelSends = (chrome, env, msg) => {
  for (const fn of chrome._registry.background) fn(msg, { id: "ext-id", tab: env.activeTab }, () => {});
};
function newEnv(pageDoc) {
  const env = {
    registering: null, menus: [], requests: [], heard: [], thai: [], rates: [], playCount: 0, sources: [],
    duration: 15, offscreenOpen: false,
    sync: { settings: { engine: "offline", voice: "af_heart", rate: 1 } }, local: {}, session: {}, failInject: null,
    activeTab: { id: 7, url: "https://example.test/" },
    page: pageDoc,
    window: { getSelection: () => ({ isCollapsed: !pageDoc.selection, toString: () => (pageDoc.selection ? rangeText(pageDoc.selection) : ""), getRangeAt: () => pageDoc.selection }) },
  };
  return env;
}
const highlightText = () => (globalThis.CSS.highlights.has("read-aloud") ? rangeText(globalThis.CSS.highlights.get("read-aloud").range) : null);
// Kokoro requests for real sentences (every request is a sentence the page reads).
const spoken = (env) => env.requests;

beforeEach(() => { SCROLLS.length = 0; globalThis.CSS = { highlights: new Map() }; });
afterEach(async () => {
  // Stop the offscreen player the way the Stop button does: its progress ticker must not outlive the test.
  for (const fn of globalThis.chrome?._registry?.offscreen ?? []) fn({ target: "offscreen", type: "stop" }, { id: "ext-id" }, () => {});
  for (const src of liveSources) src.stop();
  liveSources.length = 0;
  await settle();
});

// ---------- tests ----------

test("English page: highlights each sentence as its audio starts, clears at the end", async () => {
  const page = makePage(el("h1", {}, "Title"), el("p", {}, "First sentence here. Second one there."), el("p", {}, "Another paragraph."));
  const env = newEnv(page);
  const chrome = await boot(env);

  press(chrome, env);
  await waitFor(() => env.heard.length === 4 && highlightText() === null);
  assert.deepEqual(env.heard, ["Title", "First sentence here.", "Second one there.", "Another paragraph."]);
  assert.ok(spoken(env).every((r) => r.voice === "af_heart"), "default voice");
});

test("mixed page: English is spoken by Kokoro and highlighted, Thai goes to the system Thai voice", async () => {
  const page = makePage(el("p", {}, "Hello there friend."), el("p", {}, "ฉันชอบกินข้าวผัดมาก ราคาไม่แพง."));
  const env = newEnv(page);
  const chrome = await boot(env);

  press(chrome, env);
  await waitFor(() => env.thai.length >= 1 && env.heard.length === 1);
  assert.deepEqual(env.heard, ["Hello there friend."]);
  assert.ok(env.thai.every((t) => t.voiceName === "Kanya" && t.lang === "th-TH"));
  assert.ok(spoken(env).every((r) => !/[\u0E00-\u0E7F]/.test(r.text)), "no Thai sentence reaches Kokoro");
});

test("selection: reads only the selected text and highlights exactly that", async () => {
  const page = makePage(el("p", {}, "First sentence here. Second one there."), el("p", {}, "Another paragraph."));
  const node = textNodeContaining(page, "Second");
  const start = node.data.indexOf("Second");
  select(page, node, start, node, start + "Second one there.".length);
  const env = newEnv(page);
  const chrome = await boot(env);

  press(chrome, env);
  await waitFor(() => env.heard.length === 1 && highlightText() === null);
  assert.deepEqual(env.heard, ["Second one there."]);
  assert.equal(spoken(env).length, 1);
});

test("context menu reads with the saved voice and speed", async () => {
  const env = newEnv(makePage(el("p", {}, "Hello there friend.")));
  env.sync.settings = { engine: "offline", voice: "am_michael", rate: 1.5 };
  const chrome = await boot(env);
  await settle();
  for (const fn of chrome._events.menuClicked) fn({ menuItemId: "read-selection" }, env.activeTab);
  await waitFor(() => env.heard.length === 1);
  assert.equal(spoken(env)[0].voice, "am_michael");
  assert.equal(spoken(env)[0].speed, 1.5);
});

test("a click while reading starts over with the newly selected text", async () => {
  const page = makePage(el("p", {}, "First sentence here. Second one there."));
  const env = newEnv(page);
  env.duration = 300;
  const chrome = await boot(env);
  press(chrome, env);
  await waitFor(() => env.playCount >= 1);
  const node = textNodeContaining(page, "Second");
  const start = node.data.indexOf("Second");
  select(page, node, start, node, start + "Second one there.".length);
  env.duration = 50;
  press(chrome, env);
  await waitFor(() => highlightText() === "Second one there.");
  await waitFor(() => env.heard.length === 1 && highlightText() === null);
  assert.deepEqual(env.heard, ["Second one there."]);
});

test("right-clicking the icon offers the five voices and saves the pick", async () => {
  const env = newEnv(makePage(el("p", {}, "Hi.")));
  const chrome = await boot(env);
  await settle();
  const voices = env.menus.filter((m) => m.contexts.includes("action"));
  assert.deepEqual(voices.map((m) => m.title), ["Heart", "Bella", "Nicole", "Emma (British)", "Michael"]);
  assert.deepEqual(voices.filter((m) => m.checked).map((m) => m.title), ["Heart"]);
  for (const fn of chrome._events.menuClicked) fn({ menuItemId: "voice:am_michael" }, env.activeTab);
  await waitFor(() => env.sync.settings?.voice === "am_michael");
  assert.deepEqual(env.sync.settings, { engine: "offline", voice: "am_michael", rate: 1 });
});

test("the speed picked in the panel is kept for the next click", async () => {
  const env = newEnv(makePage(el("p", {}, "Hello there friend. Bye now.")));
  env.duration = 300;
  const chrome = await boot(env);
  press(chrome, env);
  await waitFor(() => env.playCount >= 1);
  panelSends(chrome, env, { type: "speed", rate: 1.5 });
  await waitFor(() => env.sync.settings.rate === 1.5);
});

test("installing the extension removes a Gemini key saved by an older version", async () => {
  const env = newEnv(makePage(el("p", {}, "Hi.")));
  env.local = { geminiApiKey: "AIza-old" };
  await boot(env);
  await settle();
  assert.equal(env.local.geminiApiKey, undefined);
});

test("a click on a restricted page puts the reason on the icon", async () => {
  const env = newEnv(makePage(el("p", {}, "Hi.")));
  env.failInject = "Cannot access contents of the page";
  const chrome = await boot(env);
  press(chrome, env);
  await waitFor(() => env.badge === "!");
  assert.match(env.title, /Cannot access/);
});

test("the panel's Stop halts speech within the second and clears the highlight", async () => {
  const env = newEnv(makePage(el("p", {}, "Hello there friend. Bye now.")));
  env.duration = 300;
  const chrome = await boot(env);
  press(chrome, env);
  await waitFor(() => highlightText() !== null);
  const t0 = Date.now();
  panelSends(chrome, env, { type: "stop" });
  await waitFor(() => highlightText() === null);
  assert.ok(Date.now() - t0 < 1000);
  await settle();
  assert.equal(env.heard.length, 0, "the cut sentence never reports its end");
});

test("replaying while a run is going: the old run's audio never advances the new run", async () => {
  const env = newEnv(makePage(el("p", {}, "Alpha one. Beta two.")));
  env.duration = 300;
  const chrome = await boot(env);
  press(chrome, env);
  await waitFor(() => env.playCount >= 1);
  env.duration = 15;
  press(chrome, env);
  await waitFor(() => env.heard.length === 2);
  assert.deepEqual(env.heard, ["Alpha one.", "Beta two."]);
});

test("extract: a line break separates words instead of gluing them", async () => {
  const { extract } = await import(url("src/extract.js"));
  const out = extract(el("body", {}, el("p", {}, "One", el("br"), "Two.")));
  assert.deepEqual(out.map((b) => b.text), ["One Two."]);
});

test("manifest is valid for MV3: offscreen audio, tts for Thai, no host access, wasm allowed", async () => {
  const m = JSON.parse(readFileSync(abs("manifest.json"), "utf8"));
  assert.equal(m.manifest_version, 3);
  assert.equal(m.background.type, "module");
  assert.equal(m.background.service_worker, "src/background.js");
  assert.deepEqual(m.permissions.sort(), ["activeTab", "contextMenus", "offscreen", "scripting", "storage", "tts"]);
  assert.match(m.content_security_policy.extension_pages, /'wasm-unsafe-eval'/);
  assert.equal(m.host_permissions, undefined, "the extension makes no network requests");
  assert.ok(m.web_accessible_resources.some((r) => r.resources.includes("src/extract.js")));
  assert.equal(m.action.default_popup, undefined, "one click on the icon starts reading");
});

test("offline (no key): Thai sentences go to chrome.tts as Kanya, never to Kokoro", async () => {
  const page = makePage(el("p", {}, "ฉันชอบกินข้าวผัดมาก ราคาไม่แพง. วันนี้อากาศดี."));
  const env = newEnv(page);
  const chrome = await boot(env);

  press(chrome, env);
  await waitFor(() => env.thai.length === 2);
  assert.ok(env.thai.every((t) => t.voiceName === "Kanya" && t.lang === "th-TH"));
  assert.equal(spoken(env).length, 0, "no Kokoro request for Thai");
});

