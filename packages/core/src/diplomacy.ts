import { relationBetween } from "./relations.js";
import { clamp } from "./numbers.js";
import type { City, Faction, FactionId, GameState } from "./model.js";
import { MODELING_CONFIG } from "./modeling-config.js";

export interface ThreatAssessment {
  readonly targetFactionId: FactionId;
  readonly score: number;
  readonly power: number;
  readonly proximity: number;
  readonly offense: number;
  readonly intent: number;
  readonly isHegemon: boolean;
}

/** Returns a faction's reputation score (0..100), defaulting to the neutral baseline (60). */
export function factionReputation(faction: Faction | undefined): number {
  return faction?.reputation ?? MODELING_CONFIG.diplomacy.reputation.neutral;
}

/** Applies a clamped delta to faction reputation and optionally increments recent aggression. */
export function adjustFactionReputation(
  faction: Faction,
  reputationDelta: number,
  aggressionDelta = 0,
): Faction {
  const { min, max } = MODELING_CONFIG.diplomacy.reputation;
  const nextReputation = clamp(factionReputation(faction) + reputationDelta, min, max);
  const nextAggression = clamp((faction.recentAggression ?? 0) + aggressionDelta, 0, 6);
  return {
    ...faction,
    reputation: nextReputation,
    ...(nextAggression > 0 ? { recentAggression: nextAggression } : faction.recentAggression !== undefined ? { recentAggression: 0 } : {}),
  };
}

/**
 * Applies quarterly reputation maintenance (+2 when upholding at least one alliance),
 * gentle regression toward neutral (60) by 1 point, and aggression decay.
 */
export function applyQuarterlyReputationUpdates(state: GameState): GameState {
  const { neutral, quarterlyRegressionStep, deltas } = MODELING_CONFIG.diplomacy.reputation;
  const factions = { ...state.factions };
  for (const [factionId, faction] of Object.entries(factions)) {
    if (faction.capitalCityId === null) continue;
    const hasAlliance = state.diplomacy.some((relation) =>
      relation.status === "allied" && (relation.factionA === factionId || relation.factionB === factionId));
    let rep = factionReputation(faction);
    if (hasAlliance) {
      rep = clamp(rep + deltas.allianceMaintainedQuarterly, 0, 100);
    }
    if (rep > neutral) {
      rep = Math.max(neutral, rep - quarterlyRegressionStep);
    } else if (rep < neutral) {
      rep = Math.min(neutral, rep + quarterlyRegressionStep);
    }
    const nextAggression = Math.max(0, (faction.recentAggression ?? 0) - 1);
    const shouldPersistRep = faction.reputation !== undefined || rep !== neutral;
    const shouldPersistAgg = faction.recentAggression !== undefined || nextAggression > 0;
    if (shouldPersistRep || shouldPersistAgg) {
      factions[factionId] = {
        ...faction,
        ...(shouldPersistRep ? { reputation: rep } : {}),
        ...(shouldPersistAgg ? { recentAggression: nextAggression } : {}),
      };
    }
  }
  return { ...state, factions };
}

/** Computes shortest hop distance between two factions' territories on the strategic map. */
export function factionBorderDistance(
  state: GameState,
  observerFactionId: FactionId,
  targetFactionId: FactionId,
): number {
  const observerCities = Object.values(state.cities).filter((city) => city.factionId === observerFactionId);
  const targetIds = new Set(
    Object.values(state.cities)
      .filter((city) => city.factionId === targetFactionId)
      .map((city) => city.id),
  );
  if (observerCities.length === 0 || targetIds.size === 0) return Number.POSITIVE_INFINITY;

  const distances = new Map<string, number>();
  const queue: City[] = [];
  for (const city of observerCities) {
    distances.set(city.id, 0);
    queue.push(city);
  }
  while (queue.length > 0) {
    const current = queue.shift()!;
    const currentDistance = distances.get(current.id)!;
    for (const neighborId of current.adjacentCityIds) {
      const nextDistance = currentDistance + 1;
      if (targetIds.has(neighborId)) return nextDistance;
      if (distances.has(neighborId)) continue;
      const neighbor = state.cities[neighborId];
      if (neighbor === undefined) continue;
      distances.set(neighborId, nextDistance);
      queue.push(neighbor);
    }
  }
  return Number.POSITIVE_INFINITY;
}

