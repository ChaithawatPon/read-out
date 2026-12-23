import { test } from "node:test";
import assert from "node:assert/strict";
import { VOICES, DEFAULT_VOICE } from "../src/voices.js";
import { clampRate, normalizeSettings, speechRoute, ENGINES, RATE_MIN, RATE_MAX } from "../src/settings.js";

test("clampRate keeps speed between 0.8 and 2.0 and falls back to 1", () => {
  assert.equal(RATE_MIN, 0.8);
  assert.equal(RATE_MAX, 2);
  assert.equal(clampRate(0.1), 0.8);
  assert.equal(clampRate(5), 2);
  assert.equal(clampRate(1.5), 1.5);
  assert.equal(clampRate("fast"), 1);
  assert.equal(clampRate(undefined), 1);
});

test("normalizeSettings fills defaults and clamps speed", () => {
  assert.deepEqual(normalizeSettings(undefined), { engine: "offline", voice: "af_heart", rate: 1 });
  assert.deepEqual(normalizeSettings({ engine: "offline", voice: "am_michael", rate: 9 }), { engine: "offline", voice: "am_michael", rate: 2 });
});

test("the only engine is offline: a stored Gemini engine or Gemini voice falls back to the offline default", () => {
  assert.deepEqual(ENGINES, ["offline"]);
  assert.deepEqual(normalizeSettings({ engine: "gemini", voice: "Puck", rate: 1 }), { engine: "offline", voice: "af_heart", rate: 1 });
  assert.deepEqual(normalizeSettings({ engine: "gemini", voice: "Kore", rate: 1.2 }), { engine: "offline", voice: "af_heart", rate: 1.2 });
});

test("a saved voice outside the Kokoro menu falls back to the default", () => {
  assert.deepEqual(normalizeSettings({ voice: "Puck", rate: 1.2 }), { engine: "offline", voice: "af_heart", rate: 1.2 });
  assert.deepEqual(normalizeSettings({ engine: "offline", voice: "zf_xiaobei", rate: 1 }), { engine: "offline", voice: "af_heart", rate: 1 });
});

test("the offline menu is the five Kokoro voices, Heart by default", () => {
  assert.deepEqual(VOICES.map((v) => v.label), ["Heart", "Bella", "Nicole", "Emma (British)", "Michael"]);
  assert.deepEqual(VOICES.map((v) => v.name), ["af_heart", "af_bella", "af_nicole", "bf_emma", "am_michael"]);
  assert.equal(DEFAULT_VOICE, "af_heart");
});

test("speechRoute: Thai goes to the system voice, everything else to Kokoro", () => {
  assert.equal(speechRoute({ lang: "th" }), "thai");
  assert.equal(speechRoute({ lang: "en" }), "kokoro");
});
