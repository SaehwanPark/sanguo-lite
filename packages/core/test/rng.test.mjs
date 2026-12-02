import assert from "node:assert/strict";
import test from "node:test";
import {
  createRng,
  frictionHalfWidth,
  nextBellCurve,
  nextFrictionMultiplier,
  nextInt,
  nextUint32,
  selectWithTemperature,
} from "../../../dist/packages/core/src/rng.js";

test("seeded random values are stable and advance an explicit immutable cursor", () => {
  const firstState = createRng(42);
  const first = nextUint32(firstState);
  const repeated = nextUint32(firstState);

  assert.deepEqual(first, repeated);
  assert.deepEqual(firstState, { seed: 42, cursor: 0 });
  assert.deepEqual(first.nextState, { seed: 42, cursor: 1 });
  assert.notEqual(nextUint32(first.nextState).value, first.value);
});

test("random integers stay within inclusive bounds", () => {
  const result = nextInt(createRng(1), -2, 3);

  assert.ok(result.value >= -2 && result.value <= 3);
  assert.equal(result.nextState.cursor, 1);
});

test("invalid seeds and bounds are rejected", () => {
  assert.throws(() => createRng(-1), RangeError);
  assert.throws(() => nextInt(createRng(1), 2, 1), RangeError);
  assert.throws(() => nextBellCurve(createRng(1), 2, 1), RangeError);
  assert.throws(() => selectWithTemperature(createRng(1), [], 3), RangeError);
  assert.throws(() => selectWithTemperature(createRng(1), [{ item: "a", score: 10 }], -1), RangeError);
});

test("nextBellCurve and friction multiplier follow training variance and central tendency deterministically", () => {
  const start = createRng(777);
  const sample = nextBellCurve(start, 0.8, 1.2);
  assert.deepEqual(sample, nextBellCurve(start, 0.8, 1.2));
  assert.equal(sample.nextState.cursor, 3);

  assert.ok(Math.abs(frictionHalfWidth(20, false) - 0.156) < 1e-9);
  assert.ok(Math.abs(frictionHalfWidth(90, false) - 0.072) < 1e-9);
  assert.ok(Math.abs(frictionHalfWidth(0, true) - 0.22) < 1e-9);
  assert.ok(Math.abs(frictionHalfWidth(90, true) - 0.122) < 1e-9);

  const delta = frictionHalfWidth(90, false);
  let state = createRng(99);
  let sum = 0;
  let middleHits = 0;
  const count = 400;
  for (let i = 0; i < count; i += 1) {
    const draw = nextFrictionMultiplier(state, 90, false);
    state = draw.nextState;
    assert.ok(draw.value >= 1 - delta && draw.value < 1 + delta);
    sum += draw.value;
    if (Math.abs(draw.value - 1) <= delta / 2) middleHits += 1;
  }
  const mean = sum / count;
  assert.ok(Math.abs(mean - 1) < 0.01, `expected bell-curve mean near 1.0, got ${mean}`);
  assert.ok(middleHits / count > 0.65, `expected central concentration > 65%, got ${middleHits / count}`);
});

test("selectWithTemperature is deterministic on decisive leads and explores close top candidates", () => {
  const initial = createRng(123);
  const decisive = selectWithTemperature(
    initial,
    [
      { item: "best", score: 80 },
      { item: "second", score: 67 },
      { item: "third", score: 60 },
    ],
    3.5,
  );
  assert.equal(decisive.value, "best");
  assert.deepEqual(decisive.nextState, initial);

  const closeCandidates = [
    { item: "a", score: 70 },
    { item: "b", score: 69 },
    { item: "c", score: 68 },
    { item: "excluded_4th", score: 67 },
  ];
  const zeroTemp = selectWithTemperature(initial, closeCandidates, 0);
  assert.equal(zeroTemp.value, "a");
  assert.deepEqual(zeroTemp.nextState, initial);

  const counts = new Map();
  let state = initial;
  for (let i = 0; i < 300; i += 1) {
    const picked = selectWithTemperature(state, closeCandidates, 8.0);
    state = picked.nextState;
    counts.set(picked.value, (counts.get(picked.value) ?? 0) + 1);
  }
  assert.ok((counts.get("a") ?? 0) > 0 && (counts.get("b") ?? 0) > 0 && (counts.get("c") ?? 0) > 0);
  assert.equal(counts.get("excluded_4th") ?? 0, 0);
});
