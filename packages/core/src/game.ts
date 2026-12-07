import { applyDiplomaticAction, bestGeneralInFaction, breakAlliance, canDeclareHostility, declareHostility,
  DIPLOMACY_COST, expireTruces, negotiate } from "./diplomacy-commands.js";
import { previewSowDiscord, sowDiscord } from "./intrigue.js";
import { infiltrationForBattle, plantInfiltration, previewPlantInfiltration, reconcileInfiltrationState } from "./infiltration.js";
import { cancelSupport, canAcceptSupport, canFulfillSupport, fulfillSupport, reconcileSupportContracts,
  requestSupport, respondSupport } from "./support-contracts.js";
import { cancelCooperation, canAcceptCooperation, reconcileCooperationOperations,
  requestCooperation, respondCooperation } from "./cooperation-contracts.js";
import { canAcceptCoercion, coercionHostilityError, previewCoercionOffer, reconcileCoercionOffers,
  requestCoercion, respondCoercion } from "./coercion-contracts.js";
import { proposeDiplomaticContract, reconcileDiplomaticContracts, respondDiplomaticContract } from "./diplomatic-contracts.js";
import { canAcceptAnnexation, previewAnnexationOffer, reconcileAnnexationOffers,
  requestAnnexation, respondAnnexation } from "./annexation-contracts.js";
import { canAcceptAntiHegemonyInvitation, canProposeAntiHegemonyRenewal,
  inviteAntiHegemony, isAntiHegemonyNonAggressionActive, leaveAntiHegemonyCoalition,
  previewAntiHegemonyInvitation, proposeAntiHegemonyRenewal, reconcileAntiHegemonyContracts,
  respondAntiHegemonyInvitation, respondAntiHegemonyRenewal } from "./anti-hegemony-contracts.js";
export { annexationAcceptanceScore, previewAnnexationOffer } from "./annexation-contracts.js";
export { coercionAcceptanceScore, estimatePublicFactionPower, previewCoercionOffer, publicFactionPowerRatio } from "./coercion-contracts.js";
export { evaluateDiplomaticContract, previewDiplomaticContract } from "./diplomatic-contracts.js";
export { assessDecisionRisks } from "./decision-risks.js";
export { antiHegemonyAcceptanceScore, previewAntiHegemonyInvitation } from "./anti-hegemony-contracts.js";
export { DIPLOMACY_COST, estimateDiplomacySuccessChance, previewNegotiation } from "./diplomacy-commands.js";
export { INTRIGUE_CONFIG } from "./intrigue-config.js";
export { previewSowDiscord } from "./intrigue.js";
export { INFILTRATION_CONFIG } from "./infiltration-config.js";
export { previewPlantInfiltration } from "./infiltration.js";
import { getAvailableOwnedCity, reject } from "./command-context.js";
import { cityEconomyCommands, developCity, DEVELOPMENT_COST, improveCityStat, listRecruitableTroopCounts, MAX_DEVELOPMENT, prepareCityEconomyAction, recruitTroops, recruitmentResourceCost, stabilizeCity, trainTroops } from "./city-economy.js";
export { DEVELOPMENT_COST, FOOD_PER_TROOP, GOLD_PER_TROOP, listRecruitableTroopCounts, TROOP_RECRUITMENT_COUNTS } from "./city-economy.js";
import { relationBetween, pairKey } from "./relations.js";
import { clamp } from "./numbers.js";
import { equalJson } from "./equal-json.js";
import { absoluteMonth } from "./calendar.js";
export { isPlayerInvolvedBattleSummary, summarizeBattleEnd } from "./battle-summary.js";
import { ADVISOR_BALANCE_CONFIG, advisorBalanceConfigForReplay, resolveDecisionProfile, type AdvisorBalanceConfig } from "./advisor-balance-config.js";
import { advisorActive, canAskAdvisorDecision, recordCourtOutcome, requiresMarchApproval, setCourtAdvisor, strategistEligible } from "./advisor-court.js";
import { courtDirectiveAllows, courtDirectiveFor, validCourtDirective } from "./court-directive.js";
import { recordRecaptureMemory } from "./recapture-memory.js";
import { citySpecializationActionMultiplier, effectiveCitySpecialization, nextSpecializationApplicationMonth } from "./city-specialization.js";
import { advisorProfiles, type AdvisorProfile } from "./advisor-styles.js";
import { battleMoraleLoss, cityActionError, cityImprovementGain, diminishingImprovementGain, mergeTraining,  resetCityActions, spendCityAction, trainingCost, trainingDamageMultiplier } from "./city-actions.js";
import { analyzeEnvelopment, coordinateKey, crossingArchetypeActive, effectiveLanchesterTroops, findVictoryObjective, hexDistance, isTacticalOutpost, lanchesterAlpha, moraleCohesionMultiplier, reachableBattlePositions } from "./battle-map.js";
import { drawCityEvent } from "./city-events.js";
import { capturedCityMorale, cityAdministrativeEfficiency, cityCivicMorale, monthlyIncomeForCity, settleMonthlyEconomy, suppliedCitiesForFaction, victoryTransferredMorale } from "./economy.js";
import { computeTradeSettlement } from "./trade.js";
import { adjustFactionReputation, applyQuarterlyReputationUpdates, factionReputation, identifyHegemon } from "./diplomacy.js";
import { MODELING_CONFIG } from "./modeling-config.js";
import { observeAiActionForFaction } from "./intelligence.js";
import {
  CITY_GARRISON_CAP,
  FORMATION_ROUND_LIMIT,
  assessBattleAttrition,
  marchTroopCeiling,
  siegeConcentrationEnabled,
  placeReturningTroops,
  planMarchCommitment,
  sameTroopSplit,
  singleCityMarchCap,
  splitByContribution,
} from "./siege-concentration.js";
import type {
  AdvisorDecisionOrder,
  BattleAssignment,
  BattleControl,
  BattlefieldLayout,
  BattleId,
  BattleState,
  BattleTerrain,
  BattleUnit,
  City,
  CityAction,
  CityId,
  CitySpecialization,
  DelegationPolicy,
  DomainError,
  DomainEvent,
  EventChoice,
  FactionId,
  FactionActionCommand,
  General,
  GeneralId,
  GameCommand,
  GameState,
  HexCoordinate,
  PrisonerDisposition,
  RecruitGeneralCommand,
  RngState,
  StepGameResult,
  StrategyPolicy,
} from "./model.js";
import { createRng, frictionHalfWidth, nextFrictionMultiplier, nextInt, selectWithTemperature, normalizeDecisionScores, seededDecisionRng } from "./rng.js";
import { assessStrategyPolicies } from "./strategy.js";
import { citySpecializations, recruitmentTerms, strategyPolicies } from "./model.js";
import { isAppearanceDue } from "./state.js";

const MAX_CITY_TROOPS = CITY_GARRISON_CAP;
const MAX_TRANSPORT_TROOPS = 20_000;
export const GENERAL_SEARCH_COST = 50;
export const GENERAL_RECRUITMENT_COST = 300;
export const recruitmentOffers = {
  standard: { gold: GENERAL_RECRUITMENT_COST, chanceBonus: 0, loyalty: 70 },
  honors: { gold: 600, chanceBonus: 12, loyalty: 80 },
} as const;
export const REWARD_GENERAL_GOLD = 200;
export const REWARD_GENERAL_LOYALTY_GAIN = 12;
export const MAX_KEY_RETAINERS = 3;
export const HONOR_LOYALTY_GAIN = 6;
export const QUARTERLY_HONOR_LOYALTY_GAIN = 4;

export function isGeneralAlive(general: General): boolean {
  return general.status !== "dead";
}

export function isGeneralCaptured(general: General): boolean {
  return general.status === "captured";
}

export function isGeneralActive(general: General): boolean {
  return general.status !== "dead" && general.status !== "captured";
}

export function isGeneralFree(general: General): boolean {
  return general.factionId === null && isGeneralActive(general);
}

/** Estimates deterministic prisoner recruitment chance (15..95%) from captor charisma, loyalty, and infamy. */
export function estimatePrisonerRecruitChance(
  state: GameState,
  captorFactionId: FactionId,
  prisonerId: GeneralId,
): number | null {
  const captor = state.factions[captorFactionId];
  const prisoner = state.generals[prisonerId];
  if (captor === undefined || prisoner === undefined || prisoner.status !== "captured") return null;
  const ruler = state.generals[captor.rulerGeneralId];
  const charisma = ruler?.stats.charisma ?? 65;
  const originEliminated = prisoner.originFactionId != null && state.factions[prisoner.originFactionId]?.capitalCityId === null;
  const executionPenalty = Math.min(20, (captor.executionCount ?? 0) * 5);
  const releaseBonus = Math.min(10, (captor.releaseCount ?? 0) * 2);
  const raw = 42 + Math.round((charisma - 60) * 0.6) + Math.round((100 - prisoner.loyalty) * 0.45)
    + (originEliminated ? 20 : 0) + releaseBonus - executionPenalty;
  return clamp(raw, 15, 95);
}
export function maximumMarchTroops(state: GameState): number {
  return singleCityMarchCap(state);
}
const BATTLE_MAP_SIZE = 5;

export function listLegalCommands(state: GameState, factionId: FactionId, siegeRules = true): readonly GameCommand[] {
  if (state.phase === "ended") {
    return [];
  }
  if (state.phase === "event") {
    return listEventCommands(state, factionId);
  }
  if (state.pendingDecision != null && factionId === state.playerFactionId) {
    const decision = state.pendingDecision;
    if (decision.kind === "prisoners") return [
      { type: "advisorDecision", choice: "release" },
      { type: "advisorDecision", choice: "invite" },
    ];
    if (decision.choices !== undefined) return [
      ...decision.choices.map(({ id }) => ({ type: "advisorDecision" as const, choice: "select" as const, optionId: id })),
      { type: "advisorDecision", choice: "delegate" },
      { type: "advisorDecision", choice: "decline" },
    ];
    return [
      { type: "advisorDecision", choice: "approve" },
      ...(decision.alternative === undefined ? [] : [{ type: "advisorDecision" as const, choice: "alternative" as const }]),
      { type: "advisorDecision", choice: "decline" },
    ];
  }
  if (state.phase === "battle") {
    return listBattleCommands(state, factionId);
  }
  const legal = listCommandsForFaction(state, factionId, false, siegeRules);
  if (factionId === state.playerFactionId && factionId === state.activeFactionId && state.campaignRules.advisorCourt !== undefined) {
    // The fixed choices illustrate the command; clients can also provide a rival and a protection target.
    legal.push({ type: "setCourtDirective", directive: null });
    if (state.councilRulesVersion === 1 && advisorActive(state) && state.pendingDecision == null) {
      const month = absoluteMonth(state.year, state.month);
      for (const item of state.quarterlyBriefing?.councilAgenda ?? []) {
        if (item.status === "open" && item.expiresAtMonth >= month) {
          legal.push({ type: "proposeCourtAgendaDecision", agendaItemId: item.id });
        }
      }
    }
  }
  if (factionId === state.playerFactionId && factionId === state.activeFactionId && canApproveStrategyPolicy(state, factionId)) {
    for (const policy of strategyPolicies) {
      if (planStrategyPolicy(state, factionId, policy).commands.length > 0) legal.push({ type: "approveStrategyPolicy", policy });
    }
  }
  return legal;
}

export function estimateCityImprovementIncomeChange(state: GameState, cityId: CityId, stat: "commerce" | "irrigation" | "development"): { readonly gold: number; readonly food: number } {
  const city = state.cities[cityId];
  if (city === undefined) return { gold: 0, food: 0 };
  const ownedCities = Object.values(state.cities).filter((ownedCity) => ownedCity.factionId === city.factionId);
  const isSupplied = suppliedCitiesForFaction(state, city.factionId, ownedCities).has(city.id);
  const suppliedCity = { ...city, isSupplied };
  const efficiency = cityAdministrativeEfficiency(state, suppliedCity);
  const gain = diminishingImprovementGain(suppliedCity, suppliedCity[stat], efficiency);
  const nextCity = { ...suppliedCity, [stat]: Math.min(MAX_DEVELOPMENT, suppliedCity[stat] + gain) };
  const realm = state.campaignRules.strategy === "realm";
  const rulesVersion = state.realmEconomyRulesVersion ?? 0;
  const currentIncome = monthlyIncomeForCity(suppliedCity, realm, efficiency, rulesVersion);
  const nextIncome = monthlyIncomeForCity(nextCity, realm, efficiency, rulesVersion);
  const nextSettlementMonth = absoluteMonth(state.year, state.month) + 1;
  const currentTradeIncome = stat === "commerce"
    ? computeTradeSettlement(state, nextSettlementMonth).goldByFaction[city.factionId] ?? 0
    : 0;
  const nextTradeIncome = stat === "commerce" ? computeTradeSettlement({
    ...state,
    cities: { ...state.cities, [cityId]: nextCity },
  }, nextSettlementMonth).goldByFaction[city.factionId] ?? 0 : 0;
  return {
    gold: nextIncome.gold - currentIncome.gold + nextTradeIncome - currentTradeIncome,
    food: nextIncome.food - currentIncome.food,
  };
}

export type CityEconomicReason = "administrative-distance" | "diminishing-returns";

/** Returns top 1-2 concise economic/administrative reason tags for the city detail panel. */
export function cityEconomicReasonTags(state: GameState, cityId: CityId): readonly CityEconomicReason[] {
  const city = state.cities[cityId];
  if (city === undefined) return [];
  const tags: CityEconomicReason[] = [];
  const efficiency = cityAdministrativeEfficiency(state, city);
  if (efficiency < 1) {
    tags.push("administrative-distance");
  }
  const baseGain = cityImprovementGain(city);
  if (diminishingImprovementGain(city, city.commerce, 1) < baseGain
    || diminishingImprovementGain(city, city.irrigation, 1) < baseGain
    || diminishingImprovementGain(city, city.development, 1) < baseGain) {
    tags.push("diminishing-returns");
  }
  return tags.slice(0, 2);
}

/** Returns top 1-2 concise strategic reason tags for the strategy briefing panel. */
export function strategyBriefingReasonTags(state: GameState, factionId: FactionId): readonly string[] {
  const tags: string[] = [];
  if (identifyHegemon(state, factionId) !== null) {
    tags.push("패권 경계(동맹 성향 ↑)");
  }
  const faction = state.factions[factionId];
  if (factionReputation(faction) < MODELING_CONFIG.diplomacy.reputation.lowReputationIntentThreshold) {
    tags.push("신뢰도 저하");
  }
  const ownedCities = Object.values(state.cities).filter((city) => city.factionId === factionId);
  if (ownedCities.some((city) => cityAdministrativeEfficiency(state, city) < 1)) {
    tags.push("변경 행정 부담");
  }
  if (ownedCities.some((city) => {
    const base = cityImprovementGain(city);
    return diminishingImprovementGain(city, city.commerce, 1) < base
      || diminishingImprovementGain(city, city.irrigation, 1) < base
      || diminishingImprovementGain(city, city.development, 1) < base;
  })) {
    tags.push("수확 체감");
  }
  return tags.slice(0, 2);
}

export function estimateGeneralSearchSuccessChance(state: GameState, cityId: CityId): number | null {
  const city = state.cities[cityId];
  if (city === undefined) return null;
  const searcher = bestGeneralInCity(state, cityId, city.factionId, "intellect");
  return searcher === undefined ? null : clamp(45 + Math.floor(searcher.stats.intellect / 2), 40, 95);
}

export function estimateGeneralRecruitmentSuccessChance(state: GameState, cityId: CityId, generalId: GeneralId): number | null {
  const city = state.cities[cityId];
  const general = state.generals[generalId];
  if (city === undefined || general === undefined || general.cityId !== cityId || general.factionId !== null || !general.isKnown) {
    return null;
  }
  const recruiter = bestGeneralInCity(state, cityId, city.factionId, "charisma");
  if (recruiter === undefined) return null;
  return recruitmentChance(state, recruiter, general, recruitmentAffinity(state, recruiter, general));
}

function carryoverKey(attackerFactionId: FactionId, targetCityId: CityId): string {
  return `${attackerFactionId}:${targetCityId}`;
}

/**
 * Computes excess supply hops beyond the adjacent 1-hop exemption from the faction's supply origin.
 * Disconnected cities receive the capped maximum excess hops.
 */
export function expeditionSupplyExcessHops(
  state: GameState,
  factionId: FactionId,
  sourceCityId: CityId,
): number {
  const { freeHops, maxExcessHops } = MODELING_CONFIG.combat.expeditionSupply;
  const sourceCity = state.cities[sourceCityId];
  const faction = state.factions[factionId];
  if (sourceCity === undefined || faction === undefined) return 0;

  const ownedCities = Object.values(state.cities)
    .filter((city) => city.factionId === factionId)
    .sort((left, right) => left.id.localeCompare(right.id));
  const ownedIds = new Set(ownedCities.map((city) => city.id));
  if (!ownedIds.has(sourceCityId)) return maxExcessHops;

  const rulerCity = state.generals[faction.rulerGeneralId]?.cityId;
  const preferred = state.campaignRules.strategy === "realm" ? faction.capitalCityId : rulerCity;
  const origin = preferred != null && ownedIds.has(preferred) ? preferred : ownedCities[0]!.id;

  const distances = new Map<CityId, number>([[origin, 0]]);
  const queue: CityId[] = [origin];
  while (queue.length > 0) {
    const current = queue.shift()!;
    const currentDistance = distances.get(current)!;
    if (current === sourceCityId) {
      const targetDistance = currentDistance + 1;
      return Math.min(maxExcessHops, Math.max(0, targetDistance - freeHops));
    }
    const city = state.cities[current];
    if (city === undefined) continue;
    for (const neighborId of city.adjacentCityIds) {
      if (!ownedIds.has(neighborId) || distances.has(neighborId)) continue;
      distances.set(neighborId, currentDistance + 1);
      queue.push(neighborId);
    }
  }
  return maxExcessHops;
}

function activeCarryoverMonths(state: GameState, attackerFactionId: FactionId, targetCityId: CityId): number {
  const entry = state.expeditionCarryover?.[carryoverKey(attackerFactionId, targetCityId)];
  if (entry === undefined) return 0;
  if (absoluteMonth(state.year, state.month) - entry.lastMonthKey > 1) return 0;
  return (state.realmEconomyRulesVersion ?? 0) >= 1
    ? Math.min(MODELING_CONFIG.combat.expeditionSupply.maxCarryoverMonths, entry.months)
    : entry.months;
}

/** Estimates march food cost including standing-army expedition rate, supply distance, and carryover months. */
export function estimateMarchFoodCost(
  state: GameState,
  sourceCityId: CityId,
  targetCityId: CityId,
  troops: number,
  simulationModelingRules = true,
): number {
  if (state.campaignRules.strategy !== "realm") return 0;
  const sourceCity = state.cities[sourceCityId];
  const factionId = sourceCity?.factionId ?? state.activeFactionId;
  const baseFood = Math.ceil(troops / (state.campaignRules.tactics === undefined ? 5 : 10));
  if (!simulationModelingRules) return baseFood;
  const excessHops = sourceCity === undefined ? 0 : expeditionSupplyExcessHops(state, factionId, sourceCityId);
  const carryoverMonths = activeCarryoverMonths(state, factionId, targetCityId);
  const { foodPenaltyPerExcessHop, carryoverFoodPenaltyPerMonth } = MODELING_CONFIG.combat.expeditionSupply;
  const { expeditionMultiplier, maxTotalMultiplier } = MODELING_CONFIG.economy.standingArmyMaintenance;
  const distanceAndCarryover = 1 + excessHops * foodPenaltyPerExcessHop + carryoverMonths * carryoverFoodPenaltyPerMonth;
  const multiplier = Math.min(maxTotalMultiplier, expeditionMultiplier * distanceAndCarryover);
  return Math.ceil(baseFood * multiplier);
}

function expeditionEfficiencyMultiplier(battle: BattleState, factionId: FactionId): number {
  if (factionId !== battle.attackerFactionId) return 1;
  const excessHops = battle.expeditionExcessHops ?? 0;
  const { efficiencyPenaltyPerExcessHop, maxEfficiencyPenalty } = MODELING_CONFIG.combat.expeditionSupply;
  return 1 - Math.min(maxEfficiencyPenalty, excessHops * efficiencyPenaltyPerExcessHop);
}

function battleUnitUnstable(state: GameState, battle: BattleState, unit: BattleUnit): boolean {
  if (unit.confusedUntilRound === battle.round) return true;
  if (unit.factionId === battle.attackerFactionId) {
    const sourceSupplied = state.cities[battle.sourceCityId]?.isSupplied ?? true;
    return !sourceSupplied || (battle.expeditionExcessHops ?? 0) >= MODELING_CONFIG.combat.expeditionSupply.maxExcessHops;
  }
  const targetSupplied = state.cities[battle.targetCityId]?.isSupplied ?? true;
  return !targetSupplied;
}

function crossingRiverExposed(
  state: GameState,
  battle: BattleState,
  terrain: BattleTerrain,
  battlefieldRules = true,
): boolean {
  return terrain === "river"
    && battle.formation?.kind === "crossing"
    && crossingArchetypeActive(state, battlefieldRules);
}

function battlePreviewReasonTags(
  state: GameState,
  battle: BattleState,
  attacker: BattleUnit,
  target: BattleUnit,
  targetTerrain: BattleTerrain,
  action: BattleTargetAction,
): readonly string[] {
  const tags: string[] = [];
  if (action === "attackBattleUnit") {
    const envelopment = analyzeEnvelopment(battle, target.position, attacker.factionId);
    if (envelopment.kind === "surround") tags.push("포위 섬멸(+25%)");
    else if (envelopment.kind === "flank") tags.push("양면 협공(+15%)");
  }
  const riverExposed = crossingRiverExposed(state, battle, targetTerrain);
  if (riverExposed && action === "shootBattleUnit") {
    tags.push("도하 원거리 취약(+18%)");
  } else if (riverExposed && action === "fire") {
    tags.push("수상 화계(+20%)");
  }
  const { shakenThreshold, normalThreshold } = MODELING_CONFIG.combat.moraleCohesion;
  if (attacker.morale < shakenThreshold || target.morale < shakenThreshold) {
    tags.push("응집력 붕괴");
  } else if (attacker.morale < normalThreshold) {
    tags.push("사기 동요");
  }
  if (action === "attackBattleUnit" && (targetTerrain === "hill" || targetTerrain === "fort")) {
    tags.push("길목 방어(집중 제한)");
  }
  if (attacker.factionId === battle.attackerFactionId
    && ((battle.expeditionExcessHops ?? 0) > 0 || (battle.carryoverMonths ?? 0) > 0)) {
    tags.push("원정 보급 부담");
  }
  return tags.slice(0, 2);
}

export function estimateBattleAttackCasualties(
  state: GameState,
  attackerGeneralId: GeneralId,
  targetGeneralId: GeneralId,
  ranged = false,
  battlefieldRules = true,
): { readonly minimum: number; readonly maximum: number } | null {
  const battle = state.battle;
  const attacker = battle?.units[attackerGeneralId];
  const target = battle?.units[targetGeneralId];
  const general = state.generals[attackerGeneralId];
  if (battle === null || battle === undefined || attacker === undefined || target === undefined || general === undefined) return null;
  const terrain = battle.tiles.find((tile) => coordinateKey(tile.position) === coordinateKey(target.position))?.terrain ?? "plain";
  const riverExposed = crossingRiverExposed(state, battle, terrain, battlefieldRules);
  const defense = battleTileDefense(battle, target.position, terrain, riverExposed);
  const rangedExposure = ranged && riverExposed ? MODELING_CONFIG.combat.geopolitics.crossing.riverRangedVulnerability : 1;
  const envelopment = ranged ? { kind: "none" as const, directions: 0 } : analyzeEnvelopment(battle, target.position, attacker.factionId);
  const envelopmentMultiplier = 1 + (envelopment.kind === "surround"
    ? MODELING_CONFIG.combat.envelopment.surround.damageBonus
    : envelopment.kind === "flank"
      ? MODELING_CONFIG.combat.envelopment.flank.damageBonus
      : 0);
  const supplyMultiplier = expeditionEfficiencyMultiplier(battle, attacker.factionId);
  const delta = frictionHalfWidth(attacker.training, battleUnitUnstable(state, battle, attacker));
  return {
    minimum: calculateBattleAttackCasualties(
      attacker.troops, general.stats.might, attacker.morale, target.troops, terrain, defense,
      1 - delta, ranged, attacker.training, envelopmentMultiplier, supplyMultiplier, rangedExposure,
    ),
    maximum: calculateBattleAttackCasualties(
      attacker.troops, general.stats.might, attacker.morale, target.troops, terrain, defense,
      1 + delta, ranged, attacker.training, envelopmentMultiplier, supplyMultiplier, rangedExposure,
    ),
  };
}

export function estimateBattleTacticSuccessChance(
  state: GameState,
  generalId: GeneralId,
  targetGeneralId: GeneralId,
  tactic: "fire" | "confuse",
): number | null {
  const battle = state.battle;
  const general = state.generals[generalId];
  const targetGeneral = state.generals[targetGeneralId];
  if (battle === null || battle === undefined || general === undefined || targetGeneral === undefined
    || battle.units[generalId] === undefined || battle.units[targetGeneralId] === undefined) return null;
  return battleTacticSuccessChance(state, general, targetGeneral, tactic);
}

