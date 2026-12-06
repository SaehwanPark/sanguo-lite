import { absoluteMonth } from "./calendar.js";
import { cityActionError, spendCityAction } from "./city-actions.js";
import { reject } from "./command-context.js";
import { adjustFactionReputation, diplomacyModelingAdjustment, diplomacyReasonTags } from "./diplomacy.js";
import { MODELING_CONFIG } from "./modeling-config.js";
import type { DiplomacyObjective, DomainError, DomainEvent, Faction, FactionId, GameState, RelationStatus, RngState, StepGameResult } from "./model.js";
import { clamp } from "./numbers.js";
import { pairKey, relationBetween } from "./relations.js";
import { nextInt } from "./rng.js";
import { isCoercionNonAggressionActive } from "./coercion-contracts.js";
import { isAntiHegemonyNonAggressionActive } from "./anti-hegemony-contracts.js";

export const DIPLOMACY_COST = 200;
const TRUCE_DURATION_MONTHS = 6;
const DIPLOMACY_RETRY_COOLDOWN_MONTHS = 3;

export function estimateDiplomacySuccessChance(
  state: GameState,
  targetFactionId: FactionId,
  objective: "alliance" | "truce",
  simulationModelingRules = true,
): number | null {
  const faction = state.factions[state.activeFactionId];
  const targetFaction = state.factions[targetFactionId];
  if (faction === undefined || targetFaction === undefined || targetFactionId === faction.id) return null;
  const speaker = bestGeneralInFaction(state, faction.id, "charisma");
  const targetRuler = state.generals[targetFaction.rulerGeneralId];
  if (speaker === undefined || targetRuler === undefined) return null;
  const relation = relationBetween(state.diplomacy, faction.id, targetFactionId);
  const diplomaticModifier = objective === "truce" ? 15 : relation === "hostile" ? -15 : 0;
  const modeling = diplomacyModelingAdjustment(state, faction.id, targetFactionId, objective, simulationModelingRules);
  return clamp(50 + Math.floor((speaker.stats.charisma - targetRuler.stats.charisma) / 2) + diplomaticModifier + modeling.adjustment, 10, 90);
}

function negotiationError(
  state: GameState,
  targetFactionId: FactionId,
  objective: "alliance" | "truce",
): DomainError | null {
  if (state.phase !== "strategy") {
    return { code: "invalid-phase", phase: state.phase };
  }
  const faction = state.factions[state.activeFactionId];
  if (faction === undefined || faction.capitalCityId === null) {
    return { code: "faction-not-found", factionId: state.activeFactionId };
  }
  const targetFaction = state.factions[targetFactionId];
  if (targetFaction === undefined || targetFaction.capitalCityId === null) {
    return { code: "faction-not-found", factionId: targetFactionId };
  }
  if (targetFactionId === faction.id) {
    return { code: "diplomacy-objective-unavailable", factionId: faction.id, targetFactionId, objective };
  }
  if (faction.diplomacyUsedThisTurn) {
    return { code: "diplomacy-already-used", factionId: faction.id };
  }
  const relation = relationBetween(state.diplomacy, faction.id, targetFactionId);
  if (objective === "alliance" && relation === "allied" || objective === "truce" && relation !== "hostile") {
    return { code: "diplomacy-objective-unavailable", factionId: faction.id, targetFactionId, objective };
  }
  if (faction.gold < DIPLOMACY_COST) {
    return { code: "insufficient-gold", required: DIPLOMACY_COST, available: faction.gold };
  }

  const capital = faction.capitalCityId === undefined ? undefined : state.cities[faction.capitalCityId];
  const actionError = capital?.actionPoints === undefined ? null : cityActionError(capital, "negotiate");
  if (actionError !== null) return actionError;

  const speaker = bestGeneralInFaction(state, faction.id, "charisma");
  const targetRuler = state.generals[targetFaction.rulerGeneralId];
  if (speaker === undefined || targetRuler === undefined) {
    return { code: "faction-not-found", factionId: targetFactionId };
  }
  return null;
}

export function previewNegotiation(
  state: GameState,
  targetFactionId: FactionId,
  objective: "alliance" | "truce",
  simulationModelingRules = true,
) {
  const error = negotiationError(state, targetFactionId, objective);
  if (error !== null) return { available: false as const, error };
  const reasonTags = diplomacyReasonTags(state, state.activeFactionId, targetFactionId);
  return {
    available: true as const,
    successChance: estimateDiplomacySuccessChance(state, targetFactionId, objective, simulationModelingRules)!,
    goldCost: DIPLOMACY_COST,
    durationMonths: objective === "truce" ? TRUCE_DURATION_MONTHS : null,
    ...(reasonTags.length > 0 ? { reasonTags } : {}),
  };
}

