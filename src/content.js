// Injected with chrome.scripting.executeScript. Safe to inject twice: the second run does nothing.
if (!globalThis.__readAloudLoaded) {
  globalThis.__readAloudLoaded = true;

  const HIGHLIGHT_NAME = "read-aloud";
  const WORD_NAME = "read-aloud-word";
  const STYLE_ID = "read-aloud-style";
  let blocks = []; // nodes of the last collect; a highlight's block index points here
  let selectionRange = null; // set when the last collect found a selection; highlights search inside it
  let sentence = null; // {range, text} of the sentence being read; word highlights are located inside it
  let extractPromise = null;
  let panelPromise = null;

  const loadModule = (path) => import(chrome.runtime.getURL(path));
  const loadExtract = () => (extractPromise ??= loadModule("src/extract.js").then((m) => m.extract));

  async function collect() {
    const sel = window.getSelection();
    const selection = sel && !sel.isCollapsed ? sel.toString().trim() : "";
    selectionRange = selection ? sel.getRangeAt(0).cloneRange() : null;
    const extract = await loadExtract();
    const found = extract(document.body);
    blocks = found.map((b) => b.node);
    return { selection, blocks: found.map((b) => b.text) };
  }

  // Text nodes under root (inside scope, when given) joined into one string, with where each node starts.
  function textMap(root, scope) {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    const parts = [];
    let full = "";
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (scope && !scope.intersectsNode(node)) continue;
      parts.push({ node, start: full.length });
      full += node.data;
    }
    return { full, parts };
  }

  // A Range over offsets [start, end) of a textMap.
  function rangeFrom({ parts }, start, end) {
    const locate = (offset) => {
      const part = parts.filter((p) => p.start <= offset).at(-1);
      return [part.node, offset - part.start];
    };
    const range = document.createRange();
    range.setStart(...locate(start));
    range.setEnd(...locate(end));
    return range;
  }

  // Whitespace-tolerant regex source: any run of spaces in the page text matches any run in ours.
  const pattern = (s) =>
    s.split(/(\s+)/).map((p) => (/^\s+$/.test(p) ? "\\s+" : p.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))).join("");

  // Walks text nodes under root and returns a Range over the first whitespace-tolerant match.
  function findRange(root, text, scope) {
    const map = textMap(root, scope);
    const m = new RegExp(pattern(text.trim()), "u").exec(map.full);
    return m ? rangeFrom(map, m.index, m.index + m[0].length) : null;
  }

  // The word at [start, end) of the sentence: matched after its own prefix, so a repeated word finds the right one.
  function wordRange(s, start, end) {
    const root = s.range.commonAncestorContainer;
    const element = root.nodeType === Node.TEXT_NODE ? root.parentElement : root;
    const map = textMap(element, s.range);
    const m = new RegExp(`(${pattern(s.text.slice(0, start))})(${pattern(s.text.slice(start, end))})`, "u").exec(map.full);
    return m ? rangeFrom(map, m.index + m[1].length, m.index + m[0].length) : null;
  }

  function ensureStyle() {
    if (document.getElementById(STYLE_ID)) return;
    const style = document.createElement("style");
    style.id = STYLE_ID;
    style.textContent =
      `::highlight(${HIGHLIGHT_NAME}) { background-color: #ffe066; color: #111; }\n` +
      `::highlight(${WORD_NAME}) { background-color: #ff9f1c; color: #111; }`;
    document.head.append(style);
  }

  function highlight(block, text, word) {
    if (!globalThis.CSS?.highlights) return;
    const root = selectionRange ? selectionRange.commonAncestorContainer : blocks[block];
    if (!root) return;
    const element = root.nodeType === Node.TEXT_NODE ? root.parentElement : root;
    const range = findRange(element, text, selectionRange);
    if (!range) return;
    ensureStyle();
    CSS.highlights.set(HIGHLIGHT_NAME, new Highlight(range));
    sentence = { range, text };
    CSS.highlights.delete(WORD_NAME);
    if (word) highlightWord(word.start, word.end);
    const start = range.startContainer;
    (start.nodeType === Node.TEXT_NODE ? start.parentElement : start)?.scrollIntoView({
      block: "center",
      behavior: "smooth",
    });
  }

  // Word inside the sentence being read; the sentence highlight stays where it is.
  function highlightWord(start, end) {
    if (!globalThis.CSS?.highlights || !sentence) return;
    const range = wordRange(sentence, start, end);
    if (!range) return;
    ensureStyle();
    CSS.highlights.set(WORD_NAME, new Highlight(range));
  }

  function clear() {
    globalThis.CSS?.highlights?.delete(HIGHLIGHT_NAME);
    globalThis.CSS?.highlights?.delete(WORD_NAME);
    document.getElementById(STYLE_ID)?.remove();
    blocks = [];
    selectionRange = null;
    sentence = null;
  }

  // The reading panel: a module loaded on first use. Its buttons send panel actions to background.
  function panel() {
    panelPromise ??= loadModule("src/panel.js").then((m) =>
      m.createPanel({
        doc: document,
        send: (type, extra = {}) => chrome.runtime.sendMessage({ type, ...extra }).catch(() => {}),
      }),
    );
    return panelPromise;
  }

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (msg?.type === "collect") {
      collect().then(sendResponse, (err) => sendResponse({ selection: "", blocks: [], error: String(err) }));
      return true; // reply is async
    }
    if (msg?.type === "highlight") highlight(msg.block, msg.text, msg.word);
    if (msg?.type === "word") highlightWord(msg.start, msg.end);
    if (msg?.type === "clear") clear();
    if (msg?.type === "panel") panel().then((p) => p.render(msg.state), () => {});
    return false;
  });
}