export function estimateBattleFireCasualties(
  state: GameState,
  generalId: GeneralId,
  targetGeneralId: GeneralId,
  battlefieldRules = true,
): { readonly minimum: number; readonly maximum: number } | null {
  const battle = state.battle;
  const attacker = battle?.units[generalId];
  const target = battle?.units[targetGeneralId];
  const general = state.generals[generalId];
  if (battle === null || battle === undefined || attacker === undefined || target === undefined || general === undefined) return null;
  const terrain = battle.tiles.find((tile) => coordinateKey(tile.position) === coordinateKey(target.position))?.terrain ?? "plain";
  const riverExposed = crossingRiverExposed(state, battle, terrain, battlefieldRules);
  const bonus = traitBonus(state, general, "tactics");
  const supplyMultiplier = expeditionEfficiencyMultiplier(battle, attacker.factionId);
  const delta = frictionHalfWidth(attacker.training, battleUnitUnstable(state, battle, attacker));
  return {
    minimum: calculateBattleFireCasualties(
      attacker.troops, general.stats.intellect, attacker.morale, bonus, target.troops, terrain, 1 - delta, attacker.training, supplyMultiplier, riverExposed,
    ),
    maximum: calculateBattleFireCasualties(
      attacker.troops, general.stats.intellect, attacker.morale, bonus, target.troops, terrain, 1 + delta, attacker.training, supplyMultiplier, riverExposed,
    ),
  };
}

export type BattleTargetAction = "attackBattleUnit" | "shootBattleUnit" | "fire" | "confuse";
type DamageRange = { readonly minimum: number; readonly maximum: number };

/** Lists legal enemy targets and their outcomes without consuming the battle RNG. */
export function listBattleTargets(state: GameState, generalId: GeneralId, action: BattleTargetAction) {
  const context = getActiveBattleUnit(state, generalId);
  if ("result" in context) return [];
  const { battle, unit } = context;
  return Object.values(battle.units)
    .filter((target) => battleTargetError(battle, unit, target.generalId, action) === null)
    .sort((left, right) => left.generalId.localeCompare(right.generalId))
    .map((target) => {
      const targetGeneralId = target.generalId;
      const targetTerrain = battle.tiles.find((tile) => coordinateKey(tile.position) === coordinateKey(target.position))?.terrain ?? "plain";
      const reasonTags = battlePreviewReasonTags(state, battle, unit, target, targetTerrain, action);
      if (action === "fire" || action === "confuse") {
        return {
          generalId: targetGeneralId, position: target.position,
          command: { type: "useBattleTactic", generalId, tactic: action, targetGeneralId } as const,
          successChance: estimateBattleTacticSuccessChance(state, generalId, targetGeneralId, action)!,
          casualties: action === "fire" ? estimateBattleFireCasualties(state, generalId, targetGeneralId) : null,
          counterCasualties: null,
          reasonTags,
        };
      }
      const casualties = estimateBattleAttackCasualties(state, generalId, targetGeneralId, action === "shootBattleUnit")!;
      const counterCasualties: DamageRange | null = action !== "attackBattleUnit" || battle.formation?.stronghold === undefined ? null : {
        minimum: battleCounterCasualties(state, battle, unit, target, casualties.maximum),
        maximum: battleCounterCasualties(state, battle, unit, target, casualties.minimum),
      };
      return {
        generalId: targetGeneralId, position: target.position,
        command: { type: action, attackerGeneralId: generalId, targetGeneralId } as const,
        successChance: 100, casualties, counterCasualties,
        reasonTags,
      };
    });
}

function battleTargetError(battle: BattleState, unit: BattleUnit, targetGeneralId: GeneralId, action: BattleTargetAction): DomainError | null {
  const target = battle.units[targetGeneralId];
  if (target === undefined || target.factionId === unit.factionId || target.troops <= 0 || target.morale <= 0) {
    return { code: "battle-unit-not-found", generalId: targetGeneralId };
  }
  const range = action === "attackBattleUnit" ? 1 : action === "confuse" ? 3 : 2;
  return (action === "shootBattleUnit" && battle.formation === undefined) || hexDistance(unit.position, target.position) > range
    ? { code: "battle-target-out-of-range", generalId: targetGeneralId } : null;
}

export function listDelegatedActions(state: GameState): readonly GameCommand[] {
  if (state.phase !== "strategy" || state.activeFactionId !== state.playerFactionId || state.campaignRules.strategyBriefing !== undefined) {
    return [];
  }

  return Object.values(state.cities)
    .filter((city) => city.factionId === state.activeFactionId && city.delegationPolicy !== null && !city.actedThisTurn)
    .sort((left, right) => left.id.localeCompare(right.id))
    .flatMap((city) => {
      const command = chooseDelegatedCommand(state, city.id, city.delegationPolicy!);
      return command === null
        ? []
        : [{ type: "delegatedAction" as const, cityId: city.id, command: command as FactionActionCommand }];
    });
}

function listBattleCommands(state: GameState, factionId: FactionId): GameCommand[] {
  const battle = state.battle;
  if (battle?.formation?.control === "pending") {
    if (factionId !== battle.attackerFactionId && factionId !== battle.defenderFactionId) return [];
    return factionId === state.playerFactionId
      ? [{ type: "setBattleControl", control: "manual" }, { type: "setBattleControl", control: "automatic" }]
      : [{ type: "setBattleControl", control: "automatic" }];
  }
  if (battle === null || battle.activeFactionId !== factionId) {
    return [];
  }

  const commands: GameCommand[] = [];
  const units = Object.values(battle.units).sort((left, right) => left.generalId.localeCompare(right.generalId));
  for (const unit of units) {
    if (unit.factionId !== factionId || !isBattleUnitReady(unit, battle)) {
      continue;
    }
    for (const position of reachableBattlePositions(state, battle, unit)) {
      commands.push({ type: "moveBattleUnit", generalId: unit.generalId, destination: position });
    }
    commands.push({ type: "waitBattleUnit", generalId: unit.generalId });
    for (const target of units) {
      if (battleTargetError(battle, unit, target.generalId, "attackBattleUnit") === null) {
        commands.push({ type: "attackBattleUnit", attackerGeneralId: unit.generalId, targetGeneralId: target.generalId });
      }
      if (battleTargetError(battle, unit, target.generalId, "shootBattleUnit") === null) {
        commands.push({ type: "shootBattleUnit", attackerGeneralId: unit.generalId, targetGeneralId: target.generalId });
      }
      if (battleTargetError(battle, unit, target.generalId, "fire") === null) {
        commands.push({ type: "useBattleTactic", generalId: unit.generalId, tactic: "fire", targetGeneralId: target.generalId });
      }
      if (battleTargetError(battle, unit, target.generalId, "confuse") === null) {
        commands.push({ type: "useBattleTactic", generalId: unit.generalId, tactic: "confuse", targetGeneralId: target.generalId });
      }
    }
    commands.push({ type: "useBattleTactic", generalId: unit.generalId, tactic: "rally" });
  }

  if (factionId === battle.attackerFactionId || (battle.formation !== undefined && retreatCity(state, battle) !== undefined)) {
    commands.push({ type: "retreatBattle" });
  }
  if (canDelegateBattle(state, factionId)) commands.push({ type: "delegateBattle" });
  commands.push({ type: "endBattleTurn" });
  return commands;
}

function isBattleUnitReady(unit: BattleUnit, battle: BattleState): boolean {
  return unit.troops > 0 && unit.morale > 0 && !unit.actedThisRound && unit.confusedUntilRound !== battle.round;
}

function listCommandsForFaction(state: GameState, factionId: FactionId, includeDelegatedCities: boolean, siegeRules = true): GameCommand[] {
  if (state.phase !== "strategy" || state.activeFactionId !== factionId) {
    return [];
  }

  const faction = state.factions[factionId];
  if (faction === undefined) {
    return [];
  }

  const commands: GameCommand[] = [];
  for (const contract of state.supportContractsRulesVersion === 1 ? state.supportContracts ?? [] : []) {
    if (contract.providerFactionId === faction.id && contract.status === "pending") {
      if (canAcceptSupport(state, faction.id, contract.requestId)) {
        commands.push({ type: "respondSupport", requestId: contract.requestId, response: "accept" });
      }
      commands.push({ type: "respondSupport", requestId: contract.requestId, response: "reject" });
    } else if (contract.providerFactionId === faction.id && contract.status === "accepted"
      && canFulfillSupport(state, faction.id, contract.requestId)) {
      commands.push({ type: "fulfillSupport", requestId: contract.requestId });
    }
    if (contract.requesterFactionId === faction.id && (contract.status === "pending" || contract.status === "accepted")) {
      commands.push({ type: "cancelSupport", requestId: contract.requestId });
    }
  }
  const realm = state.campaignRules.strategy === "realm";
  const envoys = state.campaignRules.recruitment === "envoys";
  if (realm && faction.capitalCityId === null) return [];
  for (const city of Object.values(state.cities).sort((left, right) => left.id.localeCompare(right.id))) {
    if (city.factionId !== faction.id) {
      continue;
    }

    if (realm && faction.id === state.playerFactionId && (state.realmEconomyRulesVersion ?? 0) >= 4
      && city.specializationChangeMonth !== absoluteMonth(state.year, state.month)) {
      commands.push(...[...citySpecializations, null].map((specialization) => ({
        type: "setCitySpecialization" as const, cityId: city.id, specialization,
      })));
    }

    const canSpend = (action: CityAction, troops = 0) => cityActionError(city, action, troops) === null;
    if ((includeDelegatedCities || city.delegationPolicy === null) && !city.actedThisTurn) {
      commands.push(...cityEconomyCommands(state, city, faction));
      const transportCapacity = Math.min(MAX_TRANSPORT_TROOPS, city.troops);
      for (const target of city.adjacentCityIds.map((targetCityId) => state.cities[targetCityId])) {
        if (target === undefined || target.factionId !== faction.id) continue;
        if (realm && canSpend("moveGeneral")) {
          for (const general of Object.values(state.generals)) {
            if (general.factionId === faction.id && general.cityId === city.id && !general.actedThisTurn) {
              commands.push({ type: "moveGeneral", sourceCityId: city.id, targetCityId: target.id, generalId: general.id });
            }
          }
        }
        if (target.troops >= MAX_CITY_TROOPS) continue;
        const maximum = Math.min(transportCapacity, MAX_CITY_TROOPS - target.troops);
        for (let count = 1_000; count <= maximum; count += 1_000) {
          if (!canSpend("transportTroops", count)) break;
          commands.push({ type: "transportTroops", sourceCityId: city.id, targetCityId: target.id, count });
        }
      }
      if (!envoys && canSpend("searchGeneral") && faction.gold >= GENERAL_SEARCH_COST && Object.values(state.generals).some(
        (general) => general.cityId === city.id && isGeneralFree(general) && !general.isKnown,
      ) && (!realm || bestGeneralInCity(state, city.id, faction.id, "intellect") !== undefined)) {
        commands.push({ type: "searchGeneral", cityId: city.id });
      }
    }
    if ((envoys || includeDelegatedCities || city.delegationPolicy === null) && canSpend("recruitGeneral") && faction.gold >= GENERAL_RECRUITMENT_COST) {
      const recruiter = Object.values(state.generals).some(
        (general) => general.cityId === city.id && general.factionId === faction.id && isGeneralActive(general)
          && (!(realm || envoys) || !general.actedThisTurn),
      );
      if (recruiter) {
        for (const general of Object.values(state.generals).sort((left, right) => left.id.localeCompare(right.id))) {
          if (general.cityId === city.id && isGeneralFree(general) && general.isKnown) {
            commands.push({ type: "recruitGeneral", cityId: city.id, generalId: general.id });
          }
        }
      }
    }
    if (city.troops >= 1_000 && canSpend("march", 1_000)
      && (includeDelegatedCities || city.delegationPolicy === null || state.campaignRules.strategyBriefing !== undefined)) {
      const defendingTargets = city.adjacentCityIds
        .map((targetCityId) => state.cities[targetCityId])
        .filter((target): target is NonNullable<typeof target> => target !== undefined
          && target.factionId !== faction.id
          && relationBetween(state.diplomacy, faction.id, target.factionId) === "hostile"
          && !isAntiHegemonyNonAggressionActive(state, faction.id, target.factionId)
          && (realm || (target.troops > 0
            && Object.values(state.generals).some((general) => general.cityId === target.id && general.factionId === target.factionId))));
      const commanders = Object.values(state.generals).filter(
        (general) => general.cityId === city.id && general.factionId === faction.id && !general.actedThisTurn,
      );
      for (const target of defendingTargets) {
        for (const commander of commanders) {
          for (let count = 1_000; count <= marchTroopCeiling(state, siegeRules); count += 1_000) {
            const commitment = planMarchCommitment(state, city.id, count, siegeRules);
            if (!commitment.ok) break;
            if (!canSpend("march", count) || (realm && faction.food < estimateMarchFoodCost(state, city.id, target.id, count))) break;
            commands.push({
              type: "march",
              sourceCityId: city.id,
              targetCityId: target.id,
              generalId: commander.id,
              troops: count,
              ...(commitment.reinforcements.length === 0 ? {} : { reinforcements: commitment.reinforcements }),
            });
          }
        }
      }
    }
    for (const policy of ["economy", "military", "balanced"] as const) {
      if (city.delegationPolicy !== policy) {
        commands.push({ type: "setCityDelegation", cityId: city.id, policy });
      }
    }
    if (city.delegationPolicy !== null) {
      commands.push({ type: "setCityDelegation", cityId: city.id, policy: null });
    }
  }
  const capital = faction.capitalCityId == null ? undefined : state.cities[faction.capitalCityId];
  const diplomacySpeaker = bestGeneralInFaction(state, faction.id, "charisma");
  if (!faction.diplomacyUsedThisTurn
    && (capital?.actionPoints === undefined || cityActionError(capital, "negotiate") === null)) {
    for (const target of Object.values(state.factions).sort((left, right) => left.id.localeCompare(right.id))) {
      if (target.id === faction.id || (realm && target.capitalCityId === null)) {
        continue;
      }
      if (state.coercionRulesVersion === 1) {
        const preview = previewCoercionOffer(state, faction.id, target.id);
        if (preview.available) commands.push({ type: "requestCoercion",
          offerId: `coercion-${faction.id}-${target.id}-${absoluteMonth(state.year, state.month)}`,
          targetFactionId: target.id });
      }
      if (state.annexationRulesVersion === 1) {
        const preview = previewAnnexationOffer(state, faction.id, target.id);
        if (preview.available) commands.push({ type: "requestAnnexation",
          offerId: `annexation-${faction.id}-${target.id}-${absoluteMonth(state.year, state.month)}`,
          targetFactionId: target.id });
      }
      if (faction.gold < DIPLOMACY_COST) continue;
      const relation = relationBetween(state.diplomacy, faction.id, target.id);
      if (realm && canDeclareHostility(state, faction.id, target.id)) {
        commands.push({ type: "declareHostility", targetFactionId: target.id });
      }
      const canNegotiate = diplomacySpeaker !== undefined && state.generals[target.rulerGeneralId] !== undefined;
      if (canNegotiate && relation === "hostile") {
        commands.push({ type: "negotiate", targetFactionId: target.id, objective: "truce" });
      }
      if (relation === "allied" && !isAntiHegemonyNonAggressionActive(state, faction.id, target.id)) {
        commands.push({ type: "breakAlliance", targetFactionId: target.id });
      }
      if (canNegotiate && relation !== "allied") {
        commands.push({ type: "negotiate", targetFactionId: target.id, objective: "alliance" });
      }
    }
    if (state.intrigueRulesVersion === 1) {
      const factions = Object.values(state.factions).map(({ id }) => id).sort();
      for (const debtorFactionId of factions) {
        for (const creditorFactionId of factions) {
          if (debtorFactionId === creditorFactionId) continue;
          if (previewSowDiscord(state, debtorFactionId, creditorFactionId).available) {
            commands.push({ type: "sowDiscord", debtorFactionId, creditorFactionId });
          }
        }
      }
    }
    if (state.infiltrationRulesVersion === 1) {
      for (const city of Object.values(state.cities).sort((left, right) => left.id.localeCompare(right.id))) {
        if (previewPlantInfiltration(state, city.id).available) {
          commands.push({ type: "plantInfiltration", targetCityId: city.id });
        }
      }
    }
    if (state.antiHegemonyRulesVersion === 1) {
      const coalition = Object.values(state.antiHegemonyCoalitions ?? []).find((item) => item.status === "active"
        && absoluteMonth(state.year, state.month) < item.expiresAtMonth && item.memberFactionIds.includes(faction.id));
      if (coalition === undefined) {
        for (const target of Object.values(state.factions).sort((left, right) => left.id.localeCompare(right.id))) {
          if (target.id === faction.id || target.capitalCityId == null) continue;
          for (const invitee of Object.values(state.factions).sort((left, right) => left.id.localeCompare(right.id))) {
            if (invitee.id === faction.id || invitee.id === target.id) continue;
            if (!previewAntiHegemonyInvitation(state, faction.id, invitee.id, target.id).available) continue;
            commands.push({ type: "inviteAntiHegemony",
              invitationId: `anti-hegemony-${faction.id}-${invitee.id}-${target.id}-${absoluteMonth(state.year, state.month)}`,
              inviteeFactionId: invitee.id, targetFactionId: target.id });
          }
        }
      } else {
        for (const invitee of Object.values(state.factions).sort((left, right) => left.id.localeCompare(right.id))) {
          if (invitee.id === faction.id || !previewAntiHegemonyInvitation(state, faction.id, invitee.id, coalition.targetFactionId).available) continue;
          commands.push({ type: "inviteAntiHegemony",
            invitationId: `anti-hegemony-${coalition.coalitionId}-${invitee.id}-${absoluteMonth(state.year, state.month)}`,
            inviteeFactionId: invitee.id, targetFactionId: coalition.targetFactionId });
        }
        if (canProposeAntiHegemonyRenewal(state, coalition.coalitionId)) {
          commands.push({ type: "proposeAntiHegemonyRenewal",
            renewalId: `anti-hegemony-renewal-${coalition.coalitionId}-${absoluteMonth(state.year, state.month)}`,
            coalitionId: coalition.coalitionId });
        }
        commands.push({ type: "leaveAntiHegemonyCoalition", coalitionId: coalition.coalitionId });
      }
    }
  }
  for (const operation of state.cooperationRulesVersion === 1 ? state.cooperationOperations ?? [] : []) {
    if (operation.providerFactionId === faction.id && operation.status === "pending") {
      commands.push({ type: "respondCooperation", operationId: operation.operationId, response: "reject" });
      if (canAcceptCooperation(state, faction.id, operation.operationId, commands)) {
        commands.push({ type: "respondCooperation", operationId: operation.operationId, response: "accept" });
      }
    }
    if (operation.requesterFactionId === faction.id && (operation.status === "pending" || operation.status === "accepted")) {
      commands.push({ type: "cancelCooperation", operationId: operation.operationId });
    }
  }
  for (const offer of state.coercionRulesVersion === 1 ? state.coercionOffers ?? [] : []) {
    if (offer.targetFactionId !== faction.id || offer.status !== "pending"
      || absoluteMonth(state.year, state.month) >= offer.responseDueMonth) continue;
    commands.push({ type: "respondCoercion", offerId: offer.offerId, response: "reject" });
    if (canAcceptCoercion(state, faction.id, offer.offerId)) {
      commands.push({ type: "respondCoercion", offerId: offer.offerId, response: "accept" });
    }
  }
  for (const contract of state.diplomaticContractRulesVersion === 1 ? state.diplomaticContracts ?? [] : []) {
    if (contract.status !== "pending" && contract.status !== "countered") continue;
    const responder = contract.counterCount % 2 === 0 ? contract.targetFactionId : contract.proposerFactionId;
    if (responder === faction.id) {
      commands.push({ type: "respondDiplomaticContract", contractId: contract.contractId, response: "accept", expectedRevision: contract.revision });
      commands.push({ type: "respondDiplomaticContract", contractId: contract.contractId, response: "reject", expectedRevision: contract.revision });
    }
  }
  for (const offer of state.annexationRulesVersion === 1 ? state.annexationOffers ?? [] : []) {
    if (offer.targetFactionId !== faction.id || offer.status !== "pending"
      || absoluteMonth(state.year, state.month) >= offer.responseDueMonth
      || state.battle !== null || state.pendingEventId !== null || state.pendingDecision != null) continue;
    commands.push({ type: "respondAnnexation", offerId: offer.offerId, response: "reject" });
    if (canAcceptAnnexation(state, faction.id, offer.offerId)) {
      commands.push({ type: "respondAnnexation", offerId: offer.offerId, response: "accept" });
    }
  }
  for (const invitation of state.antiHegemonyRulesVersion === 1 ? state.antiHegemonyInvitations ?? [] : []) {
    if (invitation.inviteeFactionId !== faction.id || invitation.status !== "pending") continue;
    commands.push({ type: "respondAntiHegemonyInvitation", invitationId: invitation.invitationId, response: "reject" });
    if (canAcceptAntiHegemonyInvitation(state, invitation.invitationId)) {
      commands.push({ type: "respondAntiHegemonyInvitation", invitationId: invitation.invitationId, response: "accept" });
    }
  }
  for (const renewal of state.antiHegemonyRulesVersion === 1 ? state.antiHegemonyRenewals ?? [] : []) {
    if (renewal.status !== "pending" || !renewal.requiredFactionIds.includes(faction.id)) continue;
    commands.push({ type: "respondAntiHegemonyRenewal", renewalId: renewal.renewalId, response: "reject" });
    if (!renewal.acceptedByFactionIds.includes(faction.id)) {
      commands.push({ type: "respondAntiHegemonyRenewal", renewalId: renewal.renewalId, response: "accept" });
    }
  }
  if (state.campaignRules.advisorCourt !== undefined && factionId === state.playerFactionId) {
    if (advisorActive(state)) commands.push({ type: "dismissAdvisor" });
    else commands.push({ type: "endTurn", delegateRemaining: true });
    if ((faction.advisorCooldownTurns ?? 0) === 0) {
      for (const general of Object.values(state.generals)) {
        if (general.id !== faction.activeAdvisorId && strategistEligible(state, general.id, factionId)) {
          commands.push({ type: "assignAdvisor", generalId: general.id });
        }
      }
    }
  }
  for (const general of Object.values(state.generals).sort((left, right) => left.id.localeCompare(right.id))) {
    if (general.status === "captured" && general.capturedByFactionId === factionId) {
      if (!general.recruitRefused) commands.push({ type: "resolvePrisoner", generalId: general.id, disposition: "recruit" });
      commands.push({ type: "resolvePrisoner", generalId: general.id, disposition: "execute" });
      commands.push({ type: "resolvePrisoner", generalId: general.id, disposition: "release" });
    }
    if (general.factionId === factionId && isGeneralActive(general) && general.id !== faction.rulerGeneralId) {
      if (general.loyalty < 100 && !general.rewardedThisTurn && faction.gold >= REWARD_GENERAL_GOLD) {
        commands.push({ type: "rewardGeneral", generalId: general.id });
      }
      const isRetainer = faction.keyRetainerIds?.includes(general.id) ?? false;
      if (isRetainer) {
        commands.push({ type: "designateKeyRetainer", generalId: general.id, role: "retainer", assign: false });
      } else if ((faction.keyRetainerIds?.length ?? 0) < MAX_KEY_RETAINERS) {
        commands.push({ type: "designateKeyRetainer", generalId: general.id, role: "retainer", assign: true });
      }
      const stationCity = state.cities[general.cityId];
      if (stationCity !== undefined && stationCity.factionId === factionId && stationCity.governorGeneralId !== general.id) {
        commands.push({ type: "designateKeyRetainer", generalId: general.id, role: "governor", assign: true });
      }
    }
  }
  commands.push({ type: "endTurn" });
  return commands;
}

export interface StepGameOptions {
  readonly recaptureMemory?: boolean;
  readonly diplomacyRetryCooldown?: boolean;
  readonly prisonerLoyaltyRules?: boolean;
  readonly battleObjectiveRules?: boolean;
  readonly simulationModelingRules?: boolean;
  /** Version-2 siege concentration. Omitted means on; legacy replays pass false. */
  readonly siegeRules?: boolean;
  readonly advisorBalanceConfig?: AdvisorBalanceConfig;
  /** Preserve nested command behavior for replays recorded before rule propagation was fixed. */
  readonly legacyNestedRules?: boolean;
  /** P1 battlefield archetype geopolitics rules. Omitted means on; legacy replays pass false. */
  readonly battlefieldRules?: boolean;
  readonly battlefieldRulesVersion?: 0 | 1 | 2 | 3;
}

type RuleSet = Required<StepGameOptions>;

function resolveRules(options: StepGameOptions): RuleSet {
  const battlefieldRulesVersion = options.battlefieldRulesVersion ?? (options.battlefieldRules === false ? 0 : 3);
  return {
    recaptureMemory: options.recaptureMemory === true,
    diplomacyRetryCooldown: options.diplomacyRetryCooldown !== false,
    prisonerLoyaltyRules: options.prisonerLoyaltyRules !== false,
    battleObjectiveRules: options.battleObjectiveRules !== false,
    simulationModelingRules: options.simulationModelingRules !== false,
    siegeRules: options.siegeRules !== false,
    advisorBalanceConfig: options.advisorBalanceConfig ?? ADVISOR_BALANCE_CONFIG,
    legacyNestedRules: options.legacyNestedRules === true,
    battlefieldRules: battlefieldRulesVersion > 0,
    battlefieldRulesVersion,
  };
}

const LEGACY_DECISION_RULES = resolveRules({ advisorBalanceConfig: advisorBalanceConfigForReplay(4) });

export function stepGame(
  state: GameState,
  command: GameCommand,
  rng: RngState,
  options: StepGameOptions = {},
): StepGameResult {
  const rules = resolveRules(options);
  const result = recordCourtOutcome(state, applyCommand(state, command, rng, rules), rules.prisonerLoyaltyRules, (candidate) => {
    const agendaState = { ...candidate, phase: "strategy" as const, activeFactionId: candidate.playerFactionId,
      battle: null, pendingEventId: null, pendingDecision: null };
    return listLegalCommands(agendaState, candidate.playerFactionId, rules.siegeRules);
  });
  const withMemory = rules.recaptureMemory ? recordRecaptureMemory(state, result) : result;
  const reconciled = reconcileAntiHegemonyContracts(reconcileAnnexationOffers(reconcileCoercionOffers(
    reconcileCooperationOperations(reconcileSupportContracts(withMemory)))));
  return reconciled.ok ? { ...reconciled, nextState: reconcileInfiltrationState(reconciled.nextState) } : reconciled;
}

