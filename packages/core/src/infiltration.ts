import { absoluteMonth } from "./calendar.js";
import { cityActionError } from "./city-actions.js";
import { reject } from "./command-context.js";
import { adjustFactionReputation } from "./diplomacy.js";
import { INFILTRATION_CONFIG } from "./infiltration-config.js";
import { clamp } from "./numbers.js";
import { relationBetween } from "./relations.js";
import { nextInt } from "./rng.js";
import type { CityId, DomainError, FactionId, GameState, GeneralId, InfiltrationOperation, RngState, StepGameResult } from "./model.js";

function activeFaction(state: GameState, factionId: FactionId): boolean {
  return state.factions[factionId]?.capitalCityId != null
    && Object.values(state.cities).some((city) => city.factionId === factionId);
}

function generalIsActive(status: "active" | "captured" | "dead" | undefined): boolean {
  return status !== "captured" && status !== "dead";
}

function vulnerableGeneral(state: GameState, targetCityId: CityId, targetFactionId: FactionId) {
  return Object.values(state.generals)
    .filter((general) => general.cityId === targetCityId && general.factionId === targetFactionId
      && generalIsActive(general.status) && general.isKnown
      && general.loyalty <= INFILTRATION_CONFIG.target.maximumGeneralLoyalty)
    .sort((left, right) => left.loyalty - right.loyalty || left.id.localeCompare(right.id))[0];
}

function operationForTarget(state: GameState, actorId: FactionId, targetCityId: CityId) {
  const month = absoluteMonth(state.year, state.month);
  return (state.infiltrationOperations ?? []).find((operation) =>
    operation.infiltratorFactionId === actorId && operation.targetCityId === targetCityId
    && month < operation.expiresAtMonth);
}

function cooldownForTarget(state: GameState, actorId: FactionId, targetCityId: CityId) {
  const month = absoluteMonth(state.year, state.month);
  return (state.infiltrationCooldowns ?? []).find((cooldown) =>
    cooldown.infiltratorFactionId === actorId && cooldown.targetCityId === targetCityId
    && month < cooldown.retryAfterMonth);
}

function successAndExposureChances(state: GameState, actorId: FactionId, targetFactionId: FactionId,
  targetCityMorale: number, generalLoyalty: number) {
  const { attempt, target } = INFILTRATION_CONFIG;
  const intellect = Math.max(0, ...Object.values(state.generals)
    .filter((general) => general.factionId === actorId && general.isKnown && generalIsActive(general.status))
    .map((general) => general.stats.intellect));
  const intellectBonus = clamp(Math.floor((intellect - attempt.intellectBaseline) / attempt.intellectSuccessDivisor),
    -8, attempt.maximumIntellectBonus);
  const moraleBonus = Math.floor((target.maximumCityMorale - targetCityMorale) / attempt.moraleSuccessDivisor);
  const loyaltyBonus = Math.floor((target.maximumGeneralLoyalty - generalLoyalty) / attempt.loyaltySuccessDivisor);
  const successChance = clamp(attempt.baseSuccessChance + intellectBonus + moraleBonus + loyaltyBonus,
    attempt.minimumSuccessChance, attempt.maximumSuccessChance);
  const rulerId = state.factions[targetFactionId]?.rulerGeneralId;
  const rulerIntellect = rulerId === undefined ? 0 : state.generals[rulerId]?.stats.intellect ?? 0;
  const exposureChance = clamp(attempt.baseExposureChance + Math.floor(rulerIntellect / attempt.rulerIntellectExposureDivisor),
    attempt.baseExposureChance, attempt.maximumExposureChance);
  return { successChance, exposureChance };
}

export interface InfiltrationPreview {
  readonly available: boolean;
  readonly error?: DomainError;
  readonly vulnerableGeneralId?: GeneralId;
  readonly vulnerableGeneralLoyalty?: number;
  readonly successChance?: number;
  readonly exposureChance?: number;
  readonly goldCost?: number;
  readonly durationMonths?: number;
  readonly expiresAtMonth?: number;
  readonly defenderMoralePenalty?: number;
  readonly retryAfterMonth?: number;
}

