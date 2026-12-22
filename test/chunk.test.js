import { test } from "node:test";
import assert from "node:assert/strict";
import { chunk } from "../src/chunk.js";

test("English sentences become separate chunks with lang en", () => {
  assert.deepEqual(chunk("Hello there. How are you?"), [
    { text: "Hello there.", lang: "en" },
    { text: "How are you?", lang: "en" },
  ]);
});

test("Thai text without spaces splits into sentences with lang th", () => {
  // Two Thai sentences, no spaces inside them: "I eat rice." / "It is good."
  const out = chunk("ฉันกินข้าว។ มันอร่อย។");
  assert.equal(out.length, 2);
  assert.equal(out[0].lang, "th");
  assert.equal(out[1].lang, "th");
  assert.equal(out[0].text, "ฉันกินข้าว។");
});

test("mixed Thai and English chunk is lang th", () => {
  const out = chunk("ฉันใช้ Chrome extension ทุกวัน");
  assert.deepEqual(out, [{ text: "ฉันใช้ Chrome extension ทุกวัน", lang: "th" }]);
});

test("empty and whitespace-only input gives no chunks", () => {
  assert.deepEqual(chunk(""), []);
  assert.deepEqual(chunk("   \n\t "), []);
});

test("no chunk is longer than maxLen", () => {
  const long = Array.from({ length: 60 }, () => "word").join(" ");
  const out = chunk(long, 50);
  assert.ok(out.length > 1);
  for (const c of out) assert.ok(c.text.length <= 50, `too long: ${c.text.length}`);
});

test("very long sentence splits at word boundaries", () => {
  const text = "alpha beta gamma delta epsilon zeta eta theta iota kappa";
  const out = chunk(text, 20);
  for (const c of out) {
    assert.ok(c.text.length <= 20);
    // every chunk must start and end on a whole word from the original
    for (const w of c.text.split(" ")) assert.ok(text.split(" ").includes(w), `cut word: ${w}`);
  }
  assert.equal(out.map((c) => c.text).join(" "), text);
});

test("long Thai sentence without spaces splits without exceeding maxLen", () => {
  const thai = "ฉันชอบกินข้าวผัดกุ้งกับน้ำจิ้มไก่และต้มยำที่ร้านข้างบ้านทุกเย็นวันอาทิตย์".repeat(3);
  const out = chunk(thai, 30);
  assert.ok(out.length > 1);
  for (const c of out) {
    assert.ok(c.text.length <= 30);
    assert.equal(c.lang, "th");
  }
});

test("chunks keep the text in order and lose nothing but outer whitespace", () => {
  const text = "One sentence. Two sentence! Three?";
  const out = chunk(text);
  assert.equal(out.map((c) => c.text).join(" "), text);
});

test("default maxLen is 200", () => {
  const out = chunk("x ".repeat(300));
  for (const c of out) assert.ok(c.text.length <= 200);
  assert.ok(out.length >= 2);
});