/** Returns the same rejection as execution without advancing the caller's state or random stream. */
export function validateCommand(state: GameState, command: GameCommand, options: StepGameOptions = {}): DomainError | null {
  if (state.phase === "ended") return { code: "game-ended" };
  if (state.pendingDecision != null && command.type !== "advisorDecision") return { code: "decision-pending" };
  if (command.type === "march") {
    const plan = prepareMarch(state, command, resolveRules(options));
    return plan.ok ? null : plan.error;
  }
  if (command.type === "developCity" || command.type === "improveCityCommerce" || command.type === "improveCityIrrigation"
    || command.type === "stabilizeCity"
    || command.type === "trainTroops" || command.type === "recruitTroops") {
    const context = prepareCityEconomyAction(state, command);
    return context.ok ? null : context.result.error;
  }
  const result = applyCommand(state, command, createRng(0), resolveRules(options));
  return result.ok ? null : result.error;
}

function applyCommand(
  state: GameState,
  command: GameCommand,
  rng: RngState,
  rules: RuleSet,
): StepGameResult {
  if (state.phase === "ended") {
    return reject({ code: "game-ended" });
  }
  if (state.pendingDecision != null && command.type !== "advisorDecision") return reject({ code: "decision-pending" });
  const { prisonerLoyaltyRules, simulationModelingRules, siegeRules } = rules;
  switch (command.type) {
    case "assignAdvisor":
      return changeAdvisor(state, command.generalId, rng, prisonerLoyaltyRules);
    case "dismissAdvisor":
      return changeAdvisor(state, null, rng, prisonerLoyaltyRules);
    case "setCourtDirective": {
      const player = state.playerFactionId;
      if (state.phase !== "strategy" || state.activeFactionId !== player || state.campaignRules.advisorCourt === undefined) {
        return reject({ code: "advisor-unavailable" });
      }
      if (!validCourtDirective(state, command.directive)) return reject({ code: "invalid-court-directive" });
      const { courtDirective: _old, ...faction } = state.factions[player]!;
      const directive = command.directive;
      return {
        ok: true, nextRng: rng,
        nextState: { ...state, factions: { ...state.factions, [player]: directive === null ? faction : { ...faction, courtDirective: directive } } },
        events: [{ type: "courtDirectiveChanged", factionId: player, directive }],
      };
    }
    case "executeAdvisorOrder":
      if (!advisorActive(state) || state.activeFactionId !== state.playerFactionId || state.phase !== "strategy") {
        return reject({ code: "advisor-unavailable" });
      }
      if (!courtDirectiveAllows(state, command.order)) return reject({ code: "court-directive-prohibits-order" });
      return applyCommand(state, command.order, rng, rules);
    case "proposeAdvisorDecision":
      return proposeAdvisorDecision(state, command.order, command.alternative, command.choices, rng, rules.legacyNestedRules ? LEGACY_DECISION_RULES : rules);
    case "proposeCourtAgendaDecision":
      return proposeCourtAgendaDecision(state, command.agendaItemId, rng, rules.legacyNestedRules ? LEGACY_DECISION_RULES : rules);
    case "advisorDecision":
      return resolveAdvisorDecision(state, command.choice, command.optionId, rng, rules.legacyNestedRules ? LEGACY_DECISION_RULES : rules);
    case "delegateRemaining":
      return state.campaignRules.advisorCourt === undefined || advisorActive(state)
        ? reject({ code: "advisor-unavailable" })
        : approveStrategyPolicy(state, command.policy, rng, true, rules);
    case "approveStrategyPolicy":
      return approveStrategyPolicy(state, command.policy, rng, false, rules);
    case "delegateBattle":
      return delegateBattle(state, rng);
    case "setBattleControl":
      return setBattleControl(state, command.control, command.defenders, rng);
    case "shootBattleUnit":
      return attackBattleUnit(state, command.attackerGeneralId, command.targetGeneralId, rng, true, prisonerLoyaltyRules, simulationModelingRules, rules.battlefieldRules);
    case "moveGeneral":
      return moveGeneral(state, command.sourceCityId, command.targetCityId, command.generalId, rng);
    case "setCitiesDelegation":
      return setCitiesDelegation(state, command.cityIds, command.policy, rng);
    case "declareHostility":
      return applyDiplomaticAction(state, command.type, () => declareHostility(state, command.targetFactionId, rng, simulationModelingRules));
    case "developCity":
      return developCity(state, command.cityId, rng, simulationModelingRules);
    case "improveCityCommerce":
      return improveCityStat(state, command.cityId, "commerce", rng, simulationModelingRules);
    case "improveCityIrrigation":
      return improveCityStat(state, command.cityId, "irrigation", rng, simulationModelingRules);
    case "stabilizeCity":
      return stabilizeCity(state, command.cityId, rng);
    case "trainTroops":
      return trainTroops(state, command.cityId, rng);
    case "recruitTroops":
      return recruitTroops(state, command.cityId, command.count, rng, simulationModelingRules);
    case "transportTroops":
      return transportTroops(state, command.sourceCityId, command.targetCityId, command.count, rng);
    case "setCityDelegation":
      return setCityDelegation(state, command.cityId, command.policy, rng);
    case "setCitySpecialization":
      return setCitySpecialization(state, command.cityId, command.specialization, rng);
    case "searchGeneral":
      return searchGeneral(state, command.cityId, rng);
    case "recruitGeneral":
      return recruitGeneral(state, command, rng);
    case "resolvePrisoner":
      return resolvePrisoner(state, command.generalId, command.disposition, rng, simulationModelingRules);
    case "rewardGeneral":
      return rewardGeneral(state, command.generalId, rng);
    case "designateKeyRetainer":
      return designateKeyRetainer(state, command.generalId, command.role, command.assign !== false, rng);
    case "negotiate":
      return applyDiplomaticAction(state, command.type, () => negotiate(state, command.targetFactionId, command.objective, rng,
        rules.diplomacyRetryCooldown, simulationModelingRules));
    case "breakAlliance":
      return applyDiplomaticAction(state, command.type, () => breakAlliance(state, command.targetFactionId, rng, simulationModelingRules));
    case "sowDiscord":
      return applyDiplomaticAction(state, "negotiate", () => sowDiscord(state, command.debtorFactionId, command.creditorFactionId, rng));
    case "plantInfiltration":
      return applyDiplomaticAction(state, "negotiate", () => plantInfiltration(state, command.targetCityId, rng));
    case "requestSupport":
      return applyDiplomaticAction(state, "support", () => requestSupport(state, command.requestId, command.providerFactionId,
        { gold: command.gold, food: command.food }, rng, command.strategicTargetFactionId));
    case "respondSupport":
      return command.response === "accept"
        ? applyDiplomaticAction(state, "support", () => respondSupport(state, command.requestId, command.response, rng))
        : respondSupport(state, command.requestId, command.response, rng);
    case "fulfillSupport":
      return fulfillSupport(state, command.requestId, rng);
    case "cancelSupport":
      return cancelSupport(state, command.requestId, rng);
    case "requestCooperation": {
      const requesterCommands = listLegalCommands(state, state.activeFactionId, rules.siegeRules);
      const providerState = { ...state, activeFactionId: command.providerFactionId };
      const providerCommands = listCommandsForFaction(providerState, command.providerFactionId, false, rules.siegeRules);
      return applyDiplomaticAction(state, "support", () => requestCooperation(state, command.operationId,
        command.providerFactionId, command.targetFactionId, command.requesterTargetCityId, rng, requesterCommands, providerCommands));
    }
    case "respondCooperation": {
      const legalCommands = listLegalCommands(state, state.activeFactionId, rules.siegeRules);
      const respond = () => respondCooperation(state, command.operationId, command.response, rng, legalCommands);
      return command.response === "accept" ? applyDiplomaticAction(state, "support", respond) : respond();
    }
    case "cancelCooperation":
      return cancelCooperation(state, command.operationId, rng);
    case "requestCoercion":
      return applyDiplomaticAction(state, "support", () => requestCoercion(state, command.offerId, command.targetFactionId, rng));
    case "respondCoercion": {
      const respond = () => respondCoercion(state, command.offerId, command.response, rng);
      return command.response === "accept" ? applyDiplomaticAction(state, "support", respond) : respond();
    }
    case "proposeDiplomaticContract":
      return applyDiplomaticAction(state, "support", () => proposeDiplomaticContract(state, command, rng));
    case "respondDiplomaticContract":
      return respondDiplomaticContract(state, command, rng);
    case "requestAnnexation":
      return applyDiplomaticAction(state, "support", () => requestAnnexation(state, command.offerId, command.targetFactionId, rng));
    case "respondAnnexation": {
      // Annexation consumes the target capital's remaining action points inside the atomic transfer.
      const result = respondAnnexation(state, command.offerId, command.response, rng);
      if (!result.ok || command.response !== "accept") return result;
      const annexation = result.events.find((event) => event.type === "annexationAccepted");
      if (annexation?.type !== "annexationAccepted") return result;
      const end = resolveCampaignEnd(result.nextState, annexation.capitalCityId);
      return end === null ? result : { ...result, nextState: end.state, events: [...result.events, end.event] };
    }
    case "inviteAntiHegemony":
      return applyDiplomaticAction(state, "support", () => inviteAntiHegemony(state, command.invitationId,
        command.inviteeFactionId, command.targetFactionId, rng));
    case "respondAntiHegemonyInvitation": {
      const respond = () => respondAntiHegemonyInvitation(state, command.invitationId, command.response, rng);
      return command.response === "accept" ? applyDiplomaticAction(state, "support", respond) : respond();
    }
    case "leaveAntiHegemonyCoalition":
      return applyDiplomaticAction(state, "support", () => leaveAntiHegemonyCoalition(state, command.coalitionId, rng));
    case "proposeAntiHegemonyRenewal":
      return applyDiplomaticAction(state, "support", () => proposeAntiHegemonyRenewal(state, command.renewalId, command.coalitionId, rng));
    case "respondAntiHegemonyRenewal": {
      const respond = () => respondAntiHegemonyRenewal(state, command.renewalId, command.response, rng);
      return command.response === "accept" ? applyDiplomaticAction(state, "support", respond) : respond();
    }
    case "march":
      return march(state, command, rng, rules);
    case "moveBattleUnit":
      return moveBattleUnit(state, command.generalId, command.destination, rng);
    case "waitBattleUnit":
      return waitBattleUnit(state, command.generalId, rng);
    case "attackBattleUnit":
      return attackBattleUnit(state, command.attackerGeneralId, command.targetGeneralId, rng, false, prisonerLoyaltyRules, simulationModelingRules, rules.battlefieldRules);
    case "useBattleTactic":
      return useBattleTactic(state, command.generalId, command.tactic, command.targetGeneralId, rng, prisonerLoyaltyRules, simulationModelingRules, rules.battlefieldRules);
    case "endBattleTurn":
      return endBattleTurn(state, rng, prisonerLoyaltyRules, simulationModelingRules, siegeRules);
    case "retreatBattle":
      return retreatBattle(state, rng, rules.legacyNestedRules || prisonerLoyaltyRules, simulationModelingRules);
    case "chooseEvent":
      return chooseEvent(state, command.choiceId, rng);
    case "delegatedAction":
      return applyDelegatedAction(state, command.cityId, command.command, rng, rules);
    case "aiAction":
      return applyAiAction(state, command.factionId, command.command, rng, rules);
    case "endTurn":
      return endTurn(state, rng, rules);
  }
}

function changeAdvisor(state: GameState, generalId: GeneralId | null, rng: RngState, prisonerLoyaltyRules = true): StepGameResult {
  const player = state.playerFactionId;
  const faction = state.factions[player]!;
  if (state.campaignRules.advisorCourt === undefined || state.phase !== "strategy" || state.activeFactionId !== player
    || faction.activeAdvisorId === generalId || (generalId !== null && !strategistEligible(state, generalId, player))) {
    return reject({ code: "advisor-unavailable" });
  }
  const remaining = faction.advisorCooldownTurns ?? 0;
  if (generalId !== null && remaining > 0) return reject({ code: "advisor-cooldown", remaining });
  let nextState = setCourtAdvisor(state, generalId, generalId === null ? remaining : 3);
  if (prisonerLoyaltyRules && generalId !== null) {
    const general = nextState.generals[generalId]!;
    if (!general.honoredThisTurn) {
      nextState = {
        ...nextState,
        generals: {
          ...nextState.generals,
          [generalId]: { ...general, loyalty: clamp(general.loyalty + HONOR_LOYALTY_GAIN, 0, 100), honoredThisTurn: true },
        },
      };
    }
  }
  return { ok: true, nextRng: rng, nextState,
    events: [{ type: "advisorChanged", factionId: player, generalId }] };
}

function proposeAdvisorDecision(
  state: GameState, order: AdvisorDecisionOrder, alternative: AdvisorDecisionOrder | undefined,
  choices: Extract<GameCommand, { type: "proposeAdvisorDecision" }> ["choices"], rng: RngState, rules: RuleSet,
  agendaItemId?: string,
): StepGameResult {
  const validChoices = choices === undefined || choices.length >= (agendaItemId === undefined ? 2 : 1) && choices.length <= 4
    && new Set(choices.map(({ id }) => id)).size === choices.length
    && new Set(choices.map(({ order: choiceOrder }) => JSON.stringify(choiceOrder))).size === choices.length
    && equalJson(choices[0]?.order, order)
    && choices.every(({ id, order: choiceOrder }) => id.length > 0 && id.length <= 128
      && courtDirectiveAllows(state, choiceOrder) && applyCommand(state, choiceOrder, rng, rules).ok);
  if (state.phase !== "strategy" || state.activeFactionId !== state.playerFactionId || !advisorActive(state)
    || (agendaItemId === undefined && !canAskAdvisorDecision(state) && !requiresMarchApproval(state, order))
    || !courtDirectiveAllows(state, order) || (alternative !== undefined && !courtDirectiveAllows(state, alternative))
    || !applyCommand(state, order, rng, rules).ok || (alternative !== undefined && !applyCommand(state, alternative, rng, rules).ok)
    || !validChoices) {
    return reject({ code: "decision-unavailable" });
  }
  const faction = state.factions[state.playerFactionId]!;
  const decision = { kind: "strategy" as const, order, ...(alternative === undefined ? {} : { alternative }),
    ...(choices === undefined ? {} : { choices }), ...(agendaItemId === undefined ? {} : { agendaItemId }) };
  return {
    ok: true, nextRng: rng, events: [{ type: "advisorDecisionProposed", factionId: faction.id, decision }],
    nextState: { ...state, pendingDecision: decision, factions: {
      ...state.factions, [faction.id]: { ...faction, lastAdvisorDecisionMonth: absoluteMonth(state.year, state.month) },
    } },
  };
}

function proposeCourtAgendaDecision(state: GameState, agendaItemId: string, rng: RngState, rules: RuleSet): StepGameResult {
  const briefing = state.quarterlyBriefing;
  const item = briefing?.councilAgenda?.find((candidate) => candidate.id === agendaItemId);
  const currentMonth = absoluteMonth(state.year, state.month);
  if (state.councilRulesVersion !== 1 || !advisorActive(state) || state.phase !== "strategy"
    || state.activeFactionId !== state.playerFactionId || item === undefined || item.status !== "open") {
    return reject({ code: "decision-unavailable" });
  }
  if (item.expiresAtMonth < currentMonth) return expireCouncilAgendaItem(state, item.id, rng);
  const choices = item.options.filter(({ order }) => courtDirectiveAllows(state, order)
    && applyCommand(state, order, rng, rules).ok);
  if (choices.length === 0) return expireCouncilAgendaItem(state, item.id, rng);
  return proposeAdvisorDecision(state, choices[0]!.order, undefined, choices, rng, rules, item.id);
}

function expireCouncilAgendaItem(state: GameState, agendaItemId: string, rng: RngState): StepGameResult {
  const nextState = updateCouncilAgendaItem(state, agendaItemId, "expired");
  return { ok: true, nextState, nextRng: rng,
    events: [{ type: "advisorAgendaResolved", factionId: state.playerFactionId, agendaItemId, outcome: "expired" }] };
}

function updateCouncilAgendaItem(
  state: GameState,
  agendaItemId: string,
  status: "resolved" | "ignored" | "expired",
): GameState {
  const briefing = state.quarterlyBriefing;
  if (briefing?.councilAgenda === undefined) return state;
  let changed = false;
  const councilAgenda = briefing.councilAgenda.map((item) => {
    if (item.id !== agendaItemId || item.status !== "open") return item;
    changed = true;
    return { ...item, status };
  });
  return changed ? { ...state, quarterlyBriefing: { ...briefing, councilAgenda } } : state;
}

function resolveAdvisorDecision(
  state: GameState, choice: Extract<GameCommand, { type: "advisorDecision" }>["choice"], optionId: string | undefined,
  rng: RngState, rules: RuleSet,
): StepGameResult {
  const decision = state.pendingDecision;
  if (state.phase !== "strategy" || decision == null) return reject({ code: "decision-unavailable" });
  const nextState = { ...state, pendingDecision: null };
  const player = state.playerFactionId;
  const event = { type: "advisorDecisionResolved" as const, factionId: player, choice,
    ...(choice === "select" && optionId !== undefined ? { optionId } : {}) };
  if (decision.kind === "strategy") {
    if (choice === "decline") {
      const events: DomainEvent[] = [event];
      const ignoredState = decision.agendaItemId === undefined ? nextState : updateCouncilAgendaItem(nextState, decision.agendaItemId, "ignored");
      if (decision.agendaItemId !== undefined) events.push({ type: "advisorAgendaResolved", factionId: player,
        agendaItemId: decision.agendaItemId, outcome: "ignored" });
      return { ok: true, nextState: ignoredState, nextRng: rng, events };
    }
    const option = choice === "delegate" ? decision.choices?.[0]
      : optionId === undefined ? undefined : decision.choices?.find((candidate) => candidate.id === optionId);
    const order = choice === "approve" ? decision.order : choice === "alternative" ? decision.alternative
      : choice === "select" || choice === "delegate" ? option?.order ?? (choice === "delegate" ? decision.order : undefined) : undefined;
    if (order === undefined) return reject({ code: "decision-unavailable" });
    const resolved = { ...event, ...(option?.id === undefined ? {} : { optionId: option.id }) };
    if (!courtDirectiveAllows(nextState, order)) return reject({ code: "court-directive-prohibits-order" });
    const result = applyCommand(nextState, order, rng, rules);
    if (!result.ok) return result;
    const events: DomainEvent[] = [resolved, ...result.events];
    const resolvedState = decision.agendaItemId === undefined ? result.nextState
      : updateCouncilAgendaItem(result.nextState, decision.agendaItemId, "resolved");
    if (decision.agendaItemId !== undefined) events.unshift({ type: "advisorAgendaResolved", factionId: player,
      agendaItemId: decision.agendaItemId, outcome: "resolved", ...(option?.id === undefined ? {} : { optionId: option.id }) });
    return { ...result, nextState: resolvedState, events };
  }
  if (choice !== "release" && choice !== "invite") return reject({ code: "decision-unavailable" });
  if (choice === "release") return { ok: true, nextState, nextRng: rng, events: [event] };
  const generals = { ...nextState.generals };
  const recruited: DomainEvent[] = [];
  for (const id of decision.generalIds) {
    const general = generals[id];
    if (general === undefined || general.factionId !== null || general.loyalty > 55) continue;
    generals[id] = { ...general, factionId: player, loyalty: 60, actedThisTurn: true };
    recruited.push({ type: "generalRecruited", factionId: player, cityId: decision.cityId,
      generalId: id, successChance: 100, roll: 0, goldSpent: 0 });
  }
  return { ok: true, nextState: { ...nextState, generals }, nextRng: rng, events: [event, ...recruited] };
}

function applyDelegatedAction(
  state: GameState,
  cityId: CityId,
  command: FactionActionCommand,
  rng: RngState,
  rules: RuleSet,
): StepGameResult {
  if (state.phase !== "strategy") {
    return reject({ code: "invalid-phase", phase: state.phase });
  }
  const city = state.cities[cityId];
  if (city === undefined) {
    return reject({ code: "city-not-found", cityId });
  }
  if (city.factionId !== state.activeFactionId) {
    return reject({ code: "city-not-owned", cityId, factionId: state.activeFactionId });
  }
  if (city.actedThisTurn) {
    return reject({ code: "city-already-acted", cityId });
  }
  if (city.delegationPolicy === null) {
    return reject({ code: "delegated-action-unavailable", cityId });
  }

  const expected = chooseDelegatedCommand(state, cityId, city.delegationPolicy);
  if (expected === null || !equalJson(expected, command)) {
    return reject({ code: "delegated-action-unavailable", cityId });
  }

  const actionState: GameState = {
    ...state,
    cities: { ...state.cities, [cityId]: { ...city, delegationPolicy: null } },
  };
  const result = applyCommand(actionState, command, rng, rules);
  if (!result.ok) {
    return result;
  }
  return {
    ...result,
    nextState: {
      ...result.nextState,
      cities: {
        ...result.nextState.cities,
        [cityId]: { ...result.nextState.cities[cityId]!, delegationPolicy: city.delegationPolicy },
      },
    },
  };
}

function applyAiAction(
  state: GameState,
  factionId: FactionId,
  command: FactionActionCommand,
  rng: RngState,
  rules: RuleSet,
): StepGameResult {
  if (state.phase !== "strategy" || state.factions[factionId] === undefined || factionId === state.playerFactionId) {
    return reject({ code: "invalid-ai-faction", factionId });
  }
  const aiState = { ...state, activeFactionId: factionId };
  const result = applyCommand(aiState, command, rng, rules);
  if (!result.ok) {
    return result;
  }
  const reports = observeAiActionForFaction(state, factionId, state.playerFactionId, result.events);
  return {
    ...result,
    nextState: { ...result.nextState, activeFactionId: state.playerFactionId },
    ...(reports.length === 0 ? {} : {
      events: [...result.events, ...reports.map((report) => ({ type: "intelligenceReportRecorded" as const, report }))],
    }),
  };
}

function endTurn(
  state: GameState,
  rng: RngState,
  rules: RuleSet,
): StepGameResult {
  const { prisonerLoyaltyRules, simulationModelingRules, advisorBalanceConfig } = rules;
  if (state.phase !== "strategy") {
    return reject({ code: "invalid-phase", phase: state.phase });
  }

  const policy = state.campaignRules.advisorCourt === undefined ? defaultStrategyPolicy(state, state.activeFactionId) : null;
  const plan = policy === null ? null : approveStrategyPolicy(state, policy, rng, false, rules);
  const delegatedActions = state.campaignRules.strategyBriefing === undefined ? resolvePlayerDelegations(state, rng, rules)
    : plan?.ok === true ? { state: plan.nextState, rng: plan.nextRng, events: plan.events } : { state, rng, events: [] };
  const year = delegatedActions.state.month === 12 ? delegatedActions.state.year + 1 : delegatedActions.state.year;
  const month = delegatedActions.state.month === 12 ? 1 : delegatedActions.state.month + 1;
  const currentMonthKey = absoluteMonth(year, month);
  const prunedCarryover = !simulationModelingRules || delegatedActions.state.expeditionCarryover === undefined
    ? undefined
    : Object.fromEntries(
      Object.entries(delegatedActions.state.expeditionCarryover)
        .filter(([, entry]) => currentMonthKey - entry.lastMonthKey <= 1),
    );
  const { expeditionCarryover: _discardCarryover, ...baseNextState } = delegatedActions.state;
  const reconciledContractEvents: DomainEvent[] = [];
  const reconciledContracts = reconcileDiplomaticContracts({ ...delegatedActions.state, year, month }, reconciledContractEvents);
  const expired = expireTruces(reconciledContracts.diplomacy, year, month);
  const nextState: GameState = {
    ...baseNextState,
    ...(reconciledContracts.diplomaticContracts === undefined ? {} : { diplomaticContracts: reconciledContracts.diplomaticContracts }),
    year,
    month,
    phase: "strategy",
    pendingEventId: null,
    triggeredEventIds: [],
    ...(prunedCarryover !== undefined && Object.keys(prunedCarryover).length > 0
      ? { expeditionCarryover: prunedCarryover }
      : {}),
    diplomacy: expired.diplomacy,
    factions: Object.fromEntries(
      Object.entries(delegatedActions.state.factions).map(([factionId, faction]) => [
        factionId,
        { ...faction, diplomacyUsedThisTurn: false, ...(faction.advisorCooldownTurns === undefined ? {} : { advisorCooldownTurns: Math.max(0, faction.advisorCooldownTurns - 1) }) },
      ]),
    ),
    cities: Object.fromEntries(
      Object.entries(delegatedActions.state.cities).map(([cityId, city]) => [cityId, resetCityActions(city)]),
    ),
    generals: Object.fromEntries(
      Object.entries(delegatedActions.state.generals).map(([generalId, general]) => [
        generalId,
        {
          ...general,
          actedThisTurn: false,
          ...(general.rewardedThisTurn ? { rewardedThisTurn: false } : {}),
          ...(general.honoredThisTurn ? { honoredThisTurn: false } : {}),
        },
      ]),
    ),
  };
  const settlement = settleMonthlyEconomy(nextState, undefined, simulationModelingRules, advisorBalanceConfig, delegatedActions.rng.seed);
  const reputationUpdatedState = simulationModelingRules && month % 3 === 1
    ? applyQuarterlyReputationUpdates(settlement.state)
    : settlement.state;
  const loyaltyQuarterly = prisonerLoyaltyRules && month % 3 === 1
    ? applyQuarterlyLoyaltyBonuses(reputationUpdatedState)
    : { state: reputationUpdatedState, events: [] as const };
  const appearances = revealFreeGenerals(loyaltyQuarterly.state);
  const eventCheck = triggerNextEvent(appearances.state);
  const cityEvent = drawCityEvent(eventCheck.state, delegatedActions.rng);

  return {
    ok: true,
    nextState: cityEvent.state,
    nextRng: cityEvent.rng,
    events: [
      ...delegatedActions.events,
      ...expired.events,
      ...settlement.events,
      ...loyaltyQuarterly.events,
      {
        type: "turnAdvanced",
        factionId: state.activeFactionId,
        previousYear: state.year,
        previousMonth: state.month,
        year,
        month,
      },
      ...appearances.events,
      ...eventCheck.events,
      ...cityEvent.events,
    ],
  };
}

