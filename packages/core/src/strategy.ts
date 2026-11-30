import { cityFrontPressure, planStrategyPolicy, projectStrategyMonth, strategyAdvisor } from "./game.js";
import { strategyPolicies, type CityId, type FactionId, type GameState, type StrategyPolicy } from "./model.js";

export function strategySearchDepth(state: GameState, factionId: FactionId): number {
  const intellect = strategyAdvisor(state, factionId)?.stats.intellect ?? 0;
  const depth = intellect >= 90 ? 3 : intellect >= 70 ? 2 : 1;
  if (factionId === state.playerFactionId) return depth;
  if (state.difficulty === "easy") return 1;
  return state.difficulty === "hard" ? depth + 1 : depth;
}

interface StrategyForecast {
  readonly depth: number;
  readonly cityId: CityId | null;
  readonly troopShortage: number;
  readonly gold: number;
  readonly opponent: FactionId | null;
}

export interface StrategyAssessment {
  readonly policy: StrategyPolicy;
  readonly forecast: StrategyForecast;
  readonly score: number;
}

type Projection = ReturnType<typeof planStrategyPolicy>["nextState"];

function mostThreateningRival(state: GameState, factionId: FactionId): FactionId | null {
  const hostile = new Set(state.diplomacy.flatMap(({ factionA, factionB, status }) =>
    status !== "hostile" ? [] : factionA === factionId ? [factionB] : factionB === factionId ? [factionA] : []));
  const borderForces = new Map<FactionId, number>();
  const counted = new Set<CityId>();
  for (const city of Object.values(state.cities)) {
    if (city.factionId !== factionId) continue;
    for (const id of city.adjacentCityIds) {
      const rival = state.cities[id];
      if (rival === undefined || counted.has(id) || !hostile.has(rival.factionId)) continue;
      counted.add(id);
      borderForces.set(rival.factionId, (borderForces.get(rival.factionId) ?? 0) + rival.troops);
    }
  }
  return [...borderForces].sort(([aId, a], [bId, b]) => b - a || aId.localeCompare(bId))[0]?.[0] ?? null;
}

function assess(state: GameState, factionId: FactionId): { score: number; cityId: CityId | null; troopShortage: number } {
  const faction = state.factions[factionId]!;
  let score = 12 * Math.sqrt(faction.gold) + 4 * Math.sqrt(faction.food);
  let cityId: CityId | null = null;
  let troopShortage = 0;
  for (const city of Object.values(state.cities)) {
    if (city.factionId !== factionId) continue;
    const enemy = cityFrontPressure(state, city);
    const effectiveTroops = city.troops * (0.5 + city.morale / 200);
    const shortage = Math.max(0, Math.ceil(enemy - effectiveTroops));
    score += (city.development + city.commerce + city.irrigation) * (city.isSupplied ? 4 : 2)
      + effectiveTroops * 0.035 + Math.min(enemy, effectiveTroops) * 0.23 - shortage * 0.28;
    if (shortage > troopShortage || (shortage > 0 && shortage === troopShortage && cityId !== null && city.id < cityId)) {
      cityId = city.id;
      troopShortage = shortage;
    }
  }
  return { score, cityId, troopShortage };
}

function reply(state: Projection, factionId: FactionId, opponent: FactionId | null): Projection {
  if (opponent === null) return projectStrategyMonth(state, [factionId]);
  let worstState = state;
  let worstScore = Number.POSITIVE_INFINITY;
  for (const policy of strategyPolicies) {
    const next = planStrategyPolicy(state, opponent, policy).nextState;
    const score = assess(next, factionId).score - assess(next, opponent).score * 0.2;
    if (score < worstScore) {
      worstState = next;
      worstScore = score;
    }
  }
  return projectStrategyMonth(worstState, [factionId, opponent]);
}

function advanceBeam(state: Projection, factionId: FactionId, opponent: FactionId | null): Projection {
  let bestState = state;
  let bestScore = Number.NEGATIVE_INFINITY;
  for (const policy of strategyPolicies) {
    const next = reply(planStrategyPolicy(state, factionId, policy).nextState, factionId, opponent);
    const score = assess(next, factionId).score;
    if (score > bestScore) {
      bestState = next;
      bestScore = score;
    }
  }
  return bestState;
}

/** Evaluates three root orders with a worst-response opponent and a width-one continuation at each month. */
export function assessStrategyPolicies(state: GameState, factionId: FactionId): StrategyAssessment[] {
  if (state.phase !== "strategy" || state.campaignRules.strategyBriefing !== "lookahead" || state.factions[factionId] === undefined) return [];
  const depth = strategySearchDepth(state, factionId);
  const opponent = mostThreateningRival(state, factionId);
  return strategyPolicies.flatMap((policy) => {
    const plan = planStrategyPolicy(state, factionId, policy);
    if (plan.commands.length === 0) return [];
    let projected = reply(plan.nextState, factionId, opponent);
    const immediate = assess(projected, factionId).score;
    for (let month = 1; month < depth; month += 1) {
      projected = advanceBeam(projected, factionId, opponent);
    }
    const { score, cityId, troopShortage } = assess(projected, factionId);
    return [{
      policy, score: (immediate + score * 2) / 3,
      forecast: { depth, cityId, troopShortage, gold: projected.factions[factionId]!.gold, opponent },
    }];
  }).sort((a, b) => b.score - a.score);
}
