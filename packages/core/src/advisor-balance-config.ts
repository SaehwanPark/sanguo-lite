import type { CampaignDifficulty, FactionId, GeneralId, ScenarioData } from "./model.js";

export type DecisionRole = "player_advisor" | "ai_faction";

export interface AdvisorLeverValues {
  readonly lookaheadDepth: number;
  readonly policyTemperature: number;
  readonly tacticalSkill: number;
  readonly attackMarginNoise: number;
}

export interface AdvisorBalanceConfig {
  readonly anchors: {
    readonly lowMaxIntellect: number;
    readonly midMinIntellect: number;
    readonly midMaxIntellect: number;
    readonly highMinIntellect: number;
  };
  readonly levers: {
    readonly low: AdvisorLeverValues;
    readonly mid: AdvisorLeverValues;
    readonly high: AdvisorLeverValues;
  };
  readonly aiEffectiveInt: Readonly<Record<CampaignDifficulty, number>>;
  readonly aiResourceScale: Readonly<Record<CampaignDifficulty, number>>;
  /** Controls how gently an AI faction's individual advisor intellect shifts its difficulty baseline. */
  readonly aiAdvisorBlendWeight: number;
  /** Neutral intellect anchor around which individual AI advisor offsets are centered. */
  readonly aiNeutralIntellectAnchor: number;
  /** Base win-ratio threshold before adding attackMarginNoise in march selection. */
  readonly baseMarchThreshold: number;
}

export interface DecisionProfileInput {
  readonly role: DecisionRole;
  readonly intelligence: number;
  readonly difficulty?: CampaignDifficulty;
}

export interface DecisionProfile extends AdvisorLeverValues {
  readonly role: DecisionRole;
  readonly difficulty: CampaignDifficulty;
  readonly rawIntelligence: number;
  readonly effectiveIntelligence: number;
  readonly aiResourceScale: number;
}

export const ADVISOR_BALANCE_BOUNDS = {
  lookaheadDepth: { min: 1, max: 3 },
  policyTemperature: { min: 0.0, max: 10.0 },
  tacticalSkill: { min: 0.2, max: 1.0 },
  attackMarginNoise: { min: 0.0, max: 0.2 },
  aiEffectiveInt: { min: 72, max: 98 },
  aiResourceScale: { min: 0.85, max: 1.2 },
} as const;

const SHARED_ANCHORS: AdvisorBalanceConfig["anchors"] = {
  lowMaxIntellect: 79,
  midMinIntellect: 85,
  midMaxIntellect: 92,
  highMinIntellect: 95,
};

/**
 * Profile shipped in 1.23.0. Replays that omit `advisorBalanceRulesVersion` keep these
 * mid levers and resource scales so their opening snapshot and monthly settlement still match.
 * Values are spelled out rather than derived from the shipped profile so later calibration
 * cannot silently rewrite historical replays.
 */
export const ADVISOR_BALANCE_CONFIG_V1: AdvisorBalanceConfig = {
  anchors: SHARED_ANCHORS,
  levers: {
    low: { lookaheadDepth: 1, policyTemperature: 9.0, tacticalSkill: 0.28, attackMarginNoise: 0.18 },
    mid: { lookaheadDepth: 2, policyTemperature: 2.0, tacticalSkill: 0.72, attackMarginNoise: 0.05 },
    high: { lookaheadDepth: 3, policyTemperature: 0.2, tacticalSkill: 0.96, attackMarginNoise: 0.00 },
  },
  aiEffectiveInt: { easy: 76, normal: 88.2, hard: 96 },
  aiResourceScale: { easy: 0.85, normal: 1.00, hard: 1.20 },
  aiAdvisorBlendWeight: 0.15,
  aiNeutralIntellectAnchor: 89,
  baseMarchThreshold: 0.56,
};