function listEventCommands(state: GameState, factionId: FactionId): GameCommand[] {
  if (state.activeFactionId !== factionId || state.pendingEventId === null) {
    return [];
  }
  const gameEvent = state.events.find((event) => event.id === state.pendingEventId);
  return gameEvent?.choices.filter((choice) => eventCostError(state, choice) === null)
    .map((choice) => ({ type: "chooseEvent", choiceId: choice.id })) ?? [];
}

export function eventCostError(state: GameState, choice: EventChoice): DomainError | null {
  if (!choice.costsRequired) return null;
  for (const faction of Object.values(state.factions)) {
    for (const resource of ["gold", "food"] as const) {
      const required = choice.effects.reduce((amount, effect) => {
        const spends = resource === "gold" ? effect.type === "adjustFactionGold" : effect.type === "adjustFactionFood";
        return spends && "factionId" in effect && effect.factionId === faction.id ? amount + Math.max(0, -effect.delta) : amount;
      }, 0);
      if (required > faction[resource]) return { code: resource === "gold" ? "insufficient-gold" : "insufficient-food", required, available: faction[resource] };
    }
  }
  return null;
}

function chooseEvent(state: GameState, choiceId: string, rng: RngState): StepGameResult {
  if (state.phase !== "event" || state.pendingEventId === null) {
    return reject({ code: "event-not-pending" });
  }
  const event = state.events.find((candidate) => candidate.id === state.pendingEventId);
  const choice = event?.choices.find((candidate) => candidate.id === choiceId);
  if (event === undefined || choice === undefined) {
    return reject({ code: "event-choice-not-found", choiceId });
  }

  const costError = eventCostError(state, choice);
  if (costError !== null) return reject(costError);
  let { factions, generals, cities } = state;
  for (const effect of choice.effects) {
    if (effect.type === "adjustFactionGold" || effect.type === "adjustFactionFood") {
      const faction = factions[effect.factionId];
      const resource = effect.type === "adjustFactionGold" ? "gold" : "food";
      if (faction !== undefined) {
        factions = { ...factions, [faction.id]: { ...faction, [resource]: Math.max(0, faction[resource] + effect.delta) } };
      }
    } else if (effect.type === "adjustGeneralLoyalty") {
      const general = generals[effect.generalId];
      if (general !== undefined) {
        generals = { ...generals, [general.id]: { ...general, loyalty: clamp(general.loyalty + effect.delta, 0, 100) } };
      }
    } else {
      const city = cities[effect.cityId];
      const stat = effect.type === "adjustCityMorale" ? "morale" : "commerce";
      if (city !== undefined) {
        cities = { ...cities, [city.id]: { ...city, [stat]: clamp(city[stat] + effect.delta, 0, 100) } };
      }
    }
  }
  const resolvedEventIds = event.trigger.onceOnly && !state.resolvedEventIds.includes(event.id)
    ? [...state.resolvedEventIds, event.id]
    : state.resolvedEventIds;
  const resolved: GameState = {
    ...state,
    ...(event.randomCityId === undefined ? {} : { events: state.events.filter(({ id }) => id !== event.id) }),
    phase: "strategy",
    pendingEventId: null,
    resolvedEventIds,
    factions,
    cities,
    generals,
  };
  const nextEvent = triggerNextEvent(resolved);
  return {
    ok: true,
    nextState: nextEvent.state,
    nextRng: rng,
    events: [
      { type: "eventChoiceResolved", eventId: event.id, choiceId,
        ...(event.randomCityId === undefined ? {} : { cityId: event.randomCityId }),
        ...(choice.resultText === undefined ? {} : { resultText: choice.resultText }) },
      ...nextEvent.events,
    ],
  };
}

function triggerNextEvent(state: GameState): { readonly state: GameState; readonly events: readonly DomainEvent[] } {
  let nextState = state;
  const events: DomainEvent[] = [];
  while (true) {
    const event = [...nextState.events]
      .sort((left, right) => left.id.localeCompare(right.id))
      .find((candidate) => matchesEvent(nextState, candidate));
    if (event === undefined) return { state: nextState, events };

    events.push({ type: "eventTriggered", eventId: event.id, title: event.title });
    const triggeredEventIds = [...nextState.triggeredEventIds, event.id];
    if (event.choices.length > 0) {
      return {
        state: { ...nextState, phase: "event", pendingEventId: event.id, triggeredEventIds },
        events,
      };
    }

    nextState = {
      ...nextState,
      pendingEventId: null,
      triggeredEventIds,
      resolvedEventIds: event.trigger.onceOnly
        ? [...nextState.resolvedEventIds, event.id]
        : nextState.resolvedEventIds,
    };
  }
}

function matchesEvent(state: GameState, event: GameState["events"][number]): boolean {
  if (state.triggeredEventIds.includes(event.id) || (event.trigger.onceOnly && state.resolvedEventIds.includes(event.id))) {
    return false;
  }
  const { trigger } = event;
  if (trigger.minYear !== null && state.year < trigger.minYear) return false;
  if (trigger.maxYear !== null && state.year > trigger.maxYear) return false;
  if (trigger.month !== null && state.month !== trigger.month) return false;
  if (trigger.requiredPlayerFactionId !== null && state.playerFactionId !== trigger.requiredPlayerFactionId) return false;
  if (trigger.requiredCityOwner !== null
    && state.cities[trigger.requiredCityOwner.cityId]?.factionId !== trigger.requiredCityOwner.factionId) return false;
  if (trigger.requiredGeneralInCity !== null) {
    const general = state.generals[trigger.requiredGeneralInCity.generalId];
    if (general === undefined || general.cityId !== trigger.requiredGeneralInCity.cityId) return false;
  }
  return true;
}

/** Projects income, supply and truce expiry without opening an event or advancing the live campaign. */
export function projectStrategyMonth(state: GameState, factionIds: readonly FactionId[]): GameState {
  const year = state.year + Number(state.month === 12);
  const month = state.month % 12 + 1;
  const reconciledContracts = reconcileDiplomaticContracts({ ...state, year, month }, []);
  return settleMonthlyEconomy({
    ...reconciledContracts, year, month, diplomacy: expireTruces(reconciledContracts.diplomacy, year, month).diplomacy,
    cities: Object.fromEntries(Object.entries(state.cities).map(([id, city]) =>
      [id, city.actedThisTurn || city.actionHistoryThisTurn?.length ? resetCityActions(city) : city])),
  }, [...factionIds]).state;
}

function transportTroops(
  state: GameState,
  sourceCityId: CityId,
  targetCityId: CityId,
  count: number,
  rng: RngState,
): StepGameResult {
  const context = getAvailableOwnedCity(state, sourceCityId, "transportTroops", false, count);
  if (!context.ok) return context.result;
  const { city: sourceCity, faction } = context;
  const targetCity = state.cities[targetCityId];
  if (targetCity === undefined) return reject({ code: "city-not-found", cityId: targetCityId });
  if (sourceCityId === targetCityId || !sourceCity.adjacentCityIds.includes(targetCityId)) {
    return reject({ code: "city-not-adjacent", sourceCityId, targetCityId });
  }
  if (targetCity.factionId !== faction.id) {
    return reject({ code: "city-not-owned", cityId: targetCityId, factionId: faction.id });
  }
  if (!Number.isInteger(count) || count < 1_000 || count > MAX_TRANSPORT_TROOPS || count % 1_000 !== 0 || count > sourceCity.troops) {
    return reject({ code: "invalid-troop-count", count });
  }
  if (targetCity.troops + count > MAX_CITY_TROOPS) {
    return reject({ code: "city-troop-capacity-exceeded", cityId: targetCityId, maximum: MAX_CITY_TROOPS });
  }

  return {
    ok: true,
    nextState: {
      ...state,
      cities: {
        ...state.cities,
        [sourceCity.id]: { ...spendCityAction(sourceCity, "transportTroops", count), troops: sourceCity.troops - count },
        [targetCity.id]: { ...targetCity, ...mergeTraining(targetCity, count, sourceCity.training), troops: targetCity.troops + count },
      },
    },
    nextRng: rng,
    events: [{ type: "troopsTransported", sourceCityId, targetCityId, factionId: faction.id, count }],
  };
}

function moveGeneral(
  state: GameState, sourceCityId: CityId, targetCityId: CityId, generalId: GeneralId, rng: RngState,
): StepGameResult {
  if (state.campaignRules.strategy !== "realm") return reject({ code: "realm-command-unavailable" });
  const source = getAvailableOwnedCity(state, sourceCityId, "moveGeneral");
  if (!source.ok) return source.result;
  const target = state.cities[targetCityId];
  if (target === undefined) return reject({ code: "city-not-found", cityId: targetCityId });
  if (!source.city.adjacentCityIds.includes(targetCityId)) return reject({ code: "city-not-adjacent", sourceCityId, targetCityId });
  if (target.factionId !== source.faction.id) return reject({ code: "city-not-owned", cityId: targetCityId, factionId: source.faction.id });
  const general = state.generals[generalId];
  if (general?.cityId !== sourceCityId || general.factionId !== source.faction.id) {
    return reject({ code: "general-not-at-city", generalId, cityId: sourceCityId });
  }
  if (general.actedThisTurn) return reject({ code: "general-already-acted", generalId });
  return {
    ok: true, nextRng: rng,
    nextState: {
      ...state,
      cities: {
        ...state.cities,
        [sourceCityId]: {
          ...spendCityAction(source.city, "moveGeneral"),
          ...(source.city.governorGeneralId === generalId ? { governorGeneralId: null } : {}),
        },
      },
      generals: { ...state.generals, [generalId]: { ...general, cityId: targetCityId, actedThisTurn: true } },
    },
    events: [{ type: "generalMoved", factionId: source.faction.id, sourceCityId, targetCityId, generalId }],
  };
}

function setCitiesDelegation(state: GameState, cityIds: readonly CityId[], policy: DelegationPolicy | null, rng: RngState): StepGameResult {
  if (state.campaignRules.strategy !== "realm") return reject({ code: "realm-command-unavailable" });
  if (cityIds.length === 0 || new Set(cityIds).size !== cityIds.length) return reject({ code: "invalid-city-selection" });
  let nextState = state;
  const events: DomainEvent[] = [];
  for (const cityId of [...cityIds].sort()) {
    const result = setCityDelegation(nextState, cityId, policy, rng);
    if (!result.ok) return result;
    nextState = result.nextState;
    events.push(...result.events);
  }
  return { ok: true, nextState, nextRng: rng, events };
}

function setCityDelegation(
  state: GameState,
  cityId: CityId,
  policy: DelegationPolicy | null,
  rng: RngState,
): StepGameResult {
  if (state.phase !== "strategy") {
    return reject({ code: "invalid-phase", phase: state.phase });
  }
  const city = state.cities[cityId];
  if (city === undefined) {
    return reject({ code: "city-not-found", cityId });
  }
  const faction = state.factions[city.factionId];
  if (faction === undefined) {
    return reject({ code: "faction-not-found", factionId: city.factionId });
  }
  if (city.factionId !== state.activeFactionId) {
    return reject({ code: "city-not-owned", cityId, factionId: state.activeFactionId });
  }

  const delegatedCityIds = new Set(faction.delegatedCityIds);
  if (policy === null) {
    delegatedCityIds.delete(cityId);
  } else {
    delegatedCityIds.add(cityId);
  }
  return {
    ok: true,
    nextState: {
      ...state,
      factions: { ...state.factions, [faction.id]: { ...faction, delegatedCityIds: [...delegatedCityIds].sort() } },
      cities: { ...state.cities, [cityId]: { ...city, delegationPolicy: policy } },
    },
    nextRng: rng,
    events: [{ type: "delegationChanged", cityId, factionId: faction.id, policy }],
  };
}

function setCitySpecialization(
  state: GameState,
  cityId: CityId,
  specialization: CitySpecialization | null,
  rng: RngState,
): StepGameResult {
  if (state.phase !== "strategy") return reject({ code: "invalid-phase", phase: state.phase });
  if (state.campaignRules.strategy !== "realm" || (state.realmEconomyRulesVersion ?? 0) < 4) {
    return reject({ code: "city-specialization-unavailable", cityId });
  }
  if (state.activeFactionId !== state.playerFactionId) return reject({ code: "city-specialization-unavailable", cityId });
  const city = state.cities[cityId];
  if (city === undefined) return reject({ code: "city-not-found", cityId });
  if (city.factionId !== state.activeFactionId) return reject({ code: "city-not-owned", cityId, factionId: state.activeFactionId });

  const hasPendingRequest = city.pendingSpecialization !== undefined;
  const repeatsPendingRequest = hasPendingRequest && city.pendingSpecialization === specialization;
  const repeatsCurrentSelection = !hasPendingRequest && (specialization === null
    ? city.specializationPinned !== true
    : city.specializationPinned === true && city.specialization === specialization);
  if (repeatsPendingRequest || repeatsCurrentSelection) {
    return { ok: true, nextState: state, nextRng: rng, events: [] };
  }
  if (city.specializationChangeMonth === absoluteMonth(state.year, state.month)) {
    return reject({ code: "city-specialization-change-throttled", cityId });
  }

  return {
    ok: true,
    nextState: { ...state, cities: { ...state.cities, [cityId]: {
      ...city, pendingSpecialization: specialization, specializationChangeMonth: absoluteMonth(state.year, state.month),
    } } },
    nextRng: rng,
    events: [{
      type: "citySpecializationScheduled", cityId, factionId: city.factionId, specialization,
      effectiveAtMonth: nextSpecializationApplicationMonth(state),
    }],
  };
}

function searchGeneral(state: GameState, cityId: CityId, rng: RngState): StepGameResult {
  if (state.campaignRules.recruitment === "envoys") return reject({ code: "general-search-unavailable", cityId });
  const context = getAvailableOwnedCity(state, cityId, "searchGeneral");
  if (!context.ok) {
    return context.result;
  }
  const { city, faction } = context;
  const hiddenGenerals = Object.values(state.generals)
    .filter((general) => general.cityId === cityId && isGeneralFree(general) && !general.isKnown)
    .sort((left, right) => left.id.localeCompare(right.id));
  if (hiddenGenerals.length === 0) {
    return reject({ code: "no-hidden-general", cityId });
  }
  if (faction.gold < GENERAL_SEARCH_COST) {
    return reject({ code: "insufficient-gold", required: GENERAL_SEARCH_COST, available: faction.gold });
  }

  const searcher = bestGeneralInCity(state, cityId, faction.id, "intellect");
  if (searcher === undefined) {
    return reject({ code: "no-general-recruiter", cityId });
  }
  const successChance = estimateGeneralSearchSuccessChance(state, cityId)!;
  const random = nextInt(rng, 1, 100);
  const newFaction = { ...faction, gold: faction.gold - GENERAL_SEARCH_COST };
  const nextCities = { ...state.cities, [cityId]: spendCityAction(city, "searchGeneral") };

  const generals = state.campaignRules.strategy === "realm"
    ? { ...state.generals, [searcher.id]: { ...searcher, actedThisTurn: true } } : state.generals;
  if (random.value <= successChance) {
    const general = hiddenGenerals[0]!;
    return {
      ok: true,
      nextState: {
        ...state,
        factions: { ...state.factions, [faction.id]: newFaction },
        cities: nextCities,
        generals: { ...generals, [general.id]: { ...general, isKnown: true } },
      },
      nextRng: random.nextState,
      events: [{
        type: "generalDiscovered", cityId, factionId: faction.id, generalId: general.id,
        roll: random.value, successChance, goldSpent: GENERAL_SEARCH_COST,
      }],
    };
  }

  return {
    ok: true,
    nextState: { ...state, factions: { ...state.factions, [faction.id]: newFaction }, cities: nextCities, generals },
    nextRng: random.nextState,
    events: [{
      type: "generalSearchFailed", cityId, factionId: faction.id,
      roll: random.value, successChance, goldSpent: GENERAL_SEARCH_COST,
    }],
  };
}

function revealFreeGenerals(state: GameState): { readonly state: GameState; readonly events: readonly DomainEvent[] } {
  const arriving = Object.values(state.generals).filter((general) => isGeneralFree(general) && !general.isKnown
    && isAppearanceDue(general.appearance, state)).sort((left, right) => left.id.localeCompare(right.id));
  if (arriving.length === 0) return { state, events: [] };
  const generals = { ...state.generals };
  const events: DomainEvent[] = [];
  for (const general of arriving) {
    generals[general.id] = { ...general, isKnown: true };
    if (state.cities[general.cityId]?.factionId === state.playerFactionId) {
      events.push({ type: "generalAppeared", generalId: general.id, cityId: general.cityId });
    }
  }
  return { state: { ...state, generals }, events };
}

function recruitmentChance(state: GameState, recruiter: General, general: General, bonus: number): number {
  return clamp(40 + Math.floor(recruiter.stats.charisma / 2) + traitBonus(state, recruiter, "recruitment")
    - Math.floor(general.loyalty / 3) + bonus, 10, 90);
}

function recruitmentAffinity(state: GameState, envoy: General, candidate: General): number {
  if (state.campaignRules.recruitment !== "envoys") return 0;
  const statDistance = Math.abs(envoy.stats.might - candidate.stats.might) + Math.abs(envoy.stats.intellect - candidate.stats.intellect);
  return 10 - Math.floor(statDistance / 10);
}

/** Validates an offer and explains its odds without drawing from the campaign RNG. */
export function previewGeneralRecruitment(state: GameState, { cityId, generalId, offer }: RecruitGeneralCommand) {
  const envoys = state.campaignRules.recruitment === "envoys";
  const context = getAvailableOwnedCity(state, cityId, "recruitGeneral", envoys);
  if (!context.ok) return context.result;
  const { city, faction } = context;
  const general = state.generals[generalId];
  if (general === undefined) return reject({ code: "general-not-found", generalId });
  if (general.cityId !== cityId || !isGeneralFree(general) || !general.isKnown) {
    return reject({ code: "general-not-recruitable", generalId });
  }
  if (offer !== undefined && (!envoys || !recruitmentTerms.includes(offer.terms))) {
    return reject({ code: "invalid-recruitment-offer", cityId });
  }
  const terms = recruitmentOffers[offer?.terms ?? "standard"];
  const recruiter = offer === undefined ? bestGeneralInCity(state, cityId, faction.id, "charisma") : state.generals[offer.envoyId];
  if (offer !== undefined && (recruiter?.cityId !== cityId
    || recruiter.factionId !== faction.id || recruiter.actedThisTurn)) return reject({ code: "invalid-recruitment-offer", cityId });
  if (recruiter === undefined) return reject({ code: "no-general-recruiter", cityId });
  if (faction.gold < terms.gold) return reject({ code: "insufficient-gold", required: terms.gold, available: faction.gold });

  const affinity = recruitmentAffinity(state, recruiter, general);
  const successChance = recruitmentChance(state, recruiter, general, affinity + terms.chanceBonus);
  return { ok: true as const, city, faction, general, recruiter, terms, successChance, affinity };
}

function recruitGeneral(state: GameState, command: RecruitGeneralCommand, rng: RngState): StepGameResult {
  const plan = previewGeneralRecruitment(state, command);
  if (!plan.ok) return plan;
  const { city, faction, general, recruiter, terms, successChance } = plan;
  const { cityId, generalId } = command;
  const envoys = state.campaignRules.recruitment === "envoys";
  const random = nextInt(rng, 1, 100);
  const newFaction = { ...faction, gold: faction.gold - terms.gold };
  const nextCities = { ...state.cities, [cityId]: spendCityAction(city, "recruitGeneral") };
  const details = { cityId, factionId: faction.id, generalId, roll: random.value, successChance, goldSpent: terms.gold,
    ...(envoys ? { envoyId: recruiter.id } : {}) };
  const generals = state.campaignRules.strategy === "realm" || envoys
    ? { ...state.generals, [recruiter.id]: { ...recruiter, actedThisTurn: true } } : state.generals;
  if (random.value <= successChance) {
    return {
      ok: true,
      nextState: {
        ...state,
        factions: { ...state.factions, [faction.id]: newFaction },
        cities: nextCities,
        generals: {
          ...generals,
          [general.id]: {
            ...general,
            factionId: faction.id,
            loyalty: Math.max(general.loyalty, terms.loyalty),
            actedThisTurn: true,
          },
        },
      },
      nextRng: random.nextState,
      events: [{ type: "generalRecruited", ...details }],
    };
  }

  return {
    ok: true,
    nextState: { ...state, factions: { ...state.factions, [faction.id]: newFaction }, cities: nextCities, generals },
    nextRng: random.nextState,
    events: [{ type: "generalRecruitmentFailed", ...details }],
  };
}

function prepareMarch(state: GameState, command: Extract<GameCommand, { type: "march" }>, rules: RuleSet) {
  const { sourceCityId, targetCityId, generalId, troops, wings, reinforcements } = command;
  const { simulationModelingRules, siegeRules } = rules;
  const context = getAvailableOwnedCity(state, sourceCityId, "march", state.campaignRules.strategyBriefing !== undefined, troops);
  if (!context.ok) {
    return context.result;
  }
  const { city: sourceCity, faction } = context;
  const targetCity = state.cities[targetCityId];
  if (targetCity === undefined) {
    return reject({ code: "city-not-found", cityId: targetCityId });
  }
  if (!sourceCity.adjacentCityIds.includes(targetCityId)) {
    return reject({ code: "city-not-adjacent", sourceCityId, targetCityId });
  }
  if (targetCity.factionId === faction.id || relationBetween(state.diplomacy, faction.id, targetCity.factionId) !== "hostile") {
    return reject({ code: "target-not-hostile", targetCityId });
  }
  if (isAntiHegemonyNonAggressionActive(state, faction.id, targetCity.factionId)) {
    return reject({ code: "anti-hegemony-contract-unavailable", reason: "relationship" });
  }
  const coercionRestraint = coercionHostilityError(state, faction.id, targetCity.factionId);
  if (coercionRestraint !== null) return reject(coercionRestraint);
  const commitment = siegeRules ? planMarchCommitment(state, sourceCityId, troops, true) : null;
  if (siegeRules) {
    if (commitment === null || !commitment.ok || !sameTroopSplit(commitment.reinforcements, reinforcements ?? [])) {
      return reject({ code: "invalid-army-size", troops });
    }
  } else if ((reinforcements?.length ?? 0) > 0
    || !Number.isInteger(troops) || troops < 1_000 || troops > maximumMarchTroops(state) || troops % 1_000 !== 0 || troops > sourceCity.troops) {
    return reject({ code: "invalid-army-size", troops });
  }
  const sourceTroops = commitment?.ok ? commitment.sourceTroops : troops;
  const muster = commitment?.ok ? commitment.reinforcements : [];
  const general = state.generals[generalId];
  if (general === undefined || general.factionId !== faction.id || general.cityId !== sourceCityId) {
    return reject({ code: "general-not-at-city", generalId, cityId: sourceCityId });
  }
  if (general.actedThisTurn) {
    return reject({ code: "general-already-acted", generalId });
  }
  const realm = state.campaignRules.strategy === "realm";
  const tactics = state.campaignRules.tactics;
  const foodCost = estimateMarchFoodCost(state, sourceCityId, targetCityId, troops, simulationModelingRules);
  const attackerLine = [{ generalId, troops: troops - (wings ?? []).reduce((sum, unit) => sum + unit.troops, 0) }, ...(wings ?? [])];
  if (wings !== undefined && (tactics === undefined || !validAttackerLine(state, attackerLine, sourceCity))) {
    return reject({ code: "invalid-formation" });
  }
  if (faction.food < foodCost) return reject({ code: "insufficient-food", required: foodCost, available: faction.food });
  if (targetCity.troops <= 0 && !realm) {
    return reject({ code: "city-garrison-empty", cityId: targetCityId });
  }
  const defendingGeneral = Object.values(state.generals)
    .filter((candidate) => candidate.factionId === targetCity.factionId && candidate.cityId === targetCityId && isGeneralActive(candidate))
    .sort((left, right) => right.stats.might - left.stats.might || left.id.localeCompare(right.id))[0];
  if (defendingGeneral === undefined && !realm) {
    return reject({ code: "no-defending-general", cityId: targetCityId });
  }

  return { ok: true as const, sourceCity, targetCity, faction, general, realm, tactics, foodCost,
    sourceTroops, muster, attackerLine, defendingGeneral };
}

