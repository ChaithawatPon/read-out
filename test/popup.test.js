import { test } from "node:test";
import assert from "node:assert/strict";
import { GEMINI_VOICES, DEFAULT_VOICE, voiceLabel } from "../src/voices.js";
import {
  voiceFor,
  clampRate,
  normalizeSettings,
  setVoice,
  buttonStates,
  uiStatus,
  voiceValue,
  parseVoiceValue,
  RATE_MIN,
  RATE_MAX,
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

test("normalizeSettings fills defaults and drops unknown languages", () => {
  assert.deepEqual(normalizeSettings(undefined), { voiceByLang: {}, rate: 1 });
  assert.deepEqual(
    normalizeSettings({ voiceByLang: { th: "Kanya", fr: "Amelie", en: 7 }, rate: 9 }),
    { voiceByLang: { th: "Kanya" }, rate: 2 },
  );
});

test("setVoice changes one language and ignores other languages", () => {
  const start = { voiceByLang: { th: "Kanya" }, rate: 1.2 };
  assert.deepEqual(setVoice(start, "en", "Samantha"), {
    voiceByLang: { th: "Kanya", en: "Samantha" },
    rate: 1.2,
  });
  assert.deepEqual(setVoice(start, "fr", "Amelie"), start);
  assert.deepEqual(start, { voiceByLang: { th: "Kanya" }, rate: 1.2 });
});

test("voiceValue and parseVoiceValue round trip a dropdown value", () => {
  const value = voiceValue("en", "Daniel");
  assert.deepEqual(parseVoiceValue(value), { lang: "en", name: "Daniel" });
  assert.equal(parseVoiceValue("nonsense"), null);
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

test("the voice list is the 30 official Gemini voices, default Kore", () => {
  assert.equal(GEMINI_VOICES.length, 30);
  assert.equal(DEFAULT_VOICE, "Kore");
  assert.ok(GEMINI_VOICES.some((v) => v.name === "Kore" && v.style === "Firm"));
  assert.equal(voiceLabel({ name: "Puck", style: "Upbeat" }), "Puck - Upbeat");
  assert.equal(new Set(GEMINI_VOICES.map((v) => v.name)).size, 30, "no duplicate names");
});

test("voiceFor returns the saved Gemini voice, else the default", () => {
  assert.equal(voiceFor({ voiceByLang: { en: "Puck" } }, "en"), "Puck");
  assert.equal(voiceFor({ voiceByLang: {} }, "th"), "Kore");
  assert.equal(voiceFor({ voiceByLang: { th: "Samantha" } }, "th"), "Kore", "old Mac voice names are not Gemini voices");
});
