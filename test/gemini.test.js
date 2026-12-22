import { test } from "node:test";
import assert from "node:assert/strict";
import { requestSpeech, toPlayableUrl, SpeechError, ENDPOINT, TTS_MODEL, MESSAGES } from "../src/gemini.js";

// Fake fetch: records the call, answers with a Response-like object after a real async tick.
function fakeFetch(respond) {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, init, body: JSON.parse(init.body) });
    await new Promise((r) => setTimeout(r, 1));
    if (init.signal?.aborted) throw Object.assign(new Error("aborted"), { name: "AbortError" });
    return respond();
  };
  return { fetchImpl, calls };
}
const ok = (data = "UklGRg==") => ({
  ok: true, status: 200,
  json: async () => ({ steps: [{ type: "model_output", content: [{ type: "audio", data, mime_type: "audio/wav" }] }] }),
});
const status = (code, body = {}) => ({ ok: code < 300, status: code, json: async () => body });

test("request goes to the interactions endpoint with the key in a header, not the URL", async () => {
  const { fetchImpl, calls } = fakeFetch(ok);
  const out = await requestSpeech({ text: "สวัสดี", voice: "Puck", apiKey: "SECRET-KEY", fetchImpl });
  assert.equal(calls[0].url, ENDPOINT);
  assert.ok(!calls[0].url.includes("SECRET-KEY"));
  assert.equal(calls[0].init.method, "POST");
  assert.equal(calls[0].init.headers["x-goog-api-key"], "SECRET-KEY");
  assert.equal(calls[0].init.headers["Content-Type"], "application/json");
  assert.deepEqual(calls[0].body, {
    model: TTS_MODEL,
    input: [{ type: "user_input", content: [{ type: "text", text: "สวัสดี" }] }],
    response_format: { type: "audio" },
    generation_config: { speech_config: [{ voice: "Puck" }] },
  });
  assert.deepEqual(out, { mime: "audio/wav", data: "UklGRg==" });
});

test("model is gemini-3.8-flash-tts", () => assert.equal(TTS_MODEL, "gemini-3.8-flash-tts"));

test("HTTP errors map to the popup messages", async () => {
  const cases = [
    [429, MESSAGES.quota, "quota"],
    [401, MESSAGES.badKey, "badKey"],
    [403, MESSAGES.badKey, "badKey"],
    [400, MESSAGES.badKey, "badKey", { error: { message: "API key not valid" } }],
    [500, `${MESSAGES.failed} (HTTP 500)`, "failed"],
  ];
  for (const [code, message, codeName, body] of cases) {
    const { fetchImpl } = fakeFetch(() => status(code, body));
    await assert.rejects(requestSpeech({ text: "a", voice: "Kore", apiKey: "k", fetchImpl }), (e) => {
      assert.ok(e instanceof SpeechError);
      assert.equal(e.code, codeName);
      assert.equal(e.message, message);
      return true;
    });
  }
});

test("a network failure reads as offline", async () => {
  const fetchImpl = async () => { throw new TypeError("Failed to fetch"); };
  await assert.rejects(requestSpeech({ text: "a", voice: "Kore", apiKey: "k", fetchImpl }), { code: "offline", message: MESSAGES.offline });
});

test("an aborted request rejects with AbortError, not a user message", async () => {
  const { fetchImpl } = fakeFetch(ok);
  const ctl = new AbortController();
  const p = requestSpeech({ text: "a", voice: "Kore", apiKey: "k", signal: ctl.signal, fetchImpl });
  ctl.abort();
  await assert.rejects(p, { name: "AbortError" });
});

test("a 200 without audio is a failure", async () => {
  const { fetchImpl } = fakeFetch(() => status(200, { steps: [] }));
  await assert.rejects(requestSpeech({ text: "a", voice: "Kore", apiKey: "k", fetchImpl }), { code: "failed" });
});

test("WAV audio is played as a data URL unchanged", () => {
  assert.equal(toPlayableUrl({ mime: "audio/wav", data: "QUJD" }), "data:audio/wav;base64,QUJD");
});

test("raw PCM (audio/l16) gets a 44-byte WAV header with the sample rate", () => {
  const pcm = Buffer.from([1, 0, 2, 0]).toString("base64");
  const url = toPlayableUrl({ mime: "audio/L16;codec=pcm;rate=24000", data: pcm });
  const wav = Buffer.from(url.split(",")[1], "base64");
  assert.equal(url.slice(0, 22), "data:audio/wav;base64,");
  assert.equal(wav.toString("ascii", 0, 4), "RIFF");
  assert.equal(wav.toString("ascii", 8, 12), "WAVE");
  assert.equal(wav.readUInt32LE(24), 24000, "sample rate");
  assert.equal(wav.readUInt16LE(34), 16, "bits per sample");
  assert.equal(wav.readUInt32LE(40), 4, "data length");
  assert.deepEqual([...wav.subarray(44)], [1, 0, 2, 0]);
});