function march(
  state: GameState,
  command: Extract<GameCommand, { type: "march" }>,
  rng: RngState,
  rules: RuleSet,
): StepGameResult {
  const plan = prepareMarch(state, command, rules);
  if (!plan.ok) return plan;
  const { sourceCityId, targetCityId, troops } = command;
  const { prisonerLoyaltyRules, battleObjectiveRules, simulationModelingRules } = rules;
  const { sourceCity, targetCity, faction, general, realm, tactics, foodCost,
    sourceTroops, muster, attackerLine, defendingGeneral } = plan;
  const excessHops = simulationModelingRules ? expeditionSupplyExcessHops(state, faction.id, sourceCityId) : 0;
  const carryoverMonths = simulationModelingRules ? activeCarryoverMonths(state, faction.id, targetCityId) : 0;
  const carryoverMoralePenalty = carryoverMonths * MODELING_CONFIG.combat.expeditionSupply.carryoverMoralePenaltyPerMonth;
  const attackerInitialMorale = simulationModelingRules ? Math.max(1, sourceCity.morale - carryoverMoralePenalty) : sourceCity.morale;
  const baseDefenderInitialMorale = !simulationModelingRules
    ? targetCity.morale
    : targetCity.isSupplied
      ? Math.max(1, targetCity.morale)
      : Math.max(1, targetCity.morale - carryoverMoralePenalty);
  const infiltration = targetCity.troops > 0 ? infiltrationForBattle(state, faction.id, targetCityId) : undefined;
  const infiltrationMoraleLoss = infiltration === undefined ? 0
    : Math.min(infiltration.defenderMoralePenalty, Math.max(0, baseDefenderInitialMorale - 1));
  const defenderInitialMorale = Math.max(1, baseDefenderInitialMorale - infiltrationMoraleLoss);
  const defender: General = defendingGeneral ?? {
    id: `garrison_${targetCityId}` as GeneralId, name: "수비대", cityId: targetCityId,
    factionId: targetCity.factionId, isKnown: true, actedThisTurn: false, traitId: null,
    stats: { might: 53, intellect: 45, charisma: 50 }, birthYear: state.year - 28, loyalty: 100,
  };
  const kind = tactics?.roadKinds[[sourceCityId, targetCityId].sort().join(":")] ?? "plain";
  const layouts = tactics?.layouts.filter((layout) => layout.kind === kind) ?? [];
  const terrainRoll = nextInt(rng, 0, tactics === undefined ? 2 : layouts.length - 1);
  const layout = layouts[terrainRoll.value];
  const defenderLine = layout === undefined ? [] : autoDefenseLine(state, targetCity, defender);
  const battleId = `battle_${state.year}_${state.month}_${sourceCityId}_${targetCityId}_${rng.cursor}` as BattleId;
  const formationObjective = layout === undefined
    ? undefined
    : battleObjectiveRules
      ? layout.objective
      : (() => {
        const legacyOutpost = layout.objectives?.find((entry) => !entry.isVictoryObjective);
        return legacyOutpost === undefined ? layout.objective : { q: legacyOutpost.q, r: legacyOutpost.r };
      })();
  const battle: BattleState = {
    id: battleId,
    sourceCityId,
    targetCityId,
    attackerFactionId: faction.id,
    defenderFactionId: targetCity.factionId,
    activeFactionId: faction.id,
    attackerGeneralId: general.id,
    defenderGeneralId: defender.id,
    ...(layout === undefined ? {} : {
      formation: {
        kind,
        objective: formationObjective!,
        control: "pending" as const,
        attackerHeld: false,
        ...(layout.stronghold === undefined ? {} : { stronghold: layout.stronghold }),
        ...(battleObjectiveRules && layout.objectives !== undefined ? { objectives: layout.objectives } : {}),
      },
    }),
    ...(defendingGeneral === undefined ? { garrisonDefender: true as const } : {}),
    initialAttackerTroops: troops,
    initialDefenderTroops: targetCity.troops,
    ...(muster.length === 0 ? {} : { musterContributions: [{ cityId: sourceCityId, troops: sourceTroops }, ...muster] }),
    ...(excessHops > 0 ? { expeditionExcessHops: excessHops } : {}),
    ...(carryoverMonths > 0 ? { carryoverMonths } : {}),
    round: 1,
    tiles: layout === undefined ? createBattleTiles(terrainRoll.value) : layoutTiles(layout),
    units: layout !== undefined ? {
      ...fieldUnits(attackerLine, sourceCity, layout.attacker, attackerInitialMorale),
      ...fieldUnits(defenderLine, targetCity, layout.defender, defenderInitialMorale),
    } : {
      [general.id]: {
        generalId: general.id,
        factionId: faction.id,
        troops,
        morale: attackerInitialMorale,
        ...(sourceCity.training === undefined ? {} : { training: sourceCity.training }),
        position: { q: 0, r: 2 },
        actedThisRound: false,
        confusedUntilRound: null,
      },
      [defender.id]: {
        generalId: defender.id,
        factionId: targetCity.factionId,
        troops: targetCity.troops,
        morale: defenderInitialMorale,
        ...(targetCity.training === undefined ? {} : { training: targetCity.training }),
        position: { q: 4, r: 2 },
        actedThisRound: false,
        confusedUntilRound: null,
      },
    },
  };
  const commanderLoyalty = prisonerLoyaltyRules && general.id !== faction.rulerGeneralId && !general.honoredThisTurn
    ? { loyalty: clamp(general.loyalty + HONOR_LOYALTY_GAIN, 0, 100), honoredThisTurn: true }
    : {};
  const marchGeneralIds = new Set(attackerLine.map(({ generalId: id }) => id));
  const updatedSourceCity = {
    ...spendCityAction(sourceCity, "march", troops),
    troops: sourceCity.troops - sourceTroops,
    ...(sourceCity.governorGeneralId != null && marchGeneralIds.has(sourceCity.governorGeneralId) ? { governorGeneralId: null } : {}),
  };
  const started = {
    ok: true,
    nextState: {
      ...state,
      ...(infiltration === undefined ? {} : { infiltrationOperations: (state.infiltrationOperations ?? [])
        .filter((operation) => operation.operationId !== infiltration.operationId) }),
      phase: "battle",
      battle,
      ...(realm ? { factions: { ...state.factions, [faction.id]: { ...faction, food: faction.food - foodCost } } } : {}),
      cities: {
        ...state.cities,
        ...Object.fromEntries(muster.map((entry) => {
          const contributor = state.cities[entry.cityId]!;
          return [entry.cityId, { ...contributor, troops: contributor.troops - entry.troops }];
        })),
        [sourceCity.id]: updatedSourceCity,
      },
      generals: {
        ...state.generals,
        [general.id]: { ...general, ...commanderLoyalty, actedThisTurn: true },
        [defender.id]: { ...defender, actedThisTurn: layout === undefined ? true : defender.actedThisTurn },
        ...(layout === undefined ? {} : Object.fromEntries(attackerLine.slice(1).map(({ generalId: id }) =>
          [id, { ...state.generals[id]!, actedThisTurn: true }]))),
      },
    },
    nextRng: terrainRoll.nextState,
    events: [
      ...(infiltrationMoraleLoss > 0 ? [{ type: "infiltrationEffectApplied" as const,
        targetCityId, attackerFactionId: faction.id, defenderMoraleLoss: infiltrationMoraleLoss }] : []),
      {
      type: "battleStarted",
      battleId,
      sourceCityId,
      targetCityId,
      attackerFactionId: faction.id,
      defenderFactionId: targetCity.factionId,
      attackerGeneralId: general.id,
      defenderGeneralId: defender.id,
      attackerTroops: troops,
      defenderTroops: targetCity.troops,
    }],
  } satisfies StepGameResult;
  if (!realm || targetCity.troops > 0) return started;
  return finishRoutedBattle(started.nextState, started.nextRng, started.events, battle, true, faction.id, targetCity.factionId, "empty", prisonerLoyaltyRules, simulationModelingRules);
}

function validAttackerLine(state: GameState, units: readonly BattleAssignment[], city: City): boolean {
  return units.length <= 3 && new Set(units.map(({ generalId }) => generalId)).size === units.length
    && units.every(({ generalId, troops }) => {
      const general = state.generals[generalId];
      return Number.isInteger(troops) && troops >= 1_000 && troops % 1_000 === 0
        && general?.cityId === city.id && general.factionId === city.factionId && !general.actedThisTurn;
    });
}

function autoDefenseLine(state: GameState, city: City, fallback: General): readonly BattleAssignment[] {
  const take = Math.max(1, Math.min(3, Math.floor(city.troops / 1_000)));
  const officers = Object.values(state.generals).filter((general) => general.cityId === city.id && general.factionId === city.factionId)
    .sort((a, b) => b.stats.might - a.stats.might || a.id.localeCompare(b.id)).slice(0, take);
  return splitDefense(city.troops, officers.length === 0 ? [fallback.id] : officers.map(({ id }) => id));
}

function splitDefense(total: number, officers: readonly GeneralId[]): readonly BattleAssignment[] {
  const share = Math.floor(total / officers.length);
  return officers.map((generalId, index) => ({ generalId, troops: index === 0 ? total - share * (officers.length - 1) : share }));
}

function fieldUnits(line: readonly BattleAssignment[], city: City, positions: readonly HexCoordinate[], moraleOverride?: number): Record<string, BattleUnit> {
  return Object.fromEntries(line.map(({ generalId, troops }, index) => [generalId, {
    generalId, factionId: city.factionId, troops, position: positions[index]!, morale: Math.max(1, moraleOverride ?? city.morale),
    ...(city.training === undefined ? {} : { training: city.training }),
    actedThisRound: false, confusedUntilRound: null,
  }]));
}

function layoutTiles(layout: BattlefieldLayout): BattleState["tiles"] {
  const terrain = new Map(layout.terrain.map((tile) => [coordinateKey(tile), tile.terrain]));
  return Array.from({ length: 49 }, (_, index) => {
    const position = { q: index % 7, r: Math.floor(index / 7) };
    return { position, terrain: terrain.get(coordinateKey(position)) ?? "plain" };
  });
}

function canDelegateBattle(state: GameState, factionId: FactionId): boolean {
  return state.phase === "battle" && factionId === state.playerFactionId
    && state.battle?.activeFactionId === factionId && state.battle.formation?.control === "manual"
    && (state.battle.attackerFactionId === factionId || state.battle.defenderFactionId === factionId);
}

function delegateBattle(state: GameState, rng: RngState): StepGameResult {
  const battle = state.battle;
  if (battle === null || battle.formation === undefined || !canDelegateBattle(state, state.playerFactionId)) {
    return reject({ code: "invalid-formation" });
  }
  return {
    ok: true,
    nextRng: rng,
    nextState: { ...state, battle: { ...battle, formation: { ...battle.formation, control: "automatic" } } },
    events: [{ type: "battleDelegated", battleId: battle.id, factionId: state.playerFactionId }],
  };
}

function setBattleControl(
  state: GameState, control: BattleControl, defenders: readonly GeneralId[] | undefined, rng: RngState,
): StepGameResult {
  const battle = state.battle;
  const formation = battle?.formation;
  if (battle === null || formation === undefined || formation.control !== "pending") return reject({ code: "invalid-formation" });
  if (control === "manual" && state.playerFactionId !== battle.attackerFactionId && state.playerFactionId !== battle.defenderFactionId) {
    return reject({ code: "invalid-formation" });
  }
  const target = state.cities[battle.targetCityId]!;
  let units = battle.units;
  let defenderGeneralId = battle.defenderGeneralId;
  if (defenders !== undefined) {
    if (state.playerFactionId !== battle.defenderFactionId || battle.garrisonDefender || defenders.length === 0
      || defenders.length > Math.min(3, Math.max(1, Math.floor(target.troops / 1_000)))
      || new Set(defenders).size !== defenders.length || defenders.some((id) =>
        state.generals[id]?.cityId !== target.id || state.generals[id]?.factionId !== target.factionId)) {
      return reject({ code: "invalid-formation" });
    }
    const slots = state.campaignRules.tactics!.layouts.find((layout) => layout.kind === formation.kind)!.defender;
    units = {
      ...Object.fromEntries(Object.entries(units).filter(([, unit]) => unit.factionId === battle.attackerFactionId)),
      ...fieldUnits(splitDefense(target.troops, defenders), target, slots),
    };
    defenderGeneralId = defenders[0]!;
  }
  const generals = { ...state.generals };
  for (const unit of Object.values(units)) {
    if (unit.factionId === battle.defenderFactionId) {
      generals[unit.generalId] = { ...generals[unit.generalId]!, actedThisTurn: true };
    }
  }
  return {
    ok: true, nextRng: rng,
    nextState: { ...state, generals, battle: { ...battle, defenderGeneralId, units, formation: { ...formation, control } } },
    events: [{ type: "battleDeploymentConfirmed", battleId: battle.id, control }],
  };
}

function createBattleTiles(variant: number): BattleState["tiles"] {
  const terrainByPosition = new Map<string, BattleTerrain>();
  const layouts: readonly (readonly [HexCoordinate, BattleTerrain])[][] = [
    [[{ q: 1, r: 1 }, "forest"], [{ q: 3, r: 3 }, "forest"], [{ q: 2, r: 1 }, "hill"], [{ q: 2, r: 3 }, "river"]],
    [[{ q: 1, r: 3 }, "forest"], [{ q: 3, r: 1 }, "forest"], [{ q: 2, r: 0 }, "hill"], [{ q: 2, r: 4 }, "river"]],
    [[{ q: 1, r: 2 }, "forest"], [{ q: 3, r: 2 }, "forest"], [{ q: 2, r: 1 }, "river"], [{ q: 2, r: 3 }, "hill"]],
  ];
  for (const [position, terrain] of layouts[variant]!) {
    terrainByPosition.set(coordinateKey(position), terrain);
  }
  return Array.from({ length: BATTLE_MAP_SIZE * BATTLE_MAP_SIZE }, (_, index) => {
    const position = { q: Math.floor(index / BATTLE_MAP_SIZE), r: index % BATTLE_MAP_SIZE };
    const terrain = coordinateKey(position) === "4,2"
      ? "fort"
      : terrainByPosition.get(coordinateKey(position)) ?? "plain";
    return { position, terrain };
  });
}

function moveBattleUnit(
  state: GameState,
  generalId: GeneralId,
  destination: HexCoordinate,
  rng: RngState,
): StepGameResult {
  const context = getActiveBattleUnit(state, generalId);
  if ("result" in context) {
    return context.result;
  }
  const { battle, unit } = context;
  const reachable = reachableBattlePositions(state, battle, unit);
  if (!reachable.some((position) => position.q === destination.q && position.r === destination.r)) {
    return reject({ code: "battle-destination-invalid", destination });
  }
  const movedUnit: BattleUnit = { ...unit, position: destination, actedThisRound: true };
  const nextBattle: BattleState = { ...battle, units: { ...battle.units, [generalId]: movedUnit } };
  return {
    ok: true,
    nextState: { ...state, battle: nextBattle },
    nextRng: rng,
    events: [{ type: "battleUnitMoved", battleId: battle.id, generalId, from: unit.position, to: destination }],
  };
}

function waitBattleUnit(
  state: GameState,
  generalId: GeneralId,
  rng: RngState,
): StepGameResult {
  const context = getActiveBattleUnit(state, generalId);
  if ("result" in context) {
    return context.result;
  }
  const { battle, unit } = context;
  return {
    ok: true,
    nextState: {
      ...state,
      battle: { ...battle, units: { ...battle.units, [generalId]: { ...unit, actedThisRound: true } } },
    },
    nextRng: rng,
    events: [{ type: "battleUnitWaited", battleId: battle.id, generalId }],
  };
}

function expectedAttackMoraleLoss(
  battle: BattleState,
  attacker: BattleUnit,
  target: BattleUnit,
  casualties: number,
  ranged: boolean,
): number {
  const { shakenThreshold, collapseExtraMoraleDamageMultiplier } = MODELING_CONFIG.combat.moraleCohesion;
  const baseMoraleLoss = Math.max(1, battleMoraleLoss(casualties, target.training));
  const targetCollapseMultiplier = target.morale < shakenThreshold ? collapseExtraMoraleDamageMultiplier : 1;
  const envelopment = ranged ? { kind: "none" as const } : analyzeEnvelopment(battle, target.position, attacker.factionId);
  const envelopmentMoraleShock = envelopment.kind === "surround"
    ? MODELING_CONFIG.combat.envelopment.surround.moraleShock
    : envelopment.kind === "flank"
      ? MODELING_CONFIG.combat.envelopment.flank.moraleShock
      : 0;
  return Math.ceil(baseMoraleLoss * targetCollapseMultiplier) + envelopmentMoraleShock;
}

function attackBattleUnit(
  state: GameState,
  attackerGeneralId: GeneralId,
  targetGeneralId: GeneralId,
  rng: RngState,
  ranged = false,
  prisonerLoyaltyRules = true,
  simulationModelingRules = true,
  battlefieldRules = true,
): StepGameResult {
  const context = getActiveBattleUnit(state, attackerGeneralId);
  if ("result" in context) {
    return context.result;
  }
  const { battle, unit: attacker } = context;
  const targetError = battleTargetError(battle, attacker, targetGeneralId, ranged ? "shootBattleUnit" : "attackBattleUnit");
  if (targetError !== null) return reject(targetError);
  const target = battle.units[targetGeneralId]!;

  const attackerGeneral = state.generals[attackerGeneralId]!;
  const targetTerrain = battle.tiles.find((tile) => coordinateKey(tile.position) === coordinateKey(target.position))?.terrain ?? "plain";
  const riverExposed = crossingRiverExposed(state, battle, targetTerrain, battlefieldRules);
  const defense = battleTileDefense(battle, target.position, targetTerrain, riverExposed);
  const rangedExposure = ranged && riverExposed ? MODELING_CONFIG.combat.geopolitics.crossing.riverRangedVulnerability : 1;

  let casualties: number;
  let moraleLoss: number;
  let counterCasualties: number;
  let counterMoraleLoss: number;
  let rollValue: number;
  let nextRng: RngState;

  if (!simulationModelingRules) {
    const legacyRoll = nextInt(rng, 80, 120);
    rollValue = legacyRoll.value;
    nextRng = legacyRoll.nextState;
    const melee = Math.floor(attacker.troops * (50 + attackerGeneral.stats.might) / 1_000);
    const baseCasualties = ranged ? Math.floor(melee * 0.65) : melee;
    casualties = Math.min(target.troops, Math.max(ranged ? 65 : 100, Math.floor(baseCasualties * legacyRoll.value / 100 * defense * trainingDamageMultiplier(attacker.training))));
    moraleLoss = Math.max(1, battleMoraleLoss(casualties, target.training));
    counterCasualties = ranged ? 0 : battleCounterCasualties(state, battle, attacker, target, casualties, false);
    counterMoraleLoss = battleMoraleLoss(counterCasualties, attacker.training);
  } else {
    const frictionRoll = nextFrictionMultiplier(rng, attacker.training, battleUnitUnstable(state, battle, attacker));
    rollValue = Math.round(frictionRoll.value * 100);
    nextRng = frictionRoll.nextState;
    const envelopment = ranged ? { kind: "none" as const, directions: 0 } : analyzeEnvelopment(battle, target.position, attacker.factionId);
    const envelopmentDamageMultiplier = 1 + (envelopment.kind === "surround"
      ? MODELING_CONFIG.combat.envelopment.surround.damageBonus
      : envelopment.kind === "flank"
        ? MODELING_CONFIG.combat.envelopment.flank.damageBonus
        : 0);
    const supplyMultiplier = expeditionEfficiencyMultiplier(battle, attacker.factionId);
    casualties = calculateBattleAttackCasualties(
      attacker.troops,
      attackerGeneral.stats.might,
      attacker.morale,
      target.troops,
      targetTerrain,
      defense,
      frictionRoll.value,
      ranged,
      attacker.training,
      envelopmentDamageMultiplier,
      supplyMultiplier,
      rangedExposure,
    );
    moraleLoss = expectedAttackMoraleLoss(battle, attacker, target, casualties, ranged);
    counterCasualties = ranged ? 0 : battleCounterCasualties(state, battle, attacker, target, casualties, true, battlefieldRules);
    const { shakenThreshold, collapseExtraMoraleDamageMultiplier } = MODELING_CONFIG.combat.moraleCohesion;
    const baseCounterMoraleLoss = battleMoraleLoss(counterCasualties, attacker.training);
    const attackerCollapseMultiplier = attacker.morale < shakenThreshold ? collapseExtraMoraleDamageMultiplier : 1;
    counterMoraleLoss = counterCasualties === 0 ? 0 : Math.ceil(baseCounterMoraleLoss * attackerCollapseMultiplier);
  }
  const updatedBattle: BattleState = {
    ...battle,
    units: {
      ...battle.units,
      [attackerGeneralId]: { ...attacker, actedThisRound: true,
        troops: attacker.troops - counterCasualties, morale: Math.max(0, attacker.morale - counterMoraleLoss) },
      [targetGeneralId]: {
        ...target,
        troops: target.troops - casualties,
        morale: Math.max(0, target.morale - moraleLoss),
      },
    },
  };
  const event: DomainEvent = {
    type: "battleAttackResolved",
    battleId: battle.id,
    attackerGeneralId,
    targetGeneralId,
    casualties,
    moraleLoss,
    roll: rollValue,
    ...(ranged ? { ranged: true as const } : {}),
    ...(counterCasualties === 0 ? {} : { counterCasualties, counterMoraleLoss }),
  };
  const nextState = { ...state, battle: updatedBattle };
  return resolveRoutedBattle(nextState, nextRng, [event], prisonerLoyaltyRules, simulationModelingRules) ?? {
    ok: true,
    nextState,
    nextRng,
    events: [event],
  };
}

function battleCounterCasualties(
  state: GameState,
  battle: BattleState,
  attacker: BattleUnit,
  target: BattleUnit,
  casualties: number,
  simulationModelingRules = true,
  battlefieldRules = true,
): number {
  const survivors = target.troops - casualties;
  const expectedMoraleLoss = simulationModelingRules
    ? expectedAttackMoraleLoss(battle, attacker, target, casualties, false)
    : battleMoraleLoss(casualties, target.training);
  if (battle.formation?.stronghold === undefined || survivors <= 0 || target.morale <= expectedMoraleLoss
    || target.confusedUntilRound === battle.round) return 0;
  const terrain = battle.tiles.find((tile) => coordinateKey(tile.position) === coordinateKey(attacker.position))?.terrain ?? "plain";
  const riverExposed = crossingRiverExposed(state, battle, terrain, battlefieldRules);
  const might = state.generals[target.generalId]!.stats.might;
  if (!simulationModelingRules) {
    return Math.min(attacker.troops, Math.floor(survivors * (50 + might) / 1_000 * 0.35 * battleTileDefense(battle, attacker.position, terrain, riverExposed) * trainingDamageMultiplier(target.training)));
  }
  const effectiveSurvivors = effectiveLanchesterTroops(survivors, lanchesterAlpha(terrain, false));
  const cohesion = moraleCohesionMultiplier(target.morale);
  const supplyMultiplier = expeditionEfficiencyMultiplier(battle, target.factionId);
  return Math.min(
    attacker.troops,
    Math.floor(effectiveSurvivors * (50 + might) / 1_000 * 0.35 * battleTileDefense(battle, attacker.position, terrain, riverExposed) * trainingDamageMultiplier(target.training) * cohesion * supplyMultiplier),
  );
}

function battleTileDefense(battle: BattleState, position: HexCoordinate, terrain: BattleTerrain, riverExposed = false): number {
  const base = riverExposed ? MODELING_CONFIG.combat.geopolitics.crossing.riverDefenseMultiplier : terrainDefense(terrain);
  return isTacticalOutpost(battle.formation, position) ? Math.min(base, 0.85) : base;
}

function terrainDefense(terrain: BattleTerrain): number {
  switch (terrain) {
    case "forest": return 0.82;
    case "hill": return 0.76;
    case "river": return 0.9;
    case "fort": return 0.7;
    case "plain": return 1;
  }
}

function calculateBattleAttackCasualties(
  attackerTroops: number,
  attackerMight: number,
  attackerMorale: number,
  targetTroops: number,
  targetTerrain: BattleTerrain,
  defenseMultiplier: number,
  frictionMultiplier: number,
  ranged = false,
  training?: number,
  envelopmentDamageMultiplier = 1,
  supplyEfficiencyMultiplier = 1,
  rangedExposureMultiplier = 1,
): number {
  const effectiveTroops = effectiveLanchesterTroops(attackerTroops, lanchesterAlpha(targetTerrain, ranged));
  const melee = effectiveTroops * (50 + attackerMight) / 1_000;
  const baseCasualties = ranged ? melee * 0.65 : melee;
  const cohesion = moraleCohesionMultiplier(attackerMorale);
  return Math.min(
    targetTroops,
    Math.max(
      1,
      Math.floor(
        baseCasualties
        * frictionMultiplier
        * defenseMultiplier
        * trainingDamageMultiplier(training)
        * cohesion
        * envelopmentDamageMultiplier
        * supplyEfficiencyMultiplier
        * rangedExposureMultiplier,
      ),
    ),
  );
}

function calculateBattleFireCasualties(
  attackerTroops: number,
  attackerIntellect: number,
  attackerMorale: number,
  tacticsBonus: number,
  targetTroops: number,
  targetTerrain: BattleTerrain,
  frictionMultiplier: number,
  training?: number,
  supplyEfficiencyMultiplier = 1,
  riverExposed = false,
): number {
  const terrainBonus = riverExposed
    ? MODELING_CONFIG.combat.geopolitics.crossing.riverFireMultiplier
    : targetTerrain === "forest" ? 1.25 : targetTerrain === "river" ? 0.9 : 1;
  const effectiveTroops = effectiveLanchesterTroops(attackerTroops, lanchesterAlpha(targetTerrain, true));
  const baseCasualties = effectiveTroops * (25 + Math.floor(attackerIntellect / 2) + tacticsBonus * 2) / 1_000;
  const cohesion = moraleCohesionMultiplier(attackerMorale);
  return Math.min(
    targetTroops,
    Math.max(
      1,
      Math.floor(baseCasualties * frictionMultiplier * terrainBonus * trainingDamageMultiplier(training) * cohesion * supplyEfficiencyMultiplier),
    ),
  );
}

