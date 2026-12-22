import { test } from "node:test";
import assert from "node:assert/strict";
import { createPcmQueue } from "../src/pcm-queue.js";

// Fake AudioContext: a clock the test moves by hand; sources record start times and stop calls.
function fakeCtx() {
  const ctx = {
    currentTime: 0,
    sources: [],
    destination: {},
    state: "running",
    suspend() { this.state = "suspended"; },
    resume() { this.state = "running"; },
    createBuffer(ch, length, rate) { return { length, duration: length / rate, rate, getChannelData: () => new Float32Array(length) }; },
    createBufferSource() {
      const src = {
        buffer: null, playbackRate: { value: 1 }, onended: null, started: null, stopped: false,
        connect() {},
        start(t) { this.started = t; },
        stop() { this.stopped = true; this.onended = null; },
        finish() { this.onended?.(); },
      };
      ctx.sources.push(src);
      return src;
    },
  };
  return ctx;
}
const bytes = (n) => new Uint8Array(n).fill(1); // n samples = 2n bytes

test("schedules each piece back to back on the context clock", () => {
  const ctx = fakeCtx();
  const q = createPcmQueue(ctx, { onStart() {}, onEnded() {} });
  q.begin({ rate: 1 });
  q.push(bytes(4800)); // 2400 samples = 0.1 s at 24 kHz
  q.push(bytes(4800));
  assert.equal(ctx.sources[0].started, 0);
  assert.ok(Math.abs(ctx.sources[1].started - 0.1) < 1e-9);
});

test("a late piece starts at the current time, not in the past", () => {
  const ctx = fakeCtx();
  const q = createPcmQueue(ctx, { onStart() {}, onEnded() {} });
  q.begin({ rate: 1 });
  q.push(bytes(2400));
  ctx.currentTime = 5;
  q.push(bytes(2400));
  assert.equal(ctx.sources[1].started, 5);
});

test("odd byte at a piece boundary is carried into the next piece, so samples stay whole", () => {
  const ctx = fakeCtx();
  const q = createPcmQueue(ctx, { onStart() {}, onEnded() {} });
  q.begin({ rate: 1 });
  q.push(new Uint8Array([1, 0, 2])); // one whole sample + half a sample
  q.push(new Uint8Array([0, 3, 0])); // completes sample 2, leaves one byte
  q.end();
  assert.deepEqual(ctx.sources.map((s) => s.buffer.length), [1, 2], "6 bytes = 3 whole samples");
});

test("reports the first start delay once per sentence, and audio-ended after the last piece", () => {
  const ctx = fakeCtx();
  const starts = [];
  let ended = 0;
  const q = createPcmQueue(ctx, { onStart: (d) => starts.push(d), onEnded: () => ended++ });
  q.begin({ rate: 1 });
  ctx.currentTime = 0.25;
  q.push(bytes(2400));
  q.push(bytes(2400));
  assert.deepEqual(starts, [0]); // first piece starts now, so no delay
  q.end();
  assert.equal(ended, 0, "not ended while the last piece plays");
  ctx.sources[1].finish();
  assert.equal(ended, 1);
});

test("end() after the last piece already finished still reports ended", () => {
  const ctx = fakeCtx();
  let ended = 0;
  const q = createPcmQueue(ctx, { onStart() {}, onEnded: () => ended++ });
  q.begin({ rate: 1 });
  q.push(bytes(240));
  ctx.sources[0].finish();
  q.end();
  assert.equal(ended, 1);
});

test("cancel stops every scheduled source and nulls their end handlers", () => {
  const ctx = fakeCtx();
  let ended = 0;
  const q = createPcmQueue(ctx, { onStart() {}, onEnded: () => ended++ });
  q.begin({ rate: 1 });
  q.push(bytes(2400));
  q.push(bytes(2400));
  q.cancel();
  assert.ok(ctx.sources.every((s) => s.stopped));
  ctx.sources[1].finish?.();
  assert.equal(ended, 0);
});

test("begin with play:true resumes a suspended context; play:false keeps it paused", () => {
  const ctx = fakeCtx();
  const q = createPcmQueue(ctx, { onStart() {}, onEnded() {} });
  ctx.suspend();
  q.begin({ rate: 1, play: false });
  assert.equal(ctx.state, "suspended");
  q.begin({ rate: 1, play: true });
  assert.equal(ctx.state, "running");
});

test("rate shortens the scheduled length of each piece and sets playbackRate", () => {
  const ctx = fakeCtx();
  const q = createPcmQueue(ctx, { onStart() {}, onEnded() {} });
  q.begin({ rate: 2 });
  q.push(bytes(4800)); // 0.1 s of audio, 0.05 s at 2x
  q.push(bytes(4800));
  assert.equal(ctx.sources[0].playbackRate.value, 2);
  assert.ok(Math.abs(ctx.sources[1].started - 0.05) < 1e-9);
});

import { toBase64, fromBase64 } from "../src/pcm-queue.js";

test("base64 round-trips PCM bytes, including large pieces", () => {
  const big = Uint8Array.from({ length: 70000 }, (_, i) => i % 256);
  assert.deepEqual(fromBase64(toBase64(big)), big);
  assert.deepEqual(fromBase64(toBase64(new Uint8Array([0, 255, 1, 128]))), new Uint8Array([0, 255, 1, 128]));
});

test("progress(): audio clock runs from the sentence start, holds while suspended, duration known at end", () => {
  const ctx = fakeCtx();
  const q = createPcmQueue(ctx, { onStart() {}, onEnded() {} });
  q.begin({ rate: 2, play: true });
  assert.deepEqual(q.progress(), { t: 0, duration: null }, "nothing played yet");
  ctx.currentTime = 1;
  q.push(bytes(48000)); // 24000 samples = 1 s of audio at 24 kHz
  ctx.currentTime = 1.25;
  assert.equal(q.progress().t, 0.25);
  assert.equal(q.progress().duration, null, "duration waits for the end of the sentence");
  ctx.suspend();
  ctx.currentTime = 9; // a suspended context does not advance its clock, so simulate the hold
  ctx.currentTime = 1.25;
  assert.equal(q.progress().t, 0.25, "pause holds the clock");
  q.end();
  assert.equal(q.progress().duration, 0.5, "1 s of samples at rate 2 plays in 0.5 s");
});