function infiltrationError(state: GameState, targetCityId: CityId): DomainError | null {
  const actorId = state.activeFactionId;
  if (state.infiltrationRulesVersion !== 1) return { code: "infiltration-unavailable", reason: "rules" };
  if (state.phase !== "strategy" || state.pendingDecision != null || state.campaignOutcome !== null) {
    return { code: "infiltration-unavailable", reason: "phase" };
  }
  if (!activeFaction(state, actorId)) return { code: "infiltration-unavailable", reason: "faction" };
  const city = state.cities[targetCityId];
  if (city === undefined || city.factionId === actorId || city.troops <= 0
    || !activeFaction(state, city.factionId)) return { code: "infiltration-unavailable", reason: "target" };
  if (relationBetween(state.diplomacy, actorId, city.factionId) !== "hostile") {
    return { code: "infiltration-unavailable", reason: "relationship" };
  }
  if (!city.adjacentCityIds.some((cityId) => state.cities[cityId]?.factionId === actorId)) {
    return { code: "infiltration-unavailable", reason: "target" };
  }
  const { target } = INFILTRATION_CONFIG;
  if (city.morale < target.minimumCityMorale || city.morale > target.maximumCityMorale
    || vulnerableGeneral(state, city.id, city.factionId) === undefined) {
    return { code: "infiltration-unavailable", reason: "vulnerability" };
  }
  if (operationForTarget(state, actorId, city.id) !== undefined) {
    return { code: "infiltration-unavailable", reason: "active-operation" };
  }
  if (cooldownForTarget(state, actorId, city.id) !== undefined) {
    return { code: "infiltration-unavailable", reason: "cooldown" };
  }
  const actor = state.factions[actorId]!;
  const capital = actor.capitalCityId == null ? undefined : state.cities[actor.capitalCityId];
  if (actor.diplomacyUsedThisTurn || (capital?.actionPoints !== undefined && cityActionError(capital, "negotiate") !== null)) {
    return { code: "infiltration-unavailable", reason: "diplomacy-action" };
  }
  if (actor.gold < INFILTRATION_CONFIG.attempt.goldCost) return { code: "infiltration-unavailable", reason: "gold" };
  return null;
}

export function previewPlantInfiltration(state: GameState, targetCityId: CityId): InfiltrationPreview {
  const error = infiltrationError(state, targetCityId);
  if (error !== null) return { available: false, error };
  const city = state.cities[targetCityId]!;
  const general = vulnerableGeneral(state, city.id, city.factionId)!;
  const month = absoluteMonth(state.year, state.month);
  const expiresAtMonth = month + INFILTRATION_CONFIG.attempt.durationMonths;
  return {
    available: true,
    vulnerableGeneralId: general.id,
    vulnerableGeneralLoyalty: general.loyalty,
    ...successAndExposureChances(state, state.activeFactionId, city.factionId, city.morale, general.loyalty),
    goldCost: INFILTRATION_CONFIG.attempt.goldCost,
    durationMonths: INFILTRATION_CONFIG.attempt.durationMonths,
    expiresAtMonth,
    defenderMoralePenalty: INFILTRATION_CONFIG.battle.defenderMoralePenalty,
    retryAfterMonth: month + INFILTRATION_CONFIG.attempt.cooldownMonths,
  };
}

export function infiltrationForBattle(state: GameState, infiltratorFactionId: FactionId, targetCityId: CityId): InfiltrationOperation | undefined {
  if (state.infiltrationRulesVersion !== 1) return undefined;
  const operation = operationForTarget(state, infiltratorFactionId, targetCityId);
  if (operation === undefined) return undefined;
  const city = state.cities[targetCityId];
  const general = state.generals[operation.vulnerableGeneralId];
  if (city === undefined || city.factionId !== operation.targetFactionId || city.troops <= 0
    || relationBetween(state.diplomacy, infiltratorFactionId, city.factionId) !== "hostile"
    || !city.adjacentCityIds.some((cityId) => state.cities[cityId]?.factionId === infiltratorFactionId)
    || city.morale < INFILTRATION_CONFIG.target.minimumCityMorale
    || city.morale > INFILTRATION_CONFIG.target.maximumCityMorale
    || general === undefined || !generalIsActive(general.status) || !general.isKnown
    || general.factionId !== operation.targetFactionId || general.cityId !== city.id
    || general.loyalty > INFILTRATION_CONFIG.target.maximumGeneralLoyalty) return undefined;
  return operation;
}

