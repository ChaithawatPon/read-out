import { test } from "node:test";
import assert from "node:assert/strict";
import { GEMINI_VOICES, DEFAULT_VOICE, voiceLabel, voicesFor, defaultVoice } from "../src/voices.js";
import {
  clampRate,
  normalizeSettings,
  setVoice,
  setEngine,
  speechRoute,
  buttonStates,
  uiStatus,
  RATE_MIN,
  RATE_MAX,
  isBadKeyError,
  keyPanel,
} from "../src/popup-state.js";
import { MESSAGES } from "../src/gemini.js";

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
  assert.deepEqual(normalizeSettings({ engine: "gemini", voice: "Puck", rate: 9 }), { engine: "gemini", voice: "Puck", rate: 2 });
  assert.deepEqual(normalizeSettings({ engine: "offline", voice: "Puck", rate: 1 }), { engine: "offline", voice: "af_heart", rate: 1 }, "Gemini names are not Kokoro voices");
  assert.deepEqual(normalizeSettings({ engine: "gemini", voice: "Samantha", rate: 1 }), { engine: "gemini", voice: "Kore", rate: 1 }, "Mac voice names are not Gemini voices");
});

test("settings saved before the engine choice start on the offline engine", () => {
  assert.deepEqual(normalizeSettings({ voice: "Puck", rate: 1.2 }), { engine: "offline", voice: "af_heart", rate: 1.2 });
});

test("setVoice changes the one voice and leaves the rest alone", () => {
  const start = { voice: "Kore", rate: 1.2 };
  assert.deepEqual(setVoice(start, "Puck"), { voice: "Puck", rate: 1.2 });
  assert.deepEqual(start, { voice: "Kore", rate: 1.2 });
});

test("buttonStates: idle allows only Play", () => {
  assert.deepEqual(buttonStates("idle"), {
    playEnabled: true,
    pauseEnabled: false,
    pauseLabel: "Pause",
    stopEnabled: false,
  });
});

test("buttonStates: playing allows Pause and Stop", () => {
  assert.deepEqual(buttonStates("playing"), {
    playEnabled: false,
    pauseEnabled: true,
    pauseLabel: "Pause",
    stopEnabled: true,
  });
});

test("buttonStates: paused shows Resume and allows Stop", () => {
  assert.deepEqual(buttonStates("paused"), {
    playEnabled: false,
    pauseEnabled: true,
    pauseLabel: "Resume",
    stopEnabled: true,
  });
});

test("uiStatus maps player statuses to the three UI states", () => {
  assert.equal(uiStatus("speaking"), "playing");
  assert.equal(uiStatus("playing"), "playing");
  assert.equal(uiStatus("paused"), "paused");
  assert.equal(uiStatus("stopped"), "idle");
  assert.equal(uiStatus("finished"), "idle");
  assert.equal(uiStatus("idle"), "idle");
});

test("the voice list is the five chosen Gemini voices with their styles, default Kore", () => {
  assert.deepEqual(GEMINI_VOICES.map(voiceLabel), [
    "Kore - Firm", "Sulafat - Warm", "Charon - Informative", "Puck - Upbeat", "Aoede - Breezy",
  ]);
  assert.equal(DEFAULT_VOICE, "Kore");
});

test("a saved voice outside the engine's menu falls back to that engine's default", () => {
  assert.deepEqual(normalizeSettings({ engine: "gemini", voice: "Zephyr", rate: 1 }), { engine: "gemini", voice: "Kore", rate: 1 });
  assert.deepEqual(normalizeSettings({ engine: "gemini", voice: "Aoede", rate: 1 }), { engine: "gemini", voice: "Aoede", rate: 1 });
  assert.deepEqual(normalizeSettings({ engine: "offline", voice: "zf_xiaobei", rate: 1 }), { engine: "offline", voice: "af_heart", rate: 1 });
});

test("the offline menu is the five Kokoro voices, Heart by default", () => {
  assert.deepEqual(voicesFor("offline").map((v) => v.label), ["Heart", "Bella", "Nicole", "Emma (British)", "Michael"]);
  assert.deepEqual(voicesFor("offline").map((v) => v.name), ["af_heart", "af_bella", "af_nicole", "bf_emma", "am_michael"]);
  assert.equal(defaultVoice("offline"), "af_heart");
});

test("switching engine picks that engine's default voice", () => {
  assert.deepEqual(setEngine({ engine: "offline", voice: "am_michael", rate: 1.1 }, "gemini"), { engine: "gemini", voice: "Kore", rate: 1.1 });
  assert.deepEqual(setEngine({ engine: "gemini", voice: "Puck", rate: 1 }, "offline"), { engine: "offline", voice: "af_heart", rate: 1 });
});

test("speechRoute: Gemini speaks all; offline speaks Thai with the system voice and the rest with Kokoro", () => {
  assert.equal(speechRoute("gemini", { lang: "th" }), "gemini");
  assert.equal(speechRoute("gemini", { lang: "en" }), "gemini");
  assert.equal(speechRoute("offline", { lang: "th" }), "thai");
  assert.equal(speechRoute("offline", { lang: "en" }), "kokoro");
});

test("only the bad-key message counts as a bad key", () => {
  assert.equal(isBadKeyError(MESSAGES.badKey), true);
  assert.equal(isBadKeyError(MESSAGES.quota), false);
  assert.equal(isBadKeyError(undefined), false);
});

test("keyPanel: no key shows the form and hides Change key", () => {
  assert.deepEqual(keyPanel({ saved: false, editing: false }), {
    formHidden: false, changeHidden: true, statusText: "No key saved", removeDisabled: true,
  });
});

test("keyPanel: saved key hides the form and shows only Change key", () => {
  assert.deepEqual(keyPanel({ saved: true, editing: false }), {
    formHidden: true, changeHidden: false, statusText: "Key saved", removeDisabled: false,
  });
});

test("keyPanel: Change key reveals the form with Remove available", () => {
  assert.deepEqual(keyPanel({ saved: true, editing: true }), {
    formHidden: false, changeHidden: true, statusText: "Key saved", removeDisabled: false,
  });
});

import { progressText, GENERATING } from "../src/popup-state.js";

test("progress shows Generating audio until the first audio, then the measured ms", () => {
  assert.equal(progressText({ index: 0, total: 3 }, "playing"), GENERATING);
  assert.equal(progressText({ index: 0, total: 3, ttfaMs: 842 }, "playing"), "Reading 1 of 3 · first audio 842 ms");
  assert.equal(progressText({ index: 1, total: 3, ttfaMs: 842 }, "paused"), "Paused 2 of 3 · first audio 842 ms");
  assert.equal(progressText({ index: 0, total: 0 }, "idle"), "");
});
