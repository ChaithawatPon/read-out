// End-to-end: the REAL background.js, content.js and popup.js run together against a fake
// chrome.* and a small fake DOM. No browser. Each context gets its own registry of listeners.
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
  get childElementCount() { return this.children.length; }
  get options() { const flat = (xs) => xs.flatMap((c) => (c.tagName === "OPTGROUP" ? flat(c.children) : [c])); return flat(this.children).filter((c) => c.tagName === "OPTION"); }
}
function makePopup() {
  const html = readFileSync(abs("popup.html"), "utf8");
  const byId = {};
  for (const m of html.matchAll(/<(\w+)([^>]*?)\bid="([^"]+)"([^>]*)>/g)) byId[m[3]] = new Ctl(m[1], m[2] + " " + m[4]);
  return { getElementById: (id) => byId[id] ?? null, createElement: (tag) => new Ctl(tag, ""), byId };
}

// ---------- fake chrome ----------
function makeChrome(env) {
  const registry = { background: [], popup: [], content: [] };
  const events = { installed: [], menuClicked: [] };
  const area = (store) => ({
    async get(keys) {
      if (keys === undefined) return JSON.parse(JSON.stringify(store));
      const out = {};
      const list = typeof keys === "string" ? [keys] : Array.isArray(keys) ? keys : Object.keys(keys);
      for (const k of list) out[k] = k in store ? JSON.parse(JSON.stringify(store[k])) : typeof keys === "object" && !Array.isArray(keys) ? keys[k] : undefined;
      return out;
    },
    async set(obj) { Object.assign(store, JSON.parse(JSON.stringify(obj))); },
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
  const sendToTab = (tabId, msg) => deliver(registry.content, msg, { tab: { id: tabId } });
  const fire = (u, type, extra = {}) => u.opts.onEvent({ type, ...extra });
  const chrome = {
    _registry: registry, _events: events,
    runtime: {
      id: "ext-id",
      getURL: (p) => url(p),
      onMessage: { addListener: (fn) => registry[env.registering].push(fn) },
      onInstalled: { addListener: (fn) => events.installed.push(fn) },
      sendMessage: (msg) => deliver(msg.type === "state" ? registry.popup : registry.background, msg, { id: "ext-id" }),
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
    storage: { sync: area(env.sync), session: area(env.session) },
    tts: {
      speak(textIn, opts) { env.utterances.push({ text: textIn, opts, done: false }); },
      stop() {
        // Chrome reports the interrupted utterances asynchronously.
        for (const u of env.utterances) if (!u.done) { u.done = true; setImmediate(() => fire(u, "interrupted")); }
      },
      pause() { env.calls.push("pause"); },
      resume() { env.calls.push("resume"); },
      getVoices: async () => env.voices, // real MV3 chrome.tts returns a promise
    },
  };
  function runContent(tabId) {
    const src = readFileSync(abs("src/content.js"), "utf8");
    const contentChrome = {
      runtime: { getURL: (p) => url(p), onMessage: { addListener: (fn) => registry.content.push(fn) } },
    };
    const run = new Function("chrome", "document", "window", src);
    run(contentChrome, env.page, env.window);
  }
  return { chrome, registry, events, fire };
}

// Builds the three contexts with one shared fake chrome and reloads background and popup fresh.
async function boot(env) {
  const { chrome, registry, events, fire } = makeChrome(env);
  globalThis.chrome = chrome;
  globalThis.NodeFilter = { SHOW_TEXT: 4 };
  globalThis.Node = { TEXT_NODE: 3, ELEMENT_NODE: 1 };
  globalThis.CSS = { highlights: new Map() };
  globalThis.Highlight = class { constructor(range) { this.range = range; } };
  delete globalThis.__readAloudLoaded;
  env.registering = "background";
  await import(`${url("src/background.js")}?n=${++seq}`);
  env.registering = null;
  for (const fn of events.installed) fn();
  return { chrome, registry, events, fire };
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
    registering: null, menus: [], utterances: [], calls: [],
    sync: {}, session: {}, failInject: null,
    activeTab: { id: 7, url: "https://example.test/" },
    voices: [{ voiceName: "Kanya", lang: "th-TH" }, { voiceName: "Samantha", lang: "en-US" }],
    page: pageDoc,
    window: { getSelection: () => ({ isCollapsed: !pageDoc.selection, toString: () => (pageDoc.selection ? rangeText(pageDoc.selection) : ""), getRangeAt: () => pageDoc.selection }) },
  };
  return env;
}
const click = (popup, id) => popup.byId[id].dispatch("click");
const highlightText = () => (globalThis.CSS.highlights.has("read-aloud") ? rangeText(globalThis.CSS.highlights.get("read-aloud").range) : null);
const current = (env) => env.utterances.filter((u) => !u.done).at(-1);
function endCurrent(env, fire) {
  const u = current(env);
  u.done = true;
  fire(u, "end");
  return settle();
}

beforeEach(() => { SCROLLS.length = 0; globalThis.CSS = { highlights: new Map() }; });
afterEach(settle); // drain in-flight work so it cannot run into the next test's chrome global

// ---------- tests ----------

test("English page: play speaks title then sentences, highlights each, clears at the end", async () => {
  const page = makePage(el("h1", {}, "Title"), el("p", {}, "First sentence here. Second one there."), el("p", {}, "Another paragraph."));
  const env = newEnv(page);
  const { fire } = await boot(env);
  const popup = await openPopup(env);

  click(popup, "play");
  await settle();
  assert.equal(env.utterances[0].text, "Title");
  assert.equal(env.utterances[0].opts.lang, "en");
  for (const want of ["First sentence here.", "Second one there.", "Another paragraph."]) {
    await endCurrent(env, fire);
    assert.equal(current(env).text, want);
    assert.equal(highlightText(), want);
  }
  await endCurrent(env, fire);
  assert.equal(highlightText(), null, "highlight removed when the run finishes");
  assert.equal(popup.byId.stop.disabled, true);
  assert.equal(popup.byId.play.disabled, false);
});

test("Thai page: Thai chunks use the saved Thai voice and highlight the right sentence", async () => {
  const page = makePage(el("p", {}, "ฉันชอบกินข้าวผัดมาก ราคาไม่แพง. วันนี้อากาศดี."));
  const env = newEnv(page);
  env.sync.settings = { voiceByLang: { th: "Kanya" }, rate: 1 };
  const { fire } = await boot(env);
  const popup = await openPopup(env);

  click(popup, "play");
  await settle();
  const first = env.utterances[0];
  assert.equal(first.opts.lang, "th");
  assert.equal(first.opts.voiceName, "Kanya");
  await endCurrent(env, fire);
  assert.equal(highlightText(), env.utterances[1].text);
  assert.ok(env.utterances.length >= 2);
});

test("selection: reads only the selected text and highlights exactly that", async () => {
  const page = makePage(el("p", {}, "First sentence here. Second one there."), el("p", {}, "Another paragraph."));
  const node = textNodeContaining(page, "Second");
  const start = node.data.indexOf("Second");
  select(page, node, start, node, start + "Second one there.".length);
  const env = newEnv(page);
  const { fire } = await boot(env);
  const popup = await openPopup(env);

  click(popup, "play");
  await settle();
  assert.equal(env.utterances.length, 1);
  assert.equal(env.utterances[0].text, "Second one there.");
  assert.equal(highlightText(), "Second one there.");
  await endCurrent(env, fire);
  assert.equal(highlightText(), null);
});

test("context menu reads with the saved voice and speed", async () => {
  const page = makePage(el("p", {}, "Hello there friend."));
  const env = newEnv(page);
  env.sync.settings = { voiceByLang: { en: "Samantha" }, rate: 1.5 };
  const { events } = await boot(env);
  await settle();
  for (const fn of events.menuClicked) fn({ menuItemId: "read-selection", selectionText: "Hello" }, env.activeTab);
  await settle();
  assert.equal(env.utterances[0].opts.voiceName, "Samantha");
  assert.equal(env.utterances[0].opts.rate, 1.5);
});

test("reopened popup asks for the current state and shows Pause and Stop", async () => {
  const page = makePage(el("p", {}, "Hello there friend. Bye now."));
  const env = newEnv(page);
  await boot(env);
  const first = await openPopup(env);
  click(first, "play");
  await settle();

  const reopened = await openPopup(env);
  assert.equal(reopened.byId.play.disabled, true);
  assert.equal(reopened.byId.pause.disabled, false);
  assert.equal(reopened.byId.stop.disabled, false);
  assert.match(reopened.byId.status.textContent, /Reading 1 of 2/);
});

test("popup has a Thai and an English voice dropdown and saves both", async () => {
  const env = newEnv(makePage(el("p", {}, "Hi.")));
  await boot(env);
  const popup = await openPopup(env);
  const th = popup.byId["voice-th"], en = popup.byId["voice-en"];
  assert.ok(th && en, "one dropdown per language");
  assert.deepEqual(th.options.map((o) => o.textContent), ["Kanya"]);
  assert.deepEqual(en.options.map((o) => o.textContent), ["Samantha"]);

  en.value = "en|Samantha";
  en.dispatch("change");
  th.value = "th|Kanya";
  th.dispatch("change");
  await settle();
  assert.deepEqual(env.sync.settings.voiceByLang, { en: "Samantha", th: "Kanya" });
});

test("a start that fails (restricted page) shows the reason in the popup", async () => {
  const env = newEnv(makePage(el("p", {}, "Hi.")));
  env.failInject = "Cannot access contents of the page";
  await boot(env);
  const popup = await openPopup(env);
  click(popup, "play");
  await settle();
  assert.match(popup.byId.status.textContent, /Cannot access|could not|Could not/i);
});

test("stop halts speech, clears the highlight and returns the popup to idle", async () => {
  const page = makePage(el("p", {}, "Hello there friend. Bye now."));
  const env = newEnv(page);
  await boot(env);
  const popup = await openPopup(env);
  click(popup, "play");
  await settle();
  assert.notEqual(highlightText(), null);
  click(popup, "stop");
  await settle();
  assert.equal(highlightText(), null);
  assert.equal(popup.byId.play.disabled, false);
  assert.equal(popup.byId.stop.disabled, true);
});

test("a stale end event from an earlier run does not advance the new run", async () => {
  const page = makePage(el("p", {}, "Alpha one. Beta two."));
  const env = newEnv(page);
  const { fire } = await boot(env);
  const popup = await openPopup(env);
  click(popup, "play");
  await settle();
  const old = current(env);
  click(popup, "play");
  await settle();
  const before = env.utterances.length;
  fire(old, "end");
  await settle();
  assert.equal(env.utterances.length, before, "old run's end must not start another utterance");
});

test("popup closed: state updates are dropped quietly and playback still runs", async () => {
  const page = makePage(el("p", {}, "Alpha one. Beta two."));
  const env = newEnv(page);
  const { registry, fire } = await boot(env);
  registry.popup.length = 0; // popup closed
  const popup = await openPopup(env);
  registry.popup.length = 0;
  click(popup, "play");
  await settle();
  assert.notEqual(highlightText(), null);
  await endCurrent(env, fire);
  assert.equal(highlightText(), "Beta two.");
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

test("manifest is valid for MV3: module service worker, known permissions, web accessible extract.js", async () => {
  const m = JSON.parse(readFileSync(abs("manifest.json"), "utf8"));
  assert.equal(m.manifest_version, 3);
  assert.equal(m.background.type, "module");
  assert.equal(m.background.service_worker, "src/background.js");
  const known = new Set(["tts", "storage", "activeTab", "scripting", "contextMenus"]);
  for (const p of m.permissions) assert.ok(known.has(p), `unknown permission ${p}`);
  assert.ok(m.web_accessible_resources.some((r) => r.resources.includes("src/extract.js")));
  assert.equal(m.action.default_popup, "popup.html");
});