function battleTacticSuccessChance(
  state: GameState,
  general: GameState["generals"][string],
  targetGeneral: GameState["generals"][string],
  tactic: "fire" | "confuse",
): number {
  const tacticsBonus = traitBonus(state, general, "tactics");
  return tactic === "fire"
    ? clamp(40 + Math.floor(general.stats.intellect / 2) + tacticsBonus - Math.floor(targetGeneral.stats.might / 6), 10, 90)
    : clamp(35 + Math.floor(general.stats.intellect / 2) + tacticsBonus - Math.floor(targetGeneral.stats.intellect / 3), 10, 90);
}

function getActiveBattleUnit(
  state: GameState,
  generalId: GeneralId,
): { readonly battle: BattleState; readonly unit: BattleUnit } | { readonly result: StepGameResult } {
  const battle = state.battle;
  if (state.phase !== "battle" || battle === null) {
    return { result: reject({ code: "battle-not-active" }) };
  }
  if (battle.formation?.control === "pending") return { result: reject({ code: "battle-deployment-pending" }) };
  const unit = battle.units[generalId];
  if (unit === undefined || unit.troops <= 0 || unit.morale <= 0) {
    return { result: reject({ code: "battle-unit-not-found", generalId }) };
  }
  if (unit.factionId !== battle.activeFactionId) {
    return { result: reject({ code: "battle-unit-not-active", generalId }) };
  }
  if (unit.actedThisRound) {
    return { result: reject({ code: "battle-unit-already-acted", generalId }) };
  }
  if (unit.confusedUntilRound === battle.round) {
    return { result: reject({ code: "battle-unit-confused", generalId }) };
  }
  return { battle, unit };
}

function useBattleTactic(
  state: GameState,
  generalId: GeneralId,
  tactic: "fire" | "confuse" | "rally",
  targetGeneralId: GeneralId | undefined,
  rng: RngState,
  prisonerLoyaltyRules = true,
  simulationModelingRules = true,
  battlefieldRules = true,
): StepGameResult {
  const context = getActiveBattleUnit(state, generalId);
  if ("result" in context) {
    return context.result;
  }
  const { battle, unit } = context;
  const general = state.generals[generalId]!;
  if (tactic === "rally") {
    const nextMorale = Math.min(100, unit.morale + 20);
    const updatedBattle: BattleState = {
      ...battle,
      units: { ...battle.units, [generalId]: { ...unit, morale: nextMorale, actedThisRound: true } },
    };
    const event: DomainEvent = {
      type: "battleTacticResolved", battleId: battle.id, generalId, targetGeneralId: null,
      tactic, success: true, casualties: 0, moraleChange: nextMorale - unit.morale, roll: null, powerRoll: null,
    };
    return { ok: true, nextState: { ...state, battle: updatedBattle }, nextRng: rng, events: [event] };
  }

  if (targetGeneralId === undefined) {
    return reject({ code: "battle-tactic-target-required", tactic });
  }
  const targetError = battleTargetError(battle, unit, targetGeneralId, tactic);
  if (targetError !== null) return reject(targetError);
  const target = battle.units[targetGeneralId]!;

  const targetGeneral = state.generals[targetGeneralId]!;
  const tacticsBonus = traitBonus(state, general, "tactics");
  const successChance = battleTacticSuccessChance(state, general, targetGeneral, tactic);
  const chanceRoll = nextInt(rng, 1, 100);
  const success = chanceRoll.value <= successChance;
  let nextRng = chanceRoll.nextState;
  let powerRollValue: number | null = null;
  let casualties = 0;
  let moraleChange = 0;
  let nextTarget: BattleUnit = target;
  if (success && tactic === "fire") {
    const terrain = battle.tiles.find((tile) => coordinateKey(tile.position) === coordinateKey(target.position))?.terrain ?? "plain";
    if (!simulationModelingRules) {
      const legacyPowerRoll = nextInt(nextRng, 80, 120);
      nextRng = legacyPowerRoll.nextState;
      powerRollValue = legacyPowerRoll.value;
      const terrainBonus = terrain === "forest" ? 1.25 : terrain === "river" ? 0.9 : 1;
      const baseCasualties = Math.floor(unit.troops * (25 + Math.floor(general.stats.intellect / 2) + tacticsBonus * 2) / 1_000);
      casualties = Math.min(target.troops, Math.max(100, Math.floor(baseCasualties * legacyPowerRoll.value / 100 * terrainBonus * trainingDamageMultiplier(unit.training))));
      moraleChange = -Math.max(1, Math.ceil(casualties / 200 * (1 - (target.training ?? 0) / 400)));
    } else {
      const frictionRoll = nextFrictionMultiplier(nextRng, unit.training, battleUnitUnstable(state, battle, unit));
      nextRng = frictionRoll.nextState;
      powerRollValue = Math.round(frictionRoll.value * 100);
      const supplyMultiplier = expeditionEfficiencyMultiplier(battle, unit.factionId);
      const riverExposed = crossingRiverExposed(state, battle, terrain, battlefieldRules);
      casualties = calculateBattleFireCasualties(
        unit.troops,
        general.stats.intellect,
        unit.morale,
        tacticsBonus,
        target.troops,
        terrain,
        frictionRoll.value,
        unit.training,
        supplyMultiplier,
        riverExposed,
      );
      const baseFireMoraleLoss = Math.max(1, Math.ceil(casualties / 200 * (1 - (target.training ?? 0) / 400)));
      const { shakenThreshold, collapseExtraMoraleDamageMultiplier } = MODELING_CONFIG.combat.moraleCohesion;
      const collapseMultiplier = target.morale < shakenThreshold ? collapseExtraMoraleDamageMultiplier : 1;
      moraleChange = -Math.ceil(baseFireMoraleLoss * collapseMultiplier);
    }
    nextTarget = {
      ...target,
      troops: target.troops - casualties,
      morale: Math.max(0, target.morale + moraleChange),
    };
  } else if (success && tactic === "confuse") {
    nextTarget = { ...target, confusedUntilRound: battle.round };
  }

  const updatedBattle: BattleState = {
    ...battle,
    units: {
      ...battle.units,
      [generalId]: { ...unit, actedThisRound: true },
      [targetGeneralId]: nextTarget,
    },
  };
  const event: DomainEvent = {
    type: "battleTacticResolved", battleId: battle.id, generalId, targetGeneralId,
    tactic, success, casualties, moraleChange,
    roll: chanceRoll.value, powerRoll: powerRollValue,
  };
  const nextState = { ...state, battle: updatedBattle };
  return resolveRoutedBattle(nextState, nextRng, [event], prisonerLoyaltyRules, simulationModelingRules) ?? {
    ok: true,
    nextState,
    nextRng,
    events: [event],
  };
}

function traitBonus(
  state: GameState,
  general: GameState["generals"][string],
  effect: "development" | "commerce" | "recruitment" | "mobility" | "tactics",
): number {
  return general.traitId === null
    ? 0
    : state.traits.find((trait) => trait.id === general.traitId && trait.effect === effect)?.bonus ?? 0;
}

function endBattleTurn(state: GameState, rng: RngState, prisonerLoyaltyRules = true, simulationModelingRules = true, siegeRules = false): StepGameResult {
  const battle = state.battle;
  if (state.phase !== "battle" || battle === null) {
    return reject({ code: "battle-not-active" });
  }
  const formation = battle.formation;
  if (formation?.control === "pending") return reject({ code: "battle-deployment-pending" });
  const victoryObjective = findVictoryObjective(formation);
  const attackerHolds = victoryObjective !== undefined && Object.values(battle.units).some((unit) =>
    unit.factionId === battle.attackerFactionId && unit.troops > 0 && unit.morale > 0
      && coordinateKey(unit.position) === coordinateKey(victoryObjective));
  if (battle.activeFactionId === battle.attackerFactionId) {
    return {
      ok: true,
      nextState: { ...state, battle: { ...battle, activeFactionId: battle.defenderFactionId,
        ...(formation === undefined ? {} : { formation: { ...formation, attackerHeld: attackerHolds } }),
      } },
      nextRng: rng,
      events: [],
    };
  }
  if (battle.activeFactionId !== battle.defenderFactionId) {
    return reject({ code: "battle-not-active" });
  }
  if (formation !== undefined) {
    const routed = resolveRoutedBattle(state, rng, [], prisonerLoyaltyRules, simulationModelingRules);
    if (routed !== null) return routed;
    if (formation.attackerHeld && attackerHolds) return finishFormationBattle(state, rng, [], battle, true, "objective", prisonerLoyaltyRules, simulationModelingRules);
    if (battle.round >= FORMATION_ROUND_LIMIT && siegeConcentrationEnabled(state, siegeRules) && assessBattleAttrition(battle)?.attackerWins === true) {
      return finishFormationBattle(state, rng, [], battle, true, "attrition", prisonerLoyaltyRules, simulationModelingRules);
    }
    if (battle.round >= FORMATION_ROUND_LIMIT) return finishFormationBattle(state, rng, [], battle, false, "timeLimit", prisonerLoyaltyRules, simulationModelingRules);
  }
  const round = battle.round + 1;
  const units = Object.fromEntries(Object.entries(battle.units).map(([id, unit]) => {
    const alive = unit.troops > 0 && unit.morale > 0;
    const atStronghold = alive && formation?.stronghold !== undefined && unit.factionId === battle.defenderFactionId
      && coordinateKey(unit.position) === coordinateKey(formation.stronghold);
    const atOutpost = alive && !atStronghold && isTacticalOutpost(formation, unit.position);
    const moraleGain = atStronghold ? 5 : atOutpost ? 3 : 0;
    return [id, {
      ...unit,
      morale: moraleGain > 0 ? Math.min(100, unit.morale + moraleGain) : unit.morale,
      actedThisRound: false,
      confusedUntilRound: unit.confusedUntilRound !== null && unit.confusedUntilRound < round ? null : unit.confusedUntilRound,
    }];
  }));
  return {
    ok: true,
    nextState: { ...state, battle: { ...battle, activeFactionId: battle.attackerFactionId, round, units } },
    nextRng: rng,
    events: [],
  };
}

function retreatBattle(state: GameState, rng: RngState, prisonerLoyaltyRules: boolean, simulationModelingRules: boolean): StepGameResult {
  const battle = state.battle;
  if (state.phase === "battle" && battle?.formation !== undefined && battle.formation.control !== "pending") {
    if (battle.activeFactionId === battle.attackerFactionId) return finishFormationBattle(state, rng, [], battle, false, "retreat", prisonerLoyaltyRules, simulationModelingRules);
    if (retreatCity(state, battle) !== undefined) return finishFormationBattle(state, rng, [], battle, true, "retreat", prisonerLoyaltyRules, simulationModelingRules);
  }
  if (state.phase !== "battle" || battle === null || battle.formation !== undefined || battle.activeFactionId !== battle.attackerFactionId) {
    return reject({ code: "battle-retreat-unavailable" });
  }
  const attacker = battle.units[battle.attackerGeneralId]!;
  const defender = battle.units[battle.defenderGeneralId]!;
  const casualties = Math.min(attacker.troops, Math.ceil(attacker.troops / 10));
  const survivors = attacker.troops - casualties;
  const sourceCity = state.cities[battle.sourceCityId]!;
  const targetCity = state.cities[battle.targetCityId]!;
  const nextState: GameState = {
    ...state,
    phase: "strategy",
    battle: null,
    generals: removeGarrison(state.generals, battle),
    cities: {
      ...state.cities,
      [sourceCity.id]: { ...sourceCity, troops: sourceCity.troops + survivors },
      [targetCity.id]: { ...targetCity, troops: defender.troops },
    },
  };
  return {
    ok: true,
    nextState,
    nextRng: rng,
    events: [
      { type: "battleRetreated", battleId: battle.id, factionId: battle.attackerFactionId, survivors, casualties },
      {
        type: "battleResolved", battleId: battle.id, winnerFactionId: battle.defenderFactionId,
        loserFactionId: battle.attackerFactionId, targetCityId: battle.targetCityId, cause: "retreat",
      },
    ],
  };
}

function resolveRoutedBattle(
  state: GameState,
  rng: RngState,
  precedingEvents: readonly DomainEvent[],
  prisonerLoyaltyRules = true,
  simulationModelingRules = true,
): StepGameResult | null {
  const battle = state.battle;
  if (state.phase !== "battle" || battle === null) {
    return null;
  }
  if (battle.formation !== undefined) {
    const survives = (factionId: FactionId) => Object.values(battle.units)
      .some((unit) => unit.factionId === factionId && unit.troops > 0 && unit.morale > 0);
    const attackerReady = survives(battle.attackerFactionId);
    const defenderReady = survives(battle.defenderFactionId);
    if (attackerReady && defenderReady) return null;
    return finishFormationBattle(state, rng, precedingEvents, battle, attackerReady && !defenderReady, "routed", prisonerLoyaltyRules, simulationModelingRules);
  }
  const attacker = battle.units[battle.attackerGeneralId]!;
  const defender = battle.units[battle.defenderGeneralId]!;
  const attackerRouted = attacker.troops <= 0 || attacker.morale <= 0;
  const defenderRouted = defender.troops <= 0 || defender.morale <= 0;
  if (!attackerRouted && !defenderRouted) {
    return null;
  }
  const attackerWon = defenderRouted && !attackerRouted;
  const winnerFactionId = attackerWon ? battle.attackerFactionId : battle.defenderFactionId;
  const loserFactionId = attackerWon ? battle.defenderFactionId : battle.attackerFactionId;
  return finishRoutedBattle(state, rng, precedingEvents, battle, attackerWon, winnerFactionId, loserFactionId, "routed", prisonerLoyaltyRules, simulationModelingRules);
}

function finishRoutedBattle(
  state: GameState,
  rng: RngState,
  precedingEvents: readonly DomainEvent[],
  battle: BattleState,
  attackerWon: boolean,
  winnerFactionId: FactionId,
  loserFactionId: FactionId,
  cause: "empty" | "routed" = "routed",
  prisonerLoyaltyRules = true,
  simulationModelingRules = true,
): StepGameResult {
  if (battle.formation !== undefined) return finishFormationBattle(state, rng, precedingEvents, battle, attackerWon, cause, prisonerLoyaltyRules, simulationModelingRules);
  const attacker = battle.units[battle.attackerGeneralId]!;
  const defender = battle.units[battle.defenderGeneralId]!;
  const sourceCity = state.cities[battle.sourceCityId]!;
  const targetCity = state.cities[battle.targetCityId]!;
  let cities = { ...state.cities };
  let generals = { ...state.generals };
  let factions = { ...state.factions };
  const events = [...precedingEvents];
  let nextRng = rng;

  if (attackerWon) {
    const moraleTransfer = state.moraleTransferRulesVersion === 1;
    const nextCivicMorale = capturedCityMorale(state, targetCity);
    const nextMorale = moraleTransfer
      ? victoryTransferredMorale(battle, cause, sourceCity.morale)
      : nextCivicMorale;
    cities[targetCity.id] = {
      ...targetCity,
      factionId: battle.attackerFactionId,
      troops: attacker.troops,
      ...(attacker.training === undefined ? {} : { training: attacker.training, actionPoints: 0, actionHistoryThisTurn: [] }),
      morale: nextMorale,
      ...(moraleTransfer ? { civicMorale: nextCivicMorale } : {}),
      delegationPolicy: null,
      ...(targetCity.governorGeneralId === undefined ? {} : { governorGeneralId: null }),
      actedThisTurn: true,
    };
    factions = Object.fromEntries(Object.entries(factions).map(([id, faction]) => [id, {
      ...faction,
      delegatedCityIds: faction.delegatedCityIds.filter((cityId) => cityId !== targetCity.id),
    }]));
    if (!prisonerLoyaltyRules || cause === "empty") {
      generals = Object.fromEntries(Object.entries(generals).map(([id, general]) => {
        if (general.cityId === targetCity.id && general.factionId === battle.defenderFactionId) {
          return [id, { ...general, factionId: null, loyalty: Math.max(0, general.loyalty - 20), isKnown: true, actedThisTurn: true }];
        }
        if (id === battle.attackerGeneralId) {
          return [id, { ...general, cityId: targetCity.id, actedThisTurn: true }];
        }
        return [id, general];
      }));
    } else {
      generals[battle.attackerGeneralId] = { ...generals[battle.attackerGeneralId]!, cityId: targetCity.id, actedThisTurn: true };
      const fate = resolveBattleFates(
        { ...state, cities, generals, factions },
        nextRng,
        battle,
        true,
        cause,
        undefined,
        events,
        undefined,
        simulationModelingRules,
      );
      cities = fate.cities;
      generals = fate.generals;
      factions = fate.factions;
      nextRng = fate.rng;
    }
    if (simulationModelingRules && factions[battle.attackerFactionId] !== undefined) {
      factions = {
        ...factions,
        [battle.attackerFactionId]: adjustFactionReputation(factions[battle.attackerFactionId]!, 0, 1),
      };
    }
    events.push({
      type: "cityCaptured", cityId: targetCity.id, previousFactionId: battle.defenderFactionId,
      newFactionId: battle.attackerFactionId, survivingTroops: attacker.troops,
    });
  } else {
    const retreatingSurvivors = Math.floor(attacker.troops / 2);
    cities[sourceCity.id] = { ...sourceCity, troops: sourceCity.troops + retreatingSurvivors };
    cities[targetCity.id] = { ...targetCity, troops: defender.troops };
    if (!prisonerLoyaltyRules) {
      generals[battle.attackerGeneralId] = { ...generals[battle.attackerGeneralId]!, cityId: sourceCity.id, actedThisTurn: true };
    } else {
      const fate = resolveBattleFates(
        { ...state, cities, generals, factions },
        nextRng,
        battle,
        false,
        cause,
        sourceCity.id,
        events,
        undefined,
        simulationModelingRules,
      );
      cities = fate.cities;
      generals = fate.generals;
      factions = fate.factions;
      nextRng = fate.rng;
    }
  }
  events.push({
    type: "battleResolved", battleId: battle.id, winnerFactionId, loserFactionId,
    targetCityId: battle.targetCityId, cause,
  });
  let campaignState: GameState = {
    ...state,
    phase: "strategy",
    battle: null,
    activeFactionId: state.playerFactionId,
    cities,
    generals: removeGarrison(generals, battle),
    factions,
  };
  if (attackerWon && state.campaignRules.strategy === "realm") {
    campaignState = reconcileTerritory(campaignState, targetCity.id, winnerFactionId, loserFactionId, events);
  }
  if (prisonerLoyaltyRules) {
    campaignState = handleRulerLoss(campaignState, loserFactionId, winnerFactionId, targetCity.id, events);
  }
  const campaignEnd = resolveCampaignEnd(campaignState, targetCity.id);
  if (campaignEnd !== null) {
    events.push(campaignEnd.event);
  }
  return {
    ok: true,
    nextState: campaignEnd?.state ?? campaignState,
    nextRng,
    events,
  };
}

function retreatCity(state: GameState, battle: BattleState): City | undefined {
  return [...state.cities[battle.targetCityId]!.adjacentCityIds].sort()
    .map((id) => state.cities[id]).find((city) => city?.factionId === battle.defenderFactionId);
}

export function estimateFormationRetreat(state: GameState, factionId: FactionId): {
  readonly destinationCityId: CityId; readonly survivors: number; readonly casualties: number;
} | null {
  const battle = state.battle;
  if (battle?.formation === undefined) return null;
  const attacker = factionId === battle.attackerFactionId;
  const destination = attacker ? state.cities[battle.sourceCityId] : retreatCity(state, battle);
  if (destination === undefined) return null;
  const troops = Object.values(battle.units).filter((unit) => unit.factionId === factionId)
    .reduce((sum, unit) => sum + unit.troops, 0);
  const rawSurvivors = troops - Math.ceil(troops / 10);
  const capacity = attacker && battle.musterContributions !== undefined
    ? battle.musterContributions.reduce((sum, entry) => {
      const city = state.cities[entry.cityId];
      return sum + (city === undefined ? 0 : Math.max(0, MAX_CITY_TROOPS - city.troops));
    }, 0)
    : Math.max(0, MAX_CITY_TROOPS - destination.troops);
  const survivors = Math.min(rawSurvivors, capacity);
  return { destinationCityId: destination.id, survivors, casualties: troops - survivors };
}

function returnAttackerSurvivors(
  cities: GameState["cities"],
  battle: BattleState,
  source: City,
  survivors: number,
): GameState["cities"] {
  if (battle.musterContributions === undefined || battle.musterContributions.length === 0) {
    return { ...cities, [source.id]: { ...source, troops: source.troops + survivors } };
  }
  return placeReturningTroops(cities, splitByContribution(survivors, battle.musterContributions), MAX_CITY_TROOPS);
}

function finishFormationBattle(
  state: GameState, rng: RngState, preceding: readonly DomainEvent[], battle: BattleState, attackerWins: boolean,
  cause: Extract<DomainEvent, { type: "battleResolved" }>["cause"],
  prisonerLoyaltyRules = true,
  simulationModelingRules = true,
): StepGameResult {
  const { attackerFactionId, defenderFactionId, sourceCityId, targetCityId: targetId } = battle;
  const source = state.cities[sourceCityId]!;
  const target = state.cities[targetId]!;
  let cities = { ...state.cities };
  let generals = { ...removeGarrison(state.generals, battle) };
  let factions = { ...state.factions };
  const events = [...preceding];
  const side = (id: FactionId) => Object.values(battle.units).filter((unit) => unit.factionId === id);
  const total = (id: FactionId) => side(id).reduce((sum, unit) => sum + unit.troops, 0);
  const losingFaction = attackerWins ? defenderFactionId : attackerFactionId;
  const winningFaction = attackerWins ? attackerFactionId : defenderFactionId;
  const retreat = attackerWins ? retreatCity(state, battle) : undefined;
  let attackers = total(attackerFactionId);
  let defenders = total(defenderFactionId);
  let nextRng = rng;
  if (cause === "retreat") {
    const estimate = estimateFormationRetreat(state, losingFaction)!;
    if (attackerWins) defenders = estimate.survivors;
    else attackers = estimate.survivors;
    events.push({ type: "battleRetreated", battleId: battle.id, factionId: losingFaction, ...estimate });
  }

  if (attackerWins) {
    const stationed = Math.min(attackers, MAX_CITY_TROOPS);
    const moraleTransfer = state.moraleTransferRulesVersion === 1;
    const nextCivicMorale = capturedCityMorale(state, target);
    const nextMorale = moraleTransfer
      ? victoryTransferredMorale(battle, cause, source.morale)
      : nextCivicMorale;
    cities[targetId] = { ...target, factionId: attackerFactionId, troops: stationed,
      ...(source.training === undefined ? {} : { training: source.training, actionPoints: 0, actionHistoryThisTurn: [] }),
      morale: nextMorale,
      ...(moraleTransfer ? { civicMorale: nextCivicMorale } : {}),
      delegationPolicy: state.campaignRules.strategyBriefing !== undefined
        && attackerFactionId === state.playerFactionId && (state.campaignRules.advisorCourt === undefined || advisorActive(state))
        ? "balanced" : null,
      ...(target.governorGeneralId === undefined ? {} : { governorGeneralId: null }),
      actedThisTurn: true };
    const captureOverflow = attackers - stationed;
    if (captureOverflow > 0 && battle.musterContributions !== undefined) {
      cities = placeReturningTroops(cities, splitByContribution(captureOverflow, battle.musterContributions), MAX_CITY_TROOPS);
    }
    if (retreat !== undefined) {
      defenders = Math.min(defenders, Math.max(0, MAX_CITY_TROOPS - retreat.troops));
      cities[retreat.id] = { ...retreat, ...mergeTraining(retreat, defenders, target.training), troops: retreat.troops + defenders };
    } else {
      defenders = 0;
    }
    const ruler = state.factions[defenderFactionId]!.rulerGeneralId;
    const capital = state.factions[defenderFactionId]!.capitalCityId;
    const rulerRetreat = capital !== null && capital !== undefined && capital !== targetId ? capital
      : highestDevelopmentCity(cities, defenderFactionId)?.id;
    if (!prisonerLoyaltyRules || cause === "retreat" || cause === "timeLimit" || cause === "attrition" || cause === "empty") {
      for (const general of Object.values(generals)) {
        if (general.cityId !== targetId || general.factionId !== defenderFactionId) continue;
        const destination = general.id === ruler ? rulerRetreat : retreat?.id;
        generals[general.id] = destination === undefined
          ? { ...general, factionId: null, isKnown: true, actedThisTurn: true, loyalty: Math.max(0, general.loyalty - 20) }
          : { ...general, cityId: destination, actedThisTurn: true };
      }
    } else {
      const fate = resolveBattleFates(
        { ...state, cities, generals, factions },
        nextRng,
        battle,
        true,
        cause,
        retreat?.id,
        events,
        rulerRetreat,
        simulationModelingRules,
      );
      cities = fate.cities;
      generals = fate.generals;
      factions = fate.factions;
      nextRng = fate.rng;
    }
    for (const unit of side(attackerFactionId)) {
      const general = generals[unit.generalId]!;
      generals[unit.generalId] = { ...general, cityId: targetId };
    }
    if (simulationModelingRules && factions[attackerFactionId] !== undefined) {
      factions = {
        ...factions,
        [attackerFactionId]: adjustFactionReputation(factions[attackerFactionId]!, 0, 1),
      };
    }
    events.push({ type: "cityCaptured", cityId: targetId, previousFactionId: defenderFactionId, newFactionId: attackerFactionId, survivingTroops: attackers });
  } else {
    if (cause === "routed") attackers = Math.floor(attackers / 2);
    cities = returnAttackerSurvivors(cities, battle, source, attackers);
    cities[targetId] = { ...target, troops: defenders };
    if (prisonerLoyaltyRules && cause === "routed") {
      const fate = resolveBattleFates(
        { ...state, cities, generals, factions },
        nextRng,
        battle,
        false,
        cause,
        sourceCityId,
        events,
        undefined,
        simulationModelingRules,
      );
      cities = fate.cities;
      generals = fate.generals;
      factions = fate.factions;
      nextRng = fate.rng;
    }
  }
  events.push({
    type: "battleResolved", battleId: battle.id, winnerFactionId: winningFaction, loserFactionId: losingFaction,
    targetCityId: targetId, cause, attackerSurvivors: attackers, defenderSurvivors: defenders,
    ...(retreat === undefined ? {} : { defenderRetreatCityId: retreat.id }),
  });
  const owner = factions[defenderFactionId]!;
  if (attackerWins) factions[owner.id] = {
    ...owner, delegatedCityIds: owner.delegatedCityIds.filter((id) => id !== targetId),
  };
  if (attackerWins && cities[targetId]!.delegationPolicy !== null) {
    const winner = factions[attackerFactionId]!;
    factions[attackerFactionId] = { ...winner, delegatedCityIds: [...winner.delegatedCityIds, targetId].sort() };
  }
  const key = carryoverKey(battle.attackerFactionId, targetId);
  const existingCarryover = state.expeditionCarryover ?? {};
  const nextCarryoverMonths = (battle.carryoverMonths ?? 0) + 1;
  const nextCarryover = !simulationModelingRules
    ? existingCarryover
    : cause === "timeLimit"
      ? {
        ...existingCarryover,
        [key]: { months: (state.realmEconomyRulesVersion ?? 0) >= 1
          ? Math.min(MODELING_CONFIG.combat.expeditionSupply.maxCarryoverMonths, nextCarryoverMonths)
          : nextCarryoverMonths, lastMonthKey: absoluteMonth(state.year, state.month) },
      }
      : Object.fromEntries(Object.entries(existingCarryover).filter(([entryKey]) => entryKey !== key));
  const { expeditionCarryover: _prevCarryover, ...baseAfterBattle } = state;
  let nextState: GameState = {
    ...baseAfterBattle,
    ...(simulationModelingRules && Object.keys(nextCarryover).length > 0 ? { expeditionCarryover: nextCarryover } : {}),
    cities, generals, factions, battle: null, phase: "strategy", activeFactionId: state.playerFactionId,
  };
  if (attackerWins) nextState = reconcileTerritory(nextState, targetId, winningFaction, losingFaction, events);
  if (prisonerLoyaltyRules) {
    nextState = handleRulerLoss(nextState, losingFaction, winningFaction, targetId, events);
  }
  const end = resolveCampaignEnd(nextState, targetId);
  if (end !== null) events.push(end.event);
  return { ok: true, nextState: end?.state ?? nextState, nextRng, events };
}