/**
 * Evaluates Walt's 4-factor Balance of Threat score (0..100):
 * Power (0.30) + Proximity (0.25) + Frontline Offense (0.20) + Aggressive Intent (0.25).
 */
export function evaluateFactionThreat(
  state: GameState,
  observerFactionId: FactionId,
  targetFactionId: FactionId,
): ThreatAssessment {
  const { weights, proximityScores, hegemonThreshold } = MODELING_CONFIG.diplomacy.balanceOfThreat;
  const { lowReputationIntentThreshold } = MODELING_CONFIG.diplomacy.reputation;

  const activeFactions = Object.values(state.factions).filter((faction) => faction.capitalCityId !== null);
  const activeFactionCount = Math.max(2, activeFactions.length);
  const activeCities = Object.values(state.cities).filter(
    (city) => state.factions[city.factionId]?.capitalCityId !== null,
  );
  const totalCities = activeCities.length;

  const observerCities = activeCities.filter((city) => city.factionId === observerFactionId);
  const targetCities = activeCities.filter((city) => city.factionId === targetFactionId);
  const observerTroops = observerCities.reduce((sum, city) => sum + city.troops, 0);
  const targetTroops = targetCities.reduce((sum, city) => sum + city.troops, 0);

  if (observerCities.length === 0 || targetCities.length === 0) {
    return { targetFactionId, score: 0, power: 0, proximity: 0, offense: 0, intent: 0, isHegemon: false };
  }

  const parityShare = 1 / activeFactionCount;
  const targetCityShare = targetCities.length / Math.max(1, totalCities);
  const realmDominance = clamp((targetCityShare - parityShare) / 0.35, 0, 1);
  const bilateralRatio = clamp(targetTroops / Math.max(1, observerTroops * 2.5), 0, 1);
  const power = clamp(0.45 * bilateralRatio + 0.55 * realmDominance, 0, 1);

  const hops = factionBorderDistance(state, observerFactionId, targetFactionId);
  const proximity = hops <= 1
    ? proximityScores.adjacent
    : hops === 2
      ? proximityScores.twoHops
      : proximityScores.distant;

  const observerNeighborSet = new Set(observerCities.flatMap((city) => [city.id, ...city.adjacentCityIds]));
  const frontlineTargetTroops = targetCities
    .filter((city) => observerNeighborSet.has(city.id)
      || city.adjacentCityIds.some((neighborId) => observerNeighborSet.has(neighborId)))
    .reduce((sum, city) => sum + city.troops, 0);
  const offense = frontlineTargetTroops > 0
    ? clamp(frontlineTargetTroops / Math.max(1, (observerTroops + frontlineTargetTroops) * 0.65), 0, 1)
    : clamp(0.35 * power, 0, 1);

  const status = relationBetween(state.diplomacy, observerFactionId, targetFactionId);
  const baseIntent = status === "hostile" ? 0.35 : status === "neutral" ? 0.15 : 0;
  const targetFaction = state.factions[targetFactionId];
  const aggressionBoost = Math.min(0.40, (targetFaction?.recentAggression ?? 0) * 0.12);
  const targetRep = factionReputation(targetFaction);
  const lowRepBoost = targetRep < lowReputationIntentThreshold
    ? Math.min(0.35, ((lowReputationIntentThreshold - targetRep) / lowReputationIntentThreshold) * 0.35)
    : 0;
  const intent = clamp(baseIntent + aggressionBoost + lowRepBoost, 0, 1);

  const rawScore = 100 * (
    weights.power * power
    + weights.proximity * proximity
    + weights.offense * offense
    + weights.intent * intent
  );
  const score = Math.round(clamp(rawScore, 0, 100));
  return {
    targetFactionId,
    score,
    power,
    proximity,
    offense,
    intent,
    isHegemon: score >= hegemonThreshold,
  };
}

/** Returns the highest-threat rival faction meeting the hegemon threshold (>= 65), or null. */
export function identifyHegemon(
  state: GameState,
  observerFactionId: FactionId,
): ThreatAssessment | null {
  const candidates = Object.values(state.factions)
    .filter((faction) => faction.id !== observerFactionId && faction.capitalCityId !== null)
    .map((faction) => evaluateFactionThreat(state, observerFactionId, faction.id))
    .filter((assessment) => assessment.isHegemon)
    .sort((left, right) => right.score - left.score || left.targetFactionId.localeCompare(right.targetFactionId));
  return candidates[0] ?? null;
}

