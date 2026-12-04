import assert from "node:assert/strict";
import test from "node:test";
import { decide, parseUsage } from "../scripts/usage-gate.mjs";

const report = (session, weekly) => `== Codex (oauth) ==\nSession: ${session}% left [====]\nResets in 2h 15m\nWeekly: ${weekly}% left [==]\nResets in 5d 8h\n`;

test("codexbar reports parse into remaining shares and reset delays", () => {
  assert.deepEqual(parseUsage(report(100, 42)), {
    session: { left: 100, resetMs: 8_100_000 },
    weekly: { left: 42, resetMs: 460_800_000 },
  });
  assert.deepEqual(parseUsage("Credits: 0 left"), { session: undefined, weekly: undefined });
});

test("the weekly floor stops work ahead of the session pause", () => {
  assert.equal(decide(parseUsage(report(50, 42))).action, "continue");
  assert.equal(decide(parseUsage(report(4, 4))).action, "stop");
  const pause = decide(parseUsage(report(9, 42)));
  assert.equal(pause.action, "pause");
  assert.equal(pause.waitMs, 8_160_000);
  assert.equal(decide(parseUsage("")).action, "unknown");
});
