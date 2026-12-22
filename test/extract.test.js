import { test } from "node:test";
import assert from "node:assert/strict";
import { extract } from "../src/extract.js";

// Plain-object DOM stand-in: only the fields extract() reads.
const T = (text) => ({ nodeType: 3, textContent: text, childNodes: [] });
const E = (tagName, children = [], extra = {}) => ({
  nodeType: 1,
  tagName,
  childNodes: children,
  textContent: "",
  shadowRoot: null,
  ...extra,
});
const root = (children, extra = {}) => ({ nodeType: 9, tagName: undefined, childNodes: children, shadowRoot: null, ...extra });
const texts = (blocks) => blocks.map((b) => b.text);

test("returns readable blocks in page order", () => {
  const p1 = E("P", [T("First paragraph.")]);
  const p2 = E("P", [T("Second paragraph.")]);
  assert.deepEqual(texts(extract(root([p1, p2]))), ["First paragraph.", "Second paragraph."]);
});

test("each block reports the element it came from", () => {
  const p = E("P", [T("Hello")]);
  const [b] = extract(root([p]));
  assert.equal(b.node, p);
  assert.equal(b.text, "Hello");
});

test("nav, header, footer, aside, script, style are skipped with their content", () => {
  const page = root([
    E("NAV", [T("Menu link")]),
    E("HEADER", [T("Site title")]),
    E("P", [T("Body text")]),
    E("ASIDE", [T("Sidebar")]),
    E("SCRIPT", [T("var x=1")]),
    E("STYLE", [T("p{color:red}")]),
    E("FOOTER", [T("Copyright")]),
  ]);
  assert.deepEqual(texts(extract(page)), ["Body text"]);
});

test("hidden elements are skipped with their content", () => {
  const page = root([
    E("P", [T("Shown")]),
    E("DIV", [T("hidden attr")], { hidden: true }),
    E("DIV", [T("aria hidden")], { getAttribute: (n) => (n === "aria-hidden" ? "true" : null) }),
    E("DIV", [T("display none")], { style: { display: "none" } }),
    E("DIV", [T("visibility hidden")], { style: { visibility: "hidden" } }),
  ]);
  assert.deepEqual(texts(extract(page)), ["Shown"]);
});

test("duplicated nested text is emitted once", () => {
  const page = root([E("DIV", [E("P", [T("Only once")])])]);
  assert.deepEqual(texts(extract(page)), ["Only once"]);
});

test("inline children join into one block", () => {
  const p = E("P", [T("Hello "), E("B", [T("bold")]), T(" world")]);
  assert.deepEqual(texts(extract(root([p]))), ["Hello bold world"]);
});

test("whitespace is collapsed and empty blocks are dropped", () => {
  const page = root([E("P", [T("  a \n  b  ")]), E("P", [T("   ")]), E("P", [])]);
  assert.deepEqual(texts(extract(page)), ["a b"]);
});

test("Thai text is extracted intact", () => {
  const p = E("P", [T("ฉันชอบอ่านหนังสือ")]);
  assert.deepEqual(texts(extract(root([p]))), ["ฉันชอบอ่านหนังสือ"]);
});

test("walks open shadow roots, shadow content before light DOM", () => {
  const host = E("MY-CARD", [T("Light text")], {
    shadowRoot: { nodeType: 11, childNodes: [E("P", [T("Shadow text")])] },
  });
  assert.deepEqual(texts(extract(root([host]))), ["Shadow text", "Light text"]);
});

test("nested shadow roots are walked", () => {
  const inner = E("INNER-X", [], {
    shadowRoot: { nodeType: 11, childNodes: [E("P", [T("Deep")])] },
  });
  const outer = E("OUTER-X", [], {
    shadowRoot: { nodeType: 11, childNodes: [inner] },
  });
  assert.deepEqual(texts(extract(root([outer]))), ["Deep"]);
});

test("skipped element inside a shadow root is skipped", () => {
  const host = E("MY-CARD", [], {
    shadowRoot: { nodeType: 11, childNodes: [E("NAV", [T("nav")]), E("P", [T("kept")])] },
  });
  assert.deepEqual(texts(extract(root([host]))), ["kept"]);
});

test("the reading panel is never collected: its host element is skipped even with a shadow root", () => {
  const panel = { nodeType: 1, tagName: "READ-ALOUD-PANEL", childNodes: [], shadowRoot: { childNodes: [{ nodeType: 3, textContent: "Read Aloud Reading 1 of 2" }] } };
  const page = { nodeType: 1, tagName: "BODY", childNodes: [{ nodeType: 1, tagName: "P", childNodes: [{ nodeType: 3, textContent: "Real text." }] }, panel] };
  assert.deepEqual(extract(page).map((b) => b.text), ["Real text."]);
});
