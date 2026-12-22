// Collect readable text blocks from a DOM root, in page order.
// Works on real DOM nodes and on plain objects with the same fields.

// READ-ALOUD-PANEL is our own reading panel: never read it aloud.
const SKIP = new Set(["NAV", "HEADER", "FOOTER", "ASIDE", "SCRIPT", "STYLE", "NOSCRIPT", "TEMPLATE", "READ-ALOUD-PANEL"]);
const BLOCK = new Set([
  "ADDRESS", "ARTICLE", "BLOCKQUOTE", "DD", "DETAILS", "DIV", "DL", "DT", "FIGCAPTION", "FIGURE",
  "H1", "H2", "H3", "H4", "H5", "H6", "LI", "MAIN", "OL", "P", "PRE", "SECTION", "SUMMARY",
  "TABLE", "TD", "TH", "TR", "UL",
]);

export function extract(root) {
  const out = [];
  const state = { buf: "" };
  walk(root, root, state, out);
  flush(state, out, root);
  return out;
}

// Text inside one block is accumulated across inline children, so nested
// blocks never repeat their parent's text. The buffer only ever holds text
// from the current owner, because every block boundary flushes it.
function walk(parent, owner, state, out) {
  for (const child of parent.childNodes ?? []) {
    if (child.nodeType === 3) {
      state.buf += child.textContent ?? "";
      continue;
    }
    if (child.nodeType !== 1) continue;
    const tag = (child.tagName ?? "").toUpperCase();
    if (SKIP.has(tag) || hidden(child)) continue;
    if (tag === "BR") { state.buf += " "; continue; } // a line break is a word gap, not a join
    if (BLOCK.has(tag) || child.shadowRoot) {
      flush(state, out, owner);
      if (child.shadowRoot) {
        walk(child.shadowRoot, child, state, out);
        flush(state, out, child);
      }
      walk(child, child, state, out);
      flush(state, out, child);
    } else {
      walk(child, owner, state, out);
    }
  }
}

function flush(state, out, owner) {
  const text = state.buf.replace(/\s+/g, " ").trim();
  if (text) out.push({ text, node: owner });
  state.buf = "";
}

// shortcut: only inline style and aria-hidden are checked on plain objects; a
// real element also uses getComputedStyle, so CSS-hidden text is caught too.
function hidden(el) {
  if (el.hidden === true) return true;
  if (el.getAttribute?.("aria-hidden") === "true") return true;
  if (el.style?.display === "none" || el.style?.visibility === "hidden") return true;
  const view = el.ownerDocument?.defaultView;
  const cs = view?.getComputedStyle?.(el);
  return cs?.display === "none" || cs?.visibility === "hidden";
}