/** Profile shipped in 1.24.0 (siege concentration release). */
export const ADVISOR_BALANCE_CONFIG_V2: AdvisorBalanceConfig = {
  anchors: SHARED_ANCHORS,
  levers: {
    low: { lookaheadDepth: 1, policyTemperature: 9.0, tacticalSkill: 0.28, attackMarginNoise: 0.18 },
    mid: { lookaheadDepth: 2, policyTemperature: 0.6, tacticalSkill: 0.72, attackMarginNoise: 0.03 },
    high: { lookaheadDepth: 3, policyTemperature: 0.2, tacticalSkill: 0.96, attackMarginNoise: 0.00 },
  },
  aiEffectiveInt: { easy: 76, normal: 88.2, hard: 96 },
  aiResourceScale: { easy: 0.85, normal: 0.90, hard: 1.10 },
  aiAdvisorBlendWeight: 0.15,
  aiNeutralIntellectAnchor: 89,
  baseMarchThreshold: 0.56,
};

/** Profile shipped in 1.25.0. */
export const ADVISOR_BALANCE_CONFIG_V3: AdvisorBalanceConfig = {
  anchors: SHARED_ANCHORS,
  levers: {
    low: { lookaheadDepth: 1, policyTemperature: 9.0, tacticalSkill: 0.20, attackMarginNoise: 0.18 },
    mid: { lookaheadDepth: 2, policyTemperature: 1.6, tacticalSkill: 0.80, attackMarginNoise: 0.05 },
    high: { lookaheadDepth: 3, policyTemperature: 1.0, tacticalSkill: 0.90, attackMarginNoise: 0.02 },
  },
  aiEffectiveInt: { easy: 76, normal: 88.5, hard: 92.0 },
  aiResourceScale: { easy: 0.85, normal: 0.97, hard: 1.07 },
  aiAdvisorBlendWeight: 0.15,
  aiNeutralIntellectAnchor: 89,
  baseMarchThreshold: 0.62,
};

/**
 * Shipped profile (1.26.0). Restores the mid/high precision gap and flattens the hard difficulty
 * cliff: a lone hard AI no longer stacks a resource spike on top of a full-depth search, so the
 * surrounded Guandu Cao Cao stops collapsing to 0%. Siege concentration and the depth-3 exposure
 * adjustment live in the automation layer, not here.
 */
export const ADVISOR_BALANCE_CONFIG: AdvisorBalanceConfig = {
  anchors: SHARED_ANCHORS,
  levers: {
    low: { lookaheadDepth: 1, policyTemperature: 9.0, tacticalSkill: 0.25, attackMarginNoise: 0.18 },
    mid: { lookaheadDepth: 2, policyTemperature: 2.0, tacticalSkill: 0.72, attackMarginNoise: 0.06 },
    high: { lookaheadDepth: 3, policyTemperature: 0.3, tacticalSkill: 0.95, attackMarginNoise: 0.00 },
  },
  aiEffectiveInt: { easy: 76, normal: 88.5, hard: 92.0 },
  aiResourceScale: { easy: 0.85, normal: 0.97, hard: 1.03 },
  aiAdvisorBlendWeight: 0.15,
  aiNeutralIntellectAnchor: 89,
  baseMarchThreshold: 0.62,
};

/** Replay rules version recorded in `advisorBalanceRulesVersion`. */
export type AdvisorBalanceRulesVersion = 1 | 2 | 3 | 4;