/**
 * Computes diplomatic acceptance adjustments (%p) and contextual flags from
 * proposer reputation and anti-hegemon balance-of-threat dynamics.
 */
export function diplomacyModelingAdjustment(
  state: GameState,
  proposerFactionId: FactionId,
  targetFactionId: FactionId,
  objective: "alliance" | "truce",
  simulationModelingRules = true,
): {
  readonly adjustment: number;
  readonly isHegemonPair: boolean;
  readonly antiHegemonCoalition: boolean;
  readonly lowReputation: boolean;
} {
  if (!simulationModelingRules) {
    return { adjustment: 0, isHegemonPair: false, antiHegemonCoalition: false, lowReputation: false };
  }
  const { neutral, diplomacySuccessPerPoint, lowReputationIntentThreshold } = MODELING_CONFIG.diplomacy.reputation;
  const { antiHegemonAllianceBonus, hegemonAlliancePenalty } = MODELING_CONFIG.diplomacy.balanceOfThreat;
  const proposerRep = factionReputation(state.factions[proposerFactionId]);
  const targetRep = factionReputation(state.factions[targetFactionId]);
  const repBonus = Math.round((proposerRep - neutral) * diplomacySuccessPerPoint);

  const proposerToTarget = evaluateFactionThreat(state, proposerFactionId, targetFactionId);
  const targetToProposer = evaluateFactionThreat(state, targetFactionId, proposerFactionId);
  const isHegemonPair = proposerToTarget.isHegemon || targetToProposer.isHegemon;

  let coalitionModifier = 0;
  let antiHegemonCoalition = false;
  if (objective === "truce") {
    const proposerTroops = Object.values(state.cities)
      .filter((city) => city.factionId === proposerFactionId)
      .reduce((sum, city) => sum + city.troops, 0);
    const targetTroops = Object.values(state.cities)
      .filter((city) => city.factionId === targetFactionId)
      .reduce((sum, city) => sum + city.troops, 0);
    if (targetTroops >= proposerTroops * 2.2 && identifyHegemon(state, targetFactionId) === null) {
      coalitionModifier = -25;
    }
  } else if (objective === "alliance") {
    if (isHegemonPair) {
      coalitionModifier = hegemonAlliancePenalty;
    } else {
      const proposerHegemon = identifyHegemon(state, proposerFactionId);
      const targetHegemon = identifyHegemon(state, targetFactionId);
      const sharedThreatId = proposerHegemon?.targetFactionId ?? targetHegemon?.targetFactionId;
      if (sharedThreatId !== undefined && sharedThreatId !== proposerFactionId && sharedThreatId !== targetFactionId) {
        const proposerThreatened = evaluateFactionThreat(state, proposerFactionId, sharedThreatId).isHegemon;
        const targetThreatened = evaluateFactionThreat(state, targetFactionId, sharedThreatId).isHegemon;
        if (proposerThreatened || targetThreatened) {
          coalitionModifier = antiHegemonAllianceBonus;
          antiHegemonCoalition = true;
        }
      }
    }
  }

  return {
    adjustment: repBonus + coalitionModifier,
    isHegemonPair,
    antiHegemonCoalition,
    lowReputation: proposerRep < lowReputationIntentThreshold || targetRep < lowReputationIntentThreshold,
  };
}

/** Returns top 1-2 concise diplomacy reason tags for the diplomacy inspector. */
export function diplomacyReasonTags(
  state: GameState,
  observerFactionId: FactionId,
  targetFactionId: FactionId,
): readonly string[] {
  const details = diplomacyModelingAdjustment(state, observerFactionId, targetFactionId, "alliance", true);
  const tags: string[] = [];
  if (details.antiHegemonCoalition) {
    tags.push("패권 경계(동맹 성향 ↑)");
  } else if (details.isHegemonPair) {
    tags.push("패권 경계");
  }
  if (details.lowReputation) {
    tags.push("신뢰도 저하");
  }
  const cooperation = (state.cooperationOperations ?? []).find((operation) =>
    (operation.requesterFactionId === observerFactionId && operation.providerFactionId === targetFactionId)
    || (operation.requesterFactionId === targetFactionId && operation.providerFactionId === observerFactionId));
  if (cooperation?.status === "accepted") tags.push(`합공 약속 · ${cooperation.expiresAtMonth}월까지`);
  else if (cooperation?.status === "pending") tags.push("합공 응답 대기");
  return tags.slice(0, 2);
}