function highestDevelopmentCity(cities: GameState["cities"], factionId: FactionId): City | undefined {
  return Object.values(cities).filter((city) => city.factionId === factionId)
    .sort((a, b) => b.development - a.development || a.id.localeCompare(b.id))[0];
}

function removeGarrison(generals: GameState["generals"], battle: BattleState): GameState["generals"] {
  if (!battle.garrisonDefender) return generals;
  const { [battle.defenderGeneralId]: _, ...remaining } = generals;
  return remaining;
}

function reconcileTerritory(
  state: GameState, captured: CityId, winner: FactionId, loser: FactionId, events: DomainEvent[],
): GameState {
  const faction = state.factions[loser]!;
  if (faction.capitalCityId === captured) {
    const capitalCityId = highestDevelopmentCity(state.cities, loser)?.id ?? null;
    state = { ...state, factions: { ...state.factions, [loser]: { ...faction, capitalCityId } } };
    if (capitalCityId === null) {
      state = {
        ...state,
        diplomacy: state.diplomacy.filter(({ factionA, factionB }) => factionA !== loser && factionB !== loser),
        generals: Object.fromEntries(Object.entries(state.generals).map(([id, general]) => [
          id, general.factionId === loser ? { ...general, factionId: null, isKnown: true, actedThisTurn: true } : general,
        ])),
      };
      events.push({ type: "factionEliminated", factionId: loser, cityId: captured });
    } else {
      events.push({ type: "capitalRelocated", factionId: loser, previousCityId: captured, cityId: capitalCityId });
    }
  }
  const cities = { ...state.cities };
  for (const factionId of [winner, loser]) {
    const owned = Object.values(cities).filter((city) => city.factionId === factionId).sort((a, b) => a.id.localeCompare(b.id));
    const supplied = suppliedCitiesForFaction(state, factionId, owned);
    for (const city of owned) {
      const isSupplied = supplied.has(city.id);
      if (isSupplied === city.isSupplied) continue;
      cities[city.id] = { ...city, isSupplied };
      events.push({ type: "citySupplyChanged", cityId: city.id, factionId, isSupplied });
    }
  }
  return { ...state, cities };
}

function resolveCampaignEnd(state: GameState, cityId: CityId): { readonly state: GameState; readonly event: DomainEvent } | null {
  const cities = Object.values(state.cities);
  const playerCityCount = cities.filter((city) => city.factionId === state.playerFactionId).length;
  const result = state.campaignRules.victoryCondition === "controlAllCities" && cities.length > 0 && playerCityCount === cities.length
    ? "victory"
    : state.campaignRules.defeatCondition === "noOwnedCities" && playerCityCount === 0
      ? "defeat"
      : null;
  if (result === null) return null;

  const outcome = { result, cityId, year: state.year, month: state.month } as const;
  return {
    state: { ...state, phase: "ended", campaignOutcome: outcome },
    event: {
      type: "campaignEnded",
      ...outcome,
      playerFactionId: state.playerFactionId,
    },
  };
}

type PolicyAction = Extract<FactionActionCommand, { type: "developCity" | "improveCityCommerce" | "improveCityIrrigation" | "stabilizeCity" | "recruitTroops" | "transportTroops" | "trainTroops" | "moveGeneral" }>;

export function strategyAdvisor(state: GameState, factionId: FactionId) {
  if (state.campaignRules.advisorCourt !== undefined && factionId === state.playerFactionId) {
    const id = state.factions[factionId]?.activeAdvisorId;
    return id == null ? undefined : state.generals[id];
  }
  const ruler = state.factions[factionId]?.rulerGeneralId;
  return Object.values(state.generals)
    .filter((general) => general.factionId === factionId && general.id !== ruler)
    .sort((left, right) => right.stats.intellect - left.stats.intellect || left.id.localeCompare(right.id))[0]
    ?? (ruler === undefined ? undefined : state.generals[ruler]);
}

export function advisorProfile(state: GameState, factionId: FactionId): AdvisorProfile {
  return state.campaignRules.advisorStyles === undefined ? advisorProfiles.balanced
    : advisorProfiles[strategyAdvisor(state, factionId)?.advisorStyle ?? "balanced"];
}

function delegationFrontPressure(state: GameState, city: City): number {
  const hostilePressure = cityFrontPressure(state, city);
  if (state.campaignRules.advisorCourt === undefined || city.actionPoints === undefined) {
    return hostilePressure;
  }
  const trucePressure = Math.max(0, ...city.adjacentCityIds.map((id) => {
    const neighbor = state.cities[id];
    if (neighbor === undefined || neighbor.factionId === city.factionId) return 0;
    const relation = state.diplomacy.find((entry) =>
      (entry.factionA === city.factionId && entry.factionB === neighbor.factionId)
      || (entry.factionB === city.factionId && entry.factionA === neighbor.factionId));
    // Keep border vigilance during temporary 6-month truces so cities are not stripped before expiry.
    return relation?.status === "neutral" && relation.expiresAtMonth !== null ? Math.round(neighbor.troops * 0.65) : 0;
  }));
  return Math.max(hostilePressure, trucePressure);
}

export function cityFrontPressure(state: GameState, city: City): number {
  return Math.max(0, ...city.adjacentCityIds.map((id) => {
    const neighbor = state.cities[id];
    return neighbor !== undefined && neighbor.factionId !== city.factionId
      && relationBetween(state.diplomacy, city.factionId, neighbor.factionId) === "hostile" ? Math.max(1_000, neighbor.troops) : 0;
  }));
}

function canApproveStrategyPolicy(state: GameState, factionId: FactionId): boolean {
  const faction = state.factions[factionId];
  return state.phase === "strategy" && state.campaignRules.strategyBriefing !== undefined && faction !== undefined
    && faction.approvedStrategyMonth !== absoluteMonth(state.year, state.month);
}

/** Projects legal city orders in priority order against the same shared treasury used by execution. */
export function planStrategyPolicy(
  state: GameState,
  factionId: FactionId,
  policy: StrategyPolicy,
  includeManualCities = false,
  simulationModelingRules = true,
  balanceConfig: AdvisorBalanceConfig = ADVISOR_BALANCE_CONFIG,
) {
  return planStrategyPolicyWithRules(state, factionId, policy, includeManualCities,
    resolveRules({ simulationModelingRules, advisorBalanceConfig: balanceConfig }));
}

function planStrategyPolicyWithRules(
  state: GameState, factionId: FactionId, policy: StrategyPolicy, includeManualCities: boolean, rules: RuleSet,
) {
  const { simulationModelingRules, advisorBalanceConfig } = rules;
  const commands: PolicyAction[] = [];
  const events: DomainEvent[] = [];
  if (!canApproveStrategyPolicy(state, factionId)) return { commands, events, nextState: state };
  const cities = Object.values(state.cities).filter((city) => city.factionId === factionId && !city.actedThisTurn
    && (includeManualCities || factionId !== state.playerFactionId || city.delegationPolicy !== null))
    .map((city) => ({ id: city.id, pressure: delegationFrontPressure(state, city) }))
    .sort((a, b) => (policy === "stabilize" ? 0 : b.pressure - a.pressure) || a.id.localeCompare(b.id));
  let nextState: GameState = { ...state, activeFactionId: factionId };
  // These policy orders are deterministic and return the RNG unchanged.
  const rng = createRng(0);
  const usesStyles = state.campaignRules.advisorStyles !== undefined;
  const profile = advisorProfile(state, factionId);
  const decisionProfile = resolveDecisionProfile({
    role: factionId === state.playerFactionId ? "player_advisor" : "ai_faction",
    intelligence: strategyAdvisor(state, factionId)?.stats.intellect ?? 0,
    difficulty: state.difficulty ?? "normal",
  }, advisorBalanceConfig);
  const temperature = simulationModelingRules && state.campaignRules.strategyBriefing === "lookahead"
    ? decisionProfile.policyTemperature
    : 0;
  const frontDistances = usesStyles ? cityFrontDistances(nextState, factionId) : undefined;
  for (const { id, pressure } of cities) {
    const delegationPolicy = nextState.cities[id]!.delegationPolicy;
    const effectivePolicy = delegationPolicy === "economy" ? "stabilize" : delegationPolicy === "military" ? "arm" : policy;
    for (let order = 0; order < (usesStyles ? 5 : 1); order += 1) {
      const city = nextState.cities[id]!;
      const command = usesStyles ? greedyCityAction(nextState, city, pressure, effectivePolicy, profile, temperature, order, frontDistances)
        : policyCityAction(nextState, city, pressure, effectivePolicy);
      if (command === null) break;
      const actionState: GameState = { ...nextState, cities: { ...nextState.cities, [id]: { ...city, delegationPolicy: null } } };
      const result = applyCommand(actionState, command, rng, rules);
      if (!result.ok) break;
      commands.push(command);
      events.push(...result.events);
      nextState = { ...result.nextState, cities: {
        ...result.nextState.cities, [id]: { ...result.nextState.cities[id]!, delegationPolicy },
      } };
    }
  }
  return { commands, events, nextState: { ...nextState, activeFactionId: state.activeFactionId } };
}

function cityFrontDistances(state: GameState, factionId: FactionId): ReadonlyMap<CityId, number> {
  const owned = Object.values(state.cities).filter((city) => city.factionId === factionId && city.isSupplied);
  const ownedIds = new Set(owned.map((city) => city.id));
  const distances = new Map<CityId, number>();
  const queue: CityId[] = [];
  for (const city of owned.sort((a, b) => a.id.localeCompare(b.id))) {
    if (delegationFrontPressure(state, city) > 0) {
      distances.set(city.id, 0);
      queue.push(city.id);
    }
  }
  while (queue.length > 0) {
    const currentId = queue.shift()!;
    const currentDist = distances.get(currentId)!;
    const current = state.cities[currentId];
    if (current === undefined) continue;
    for (const neighborId of current.adjacentCityIds) {
      if (!ownedIds.has(neighborId) || distances.has(neighborId)) continue;
      distances.set(neighborId, currentDist + 1);
      queue.push(neighborId);
    }
  }
  return distances;
}

function greedyCityAction(
  state: GameState,
  city: City,
  pressure: number,
  policy: StrategyPolicy,
  profile: ReturnType<typeof advisorProfile>,
  policyTemperature = 0,
  order = 0,
  frontDistances?: ReadonlyMap<CityId, number>,
): PolicyAction | null {
  if ((city.actionPoints ?? 0) < 1) return null;
  const faction = state.factions[city.factionId]!;
  const candidates: { command: PolicyAction; score: number }[] = [];
  const specialization = (state.realmEconomyRulesVersion ?? 0) >= 4 && state.campaignRules.strategy === "realm"
    ? effectiveCitySpecialization(state, city) : undefined;
  const offer = (command: PolicyAction, score: number) => {
    if (cityActionError(city, command.type, "count" in command ? command.count : 0) === null) {
      candidates.push({ command, score: score * (specialization === undefined
        ? 1 : citySpecializationActionMultiplier(specialization, command.type)) });
    }
  };
  const isApCourtAi = state.campaignRules.advisorCourt !== undefined && city.actionPoints !== undefined && city.factionId !== state.playerFactionId;
  const supplyEconomy = state.supplyEconomyRulesVersion === 1;
  const supply = MODELING_CONFIG.economy.supplyEconomy;
  const ownCities = Object.values(state.cities).filter((owned) => owned.factionId === city.factionId);
  const crisis = supplyEconomy && pressure > city.troops * supply.emergencyPressureRatio
    && (city.id === faction.capitalCityId || ownCities.length <= supply.emergencyCityCount);
  const directive = advisorActive(state) ? courtDirectiveFor(state, city.factionId) : undefined;
  const objective = directive?.objective;
  const focus = directive?.rivalFactionId;
  const onFocusedFront = focus !== undefined && city.adjacentCityIds.some((id) => state.cities[id]?.factionId === focus);
  const investmentWeight = !crisis && objective === "build" ? 1.28 : 1;
  const trainingWeight = objective === "expand" ? 1.15 : 1;
  const reserveWeight = (objective === "preserve" && pressure > 0 ? 1.14 : 1) * (onFocusedFront ? 1.12 : 1);
  const recruitCap = crisis ? supply.emergencyGarrisonCap : isApCourtAi
    ? (state.difficulty === "easy" ? 5_500 : state.difficulty === "normal" ? (supplyEconomy ? supply.normalAiGarrisonCap : 9_500) : 13_500)
    : (pressure > 0 && policy === "arm" ? 17_500 : 15_500);
  const transportCap = isApCourtAi
    ? (state.difficulty === "easy" ? 9_000 : state.difficulty === "normal" ? 22_000 : 25_000)
    : 27_000;
  const totalFactionMaintenance = ownCities.reduce((sum, owned) => sum + Math.ceil(owned.troops / 10), 0);
  const richReserves = faction.gold >= 3_000 && faction.food >= Math.max(25_000, totalFactionMaintenance * 3);
  const interiorSupport = pressure === 0 && policy !== "stabilize" ? (richReserves ? 9_000 : 5_000) : 4_000;
  const desired = Math.max(interiorSupport, Math.min(recruitCap, pressure * 1.15 + 2_000));
  const efficiency = cityAdministrativeEfficiency(state, city);
  const gamma = MODELING_CONFIG.economy.diminishingReturnsGamma;
  const occupation = MODELING_CONFIG.economy.occupation;
  if (policy === "stabilize" && state.campaignRules.strategy === "realm"
    && (state.realmEconomyRulesVersion ?? 0) >= 1 && cityCivicMorale(city) < occupation.stabilizationPriorityMorale
    && faction.gold >= occupation.stabilizationCost) {
    offer({ type: "stabilizeCity", cityId: city.id }, 185 + (occupation.stabilizationPriorityMorale - cityCivicMorale(city)));
  }
  if (faction.gold >= DEVELOPMENT_COST) {
    const investments = { commerce: "improveCityCommerce", irrigation: "improveCityIrrigation", development: "developCity" } as const;
    for (const stat of ["commerce", "irrigation", "development"] as const) {
      if (city[stat] < MAX_DEVELOPMENT) {
        const marginalFactor = Math.pow(Math.max(0, 1 - city[stat] / 100), gamma) * efficiency;
        offer(
          { type: investments[stat], cityId: city.id },
          (62 + 46 * marginalFactor) * profile.economy * (policy === "stabilize" ? 1.12 : 1) * investmentWeight,
        );
      }
    }
  }
  if (city.training !== undefined && city.training < 100 && city.troops > 0 && faction.gold >= trainingCost) {
    const frontline = Math.min(1, pressure / Math.max(1, city.troops));
    offer({ type: "trainTroops", cityId: city.id },
      (78 + (100 - city.training) * 0.25 + frontline * 16) * profile.training * (policy === "arm" ? 1.1 : 1) * trainingWeight);
  }
  const count = city.morale < 35
    ? undefined
    : listRecruitableTroopCounts(state, city.id, city.factionId)
      .filter((value) => {
        const cost = recruitmentResourceCost(state, city, value);
        return value <= 4_000 && city.troops + value <= desired + 1_000
          && faction.gold - cost.gold >= (crisis ? 0 : 300)
          && faction.food - cost.food >= Math.max(1_000, Math.ceil((totalFactionMaintenance + value / 10) * (crisis ? 1 : 1.2)));
      })
      .at(-1);
  if (count !== undefined) {
    const moralePenalty = Math.max(0, (55 - city.morale) * 0.4);
    offer({ type: "recruitTroops", cityId: city.id, count },
      (86 + (crisis ? supply.emergencyRecruitScoreBonus : 0) + 55 * Math.max(0, desired - city.troops) / desired - moralePenalty) * profile.reserves * (policy === "stabilize" ? 0.85 : 1.12) * reserveWeight);
  }
  const minRelayThreshold = !isApCourtAi && city.actionPoints !== undefined ? 5_000 : 7_000;
  const minInteriorReserve = !isApCourtAi && city.actionPoints !== undefined ? 2_000 : 4_000;
  if ((policy === "muster" || policy === "arm") && pressure === 0 && city.troops >= minRelayThreshold) {
    const ownDist = frontDistances?.get(city.id);
    for (const id of city.adjacentCityIds) {
      const target = state.cities[id];
      if (target === undefined || target.factionId !== city.factionId || !target.isSupplied) continue;
      const targetDist = frontDistances?.get(id);
      const closerToFront = ownDist !== undefined && targetDist !== undefined && targetDist < ownDist;
      const targetPressure = delegationFrontPressure(state, target);
      if (targetPressure === 0 && !closerToFront) continue;
      const desiredTarget = targetPressure > 0
        ? Math.min(transportCap, Math.max(20_000, targetPressure * 1.9))
        : Math.min(transportCap - 2_000, !isApCourtAi ? 24_000 : 18_000);
      const shortage = desiredTarget - target.troops;
      const limit = city.troops >= 10_000 ? (city.actionPoints! >= 3 ? 6_000 : 4_000) : (city.actionPoints! >= 3 ? 4_000 : 3_000);
      const troops = Math.floor(Math.min(limit, city.troops - minInteriorReserve, shortage) / 1_000) * 1_000;
      if (troops >= 1_000) {
        const relayScale = (targetPressure > 0 ? 1 : 0.92)
          * (focus !== undefined && target.adjacentCityIds.some((neighbor) => state.cities[neighbor]?.factionId === focus) ? 1.12 : 1);
        offer({ type: "transportTroops", sourceCityId: city.id, targetCityId: id, count: troops },
          (124 + troops / 200) * profile.reserves * relayScale);
      }
    }
  }
  if (state.campaignRules.advisorCourt !== undefined && city.actionPoints! >= 1 && city.delegationPolicy !== null) {
    const stationed = Object.values(state.generals).filter((general) => general.factionId === city.factionId && general.cityId === city.id);
    const spare = stationed.filter((general) => !general.actedThisTurn && general.id !== faction.rulerGeneralId && general.id !== faction.activeAdvisorId)
      .sort((a, b) => b.stats.might - a.stats.might || a.id.localeCompare(b.id))[0];
    if (spare !== undefined && stationed.length >= 2) {
      const ownDist = frontDistances?.get(city.id);
      const front = city.adjacentCityIds.map((id) => state.cities[id]!)
        .filter((neighbor) => neighbor.factionId === city.factionId && neighbor.isSupplied)
        .find((neighbor) => {
          const neighborOfficers = Object.values(state.generals).filter((officer) =>
            officer.factionId === city.factionId && officer.cityId === neighbor.id).length;
          const neighborPressure = delegationFrontPressure(state, neighbor);
          if (neighborPressure > 0 && neighbor.troops >= 5_000 && neighborOfficers < (policy === "stabilize" ? 1 : 2)) return true;
          const neighborDist = frontDistances?.get(neighbor.id);
          // Propagate spare officers through intermediate relay cities so frontlines do not stall at g=0.
          const relayTargetCap = policy === "stabilize" ? 0 : (stationed.length >= 3 ? 2 : 1);
          return policy !== "stabilize" && ownDist !== undefined && neighborDist !== undefined && neighborDist < ownDist && neighborOfficers < relayTargetCap;
        });
      if (front !== undefined) {
        const frontEmpty = Object.values(state.generals).every((officer) =>
          officer.factionId !== city.factionId || officer.cityId !== front.id);
        offer({ type: "moveGeneral", sourceCityId: city.id, targetCityId: front.id, generalId: spare.id },
          (frontEmpty ? 155 : 135) * profile.personnel);
      }
    }
  }
  if (candidates.length === 0) return null;
  candidates.sort((a, b) => b.score - a.score || a.command.type.localeCompare(b.command.type));
  if (candidates.length === 1 || policyTemperature <= 0) return candidates[0]!.command;
  const scores = normalizeDecisionScores(candidates.map(({ command, score }) => ({ item: command, score })));
  const rng = seededDecisionRng(state.year, state.month, `${city.id}:${state.activeFactionId}`, order);
  return selectWithTemperature(rng, scores, policyTemperature).value;
}

function policyCityAction(state: GameState, city: City, pressure: number, policy: StrategyPolicy): PolicyAction | null {
  const faction = state.factions[city.factionId]!;
  const occupation = MODELING_CONFIG.economy.occupation;
  if (policy === "stabilize" && state.campaignRules.strategy === "realm"
    && (state.realmEconomyRulesVersion ?? 0) >= 1 && city.morale < occupation.stabilizationPriorityMorale
    && faction.gold >= occupation.stabilizationCost && cityActionError(city, "stabilizeCity") === null) {
    return { type: "stabilizeCity", cityId: city.id };
  }
  if (policy === "muster" && pressure === 0) {
    const targets = city.adjacentCityIds.map((id) => state.cities[id]!)
      .filter((target) => target.factionId === city.factionId && target.isSupplied)
      .map((target) => ({ target, shortage: Math.min(18_000, cityFrontPressure(state, target)) - target.troops }))
      .sort((a, b) => b.shortage - a.shortage || a.target.id.localeCompare(b.target.id));
    const first = targets[0];
    if (first !== undefined) {
      const count = Math.floor(Math.min(4_000, city.troops - 5_000, first.shortage) / 1_000) * 1_000;
      if (count >= 1_000) return { type: "transportTroops", sourceCityId: city.id, targetCityId: first.target.id, count };
    }
  }
  if (policy !== "stabilize" && (policy === "arm" || pressure > 0)) {
    const desired = Math.max(7_000, Math.min(18_000, pressure));
    const count = listRecruitableTroopCounts(state, city.id, faction.id)
      .filter((value) => {
        const cost = recruitmentResourceCost(state, city, value);
        return value <= 2_000 && city.troops + value <= desired
          && faction.gold - cost.gold >= 300 && faction.food - cost.food >= 1_000;
      }).at(-1);
    if (count !== undefined) return { type: "recruitTroops", cityId: city.id, count };
  }
  if (faction.gold < DEVELOPMENT_COST) return null;
  const stat = (["commerce", "irrigation", "development"] as const).filter((item) => city[item] < MAX_DEVELOPMENT)
    .sort((a, b) => city[a] - city[b])[0];
  if (stat === undefined) return null;
  return { type: stat === "commerce" ? "improveCityCommerce" : stat === "irrigation" ? "improveCityIrrigation" : "developCity", cityId: city.id };
}

export function defaultStrategyPolicy(state: GameState, factionId: FactionId): StrategyPolicy | null {
  if (!canApproveStrategyPolicy(state, factionId)) return null;
  if (state.campaignRules.strategyBriefing === "lookahead") return assessStrategyPolicies(state, factionId)[0]?.policy ?? null;
  const candidates = Object.values(state.cities).filter((city) => city.factionId === factionId && !city.actedThisTurn
    && (factionId !== state.playerFactionId || city.delegationPolicy !== null));
  const danger = candidates.some((city) => cityFrontPressure(state, city) > city.troops * 1.25);
  const thin = candidates.some((city) => city.troops < 5_000);
  const preferred: StrategyPolicy = danger ? "muster" : thin ? "arm" : "stabilize";
  return [preferred, ...strategyPolicies].find((policy) => planStrategyPolicy(state, factionId, policy).commands.length > 0) ?? null;
}

