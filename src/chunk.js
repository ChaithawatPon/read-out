// Split text into speakable chunks. Intl.Segmenter finds sentence and word
// boundaries, so Thai (no spaces) works without a dictionary of our own.
const sentences = new Intl.Segmenter(undefined, { granularity: "sentence" });
const words = new Intl.Segmenter(undefined, { granularity: "word" });

const THAI = /[\u0E00-\u0E7F]/;

export function chunk(text, maxLen = 200) {
  const out = [];
  for (const { segment } of sentences.segment(text)) {
    const s = segment.trim();
    if (!s) continue;
    for (const piece of split(s, maxLen)) {
      out.push({ text: piece, lang: THAI.test(piece) ? "th" : "en" });
    }
  }
  return out;
}

// Greedy pack of word segments up to maxLen; a single word longer than maxLen
// is cut by code point. shortcut: a Thai word longer than maxLen is cut mid-word,
// upgrade to a Thai-aware line breaker if that sounds wrong when heard.
function split(s, maxLen) {
  if (s.length <= maxLen) return [s];
  const pieces = [];
  let cur = "";
  for (const { segment } of words.segment(s)) {
    if (segment.length > maxLen) {
      if (cur.trim()) pieces.push(cur.trim());
      cur = "";
      const parts = cutByCodePoint(segment, maxLen);
      pieces.push(...parts.slice(0, -1));
      cur = parts[parts.length - 1];
      continue;
    }
    const cand = cur + segment;
    if (cand.trim().length <= maxLen) {
      cur = cand;
    } else {
      pieces.push(cur.trim());
      cur = segment.trimStart();
    }
  }
  if (cur.trim()) pieces.push(cur.trim());
  return pieces;
}

function cutByCodePoint(word, maxLen) {
  const parts = [];
  let cur = "";
  for (const ch of word) {
    if (cur.length + ch.length > maxLen) {
      parts.push(cur);
      cur = "";
    }
    cur += ch;
  }
  parts.push(cur);
  return parts;
}
