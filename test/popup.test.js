import { test } from "node:test";
import assert from "node:assert/strict";
import { VOICES, DEFAULT_VOICE } from "../src/voices.js";
import {
  clampRate,
  normalizeSettings,
  setVoice,
  speechRoute,
  buttonStates,
  uiStatus,
  ENGINES,
  RATE_MIN,
  RATE_MAX,
  progressText,
  GENERATING,
} from "../src/popup-state.js";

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

test("setVoice changes the one voice and leaves the rest alone", () => {
  const start = { engine: "offline", voice: "af_heart", rate: 1.2 };
  assert.deepEqual(setVoice(start, "am_michael"), { engine: "offline", voice: "am_michael", rate: 1.2 });
  assert.deepEqual(start, { engine: "offline", voice: "af_heart", rate: 1.2 });
});

test("buttonStates: idle allows only Play", () => {
  assert.deepEqual(buttonStates("idle"), { playEnabled: true, pauseEnabled: false, pauseLabel: "Pause", stopEnabled: false });
});

test("buttonStates: playing allows Pause and Stop", () => {
  assert.deepEqual(buttonStates("playing"), { playEnabled: false, pauseEnabled: true, pauseLabel: "Pause", stopEnabled: true });
});

test("buttonStates: paused shows Resume and allows Stop", () => {
  assert.deepEqual(buttonStates("paused"), { playEnabled: false, pauseEnabled: true, pauseLabel: "Resume", stopEnabled: true });
});

test("uiStatus maps player statuses to the three UI states", () => {
  assert.equal(uiStatus("speaking"), "playing");
  assert.equal(uiStatus("playing"), "playing");
  assert.equal(uiStatus("paused"), "paused");
  assert.equal(uiStatus("stopped"), "idle");
  assert.equal(uiStatus("finished"), "idle");
  assert.equal(uiStatus("done"), "idle");
  assert.equal(uiStatus("idle"), "idle");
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

test("progress shows Generating audio until the first audio, then the measured ms", () => {
  assert.equal(progressText({ index: 0, total: 3 }, "playing"), GENERATING);
  assert.equal(progressText({ index: 0, total: 3, ttfaMs: 842 }, "playing"), "Reading 1 of 3 · first audio 842 ms");
  assert.equal(progressText({ index: 1, total: 3, ttfaMs: 842 }, "paused"), "Paused 2 of 3 · first audio 842 ms");
  assert.equal(progressText({ index: 0, total: 0 }, "idle"), "");
});