function approveStrategyPolicy(
  state: GameState,
  policy: StrategyPolicy,
  rng: RngState,
  includeManualCities: boolean,
  rules: RuleSet,
): StepGameResult {
  const factionId = state.activeFactionId;
  if (!strategyPolicies.includes(policy)) return reject({ code: "strategy-policy-unavailable" });
  const plan = planStrategyPolicyWithRules(state, factionId, policy, includeManualCities, rules);
  if (plan.commands.length === 0) return reject({ code: "strategy-policy-unavailable" });
  const faction = plan.nextState.factions[factionId]!;
  return {
    ok: true, nextRng: rng,
    nextState: { ...plan.nextState, factions: {
      ...plan.nextState.factions, [factionId]: { ...faction, approvedStrategyMonth: absoluteMonth(state.year, state.month) },
    } },
    events: [{ type: "strategyPolicyApproved", factionId, policy, actionCount: plan.commands.length, ...(state.campaignRules.advisorStyles === undefined ? {} : { orders: plan.commands }) }, ...plan.events],
  };
}

function resolvePlayerDelegations(
  state: GameState,
  rng: RngState,
  rules: RuleSet,
): { readonly state: GameState; readonly rng: RngState; readonly events: readonly DomainEvent[] } {
  let currentState = state;
  let currentRng = rng;
  const events: DomainEvent[] = [];
  const delegatedCities = Object.values(state.cities)
    .filter((city) => city.factionId === state.activeFactionId && city.delegationPolicy !== null && !city.actedThisTurn)
    .sort((left, right) => left.id.localeCompare(right.id));

  for (const originalCity of delegatedCities) {
    const city = currentState.cities[originalCity.id];
    if (city === undefined || city.actedThisTurn || city.delegationPolicy === null) {
      continue;
    }
    const command = chooseDelegatedCommand(currentState, city.id, city.delegationPolicy);
    if (command === null) {
      continue;
    }
    const actionState: GameState = {
      ...currentState,
      cities: { ...currentState.cities, [city.id]: { ...city, delegationPolicy: null } },
    };
    const result = applyCommand(actionState, command, currentRng, rules);
    if (result.ok) {
      currentState = {
        ...result.nextState,
        cities: {
          ...result.nextState.cities,
          [city.id]: { ...result.nextState.cities[city.id]!, delegationPolicy: city.delegationPolicy },
        },
      };
      currentRng = result.nextRng;
      events.push(...result.events);
    }
  }
  return { state: currentState, rng: currentRng, events };
}

function chooseDelegatedCommand(state: GameState, cityId: CityId, policy: DelegationPolicy): GameCommand | null {
  const city = state.cities[cityId];
  if (city === undefined || city.actedThisTurn || state.phase !== "strategy" || state.activeFactionId !== city.factionId) return null;
  const faction = state.factions[city.factionId];
  if (faction === undefined || (state.campaignRules.strategy === "realm" && faction.capitalCityId === null)) return null;
  const legal = cityEconomyCommands(state, city, faction);
  const byType = (type: GameCommand["type"]): GameCommand | undefined => legal.find((command) => command.type === type);
  const available = [
    byType("developCity"),
    byType("improveCityCommerce"),
    byType("improveCityIrrigation"),
    byType("recruitTroops"),
  ].filter((command): command is GameCommand => command !== undefined);
  const governanceRecovery = state.campaignRules.strategy === "realm" && (state.realmEconomyRulesVersion ?? 0) >= 4
    && effectiveCitySpecialization(state, city) === "royalGovernance" ? byType("stabilizeCity") : undefined;
  if (available.length === 0 && governanceRecovery === undefined) {
    return null;
  }
  const balancedStatOrder = [...(["development", "commerce", "irrigation"] as const)]
    .sort((left, right) => city[left] - city[right]);
  const order: GameCommand["type"][] = policy === "economy"
    ? cityCivicMorale(city) < MODELING_CONFIG.economy.occupation.stabilizationPriorityMorale
      ? ["stabilizeCity", "improveCityCommerce", "developCity", "improveCityIrrigation", "recruitTroops"]
      : ["improveCityCommerce", "developCity", "improveCityIrrigation", "recruitTroops"]
    : policy === "military"
      ? ["recruitTroops", "developCity", "improveCityIrrigation", "improveCityCommerce"]
      : [...balancedStatOrder
        .map((stat) => stat === "development" ? "developCity" : stat === "commerce" ? "improveCityCommerce" : "improveCityIrrigation"),
        "recruitTroops", ...(governanceRecovery === undefined ? [] : ["stabilizeCity" as const])];
  const specialization = (state.realmEconomyRulesVersion ?? 0) >= 4 && state.campaignRules.strategy === "realm"
    ? effectiveCitySpecialization(state, city) : undefined;
  const ranked = order.flatMap((type, index) => {
    const command = byType(type);
    if (command === undefined) return [];
    const multiplier = specialization === undefined ? 1 : citySpecializationActionMultiplier(specialization, command.type);
    return [{ command, score: (100 - index) * multiplier, index }];
  }).sort((left, right) => right.score - left.score || left.index - right.index);
  return ranked[0]?.command ?? available[0] ?? governanceRecovery ?? null;
}

function bestGeneralInCity(
  state: GameState,
  cityId: CityId,
  factionId: FactionId,
  stat: "intellect" | "charisma",
) {
  return Object.values(state.generals)
    .filter((general) => general.cityId === cityId && general.factionId === factionId
      && (!(state.campaignRules.strategy === "realm" || state.campaignRules.recruitment === "envoys") || !general.actedThisTurn))
    .sort((left, right) => right.stats[stat] - left.stats[stat] || left.id.localeCompare(right.id))[0];
}

function detachGeneralRoles(
  factions: GameState["factions"],
  cities: GameState["cities"],
  generalId: GeneralId,
): { readonly factions: GameState["factions"]; readonly cities: GameState["cities"] } {
  const nextFactions = Object.fromEntries(Object.entries(factions).map(([id, faction]) => [id, {
    ...faction,
    ...(faction.activeAdvisorId === generalId ? { activeAdvisorId: null } : {}),
    ...(faction.keyRetainerIds?.includes(generalId)
      ? { keyRetainerIds: faction.keyRetainerIds.filter((entry) => entry !== generalId) }
      : {}),
  }]));
  const nextCities = Object.fromEntries(Object.entries(cities).map(([id, city]) => [
    id,
    city.governorGeneralId === generalId ? { ...city, governorGeneralId: null } : city,
  ]));
  return { factions: nextFactions, cities: nextCities };
}

function resolveBattleFates(
  state: Pick<GameState, "cities" | "generals" | "factions">,
  rng: RngState,
  battle: BattleState,
  attackerWon: boolean,
  cause: "routed" | "objective" | "empty",
  fallbackEscapeCityId: CityId | undefined,
  events: DomainEvent[],
  rulerEscapeCityId?: CityId,
  simulationModelingRules = true,
): {
  readonly cities: GameState["cities"];
  readonly generals: GameState["generals"];
  readonly factions: GameState["factions"];
  readonly rng: RngState;
} {
  let { cities, factions } = state;
  const generals = { ...state.generals };
  let nextRng = rng;
  const losingFaction = attackerWon ? battle.defenderFactionId : battle.attackerFactionId;
  const winningFaction = attackerWon ? battle.attackerFactionId : battle.defenderFactionId;
  const rulerId = factions[losingFaction]?.rulerGeneralId;

  const candidateIds = new Set<GeneralId>();
  for (const unit of Object.values(battle.units)) {
    if (unit.factionId !== losingFaction) continue;
    if (battle.garrisonDefender && unit.generalId === battle.defenderGeneralId) continue;
    candidateIds.add(unit.generalId);
  }
  if (attackerWon) {
    for (const general of Object.values(generals)) {
      if (general.cityId === battle.targetCityId && general.factionId === losingFaction && isGeneralActive(general)) {
        candidateIds.add(general.id);
      }
    }
  }

  for (const id of [...candidateIds].sort()) {
    const general = generals[id];
    if (general === undefined || !isGeneralAlive(general)) continue;
    const unit = battle.units[id];
    const annihilated = cause === "routed" || unit?.troops === 0;
    if (annihilated) {
      const kiaRoll = nextInt(nextRng, 1, 100);
      nextRng = kiaRoll.nextState;
      if (kiaRoll.value <= 4) {
        generals[id] = {
          ...general,
          factionId: null,
          status: "dead",
          capturedByFactionId: null,
          originFactionId: losingFaction,
          isKnown: false,
          actedThisTurn: true,
        };
        const detached = detachGeneralRoles(factions, cities, id);
        factions = detached.factions;
        cities = detached.cities;
        events.push({
          type: "generalFateResolved",
          battleId: battle.id,
          generalId: id,
          factionId: losingFaction,
          winnerFactionId: winningFaction,
          fate: "kia",
        });
        continue;
      }
    }

    const destination = !attackerWon
      ? fallbackEscapeCityId
      : id === rulerId ? (rulerEscapeCityId ?? fallbackEscapeCityId) : fallbackEscapeCityId;
    let captureChance = destination === undefined || unit?.troops === 0 ? 35 : 18;
    if (simulationModelingRules && unit !== undefined && unit.morale < MODELING_CONFIG.combat.moraleCohesion.shakenThreshold) {
      captureChance += MODELING_CONFIG.combat.moraleCohesion.collapseCaptureBonus;
    }
    if (simulationModelingRules && unit !== undefined && analyzeEnvelopment(battle, unit.position, winningFaction).kind === "surround") {
      captureChance += MODELING_CONFIG.combat.envelopment.surround.escapePenalty;
    }
    captureChance = Math.min(95, captureChance);
    const captureRoll = nextInt(nextRng, 1, 100);
    nextRng = captureRoll.nextState;
    if (captureRoll.value <= captureChance) {
      generals[id] = {
        ...general,
        factionId: null,
        status: "captured",
        capturedByFactionId: winningFaction,
        originFactionId: losingFaction,
        cityId: battle.targetCityId,
        isKnown: true,
        recruitRefused: false,
        actedThisTurn: true,
      };
      const detached = detachGeneralRoles(factions, cities, id);
      factions = detached.factions;
      cities = detached.cities;
      events.push({
        type: "generalFateResolved",
        battleId: battle.id,
        generalId: id,
        factionId: losingFaction,
        winnerFactionId: winningFaction,
        fate: "captured",
      });
    } else {
      generals[id] = destination === undefined
        ? { ...general, factionId: null, status: "active", isKnown: true, actedThisTurn: true, loyalty: Math.max(0, general.loyalty - 20) }
        : { ...general, cityId: destination, status: "active", actedThisTurn: true };
      events.push({
        type: "generalFateResolved",
        battleId: battle.id,
        generalId: id,
        factionId: losingFaction,
        winnerFactionId: winningFaction,
        fate: "escaped",
        ...(destination === undefined ? {} : { destinationCityId: destination }),
      });
    }
  }
  return { cities, generals, factions, rng: nextRng };
}

function handleRulerLoss(
  state: GameState,
  factionId: FactionId,
  captorFactionId: FactionId | null,
  fallbackCityId: CityId,
  events: DomainEvent[],
): GameState {
  const faction = state.factions[factionId];
  if (faction === undefined || faction.capitalCityId === null) return state;
  const currentRuler = state.generals[faction.rulerGeneralId];
  if (currentRuler !== undefined && currentRuler.factionId === factionId && isGeneralActive(currentRuler)) return state;
  if (currentRuler?.status !== "dead") return state;

  const candidates = Object.values(state.generals)
    .filter((general) => general.factionId === factionId && isGeneralActive(general))
    .sort((left, right) => (right.stats.might + right.stats.charisma) - (left.stats.might + left.stats.charisma)
      || right.stats.charisma - left.stats.charisma || left.id.localeCompare(right.id));
  const successor = candidates[0];
  if (successor !== undefined) {
    let nextState: GameState = {
      ...state,
      factions: {
        ...state.factions,
        [factionId]: {
          ...faction,
          rulerGeneralId: successor.id,
          ...(faction.activeAdvisorId === successor.id ? { activeAdvisorId: null } : {}),
          ...(faction.keyRetainerIds?.includes(successor.id)
            ? { keyRetainerIds: faction.keyRetainerIds.filter((id) => id !== successor.id) }
            : {}),
        },
      },
    };
    events.push({
      type: "rulerSucceeded",
      factionId,
      previousRulerId: faction.rulerGeneralId,
      newRulerId: successor.id,
    });
    if (factionId === state.playerFactionId && faction.activeAdvisorId === successor.id && state.campaignRules.advisorCourt !== undefined) {
      nextState = setCourtAdvisor(nextState, null, 0);
    }
    return nextState;
  }

  const taker = captorFactionId !== null && state.factions[captorFactionId]?.capitalCityId !== null ? captorFactionId : null;
  let cities = { ...state.cities };
  let factions = { ...state.factions, [factionId]: { ...faction, capitalCityId: null, delegatedCityIds: [] } };
  if (taker !== null) {
    const takerFaction = factions[taker]!;
    for (const [cityId, city] of Object.entries(cities)) {
      if (city.factionId !== factionId) continue;
      cities[cityId] = {
        ...city,
        ...(state.campaignRules.strategy === "realm" && (state.realmEconomyRulesVersion ?? 0) >= 4 ? {
          specialization: "royalGovernance" as const, specializationPinned: false,
          pendingSpecialization: undefined, specializationChangeMonth: undefined,
        } : {}),
        factionId: taker, delegationPolicy: null, governorGeneralId: null, actedThisTurn: true,
      };
      events.push({ type: "cityCaptured", cityId: city.id, previousFactionId: factionId, newFactionId: taker, survivingTroops: city.troops });
    }
    factions = {
      ...factions,
      [taker]: { ...takerFaction, delegatedCityIds: [...takerFaction.delegatedCityIds] },
    };
  }
  events.push({ type: "factionEliminated", factionId, cityId: fallbackCityId });
  return {
    ...state,
    cities,
    factions,
    diplomacy: state.diplomacy.filter(({ factionA, factionB }) => factionA !== factionId && factionB !== factionId),
  };
}

function resolvePrisoner(
  state: GameState,
  generalId: GeneralId,
  disposition: PrisonerDisposition,
  rng: RngState,
  simulationModelingRules = true,
): StepGameResult {
  if (state.phase !== "strategy") return reject({ code: "invalid-phase", phase: state.phase });
  const faction = state.factions[state.activeFactionId];
  if (faction === undefined) return reject({ code: "faction-not-found", factionId: state.activeFactionId });
  const prisoner = state.generals[generalId];
  if (prisoner === undefined) return reject({ code: "general-not-found", generalId });
  if (prisoner.status !== "captured" || prisoner.capturedByFactionId !== faction.id) {
    return reject({ code: "general-not-prisoner", generalId });
  }

  if (disposition === "recruit") {
    if (prisoner.recruitRefused) return reject({ code: "prisoner-recruit-refused", generalId });
    const successChance = estimatePrisonerRecruitChance(state, faction.id, generalId)!;
    const roll = nextInt(rng, 1, 100);
    if (roll.value <= successChance) {
      const loyaltyRoll = nextInt(roll.nextState, 52, 65);
      const stationCityId = state.cities[prisoner.cityId]?.factionId === faction.id
        ? prisoner.cityId
        : faction.capitalCityId ?? highestDevelopmentCity(state.cities, faction.id)?.id ?? prisoner.cityId;
      return {
        ok: true,
        nextState: {
          ...state,
          generals: {
            ...state.generals,
            [generalId]: {
              ...prisoner,
              factionId: faction.id,
              cityId: stationCityId,
              status: "active",
              capturedByFactionId: null,
              originFactionId: null,
              recruitRefused: false,
              loyalty: loyaltyRoll.value,
              isKnown: true,
              actedThisTurn: true,
            },
          },
        },
        nextRng: loyaltyRoll.nextState,
        events: [{
          type: "prisonerResolved",
          factionId: faction.id,
          generalId,
          disposition: "recruit",
          success: true,
          roll: roll.value,
          successChance,
          newLoyalty: loyaltyRoll.value,
        }],
      };
    }
    return {
      ok: true,
      nextState: {
        ...state,
        generals: { ...state.generals, [generalId]: { ...prisoner, recruitRefused: true } },
      },
      nextRng: roll.nextState,
      events: [{
        type: "prisonerResolved",
        factionId: faction.id,
        generalId,
        disposition: "recruit",
        success: false,
        roll: roll.value,
        successChance,
      }],
    };
  }

  if (disposition === "execute") {
    const originId = prisoner.originFactionId ?? null;
    const originFaction = originId === null ? undefined : state.factions[originId];
    let diplomacy = state.diplomacy;
    if (originId !== null && originFaction?.capitalCityId != null && originId !== faction.id) {
      const exists = diplomacy.some((relation) => pairKey(relation.factionA, relation.factionB) === pairKey(faction.id, originId));
      diplomacy = exists
        ? diplomacy.map((relation) => pairKey(relation.factionA, relation.factionB) === pairKey(faction.id, originId)
          ? { ...relation, status: "hostile" as const, expiresAtMonth: null }
          : relation)
        : [...diplomacy, { factionA: faction.id, factionB: originId, status: "hostile" as const, expiresAtMonth: null }];
    }
    const updatedFaction = { ...faction, executionCount: (faction.executionCount ?? 0) + 1 };
    const wasRuler = originFaction?.rulerGeneralId === generalId;
    const repDelta = wasRuler
      ? MODELING_CONFIG.diplomacy.reputation.deltas.rulerExecuted
      : MODELING_CONFIG.diplomacy.reputation.deltas.prisonerExecuted;
    let nextState: GameState = {
      ...state,
      diplomacy,
      factions: {
        ...state.factions,
        [faction.id]: simulationModelingRules ? adjustFactionReputation(updatedFaction, repDelta, 1) : updatedFaction,
      },
      generals: {
        ...state.generals,
        [generalId]: {
          ...prisoner,
          status: "dead",
          factionId: null,
          capturedByFactionId: null,
          recruitRefused: false,
          isKnown: false,
          actedThisTurn: true,
        },
      },
    };
    const events: DomainEvent[] = [{
      type: "prisonerResolved",
      factionId: faction.id,
      generalId,
      disposition: "execute",
      success: true,
    }];
    if (originId !== null) {
      nextState = handleRulerLoss(nextState, originId, faction.id, prisoner.cityId, events);
    }
    const end = resolveCampaignEnd(nextState, prisoner.cityId);
    if (end !== null) events.push(end.event);
    return { ok: true, nextState: end?.state ?? nextState, nextRng: rng, events };
  }

  // disposition === "release"
  const originId = prisoner.originFactionId ?? null;
  const originFaction = originId === null ? undefined : state.factions[originId];
  const originActive = originId !== null && originFaction !== undefined && originFaction.capitalCityId !== null;
  const destinationCityId = originActive
    ? originFaction.capitalCityId ?? highestDevelopmentCity(state.cities, originId)?.id ?? prisoner.cityId
    : prisoner.cityId;
  const releasedFaction = {
    ...faction,
    releaseCount: (faction.releaseCount ?? 0) + 1,
    ...(faction.executionCount !== undefined && faction.executionCount > 0 ? { executionCount: faction.executionCount - 1 } : {}),
  };
  return {
    ok: true,
    nextState: {
      ...state,
      factions: {
        ...state.factions,
        [faction.id]: simulationModelingRules
          ? adjustFactionReputation(releasedFaction, MODELING_CONFIG.diplomacy.reputation.deltas.prisonerReleased)
          : releasedFaction,
      },
      generals: {
        ...state.generals,
        [generalId]: {
          ...prisoner,
          status: "active",
          factionId: originActive ? originId : null,
          cityId: destinationCityId,
          capturedByFactionId: null,
          originFactionId: null,
          recruitRefused: false,
          isKnown: true,
          actedThisTurn: true,
        },
      },
    },
    nextRng: rng,
    events: [{
      type: "prisonerResolved",
      factionId: faction.id,
      generalId,
      disposition: "release",
      success: true,
    }],
  };
}

function rewardGeneral(state: GameState, generalId: GeneralId, rng: RngState): StepGameResult {
  if (state.phase !== "strategy") return reject({ code: "invalid-phase", phase: state.phase });
  const faction = state.factions[state.activeFactionId];
  if (faction === undefined) return reject({ code: "faction-not-found", factionId: state.activeFactionId });
  const general = state.generals[generalId];
  if (general === undefined) return reject({ code: "general-not-found", generalId });
  if (general.factionId !== faction.id || !isGeneralActive(general) || general.id === faction.rulerGeneralId
    || general.rewardedThisTurn || general.loyalty >= 100) {
    return reject({ code: "general-reward-unavailable", generalId });
  }
  if (faction.gold < REWARD_GENERAL_GOLD) {
    return reject({ code: "insufficient-gold", required: REWARD_GENERAL_GOLD, available: faction.gold });
  }
  const newLoyalty = clamp(general.loyalty + REWARD_GENERAL_LOYALTY_GAIN, 0, 100);
  return {
    ok: true,
    nextState: {
      ...state,
      factions: { ...state.factions, [faction.id]: { ...faction, gold: faction.gold - REWARD_GENERAL_GOLD } },
      generals: {
        ...state.generals,
        [generalId]: { ...general, loyalty: newLoyalty, rewardedThisTurn: true },
      },
    },
    nextRng: rng,
    events: [{
      type: "generalRewarded",
      factionId: faction.id,
      generalId,
      goldSpent: REWARD_GENERAL_GOLD,
      previousLoyalty: general.loyalty,
      newLoyalty,
    }],
  };
}

function designateKeyRetainer(
  state: GameState,
  generalId: GeneralId,
  role: "retainer" | "governor",
  assign: boolean,
  rng: RngState,
): StepGameResult {
  if (state.phase !== "strategy") return reject({ code: "invalid-phase", phase: state.phase });
  const faction = state.factions[state.activeFactionId];
  if (faction === undefined) return reject({ code: "faction-not-found", factionId: state.activeFactionId });
  const general = state.generals[generalId];
  if (general === undefined) return reject({ code: "general-not-found", generalId });
  if (general.factionId !== faction.id || !isGeneralActive(general) || general.id === faction.rulerGeneralId) {
    return reject({ code: "key-retainer-unavailable", generalId });
  }

  let nextFactions = state.factions;
  let nextCities = state.cities;
  let cityId: CityId | undefined;
  let changed = false;

  if (role === "retainer") {
    const current = faction.keyRetainerIds ?? [];
    const has = current.includes(generalId);
    if (assign) {
      if (has) return reject({ code: "key-retainer-unavailable", generalId });
      if (current.length >= MAX_KEY_RETAINERS) return reject({ code: "key-retainer-limit-reached", limit: MAX_KEY_RETAINERS });
      nextFactions = { ...nextFactions, [faction.id]: { ...faction, keyRetainerIds: [...current, generalId] } };
      changed = true;
    } else {
      if (!has) return reject({ code: "key-retainer-unavailable", generalId });
      nextFactions = { ...nextFactions, [faction.id]: { ...faction, keyRetainerIds: current.filter((id) => id !== generalId) } };
      changed = true;
    }
  } else {
    const stationCity = state.cities[general.cityId];
    if (stationCity === undefined || stationCity.factionId !== faction.id) {
      return reject({ code: "key-retainer-unavailable", generalId });
    }
    cityId = stationCity.id;
    if (assign && stationCity.governorGeneralId === generalId) return reject({ code: "key-retainer-unavailable", generalId });
    if (!assign && stationCity.governorGeneralId !== generalId) return reject({ code: "key-retainer-unavailable", generalId });
    nextCities = {
      ...nextCities,
      [stationCity.id]: { ...stationCity, governorGeneralId: assign ? generalId : null },
    };
    changed = true;
  }

  if (!changed) return reject({ code: "key-retainer-unavailable", generalId });
  const shouldGrantHonor = assign && !general.honoredThisTurn;
  const newLoyalty = shouldGrantHonor ? clamp(general.loyalty + HONOR_LOYALTY_GAIN, 0, 100) : general.loyalty;
  return {
    ok: true,
    nextState: {
      ...state,
      factions: nextFactions,
      cities: nextCities,
      generals: {
        ...state.generals,
        [generalId]: {
          ...general,
          loyalty: newLoyalty,
          ...(shouldGrantHonor ? { honoredThisTurn: true } : {}),
        },
      },
    },
    nextRng: rng,
    events: [{
      type: "keyRetainerDesignated",
      factionId: faction.id,
      generalId,
      role,
      assigned: assign,
      ...(cityId === undefined ? {} : { cityId }),
      previousLoyalty: general.loyalty,
      newLoyalty,
    }],
  };
}

function applyQuarterlyLoyaltyBonuses(state: GameState): { readonly state: GameState; readonly events: readonly DomainEvent[] } {
  const generals = { ...state.generals };
  const events: DomainEvent[] = [];
  for (const general of Object.values(generals).sort((a, b) => a.id.localeCompare(b.id))) {
    if (general.factionId === null || !isGeneralActive(general)) continue;
    const faction = state.factions[general.factionId];
    if (faction === undefined || faction.capitalCityId === null || faction.rulerGeneralId === general.id) continue;
    const city = state.cities[general.cityId];
    const isHonored = faction.activeAdvisorId === general.id
      || (faction.keyRetainerIds?.includes(general.id) ?? false)
      || city?.governorGeneralId === general.id;
    if (isHonored && general.loyalty < 100) {
      const newLoyalty = clamp(general.loyalty + QUARTERLY_HONOR_LOYALTY_GAIN, 0, 100);
      generals[general.id] = { ...general, loyalty: newLoyalty };
      events.push({
        type: "generalLoyaltyAdjusted",
        factionId: faction.id,
        generalId: general.id,
        previousLoyalty: general.loyalty,
        newLoyalty,
        reason: "quarterly-honor",
      });
    } else if (!isHonored && city !== undefined && !city.isSupplied && general.loyalty < 75 && general.loyalty > 0) {
      const newLoyalty = clamp(general.loyalty - 2, 0, 100);
      generals[general.id] = { ...general, loyalty: newLoyalty };
      events.push({
        type: "generalLoyaltyAdjusted",
        factionId: faction.id,
        generalId: general.id,
        previousLoyalty: general.loyalty,
        newLoyalty,
        reason: "unsupplied-neglect",
      });
    }
  }
  return { state: { ...state, generals }, events };
}
