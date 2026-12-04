import type { RngState } from "./model.js";
import { MODELING_CONFIG } from "./modeling-config.js";

export interface RandomResult {
  readonly value: number;
  readonly nextState: RngState;
}

export interface ScoredCandidate<T> {
  readonly item: T;
  readonly score: number;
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

/** Returns a deterministic uniform float in [0, 1). */
export function nextUnitFloat(state: RngState): RandomResult {
  const random = nextUint32(state);
  return {
    value: random.value / 0x1_0000_0000,
    nextState: random.nextState,
  };
}

/**
 * Draws an Irwin-Hall (n = 3) bell-shaped sample mapped into [min, max).
 * Consumes 3 RNG draws so repeated calls remain strictly deterministic.
 */
export function nextBellCurve(state: RngState, min = 0, max = 1): RandomResult {
  if (!Number.isFinite(min) || !Number.isFinite(max) || max < min) {
    throw new RangeError("Bell curve bounds must be finite numbers with max >= min.");
  }

  const s1 = nextUnitFloat(state);
  const s2 = nextUnitFloat(s1.nextState);
  const s3 = nextUnitFloat(s2.nextState);
  const mean = (s1.value + s2.value + s3.value) / 3;
  return {
    value: min + mean * (max - min),
    nextState: s3.nextState,
  };
}

/** Computes symmetric friction half-width delta from unit training and instability. */
export function frictionHalfWidth(training?: number, unstable = false): number {
  const {
    baseHalfWidth,
    trainingReduction,
    minHalfWidth,
    maxHalfWidth,
    instabilityExtraHalfWidth,
  } = MODELING_CONFIG.friction;
  const clampedTraining = Math.max(0, Math.min(100, training ?? 0));
  const base = Math.max(minHalfWidth, baseHalfWidth - trainingReduction * (clampedTraining / 100));
  return Math.min(maxHalfWidth, base + (unstable ? instabilityExtraHalfWidth : 0));
}

/** Draws a bell-curve combat friction multiplier centered on 1.0 within [1 - delta, 1 + delta]. */
export function nextFrictionMultiplier(state: RngState, training?: number, unstable = false): RandomResult {
  const delta = frictionHalfWidth(training, unstable);
  return nextBellCurve(state, 1 - delta, 1 + delta);
}

/**
 * Selects among top-scoring candidates using Soft-max when scores are close.
 * When the top candidate leads the runner-up by more than decisiveGap, selects deterministically
 * without advancing the RNG stream.
 */
export function selectWithTemperature<T>(
  state: RngState,
  candidates: readonly ScoredCandidate<T>[],
  temperature: number,
  decisiveGap: number = MODELING_CONFIG.friction.boundedRationality.decisiveScoreGap,
  maxCandidates: number = MODELING_CONFIG.friction.boundedRationality.maxCandidates,
): { readonly value: T; readonly nextState: RngState } {
  if (candidates.length === 0) {
    throw new RangeError("At least one candidate is required for selection.");
  }
  if (!Number.isFinite(temperature) || temperature < 0) {
    throw new RangeError("Temperature must be a non-negative finite number.");
  }
  if (!Number.isInteger(maxCandidates) || maxCandidates < 1) {
    throw new RangeError("maxCandidates must be a positive integer.");
  }

  const sorted = [...candidates].sort((left, right) => right.score - left.score);
  if (sorted.length === 1 || temperature === 0 || sorted[0]!.score - sorted[1]!.score > decisiveGap) {
    return { value: sorted[0]!.item, nextState: state };
  }

  const pool = sorted.slice(0, maxCandidates);
  const topScore = pool[0]!.score;
  const weights = pool.map((candidate) => Math.exp((candidate.score - topScore) / temperature));
  const totalWeight = weights.reduce((sum, weight) => sum + weight, 0);
  const roll = nextUnitFloat(state);
  const target = roll.value * totalWeight;

  let cumulative = 0;
  for (let index = 0; index < pool.length; index += 1) {
    cumulative += weights[index]!;
    if (target <= cumulative) {
      return { value: pool[index]!.item, nextState: roll.nextState };
    }
  }
  return { value: pool[pool.length - 1]!.item, nextState: roll.nextState };
}


export function seededDecisionRng(year: number, month: number, scope: string, order = 0): RngState {
  let hash = ((year * 37 + month) * 2_654_435_761 + order * 2_246_822_519) >>> 0;
  for (let index = 0; index < scope.length; index += 1) {
    hash = Math.imul(hash ^ scope.charCodeAt(index), 0x45d9f3b) >>> 0;
  }
  return createRng(hash);
}

export function normalizeDecisionScores<T>(candidates: readonly ScoredCandidate<T>[]): readonly ScoredCandidate<T>[] {
  const maxScore = Math.max(...candidates.map(({ score }) => score));
  const minScore = Math.min(...candidates.map(({ score }) => score));
  const scale = Math.max(1, Math.abs(maxScore), maxScore - minScore);
  return candidates.map(({ item, score }) => ({ item, score: 100 + 100 * (score - maxScore) / scale }));
}