export function applyDiplomaticAction(
  state: GameState,
  action: "negotiate" | "declareHostility" | "breakAlliance" | "support",
  apply: () => StepGameResult,
): StepGameResult {
  const capitalId = state.factions[state.activeFactionId]?.capitalCityId;
  const city = capitalId == null ? undefined : state.cities[capitalId];
  if (city?.actionPoints === undefined || state.phase !== "strategy") return apply();
  const error = cityActionError(city, action === "support" ? "negotiate" : action);
  if (error !== null) return reject(error);
  const result = apply();
  if (!result.ok) return result;
  return { ...result, nextState: { ...result.nextState, cities: {
      ...result.nextState.cities, [city.id]: spendCityAction(city, action === "support" ? "negotiate" : action),
  } } };
}

export function negotiate(
  state: GameState,
  targetFactionId: FactionId,
  objective: DiplomacyObjective,
  rng: RngState,
  diplomacyRetryCooldown: boolean,
  simulationModelingRules = true,
): StepGameResult {
  const preview = previewNegotiation(state, targetFactionId, objective, simulationModelingRules);
  if (!preview.available) return reject(preview.error);
  const faction = state.factions[state.activeFactionId]!;
  const targetFaction = state.factions[targetFactionId]!;
  const { successChance } = preview;
  const random = nextInt(rng, 1, 100);
  const spentFaction = {
    ...faction,
    gold: faction.gold - DIPLOMACY_COST,
    diplomacyUsedThisTurn: true,
  };

  if (random.value > successChance) {
    const updatedFaction = diplomacyRetryCooldown
      ? setDiplomacyRetryAfter(
        spentFaction,
        targetFactionId,
        objective,
        absoluteMonth(state.year, state.month) + DIPLOMACY_RETRY_COOLDOWN_MONTHS + 1,
      )
      : spentFaction;
    return {
      ok: true,
      nextState: { ...state, factions: { ...state.factions, [faction.id]: updatedFaction } },
      nextRng: random.nextState,
      events: [{
        type: "diplomacyFailed", factionId: faction.id, targetFactionId, objective,
        roll: random.value, successChance, goldSpent: DIPLOMACY_COST,
      }],
    };
  }

  const updatedFaction = setDiplomacyRetryAfter(spentFaction, targetFactionId, objective, null);
  const relationStatus: RelationStatus = objective === "alliance" ? "allied" : "neutral";
  const expiresAtMonth = objective === "truce"
    ? absoluteMonth(state.year, state.month) + TRUCE_DURATION_MONTHS
    : null;
  const nextRelation = {
    factionA: faction.id,
    factionB: targetFaction.id,
    status: relationStatus,
    expiresAtMonth,
  } as const;
  const existingIndex = state.diplomacy.findIndex(
    (item) => pairKey(item.factionA, item.factionB) === pairKey(faction.id, targetFaction.id),
  );
  const diplomacy = existingIndex === -1
    ? [...state.diplomacy, nextRelation]
    : state.diplomacy.map((item, index) => index === existingIndex ? { ...item, ...nextRelation } : item);
  return {
    ok: true,
    nextState: {
      ...state,
      factions: { ...state.factions, [faction.id]: state.campaignRules.aiPressure && expiresAtMonth !== null
        ? { ...updatedFaction, truceReviewAfter: expiresAtMonth + 6 } : updatedFaction },
      diplomacy,
    },
    nextRng: random.nextState,
    events: [{
      type: "diplomacySucceeded", factionId: faction.id, targetFactionId, objective,
      relationStatus, expiresAtMonth, roll: random.value, successChance, goldSpent: DIPLOMACY_COST,
    }],
  };
}

function setDiplomacyRetryAfter(
  faction: Faction,
  targetFactionId: FactionId,
  objective: DiplomacyObjective,
  retryAfterMonth: number | null,
): Faction {
  const schedule = { ...(faction.diplomacyRetryAfter ?? {}) } as Partial<
    Record<FactionId, Partial<Record<DiplomacyObjective, number>>>>;
  const targetSchedule = { ...(schedule[targetFactionId] ?? {}) };
  if (retryAfterMonth === null) delete targetSchedule[objective];
  else targetSchedule[objective] = retryAfterMonth;

  if (Object.keys(targetSchedule).length === 0) delete schedule[targetFactionId];
  else schedule[targetFactionId] = targetSchedule;
  if (Object.keys(schedule).length > 0) return { ...faction, diplomacyRetryAfter: schedule };

  const { diplomacyRetryAfter: _retryAfter, ...updatedFaction } = faction;
  return updatedFaction;
}

export function canDeclareHostility(state: GameState, factionId: FactionId, targetFactionId: FactionId): boolean {
  const current = state.diplomacy.find((relation) =>
    pairKey(relation.factionA, relation.factionB) === pairKey(factionId, targetFactionId));
  return factionId !== targetFactionId && state.factions[factionId]?.capitalCityId != null
    && state.factions[targetFactionId]?.capitalCityId != null
    && !isCoercionNonAggressionActive(state, factionId, targetFactionId)
    && !isAntiHegemonyNonAggressionActive(state, factionId, targetFactionId)
    && (current === undefined || (current.status === "neutral" && current.expiresAtMonth === null));
}

