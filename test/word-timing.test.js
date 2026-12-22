import { test } from "node:test";
import assert from "node:assert/strict";
import { splitWords, timeline, estimateDuration, wordIndexAt, wordIndexAtChar, wordTimeline } from "../src/word-timing.js";

test("splitWords: English words with character offsets, punctuation not a word", () => {
  const w = splitWords("Hello, world!");
  assert.deepEqual(w.map((x) => x.text), ["Hello", "world"]);
  assert.equal(w[0].start, 0);
  assert.equal(w[1].start, 7);
  assert.equal(w[1].end, 12);
});

test("splitWords: Thai has no spaces, so Intl.Segmenter splits it into words", () => {
  const text = "วันนี้อากาศดีมาก เราจะไปดื่มมัทฉะกัน";
  const w = splitWords(text);
  assert.ok(w.length >= 4, `expected several Thai words, got ${w.length}`);
  assert.ok(w[0].text.startsWith("วัน"), `first Thai word: ${w[0].text}`);
  for (const x of w) assert.equal(text.slice(x.start, x.end), x.text);
});

test("weights: a comma adds a pause to the word before it, a full stop adds more", () => {
  const plain = splitWords("cat dog")[0].weight;
  assert.equal(plain, 3);
  assert.equal(splitWords("cat, dog")[0].weight, 3 + 3);
  assert.equal(splitWords("cat. dog")[0].weight, 3 + 6);
});

test("timeline: words fill the duration exactly, in order, proportional to weight", () => {
  const t = timeline("aa bbbb", 3);
  assert.equal(t.length, 2);
  assert.equal(t[0].t0, 0);
  assert.ok(Math.abs(t[0].t1 - 1) < 1e-9, "aa takes 2/6 of 3 s");
  assert.ok(Math.abs(t[1].t1 - 3) < 1e-9, "last word ends at the duration");
  assert.ok(Math.abs(t[1].t0 - t[0].t1) < 1e-9, "no gap between words");
});

test("estimateDuration: longer text and slower rate give longer durations", () => {
  const a = estimateDuration("short one");
  const b = estimateDuration("short one and a much longer tail of words");
  assert.ok(b > a);
  assert.ok(Math.abs(estimateDuration("abc", 2) * 2 - estimateDuration("abc", 1)) < 1e-9);
});

test("wordIndexAt: follows the audio clock and clamps at both ends", () => {
  const t = timeline("one two three", 3);
  assert.equal(wordIndexAt(t, -1), 0);
  assert.equal(wordIndexAt(t, 0), 0);
  assert.equal(wordIndexAt(t, t[1].t0), 1);
  assert.equal(wordIndexAt(t, t[1].t0 - 1e-6), 0);
  assert.equal(wordIndexAt(t, 99), 2);
  assert.equal(wordIndexAt([], 1), -1);
});

test("paused clock: the same audio time gives the same word (no drift while paused)", () => {
  const t = timeline("alpha beta gamma", 4.5);
  const before = wordIndexAt(t, 2.1);
  const after = wordIndexAt(t, 2.1);
  assert.equal(before, after);
});

test("wordIndexAtChar: picks the word a chrome.tts word event starts", () => {
  const text = "one two three";
  const w = splitWords(text);
  assert.equal(wordIndexAtChar(w, 0), 0);
  assert.equal(wordIndexAtChar(w, 4), 1);
  assert.equal(wordIndexAtChar(w, 5), 1, "inside a word stays on it");
  assert.equal(wordIndexAtChar(w, 8), 2);
});

test("wordTimeline: known duration beats the estimate; unknown duration uses the estimate", () => {
  const text = "one two three";
  const known = wordTimeline(text, { duration: 10 });
  assert.ok(Math.abs(known.at(-1).t1 - 10) < 1e-9);
  const guess = wordTimeline(text, { duration: null, rate: 1 });
  assert.ok(Math.abs(guess.at(-1).t1 - estimateDuration(text, 1)) < 1e-9);
});

test("streamed correction: the same audio time maps to a later word once the real duration is known", () => {
  const text = "one two three four";
  const guessed = wordTimeline(text, { duration: null, rate: 1 });
  const real = wordTimeline(text, { duration: guessed.at(-1).t1 * 2, rate: 1 });
  assert.ok(wordIndexAt(real, guessed.at(-1).t1) < wordIndexAt(guessed, guessed.at(-1).t1));
});
