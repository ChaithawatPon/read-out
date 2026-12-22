import { test } from "node:test";
import assert from "node:assert/strict";
import { createPlayer } from "../src/player.js";

function fakeTts() {
  const calls = [];
  const speaks = [];
  return {
    calls,
    speaks,
    speak(text, options) {
      speaks.push({ text, options });
      calls.push(["speak", text]);
    },
    stop() { calls.push(["stop"]); },
    pause() { calls.push(["pause"]); },
    resume() { calls.push(["resume"]); },
    // finish the utterance number i (0-based, in speak order)
    end(i) { speaks[i].options.onEnd(); },
    fail(i, message = "boom") { speaks[i].options.onError(message); },
  };
}

const chunks = (n) => Array.from({ length: n }, (_, i) => ({ text: `c${i}`, lang: i % 2 ? "th" : "en" }));

test("speaks chunks one at a time and advances on end", () => {
  const tts = fakeTts();
  const states = [];
  const p = createPlayer(tts, (s) => states.push(s));
  p.play(chunks(3), { voice: "Alex", rate: 1.2 });
  assert.equal(tts.speaks.length, 1);
  assert.equal(tts.speaks[0].text, "c0");
  assert.equal(tts.speaks[0].options.voice, "Alex");
  assert.equal(tts.speaks[0].options.rate, 1.2);
  tts.end(0);
  assert.equal(tts.speaks.length, 2);
  assert.equal(tts.speaks[1].options.voice, "Alex", "one voice for Thai and English");
  tts.end(1);
  tts.end(2);
  assert.equal(tts.speaks.length, 3);
  assert.deepEqual(states.at(-1), { status: "done", index: 3, total: 3 });
});

test("reports speaking state with index and total", () => {
  const tts = fakeTts();
  const states = [];
  const p = createPlayer(tts, (s) => states.push(s));
  p.play(chunks(2), { voice: "Kore", rate: 1 });
  assert.deepEqual(states.at(-1), { status: "speaking", index: 0, total: 2 });
  tts.end(0);
  assert.deepEqual(states.at(-1), { status: "speaking", index: 1, total: 2 });
});

test("survives a very long page without growing the stack", () => {
  const tts = {
    count: 0,
    speak(text, options) { this.count++; options.onEnd(); }, // synchronous end
    stop() {}, pause() {}, resume() {},
  };
  let last;
  const p = createPlayer(tts, (s) => { last = s; });
  p.play(chunks(50000), { voice: "Kore", rate: 1 });
  assert.equal(tts.count, 50000);
  assert.deepEqual(last, { status: "done", index: 50000, total: 50000 });
});

test("pause and resume call tts and keep the index", () => {
  const tts = fakeTts();
  const states = [];
  const p = createPlayer(tts, (s) => states.push(s));
  p.play(chunks(2), { voice: "Kore", rate: 1 });
  p.pause();
  assert.deepEqual(tts.calls.at(-1), ["pause"]);
  assert.deepEqual(states.at(-1), { status: "paused", index: 0, total: 2 });
  p.resume();
  assert.deepEqual(tts.calls.at(-1), ["resume"]);
  assert.deepEqual(states.at(-1), { status: "speaking", index: 0, total: 2 });
});

test("end arriving while paused does not advance", () => {
  const tts = fakeTts();
  const p = createPlayer(tts, () => {});
  p.play(chunks(2), { voice: "Kore", rate: 1 });
  p.pause();
  tts.end(0);
  assert.equal(tts.speaks.length, 1);
});

test("pause and resume are no-ops when idle", () => {
  const tts = fakeTts();
  const p = createPlayer(tts, () => {});
  p.pause();
  p.resume();
  assert.deepEqual(tts.calls, []);
});

test("stop cancels the run, calls tts.stop and reports idle", () => {
  const tts = fakeTts();
  const states = [];
  const p = createPlayer(tts, (s) => states.push(s));
  p.play(chunks(3), { voice: "Kore", rate: 1 });
  p.stop();
  assert.deepEqual(tts.calls.at(-1), ["stop"]);
  assert.deepEqual(states.at(-1), { status: "idle", index: 0, total: 0 });
});

test("events from a stopped run never advance a new run", () => {
  const tts = fakeTts();
  const p = createPlayer(tts, () => {});
  p.play(chunks(3), { voice: "Kore", rate: 1 });
  p.stop();
  p.play(chunks(2), { voice: "Kore", rate: 1 });
  tts.end(0); // stale: belongs to the stopped run
  tts.fail(0, "interrupted"); // stale error
  assert.equal(tts.speaks.length, 2); // only run 2's first chunk
  assert.equal(tts.speaks[1].text, "c0");
});

test("a speak error stops the run and reports the error", () => {
  const tts = fakeTts();
  const states = [];
  const p = createPlayer(tts, (s) => states.push(s));
  p.play(chunks(3), { voice: "Kore", rate: 1 });
  tts.fail(0, "no voice");
  assert.equal(tts.speaks.length, 1);
  assert.deepEqual(states.at(-1), { status: "error", index: 0, total: 3, error: "no voice" });
});

test("a synchronous throw from speak is reported as an error", () => {
  const tts = {
    speak() { throw new Error("bad voice"); },
    stop() {}, pause() {}, resume() {},
  };
  const states = [];
  const p = createPlayer(tts, (s) => states.push(s));
  p.play(chunks(2), { voice: "Kore", rate: 1 });
  assert.equal(states.at(-1).status, "error");
  assert.equal(states.at(-1).error, "bad voice");
});

test("play with no chunks is done immediately and speaks nothing", () => {
  const tts = fakeTts();
  const states = [];
  const p = createPlayer(tts, (s) => states.push(s));
  p.play([], { voice: "Kore", rate: 1 });
  assert.equal(tts.speaks.length, 0);
  assert.deepEqual(states.at(-1), { status: "done", index: 0, total: 0 });
});

test("play while running replaces the old run", () => {
  const tts = fakeTts();
  const p = createPlayer(tts, () => {});
  p.play(chunks(2), { voice: "Kore", rate: 1 });
  p.play(chunks(1), { voice: "Kore", rate: 1 });
  assert.ok(tts.calls.some((c) => c[0] === "stop"));
  assert.equal(tts.speaks.at(-1).text, "c0");
});

test("offline mode prefetches two sentences ahead; Gemini stays at one", () => {
  const list = ["a", "b", "c", "d"].map((text) => ({ text, lang: "en" }));
  const run = (engine) => {
    const prefetched = [];
    const tts = { speak() {}, prefetch: (item) => prefetched.push(item.text), stop() {} };
    createPlayer(tts, () => {}).play(list, { voice: "v", rate: 1, engine });
    return prefetched;
  };
  assert.deepEqual(run("offline"), ["b", "c"]);
  assert.deepEqual(run("gemini"), ["b"]);
});
