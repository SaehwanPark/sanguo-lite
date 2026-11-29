import assert from "node:assert/strict";
import test from "node:test";
import { createRng, nextInt, nextUint32 } from "../../../dist/packages/core/src/rng.js";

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
});