export function reconcileInfiltrationState(state: GameState): GameState {
  if (state.infiltrationRulesVersion !== 1) return state;
  const month = absoluteMonth(state.year, state.month);
  const operations = (state.infiltrationOperations ?? []).filter((operation) =>
    month < operation.expiresAtMonth
    && state.cities[operation.targetCityId]?.factionId === operation.targetFactionId
    && state.factions[operation.infiltratorFactionId]?.capitalCityId != null
    && relationBetween(state.diplomacy, operation.infiltratorFactionId, operation.targetFactionId) === "hostile"
    && infiltrationForBattle(state, operation.infiltratorFactionId, operation.targetCityId) !== undefined);
  const cooldowns = (state.infiltrationCooldowns ?? []).filter((cooldown) =>
    month < cooldown.retryAfterMonth && state.factions[cooldown.infiltratorFactionId]?.capitalCityId != null);
  if (operations.length === (state.infiltrationOperations ?? []).length
    && cooldowns.length === (state.infiltrationCooldowns ?? []).length) return state;
  return { ...state, infiltrationOperations: operations, infiltrationCooldowns: cooldowns };
}

export function plantInfiltration(state: GameState, targetCityId: CityId, rng: RngState): StepGameResult {
  const preview = previewPlantInfiltration(state, targetCityId);
  if (!preview.available) return reject(preview.error!);
  const actorId = state.activeFactionId;
  const city = state.cities[targetCityId]!;
  const random = nextInt(rng, 1, 100);
  const outcome: "planted" | "failed" | "exposed" = random.value <= preview.successChance! ? "planted"
    : random.value <= preview.successChance! + preview.exposureChance! ? "exposed" : "failed";
  const month = absoluteMonth(state.year, state.month);
  const operation: InfiltrationOperation = {
    operationId: `infiltration-${actorId}-${city.id}-${month}`,
    infiltratorFactionId: actorId,
    targetCityId: city.id,
    targetFactionId: city.factionId,
    vulnerableGeneralId: preview.vulnerableGeneralId!,
    expiresAtMonth: preview.expiresAtMonth!,
    defenderMoralePenalty: preview.defenderMoralePenalty!,
  };
  const cooldowns = (state.infiltrationCooldowns ?? []).filter((item) =>
    item.infiltratorFactionId !== actorId || item.targetCityId !== city.id);
  const actor = state.factions[actorId]!;
  const reputationCost = outcome === "exposed" ? INFILTRATION_CONFIG.attempt.exposedReputationCost : 0;
  const chargedActor = { ...actor, gold: actor.gold - preview.goldCost!, diplomacyUsedThisTurn: true };
  const nextActor = reputationCost > 0 ? adjustFactionReputation(chargedActor, -reputationCost) : chargedActor;
  const nextState: GameState = {
    ...state,
    factions: { ...state.factions, [actorId]: nextActor },
    infiltrationOperations: outcome === "planted"
      ? [...(state.infiltrationOperations ?? []), operation]
      : state.infiltrationOperations ?? [],
    infiltrationCooldowns: [...cooldowns, {
      infiltratorFactionId: actorId, targetCityId: city.id, retryAfterMonth: preview.retryAfterMonth!,
    }],
  };
  const actorCanObserve = actorId === state.playerFactionId || outcome === "exposed";
  const events = actorCanObserve ? [{
    type: "infiltrationResolved" as const,
    targetCityId: city.id,
    ...(actorId === state.playerFactionId || outcome === "exposed" ? { initiatorFactionId: actorId } : {}),
    outcome,
    roll: random.value,
    successChance: preview.successChance!,
    exposureChance: preview.exposureChance!,
    goldSpent: preview.goldCost!,
    reputationCost,
    ...(outcome === "planted" ? { expiresAtMonth: preview.expiresAtMonth! } : {}),
  }] : [];
  return { ok: true, nextState, nextRng: random.nextState, events };
}