export function declareHostility(
  state: GameState,
  targetFactionId: FactionId,
  rng: RngState,
  simulationModelingRules = true,
): StepGameResult {
  if (state.campaignRules.strategy !== "realm") return reject({ code: "realm-command-unavailable" });
  if (state.phase !== "strategy") return reject({ code: "invalid-phase", phase: state.phase });
  const faction = state.factions[state.activeFactionId];
  if (faction === undefined) return reject({ code: "faction-not-found", factionId: state.activeFactionId });
  if (faction.diplomacyUsedThisTurn) return reject({ code: "diplomacy-already-used", factionId: faction.id });
  if (!canDeclareHostility(state, faction.id, targetFactionId)) return reject({ code: "hostility-unavailable", targetFactionId });
  if (faction.gold < DIPLOMACY_COST) return reject({ code: "insufficient-gold", required: DIPLOMACY_COST, available: faction.gold });
  const pair = pairKey(faction.id, targetFactionId);
  const diplomacy = state.diplomacy.filter((relation) => pairKey(relation.factionA, relation.factionB) !== pair);
  const spentFaction = { ...faction, gold: faction.gold - DIPLOMACY_COST, diplomacyUsedThisTurn: true };
  const nextFaction = simulationModelingRules ? adjustFactionReputation(spentFaction, 0, 1) : spentFaction;
  return {
    ok: true, nextRng: rng,
    nextState: {
      ...state,
      factions: { ...state.factions, [faction.id]: nextFaction },
      diplomacy: [...diplomacy, { factionA: faction.id, factionB: targetFactionId, status: "hostile", expiresAtMonth: null }],
    },
    events: [{ type: "hostilityDeclared", factionId: faction.id, targetFactionId }],
  };
}

export function breakAlliance(
  state: GameState,
  targetFactionId: FactionId,
  rng: RngState,
  simulationModelingRules = true,
): StepGameResult {
  if (state.phase !== "strategy") {
    return reject({ code: "invalid-phase", phase: state.phase });
  }
  const faction = state.factions[state.activeFactionId];
  if (faction === undefined || faction.capitalCityId === null) {
    return reject({ code: "faction-not-found", factionId: state.activeFactionId });
  }
  const targetFaction = state.factions[targetFactionId];
  if (targetFaction === undefined || targetFaction.capitalCityId === null) {
    return reject({ code: "faction-not-found", factionId: targetFactionId });
  }
  if (targetFactionId === faction.id) {
    return reject({ code: "diplomacy-objective-unavailable", factionId: faction.id, targetFactionId, objective: "alliance" });
  }
  if (faction.diplomacyUsedThisTurn) {
    return reject({ code: "diplomacy-already-used", factionId: faction.id });
  }
  if (relationBetween(state.diplomacy, faction.id, targetFactionId) !== "allied") {
    return reject({ code: "diplomacy-objective-unavailable", factionId: faction.id, targetFactionId, objective: "alliance" });
  }
  if (isAntiHegemonyNonAggressionActive(state, faction.id, targetFactionId)) {
    return reject({ code: "anti-hegemony-contract-unavailable", reason: "relationship" });
  }
  if (faction.gold < DIPLOMACY_COST) {
    return reject({ code: "insufficient-gold", required: DIPLOMACY_COST, available: faction.gold });
  }

  const diplomacy = state.diplomacy.map((relation) =>
    pairKey(relation.factionA, relation.factionB) === pairKey(faction.id, targetFactionId)
      ? { ...relation, status: "hostile" as const, expiresAtMonth: null }
      : relation,
  );
  const spentFaction = { ...faction, gold: faction.gold - DIPLOMACY_COST, diplomacyUsedThisTurn: true };
  const nextFaction = simulationModelingRules
    ? adjustFactionReputation(spentFaction, MODELING_CONFIG.diplomacy.reputation.deltas.betrayal, 3)
    : spentFaction;
  return {
    ok: true,
    nextState: {
      ...state,
      factions: {
        ...state.factions,
        [faction.id]: nextFaction,
      },
      diplomacy,
    },
    nextRng: rng,
    events: [{ type: "allianceCancelled", factionId: faction.id, targetFactionId, goldSpent: DIPLOMACY_COST }],
  };
}

export function bestGeneralInFaction(state: GameState, factionId: FactionId, stat: "intellect" | "charisma") {
  return Object.values(state.generals)
    .filter((general) => general.factionId === factionId)
    .sort((left, right) => right.stats[stat] - left.stats[stat] || left.id.localeCompare(right.id))[0];
}



export function expireTruces(
  relations: GameState["diplomacy"],
  year: number,
  month: number,
): { readonly diplomacy: GameState["diplomacy"]; readonly events: readonly DomainEvent[] } {
  const currentMonth = absoluteMonth(year, month);
  const events: DomainEvent[] = [];
  const diplomacy = relations.map((relation) => {
    if (relation.status !== "neutral" || relation.expiresAtMonth === null || relation.expiresAtMonth > currentMonth) {
      return relation;
    }
    events.push({
      type: "truceExpired",
      factionA: relation.factionA,
      factionB: relation.factionB,
      month: currentMonth,
    });
    return { ...relation, status: "hostile" as const, expiresAtMonth: null };
  });
  return { diplomacy, events };
}
