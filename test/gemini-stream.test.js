import { test } from "node:test";
import assert from "node:assert/strict";
import { streamSpeech, SpeechError, ENDPOINT, TTS_MODEL } from "../src/gemini.js";

// A fake streaming Response: the SSE text is cut into the given pieces, each read is a real async tick.
function sseResponse(pieces, { status = 200 } = {}) {
  const enc = new TextEncoder();
  const body = new ReadableStream({
    async pull(controller) {
      await new Promise((r) => setTimeout(r, 1));
      if (!pieces.length) return controller.close();
      controller.enqueue(enc.encode(pieces.shift()));
    },
  });
  return { ok: status < 300, status, body, json: async () => ({}) };
}
const delta = (bytes) => `data: ${JSON.stringify({ event_type: "step.delta", delta: { type: "audio", data: Buffer.from(bytes).toString("base64") } })}\n\n`;

test("streams audio deltas as bytes, splitting SSE lines across reads", async () => {
  const sse = delta([1, 0, 2, 0]) + delta([3, 0]);
  const pieces = [sse.slice(0, 7), sse.slice(7, 40), sse.slice(40)];
  const calls = [];
  const got = [];
  const fetchImpl = async (url, init) => { calls.push({ url, init, body: JSON.parse(init.body) }); return sseResponse(pieces); };
  await streamSpeech({ text: "hi", voice: "Puck", apiKey: "SECRET", fetchImpl, onAudio: (b) => got.push(...b) });
  assert.deepEqual(got, [1, 0, 2, 0, 3, 0]);
  assert.equal(calls[0].url, ENDPOINT);
  assert.equal(calls[0].init.headers["x-goog-api-key"], "SECRET");
  assert.ok(!calls[0].url.includes("SECRET"));
  assert.equal(calls[0].body.model, TTS_MODEL);
  assert.equal(calls[0].body.stream, true);
  assert.deepEqual(calls[0].body.response_format, { type: "audio", mime_type: "audio/l16", sample_rate: 24000 });
  assert.deepEqual(calls[0].body.generation_config, { speech_config: [{ voice: "Puck" }] });
});

test("ignores non-audio events and a [DONE] line", async () => {
  const pieces = [
    `data: ${JSON.stringify({ event_type: "step.start" })}\n\n`,
    delta([9, 0]),
    "data: [DONE]\n\n",
  ];
  const got = [];
  await streamSpeech({ text: "a", voice: "Kore", apiKey: "k", fetchImpl: async () => sseResponse(pieces), onAudio: (b) => got.push(...b) });
  assert.deepEqual(got, [9, 0]);
});

test("a stream with no audio is a failure", async () => {
  const fetchImpl = async () => sseResponse([`data: ${JSON.stringify({ event_type: "step.start" })}\n\n`]);
  await assert.rejects(streamSpeech({ text: "a", voice: "Kore", apiKey: "k", fetchImpl, onAudio() {} }), { code: "failed" });
});

test("a response with no readable body (not a stream) is a stream error, so the caller falls back", async () => {
  const fetchImpl = async () => ({ ok: true, status: 200, json: async () => ({}) });
  await assert.rejects(streamSpeech({ text: "a", voice: "Kore", apiKey: "k", fetchImpl, onAudio() {} }), (e) => e instanceof SpeechError && e.code === "stream");
});

test("malformed SSE JSON is a stream error", async () => {
  const fetchImpl = async () => sseResponse(["data: {not json\n\n"]);
  await assert.rejects(streamSpeech({ text: "a", voice: "Kore", apiKey: "k", fetchImpl, onAudio() {} }), { code: "stream" });
});

test("HTTP errors map to the same codes as the file path", async () => {
  const fetchImpl = async () => sseResponse([], { status: 429 });
  await assert.rejects(streamSpeech({ text: "a", voice: "Kore", apiKey: "k", fetchImpl, onAudio() {} }), { code: "quota" });
  const badKey = async () => ({ ok: false, status: 403, json: async () => ({}) });
  await assert.rejects(streamSpeech({ text: "a", voice: "Kore", apiKey: "k", fetchImpl: badKey, onAudio() {} }), { code: "badKey" });
});

test("abort while streaming rejects with AbortError and stops reading", async () => {
  const ctl = new AbortController();
  const fetchImpl = async () => sseResponse(Array.from({ length: 50 }, () => delta([0, 0])));
  const got = [];
  const p = streamSpeech({ text: "a", voice: "Kore", apiKey: "k", signal: ctl.signal, fetchImpl, onAudio: (b) => { got.push(b); if (got.length === 2) ctl.abort(); } });
  await assert.rejects(p, { name: "AbortError" });
  assert.ok(got.length < 50);
});