export function advisorBalanceConfigForReplay(
  version: AdvisorBalanceRulesVersion | undefined,
): AdvisorBalanceConfig {
  if (version === 4) return ADVISOR_BALANCE_CONFIG;
  if (version === 3) return ADVISOR_BALANCE_CONFIG_V3;
  return version === 2 ? ADVISOR_BALANCE_CONFIG_V2 : ADVISOR_BALANCE_CONFIG_V1;
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function lerp(start: number, end: number, t: number): number {
  return start + (end - start) * t;
}

function interpolateLevers(
  effectiveIntelligence: number,
  config: AdvisorBalanceConfig,
): AdvisorLeverValues {
  const { lowMaxIntellect, midMinIntellect, midMaxIntellect, highMinIntellect } = config.anchors;
  const { low, mid, high } = config.levers;

  let a: AdvisorLeverValues;
  let b: AdvisorLeverValues;
  let t: number;

  if (effectiveIntelligence <= lowMaxIntellect) {
    a = low;
    b = low;
    t = 0;
  } else if (effectiveIntelligence < midMinIntellect) {
    a = low;
    b = mid;
    t = (effectiveIntelligence - lowMaxIntellect) / (midMinIntellect - lowMaxIntellect);
  } else if (effectiveIntelligence <= midMaxIntellect) {
    a = mid;
    b = mid;
    t = 0;
  } else if (effectiveIntelligence < highMinIntellect) {
    a = mid;
    b = high;
    t = (effectiveIntelligence - midMaxIntellect) / (highMinIntellect - midMaxIntellect);
  } else {
    a = high;
    b = high;
    t = 0;
  }

  return {
    lookaheadDepth: clamp(
      Math.round(lerp(a.lookaheadDepth, b.lookaheadDepth, t)),
      ADVISOR_BALANCE_BOUNDS.lookaheadDepth.min,
      ADVISOR_BALANCE_BOUNDS.lookaheadDepth.max,
    ),
    policyTemperature: clamp(
      lerp(a.policyTemperature, b.policyTemperature, t),
      ADVISOR_BALANCE_BOUNDS.policyTemperature.min,
      ADVISOR_BALANCE_BOUNDS.policyTemperature.max,
    ),
    tacticalSkill: clamp(
      lerp(a.tacticalSkill, b.tacticalSkill, t),
      ADVISOR_BALANCE_BOUNDS.tacticalSkill.min,
      ADVISOR_BALANCE_BOUNDS.tacticalSkill.max,
    ),
    attackMarginNoise: clamp(
      lerp(a.attackMarginNoise, b.attackMarginNoise, t),
      ADVISOR_BALANCE_BOUNDS.attackMarginNoise.min,
      ADVISOR_BALANCE_BOUNDS.attackMarginNoise.max,
    ),
  };
}

/**
 * Resolves a faction's decision profile cleanly separating player advisor intellect scaling
 * from difficulty-calibrated AI opponent competence without stat cheating.
 */
export function resolveDecisionProfile(
  input: DecisionProfileInput,
  config: AdvisorBalanceConfig = ADVISOR_BALANCE_CONFIG,
): DecisionProfile {
  const difficulty = input.difficulty ?? "normal";
  const rawIntelligence = clamp(Number.isFinite(input.intelligence) ? input.intelligence : 0, 0, 100);
  const effectiveIntelligence = input.role === "player_advisor"
    ? rawIntelligence
    : clamp(
      config.aiEffectiveInt[difficulty]
        + (rawIntelligence - config.aiNeutralIntellectAnchor) * config.aiAdvisorBlendWeight,
      0,
      100,
    );
  const levers = interpolateLevers(effectiveIntelligence, config);
  return {
    role: input.role,
    difficulty,
    rawIntelligence,
    effectiveIntelligence,
    ...levers,
    aiResourceScale: input.role === "ai_faction" ? config.aiResourceScale[difficulty] : 1,
  };
}

/**
 * Pure simulation-harness hook that clones a scenario with a virtual court advisor of fixed
 * intellect stationed at the target faction's capital without mutating source scenario data.
 */
export function withAuditAdvisor(
  scenario: ScenarioData,
  factionId: FactionId,
  intellect: number,
): { readonly scenario: ScenarioData; readonly advisorId: GeneralId } {
  const faction = scenario.factions.find((candidate) => candidate.id === factionId);
  if (faction === undefined) {
    throw new RangeError(`Faction '${factionId}' does not exist in scenario '${scenario.id}'.`);
  }
  const cityId = faction.capitalCityId
    ?? scenario.cities.find((candidate) => candidate.factionId === factionId)?.id;
  if (cityId === undefined) {
    throw new RangeError(`Faction '${factionId}' has no city for audit advisor placement.`);
  }
  const clampedInt = Math.round(clamp(intellect, 0, 100));
  const advisorId = `gen_audit_advisor_${factionId}` as GeneralId;
  const virtualAdvisor = {
    id: advisorId,
    name: `가상 책사(${clampedInt})`,
    cityId,
    factionId,
    isKnownAtStart: true,
    loyalty: 100,
    birthYear: Math.max(1, scenario.startYear - 30),
    traitId: null,
    advisorStyle: "balanced" as const,
    stats: {
      // Keep might low so march/wing selectors prefer combat generals over the virtual strategist.
      might: 10,
      intellect: clampedInt,
      charisma: 60,
    },
  };
  const generals = [
    ...scenario.generals.filter((general) => general.id !== advisorId),
    virtualAdvisor,
  ];
  return {
    advisorId,
    scenario: {
      ...scenario,
      generals,
    },
  };
}
