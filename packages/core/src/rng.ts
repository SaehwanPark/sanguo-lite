import type { RngState } from "./model.js";

export interface RandomResult {
  readonly value: number;
  readonly nextState: RngState;
}

export function createRng(seed: number): RngState {
  if (!Number.isInteger(seed) || seed < 0 || seed > 0xffff_ffff) {
    throw new RangeError("Seed must be an unsigned 32-bit integer.");
  }

  return { seed: seed >>> 0, cursor: 0 };
}

export function nextUint32(state: RngState): RandomResult {
  let value = (state.seed + Math.imul(state.cursor + 1, 0x6d2b79f5)) >>> 0;
  value = Math.imul(value ^ (value >>> 15), value | 1);
  value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
  value = (value ^ (value >>> 14)) >>> 0;

  return {
    value,
    nextState: { seed: state.seed, cursor: state.cursor + 1 },
  };
}

export function nextInt(state: RngState, min: number, maxInclusive: number): RandomResult {
  if (!Number.isSafeInteger(min) || !Number.isSafeInteger(maxInclusive) || maxInclusive < min) {
    throw new RangeError("Random integer bounds must be safe integers with maxInclusive >= min.");
  }

  const random = nextUint32(state);
  const span = maxInclusive - min + 1;
  return {
    value: min + Math.floor((random.value / 0x1_0000_0000) * span),
    nextState: random.nextState,
  };
}
