import assert from "node:assert/strict";
import test from "node:test";
import {
  automaticTurnInterval,
  canPlaySound,
  DEFAULT_TURN_SPEED,
  parseTurnSpeed,
  SFX_THROTTLE_MS,
  stepTurnSpeed,
  TURN_SPEED_PRESETS,
  turnSpeedScale,
} from "../../../dist/packages/web/src/presentation.js";

test("speed presets map legacy standard to x4, default to x2, and scale proportionally", () => {
  assert.deepEqual(TURN_SPEED_PRESETS, ["x1", "x2", "x4", "x8"]);
  assert.equal(DEFAULT_TURN_SPEED, "x2");

  assert.equal(automaticTurnInterval.x4, 4_000);
  assert.equal(automaticTurnInterval.x2, 8_000);
  assert.equal(automaticTurnInterval.x1, 16_000);
  assert.equal(automaticTurnInterval.x8, 2_000);

  assert.equal(turnSpeedScale("x1"), 4);
  assert.equal(turnSpeedScale("x2"), 2);
  assert.equal(turnSpeedScale("x4"), 1);
  assert.equal(turnSpeedScale("x8"), 0.5);
  assert.equal(turnSpeedScale("x2", true), 0.5);
});

test("legacy speed settings migrate cleanly and stepping clamps to x1..x8", () => {
  assert.equal(parseTurnSpeed("standard"), "x4");
  assert.equal(parseTurnSpeed("fast"), "x8");
  assert.equal(parseTurnSpeed("instant"), "x8");
  assert.equal(parseTurnSpeed("unknown"), "x2");
  assert.equal(parseTurnSpeed(undefined), "x2");

  assert.equal(stepTurnSpeed("x1", -1), "x1");
  assert.equal(stepTurnSpeed("x1", 1), "x2");
  assert.equal(stepTurnSpeed("x2", 1), "x4");
  assert.equal(stepTurnSpeed("x4", 1), "x8");
  assert.equal(stepTurnSpeed("x8", 1), "x8");
  assert.equal(stepTurnSpeed("x8", -1), "x4");
});

test("sound effects throttle rapid duplicate calls while allowing distinct sounds", () => {
  const lastPlayed = new Map();
  assert.equal(canPlaySound("attack", 1_000, lastPlayed), true);
  lastPlayed.set("attack", 1_000);

  assert.equal(canPlaySound("attack", 1_000 + SFX_THROTTLE_MS.attack - 1, lastPlayed), false);
  assert.equal(canPlaySound("move", 1_050, lastPlayed), true);
  assert.equal(canPlaySound("attack", 1_000 + SFX_THROTTLE_MS.attack, lastPlayed), true);
});
