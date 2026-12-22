// Injected with chrome.scripting.executeScript. Safe to inject twice: the second run does nothing.
if (!globalThis.__readAloudLoaded) {
  globalThis.__readAloudLoaded = true;

  const HIGHLIGHT_NAME = "read-aloud";
  const STYLE_ID = "read-aloud-style";
  let blocks = []; // nodes of the last collect; a highlight's block index points here
  let selectionRange = null; // set when the last collect found a selection; highlights search inside it
  let extractPromise = null;

  const loadExtract = () =>
    (extractPromise ??= import(chrome.runtime.getURL("src/extract.js")).then((m) => m.extract));

  async function collect() {
    const sel = window.getSelection();
    const selection = sel && !sel.isCollapsed ? sel.toString().trim() : "";
    selectionRange = selection ? sel.getRangeAt(0).cloneRange() : null;
    const extract = await loadExtract();
    const found = extract(document.body);
    blocks = found.map((b) => b.node);
    return { selection, blocks: found.map((b) => b.text) };
  }

  // Walks text nodes under root and returns a Range over the first whitespace-tolerant match.
  function findRange(root, text, scope) {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    const parts = [];
    let full = "";
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (scope && !scope.intersectsNode(node)) continue;
      parts.push({ node, start: full.length });
      full += node.data;
    }
    const pattern = text.trim().split(/\s+/).map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("\\s+");
    const m = new RegExp(pattern, "u").exec(full);
    if (!m) return null;
    const locate = (offset) => {
      const part = parts.filter((p) => p.start <= offset).at(-1);
      return [part.node, offset - part.start];
    };
    const range = document.createRange();
    range.setStart(...locate(m.index));
    range.setEnd(...locate(m.index + m[0].length));
    return range;
  }

  function ensureStyle() {
    if (document.getElementById(STYLE_ID)) return;
    const style = document.createElement("style");
    style.id = STYLE_ID;
    style.textContent = `::highlight(${HIGHLIGHT_NAME}) { background-color: #ffe066; color: #111; }`;
    document.head.append(style);
  }

  function highlight(block, text) {
    if (!globalThis.CSS?.highlights) return;
    const root = selectionRange ? selectionRange.commonAncestorContainer : blocks[block];
    if (!root) return;
    const element = root.nodeType === Node.TEXT_NODE ? root.parentElement : root;
    const range = findRange(element, text, selectionRange);
    if (!range) return;
    ensureStyle();
    CSS.highlights.set(HIGHLIGHT_NAME, new Highlight(range));
    const start = range.startContainer;
    (start.nodeType === Node.TEXT_NODE ? start.parentElement : start)?.scrollIntoView({
      block: "center",
      behavior: "smooth",
    });
  }

  function clear() {
    globalThis.CSS?.highlights?.delete(HIGHLIGHT_NAME);
    document.getElementById(STYLE_ID)?.remove();
    blocks = [];
    selectionRange = null;
  }

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (msg?.type === "collect") {
      collect().then(sendResponse, (err) => sendResponse({ selection: "", blocks: [], error: String(err) }));
      return true; // reply is async
    }
    if (msg?.type === "highlight") highlight(msg.block, msg.text);
    if (msg?.type === "clear") clear();
    return false;
  });
}
