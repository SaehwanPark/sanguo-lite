import {
  ADVISOR_BALANCE_CONFIG,
  resolveDecisionProfile,
  type AdvisorBalanceConfig,
  type DecisionProfile,
} from "./advisor-balance-config.js";
import { advisorProfile, cityFrontPressure, planStrategyPolicy, projectStrategyMonth, strategyAdvisor } from "./game.js";
import { trainingDamageMultiplier } from "./city-actions.js";
import { cityAdministrativeEfficiency, monthlyIncomeForCity } from "./economy.js";
import { courtDirectiveFor } from "./court-directive.js";
import { strategyPolicies, type CityId, type FactionId, type GameState, type StrategyPolicy } from "./model.js";

/** Resolves the role-separated decision profile for a faction from state and balance config. */
export function factionDecisionProfile(
  state: GameState,
  factionId: FactionId,
  balanceConfig: AdvisorBalanceConfig = ADVISOR_BALANCE_CONFIG,
): DecisionProfile {
  const role = factionId === state.playerFactionId ? "player_advisor" : "ai_faction";
  const intelligence = strategyAdvisor(state, factionId)?.stats.intellect ?? 0;
  return resolveDecisionProfile({
    role,
    intelligence,
    difficulty: state.difficulty ?? "normal",
  }, balanceConfig);
}

