import { test } from "node:test";
import assert from "node:assert/strict";
import { localModelUrl, floatToPcm16, createSynth, pickBackend, SAMPLE_RATE, MODEL_ID } from "../src/kokoro-engine.js";
import { speakThai, THAI_VOICE } from "../src/thai-tts.js";
import { progressText, LOADING } from "../src/popup-state.js";

const HF = `https://huggingface.co/${MODEL_ID}/resolve/main/`;

test("Hugging Face model and voice URLs map to the local models/ copy", () => {
  assert.equal(localModelUrl(`${HF}onnx/model_quantized.onnx`, "chrome-extension://x/"),
    `chrome-extension://x/models/${MODEL_ID}/onnx/model_quantized.onnx`);
  assert.equal(localModelUrl(`${HF}voices/af_heart.bin`, "/"), `/models/${MODEL_ID}/voices/af_heart.bin`);
  assert.equal(localModelUrl("https://example.com/x.js", "/"), null, "other URLs are not rewritten");
});

test("floatToPcm16 writes 16-bit little-endian samples and clamps", () => {
  const bytes = floatToPcm16(Float32Array.of(0, 1, -1, 2, -2, 0.5));
  const view = new DataView(bytes.buffer);
  assert.deepEqual([0, 2, 4, 6, 8, 10].map((i) => view.getInt16(i, true)), [0, 32767, -32768, 32767, -32768, 16384]);
});

// A fake model that answers like kokoro-js: generate(text, {voice, speed}) -> {audio: Float32Array}.
function fakeLoader({ samples = 2400, delay = 0 } = {}) {
  const calls = [];
  let loads = 0;
  const load = async () => {
    loads++;
    return {
      generate: async (text, opts) => {
        calls.push({ text, ...opts });
        await new Promise((r) => setTimeout(r, delay));
        return { audio: new Float32Array(samples).fill(0.5) };
      },
    };
  };
  return { load, calls, loads: () => loads };
}

test("the model loads once, shows Loading once, and take() returns PCM with timings", async () => {
  const f = fakeLoader();
  const loading = [];
  let t = 0;
  const synth = createSynth({ load: f.load, onLoading: () => loading.push(1), now: () => (t += 10) });
  const [a, b] = await Promise.all([synth.take("one", "af_heart", 1), synth.take("two", "af_bella", 1.5)]);
  assert.equal(f.loads(), 1);
  assert.equal(loading.length, 1);
  assert.equal(a.bytes.length, 4800);
  assert.equal(a.seconds, 2400 / SAMPLE_RATE);
  assert.ok(b.ms > 0);
  assert.deepEqual(f.calls.map((c) => [c.text, c.voice, c.speed]), [["one", "af_heart", 1], ["two", "af_bella", 1.5]]);
});

test("generate runs one at a time, even with a prefetch in flight", async () => {
  let running = 0, peak = 0;
  const load = async () => ({
    generate: async () => { running++; peak = Math.max(peak, running); await new Promise((r) => setTimeout(r, 5)); running--; return { audio: new Float32Array(10) }; },
  });
  const synth = createSynth({ load });
  synth.prefetch("next", "af_heart", 1);
  await synth.take("now", "af_heart", 1);
  assert.equal(peak, 1);
});

test("prefetch is used once by take(), and a second take() generates again", async () => {
  const f = fakeLoader();
  const synth = createSynth({ load: f.load });
  synth.prefetch("hello", "af_heart", 1);
  synth.prefetch("hello", "af_heart", 1); // already cached: no second run
  await synth.take("hello", "af_heart", 1);
  assert.equal(f.calls.length, 1);
  await synth.take("hello", "af_heart", 1);
  assert.equal(f.calls.length, 2, "the prefetched entry was used up");
});

test("reset drops prefetched audio; a failed load is retried on the next take", async () => {
  let fail = true;
  const load = async () => { if (fail) throw new Error("no model"); return { generate: async () => ({ audio: new Float32Array(3) }) }; };
  const synth = createSynth({ load });
  await assert.rejects(synth.take("x", "af_heart", 1), /no model/);
  fail = false;
  await synth.take("x", "af_heart", 1);
  synth.prefetch("y", "af_heart", 1);
  synth.reset();
  const f = fakeLoader();
  const again = createSynth({ load: f.load });
  again.prefetch("y", "af_heart", 1);
  again.reset();
  await again.take("y", "af_heart", 1);
  // The prefetch still ran (no cancel inside a generate), but take() no longer finds it in the cache.
  assert.equal(f.calls.length, 2, "reset cleared the cache, so take generated its own copy");
});

test("speakThai calls chrome.tts with the Kanya voice and reports start and end", () => {
  const calls = [];
  const api = { speak: (text, opts) => calls.push({ text, opts }) };
  const events = [];
  speakThai("สวัสดี", { rate: 1.2, onStart: () => events.push("start"), onEnd: () => events.push("end") }, api);
  const { text, opts } = calls[0];
  assert.equal(text, "สวัสดี");
  assert.equal(opts.voiceName, THAI_VOICE);
  assert.equal(opts.lang, "th-TH");
  assert.equal(opts.rate, 1.2);
  opts.onEvent({ type: "start" });
  opts.onEvent({ type: "end" });
  assert.deepEqual(events, ["start", "end"]);
});

test("speakThai reports a voice error", () => {
  let error = null;
  const api = { speak: (_t, opts) => opts.onEvent({ type: "error", errorMessage: "no voice" }) };
  speakThai("ทดสอบ", { onError: (e) => { error = e; } }, api);
  assert.equal(error, "no voice");
});

test("progress shows Loading voice... while the offline model loads", () => {
  assert.equal(progressText({ index: 0, total: 3, loading: true }, "playing"), LOADING);
  assert.equal(progressText({ index: 0, total: 3, loading: false }, "playing"), "Generating audio...");
});

test("pickBackend uses WebGPU fp32 when an adapter exists, else q8 on WASM", () => {
  assert.deepEqual(pickBackend(true), { device: "webgpu", dtype: "fp32" });
  assert.deepEqual(pickBackend(false), { device: "wasm", dtype: "q8" });
});
