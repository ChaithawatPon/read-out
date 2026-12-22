// Pure word-timing maths for the reading panel. No DOM, no chrome.* calls.
// No engine gives word timestamps, so a sentence's audio duration is split across its words by weight:
// characters per word, plus a pause after punctuation. Intl.Segmenter finds the words, so Thai works too.

const words = new Intl.Segmenter(undefined, { granularity: "word" });

// Speech units per second at 1x, used only when the real duration is not known yet (streamed audio).
export const UNITS_PER_SECOND = 15;

const SENTENCE_END = new Set([...".!?…。"]);
const CLAUSE_PAUSE = new Set([..."，,;:；：、—–"]);
const pauseWeight = (ch) => (SENTENCE_END.has(ch) ? 6 : CLAUSE_PAUSE.has(ch) ? 3 : 0);

// Word segments with character offsets into `text` and a weight. Punctuation after a word adds to its weight.
export function splitWords(text) {
  const out = [];
  for (const { segment, index, isWordLike } of words.segment(text)) {
    if (isWordLike) {
      out.push({ text: segment, start: index, end: index + segment.length, weight: [...segment].length });
    } else if (out.length) {
      const last = out[out.length - 1];
      for (const ch of segment) last.weight += pauseWeight(ch);
    }
  }
  return out;
}

// Each word gets [t0, t1) in seconds, proportional to its weight, summing to `duration`.
export function timeline(text, duration) {
  const list = splitWords(text);
  const total = list.reduce((sum, w) => sum + w.weight, 0) || 1;
  let acc = 0;
  return list.map((w) => {
    const t0 = (acc / total) * duration;
    acc += w.weight;
    return { ...w, t0, t1: (acc / total) * duration };
  });
}

// Duration guess for audio not finished yet: total weight over the speaking speed. Streams correct it at the end.
export function estimateDuration(text, rate = 1) {
  const units = splitWords(text).reduce((sum, w) => sum + w.weight, 0);
  return units / (UNITS_PER_SECOND * (rate || 1));
}

// Index of the word being spoken at audio time t (seconds). Clamps to the first and last word.
export function wordIndexAt(list, t) {
  if (!list.length) return -1;
  let lo = 0;
  let hi = list.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (list[mid].t0 <= t) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

// Index of the word that starts at or before a character offset (chrome.tts "word" events report char indexes).
export function wordIndexAtChar(list, charIndex) {
  let found = -1;
  list.forEach((w, i) => { if (w.start <= charIndex) found = i; });
  return found;
}

// Where the word clock stands: the given duration when known, else the estimate.
export function wordTimeline(text, { duration, rate } = {}) {
  const d = Number.isFinite(duration) && duration > 0 ? duration : estimateDuration(text, rate);
  return timeline(text, d);
}
