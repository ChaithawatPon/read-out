import { test } from "node:test";
import assert from "node:assert/strict";
import { nextSpeed, speedLabel, labelFor, progressFraction, SPEEDS } from "../src/panel.js";

test("speed cycles through the panel's speeds and wraps", () => {
  assert.equal(nextSpeed(1), 1.25);
  assert.equal(nextSpeed(SPEEDS.at(-1)), SPEEDS[0]);
  assert.equal(nextSpeed(1.1), 1.25, "an unlisted rate moves to the next speed above it");
});

test("speed label: whole speeds keep one decimal, the rest show as they are", () => {
  assert.equal(speedLabel(1), "1.0×");
  assert.equal(speedLabel(2), "2.0×");
  assert.equal(speedLabel(1.25), "1.25×");
  assert.equal(speedLabel(0.8), "0.8×");
});

test("status lines follow the run state", () => {
  assert.equal(labelFor({ status: "loading" }), "Loading voice…");
  assert.equal(labelFor({ status: "reading", index: 1, total: 4 }), "Reading 2 of 4");
  assert.equal(labelFor({ status: "paused", index: 2, total: 4 }), "Paused at 3 of 4");
  assert.equal(labelFor({ status: "finished", index: 4, total: 4 }), "Finished");
  assert.equal(labelFor({ status: "error" }), "Could not make the audio");
});

test("progress bar: finished sentences plus the share of the current sentence the word clock has passed", () => {
  assert.equal(progressFraction({ index: 1, total: 4 }), 0.25);
  assert.equal(progressFraction({ index: 1, total: 4, word: { index: 1 } }, 4), 0.25 + 0.5 / 4);
  assert.equal(progressFraction({ index: 3, total: 4, word: { index: 9 } }, 4), 1, "never past the end");
  assert.equal(progressFraction({ index: 0, total: 0 }), 0);
});
