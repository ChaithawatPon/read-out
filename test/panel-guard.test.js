import { test } from "node:test";
import assert from "node:assert/strict";
import { isAllowed, PANEL_ACTIONS } from "../src/panel-guard.js";

const panelSender = (id) => ({ id: "ext", tab: { id } });

test("the panel may pause, resume, stop and change speed on the tab being read", () => {
  for (const type of ["pause", "resume", "stop", "speed"]) {
    assert.equal(isAllowed({ type }, panelSender(7), 7), true, type);
  }
  assert.deepEqual([...PANEL_ACTIONS].sort(), ["pause", "resume", "speed", "stop"]);
});

test("the panel cannot start speech, read collection or other tabs", () => {
  assert.equal(isAllowed({ type: "play" }, panelSender(7), 7), false);
  assert.equal(isAllowed({ type: "warm" }, panelSender(7), 7), false);
  assert.equal(isAllowed({ type: "pause" }, panelSender(8), 7), false, "another tab");
});

test("the offscreen document (no tab) keeps its full set of messages", () => {
  assert.equal(isAllowed({ type: "audio-ended" }, { id: "ext" }, null), true);
  assert.equal(isAllowed({ type: "audio-started" }, { id: "ext" }, null), true);
});