export function strategySearchDepth(
  state: GameState,
  factionId: FactionId,
  balanceConfig: AdvisorBalanceConfig = ADVISOR_BALANCE_CONFIG,
): number {
  return factionDecisionProfile(state, factionId, balanceConfig).lookaheadDepth;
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

function assess(
  state: GameState,
  factionId: FactionId,
  depth = 2,
): { score: number; cityId: CityId | null; troopShortage: number } {
  const faction = state.factions[factionId]!;
  const styled = state.campaignRules.advisorStyles !== undefined;
  const realm = state.campaignRules.strategy === "realm";
  const profile = advisorProfile(state, factionId);
  const objective = faction.activeAdvisorId == null ? undefined : courtDirectiveFor(state, factionId)?.objective;
  const economyWeight = objective === "build" ? 1.8 : objective === "isolate" ? 1.25 : 1;
  const trainingWeight = objective === "expand" ? 1.45 : 1;
  const reservesWeight = objective === "preserve" ? 1.55 : objective === "build" ? 0.7 : 1;
  let score = (12 * Math.sqrt(faction.gold) + 4 * Math.sqrt(faction.food)) * profile.economy * economyWeight;
  let cityId: CityId | null = null;
  let troopShortage = 0;
  let netFoodFlow = 0;
  let exposedFronts = 0;
  let bestOpportunityBonus = 0;
  let clearOpening = false;
  for (const city of Object.values(state.cities)) {
    if (city.factionId !== factionId) continue;
    const enemy = cityFrontPressure(state, city);
    const effectiveTroops = city.troops * (0.5 + city.morale / 200) * trainingDamageMultiplier(styled ? city.training : undefined);
    const shortage = Math.max(0, Math.ceil(enemy - effectiveTroops));
    const efficiency = cityAdministrativeEfficiency(state, city);
    const income = monthlyIncomeForCity(city, realm, efficiency, state.realmEconomyRulesVersion ?? 0);
    netFoodFlow += income.food - Math.ceil(city.troops / 10);
    const development = (city.development + city.commerce + city.irrigation) * (city.isSupplied ? 4 : 2) * efficiency;
    score += styled
      ? development * profile.economy * economyWeight + effectiveTroops * 0.035 * profile.training * trainingWeight
        + (Math.min(enemy, effectiveTroops) * 0.23 - shortage * 0.28) * profile.reserves * reservesWeight
      : development + effectiveTroops * 0.035 + Math.min(enemy, effectiveTroops) * 0.23 - shortage * 0.28;
    if (depth >= 2 && enemy > 0) {
      if (effectiveTroops < enemy * 0.85) exposedFronts += 1;
      for (const neighborId of city.adjacentCityIds) {
        const neighbor = state.cities[neighborId];
        if (neighbor === undefined || neighbor.factionId === factionId) continue;
        const isHostileNeighbor = state.diplomacy.some(({ factionA, factionB, status }) => status === "hostile"
          && ((factionA === factionId && factionB === neighbor.factionId) || (factionB === factionId && factionA === neighbor.factionId)));
        if (isHostileNeighbor && effectiveTroops >= Math.max(1_000, neighbor.troops) * 1.25) {
          const opportunity = Math.min(45, (effectiveTroops - neighbor.troops) * 0.004);
          if (opportunity > bestOpportunityBonus) bestOpportunityBonus = opportunity;
        }
        // A decisive local edge or a wide-open neighbor is a clear opening a deep advisor should take
        // instead of freezing on multi-front risk.
        if (isHostileNeighbor && (neighbor.troops <= 4_000 || effectiveTroops >= Math.max(1_000, neighbor.troops) * 1.6)) {
          clearOpening = true;
        }
      }
    }
    if (shortage > troopShortage || (shortage > 0 && shortage === troopShortage && cityId !== null && city.id < cityId)) {
      cityId = city.id;
      troopShortage = shortage;
    }
  }
  if (depth >= 2) {
    // Depth 2 and 3 weigh the same judgement axes so stepping from 2 to 3 refines the plan instead of
    // adding a hidden penalty. Depth 3 does not get unreasonably cautious: its exposure penalty is
    // capped well below the original full weight, and a clear local opening cancels most of it.
    // A cornered faction (few cities, many hostile fronts) has nothing to lose by pushing out, so its
    // exposure penalty fades; otherwise a deep advisor turtles exactly when it must expand to live.
    const ownCityCount = Object.values(state.cities).filter((city) => city.factionId === factionId).length;
    const cornered = ownCityCount <= Math.max(3, exposedFronts + 1);
    const exposureWeight = (depth >= 3 ? 0.55 : 0.45) * (cornered ? 0.3 : 1);
    const opportunityWeight = depth >= 3 ? 1.0 : 0.5;
    const exposurePenalty = Math.max(0, exposedFronts - 1) * 18 * exposureWeight;
    const openingRelief = clearOpening ? exposurePenalty * 0.8 : 0;
    score += bestOpportunityBonus * opportunityWeight - (exposurePenalty - openingRelief);
  }
  if (netFoodFlow < 0) {
    score -= Math.abs(netFoodFlow) * 0.04;
  }
  return { score, cityId, troopShortage };
}

function utility(state: GameState, factionId: FactionId, opponent: FactionId | null, depth = 2): number {
  return assess(state, factionId, depth).score - (opponent === null ? 0 : 0.2 * assess(state, opponent, depth).score);
}

function reply(
  state: GameState,
  factionId: FactionId,
  opponent: FactionId | null,
  depth = 2,
  balanceConfig: AdvisorBalanceConfig = ADVISOR_BALANCE_CONFIG,
): GameState {
  if (opponent === null) return projectStrategyMonth(state, [factionId]);
  let worstState = state;
  let worstScore = Number.POSITIVE_INFINITY;
  for (const policy of strategyPolicies) {
    const next = planStrategyPolicy(state, opponent, policy, false, true, balanceConfig).nextState;
    const score = utility(next, factionId, opponent, depth);
    if (score < worstScore) {
      worstState = next;
      worstScore = score;
    }
  }
  return projectStrategyMonth(worstState, [factionId, opponent]);
}

function advanceBeam(
  state: GameState,
  factionId: FactionId,
  opponent: FactionId | null,
  months: number,
  depth: number,
  balanceConfig: AdvisorBalanceConfig,
): GameState {
  const choices = strategyPolicies.map((policy) => {
    const next = reply(
      planStrategyPolicy(state, factionId, policy, false, true, balanceConfig).nextState,
      factionId,
      opponent,
      depth,
      balanceConfig,
    );
    return { next, score: utility(next, factionId, opponent, depth) };
  }).sort((a, b) => b.score - a.score);
  if (months === 1) return choices[0]!.next;
  const branches = choices.slice(0, 2).map(({ next }) => advanceBeam(next, factionId, opponent, months - 1, depth, balanceConfig));
  return branches.reduce((best, next) => utility(next, factionId, opponent, depth) > utility(best, factionId, opponent, depth) ? next : best);
}

/** Evaluates three root orders with a worst-response rival and at most two continuations per decision. */
export function assessStrategyPolicies(
  state: GameState,
  factionId: FactionId,
  balanceConfig: AdvisorBalanceConfig = ADVISOR_BALANCE_CONFIG,
): StrategyAssessment[] {
  if (state.phase !== "strategy" || state.campaignRules.strategyBriefing !== "lookahead" || state.factions[factionId] === undefined) return [];
  const depth = strategySearchDepth(state, factionId, balanceConfig);
  const opponent = mostThreateningRival(state, factionId);
  return strategyPolicies.flatMap((policy) => {
    const plan = planStrategyPolicy(state, factionId, policy, false, true, balanceConfig);
    if (plan.commands.length === 0) return [];
    const firstMonth = reply(plan.nextState, factionId, opponent, depth, balanceConfig);
    const immediate = utility(firstMonth, factionId, opponent, depth);
    const projected = depth === 1 ? firstMonth : advanceBeam(firstMonth, factionId, opponent, depth - 1, depth, balanceConfig);
    const score = utility(projected, factionId, opponent, depth);
    const { cityId, troopShortage } = assess(projected, factionId, depth);
    return [{
      policy, score: (immediate + score * 2) / 3,
      forecast: { depth, cityId, troopShortage, gold: projected.factions[factionId]!.gold, opponent },
    }];
  }).sort((a, b) => b.score - a.score);
}
