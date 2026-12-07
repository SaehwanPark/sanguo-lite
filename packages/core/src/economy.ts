import { ADVISOR_BALANCE_CONFIG, type AdvisorBalanceConfig } from "./advisor-balance-config.js";
import { applyMonthlyCitySpecializations } from "./city-specialization.js";
import type { BattleState, BattleSummary, City, CityId, DomainEvent, FactionId, GameState } from "./model.js";
import { MODELING_CONFIG } from "./modeling-config.js";
import { nextUnitFloat, seededDecisionRng } from "./rng.js";
import { cityCapitalDistance, factionSupplyDistances } from "./supply.js";
import { computeTradeSettlement } from "./trade.js";

export { cityCapitalDistance, factionSupplyDistances } from "./supply.js";

/** Returns true when a governor or stationed key retainer mitigates remote administrative decay. */
export function hasAdministrativeMitigation(state: GameState, city: City): boolean {
  const faction = state.factions[city.factionId];
  if (faction === undefined) return false;
  if (city.governorGeneralId != null) {
    const governor = state.generals[city.governorGeneralId];
    if (governor !== undefined && governor.factionId === city.factionId
      && governor.cityId === city.id && governor.status !== "captured" && governor.status !== "dead") {
      return true;
    }
  }
  const retainers = new Set(faction.keyRetainerIds ?? []);
  if (retainers.size === 0) return false;
  return Object.values(state.generals).some((general) =>
    general.factionId === city.factionId
    && general.cityId === city.id
    && general.status !== "captured"
    && general.status !== "dead"
    && retainers.has(general.id));
}

/**
 * Evaluates Boulding's Loss of Strength Gradient for administrative & tax efficiency.
 * Cities within 2 hops of the capital operate at 100%; further cities decay unless mitigated.
 */
export function cityAdministrativeEfficiency(
  state: GameState,
  city: City,
  simulationModelingRules = true,
  distance?: number,
): number {
  if (!simulationModelingRules) return 1;
  let efficiency = 1;
  if (city.isSupplied) {
    const hops = distance ?? cityCapitalDistance(state, city);
    const {
      freeHops,
      penaltyPerExcessHop,
      minEfficiency,
      mitigatedPenaltyPerExcessHop,
      mitigatedMinEfficiency,
    } = MODELING_CONFIG.economy.lossOfStrengthGradient;
    if (Number.isFinite(hops) && hops > freeHops) {
      const excess = hops - freeHops;
      const mitigated = hasAdministrativeMitigation(state, city);
      const penalty = mitigated ? mitigatedPenaltyPerExcessHop : penaltyPerExcessHop;
      const floor = mitigated ? mitigatedMinEfficiency : minEfficiency;
      efficiency = Math.max(floor, 1 - excess * penalty);
    }
  }
  return efficiency * cityMoraleEfficiency(state, city);
}

/** Returns civic stability (0..100), falling back to city morale for legacy saves and uncaptured cities. */
export function cityCivicMorale(city: City): number {
  return city.civicMorale ?? city.morale;
}

/** Returns the settlement efficiency imposed by public order in a new realm economy. */
export function cityMoraleEfficiency(state: GameState, city: City): number {
  if (state.campaignRules.strategy !== "realm" || (state.realmEconomyRulesVersion ?? 0) < 1) return 1;
  const { fullEfficiencyMorale, minAdministrativeEfficiency } = MODELING_CONFIG.economy.occupation;
  const civic = cityCivicMorale(city);
  if (civic >= fullEfficiencyMorale) return 1;
  const moraleRatio = Math.max(0, civic) / fullEfficiencyMorale;
  return minAdministrativeEfficiency + (1 - minAdministrativeEfficiency) * moraleRatio;
}

/** Returns the share of a harvest disruption prevented by the city's irrigation. */
export function irrigationDisasterMitigation(city: City): number {
  const maximum = MODELING_CONFIG.economy.agriculture.maxIrrigationDisasterMitigation;
  return Math.min(1, Math.max(0, city.irrigation) / 100) * maximum;
}

/** Returns the average harvest retained across normal and disrupted months. */
export function expectedHarvestRetention(city: City): number {
  const { monthlyDisasterChance, disasterFoodLossRate } = MODELING_CONFIG.economy.agriculture;
  return 1 - monthlyDisasterChance * disasterFoodLossRate * (1 - irrigationDisasterMitigation(city));
}

function realizedHarvestRetention(state: GameState, city: City, seed: number): number {
  const { monthlyDisasterChance, disasterFoodLossRate } = MODELING_CONFIG.economy.agriculture;
  const roll = nextUnitFloat(seededDecisionRng(
    state.year,
    state.month,
    `${state.scenarioId}:${city.id}`,
    seed,
  )).value;
  if (roll >= monthlyDisasterChance) return 1;
  return 1 - disasterFoodLossRate * (1 - irrigationDisasterMitigation(city));
}

/** Returns post-capture civic order while keeping historical campaigns on their original loss rule. */
export function capturedCityMorale(state: GameState, city: City): number {
  const civic = cityCivicMorale(city);
  if (state.campaignRules.strategy !== "realm" || (state.realmEconomyRulesVersion ?? 0) < 1) {
    return Math.max(30, civic - 15);
  }
  const { captureMoraleLoss, captureMoraleCeiling } = MODELING_CONFIG.economy.occupation;
  return Math.max(0, Math.min(captureMoraleCeiling, civic - captureMoraleLoss));
}

/** Transfers surviving attackers' troop-weighted morale to a newly captured city with a bounded victory adjustment. */
export function victoryTransferredMorale(
  battle: BattleState,
  cause: BattleSummary["cause"],
  fallbackMorale: number,
): number {
  const surviving = Object.values(battle.units).filter(
    (unit) => unit.factionId === battle.attackerFactionId && unit.troops > 0 && unit.morale > 0,
  );
  const survivingTroops = surviving.reduce((sum, unit) => sum + unit.troops, 0);
  const weightedMorale = survivingTroops > 0
    ? Math.round(surviving.reduce((sum, unit) => sum + unit.troops * unit.morale, 0) / survivingTroops)
    : fallbackMorale;
  if (cause === "empty" || battle.initialDefenderTroops <= 0) {
    return Math.max(1, Math.min(100, weightedMorale));
  }
  const casualtyRate = battle.initialAttackerTroops > 0
    ? Math.max(0, battle.initialAttackerTroops - survivingTroops) / battle.initialAttackerTroops
    : 0;
  const defenderRatio = battle.initialAttackerTroops > 0
    ? Math.min(1, battle.initialDefenderTroops / (battle.initialAttackerTroops * 0.25))
    : 0;
  const rawBonus = casualtyRate <= 0.15 ? 8 : casualtyRate <= 0.30 ? 4 : casualtyRate <= 0.50 ? 0 : -5;
  const fatigue = ((battle.carryoverMonths ?? 0) + (battle.expeditionExcessHops ?? 0)) * 2;
  const adjustedBonus = rawBonus > 0 ? Math.max(0, Math.round(rawBonus * defenderRatio) - fatigue) : rawBonus;
  return Math.max(1, Math.min(100, weightedMorale + adjustedBonus));
}

export function monthlyIncomeForCity(
  city: City,
  realm: boolean,
  administrativeEfficiency = 1,
  realmEconomyRulesVersion = 0,
  harvestRetention = expectedHarvestRetention(city),
): { readonly gold: number; readonly food: number } {
  const incomeRate = city.isSupplied ? 10 : 5;
  const agricultureRules = realm && realmEconomyRulesVersion >= 2;
  const rawGold = city.commerce * incomeRate
    + (realm && !agricultureRules ? city.development * (city.isSupplied ? 2 : 1) : 0);
  const rawFood = agricultureRules
    ? Math.floor(city.development * incomeRate * MODELING_CONFIG.economy.agriculture.foodPerAgriculturePoint)
    : Math.floor(city.irrigation * incomeRate * 6);
  const administratedFood = Math.floor(rawFood * administrativeEfficiency);
  return {
    gold: Math.floor(rawGold * administrativeEfficiency),
    food: agricultureRules ? Math.floor(administratedFood * harvestRetention) : administratedFood,
  };
}

function storageForCity(isSupplied: boolean): number {
  const config = MODELING_CONFIG.economy.supplyEconomy;
  return isSupplied ? config.suppliedCityStorage : config.isolatedCityStorage;
}

export function foodStorageCapacity(state: GameState, factionId: FactionId): number | null {
  if (state.supplyEconomyRulesVersion !== 1) return null;
  return Object.values(state.cities).reduce((total, city) =>
    total + (city.factionId === factionId ? storageForCity(city.isSupplied) : 0), 0);
}

export function settleMonthlyEconomy(
  state: GameState,
  factionIds = Object.keys(state.factions).sort(),
  simulationModelingRules = true,
  balanceConfig: AdvisorBalanceConfig = ADVISOR_BALANCE_CONFIG,
  harvestSeed?: number,
): { readonly state: GameState; readonly events: readonly DomainEvent[] } {
  const trade = computeTradeSettlement(state);
  const cities = { ...state.cities };
  const factions = { ...state.factions };
  const events: DomainEvent[] = [];
  const supplyEconomy = state.supplyEconomyRulesVersion === 1;
  const garrisonMultiplier = supplyEconomy ? MODELING_CONFIG.economy.supplyEconomy.garrisonMultiplier
    : simulationModelingRules ? MODELING_CONFIG.economy.standingArmyMaintenance.garrisonMultiplier : 1;
  const supportsDifficulty = simulationModelingRules && state.campaignRules.strategyBriefing === "lookahead" && state.difficulty !== undefined;
  for (const factionId of factionIds) {
    const faction = factions[factionId]!;
    if (faction.capitalCityId === null) continue;
    const ownedCities = Object.values(cities)
      .filter((city) => city.factionId === faction.id)
      .sort((left, right) => left.id.localeCompare(right.id));
    const distances = factionSupplyDistances(state, faction.id, ownedCities);
    const aiIncomeScale = supportsDifficulty && faction.id !== state.playerFactionId
      ? balanceConfig.aiResourceScale[state.difficulty!]
      : 1;
    let goldIncome = 0;
    let foodIncome = 0;
    let maintenance = 0;
    let totalTroops = 0;
    let harvestLoss = 0;
    const agricultureRules = state.campaignRules.strategy === "realm" && (state.realmEconomyRulesVersion ?? 0) >= 2;
    for (const city of ownedCities) {
      const isSupplied = distances.has(city.id);
      if (city.isSupplied !== isSupplied) {
        events.push({ type: "citySupplyChanged", cityId: city.id, factionId: faction.id, isSupplied });
      }
      const suppliedCity = { ...city, isSupplied };
      cities[city.id] = suppliedCity;
      const efficiency = cityAdministrativeEfficiency(state, suppliedCity, simulationModelingRules, distances.get(city.id));
      const realm = state.campaignRules.strategy === "realm";
      const rulesVersion = state.realmEconomyRulesVersion ?? 0;
      const normalIncome = agricultureRules ? monthlyIncomeForCity(suppliedCity, realm, efficiency, rulesVersion, 1) : null;
      const retention = agricultureRules && harvestSeed !== undefined
        ? realizedHarvestRetention(state, suppliedCity, harvestSeed)
        : undefined;
      const income = monthlyIncomeForCity(suppliedCity, realm, efficiency, rulesVersion, retention);
      if (normalIncome !== null) harvestLoss += Math.max(0, normalIncome.food - income.food);
      goldIncome += income.gold;
      foodIncome += income.food;
      maintenance += Math.ceil(city.troops / 10 * garrisonMultiplier);
      totalTroops += city.troops;
    }
    if (aiIncomeScale !== 1) {
      goldIncome = Math.floor(goldIncome * aiIncomeScale);
      foodIncome = Math.floor(foodIncome * aiIncomeScale);
    }
    const tradeGoldIncome = trade.goldByFaction[faction.id] ?? 0;
    const tradeRouteCount = trade.routeCountByFaction[faction.id] ?? 0;
    goldIncome += tradeGoldIncome;
    const availableFood = faction.food + foodIncome;
    const netFood = Math.max(0, availableFood - maintenance);
    const capacity = supplyEconomy
      ? distances.size * storageForCity(true) + (ownedCities.length - distances.size) * storageForCity(false)
      : Number.POSITIVE_INFINITY;
    const spoiledFood = Math.max(0, netFood - capacity);
    const foodShortage = Math.max(0, maintenance - availableFood);
    let troopAttrition = 0;
    for (const city of ownedCities) {
      const updatedCity = cities[city.id]!;
      const isolatedLoss = updatedCity.isSupplied ? 0 : Math.ceil(updatedCity.troops * 0.05);
      const shortageLoss = foodShortage === 0 ? 0 : Math.ceil(updatedCity.troops * foodShortage / Math.max(1, totalTroops));
      const losses = Math.min(updatedCity.troops, isolatedLoss + shortageLoss);
      const morale = Math.max(0, Math.min(100, updatedCity.morale + (updatedCity.isSupplied ? 2 : -5) - (foodShortage > 0 ? 5 : 0)));
      troopAttrition += losses;
      cities[city.id] = { ...updatedCity, troops: updatedCity.troops - losses, morale };
    }
    factions[faction.id] = {
      ...faction,
      gold: faction.gold + goldIncome,
      food: netFood - spoiledFood,
    };
    events.push({
      type: "monthlySettlement", factionId: faction.id, goldIncome, foodIncome,
      maintenance, foodShortage, troopAttrition,
      ...(tradeRouteCount > 0 ? { tradeGoldIncome, tradeRouteCount } : {}),
      ...(harvestLoss > 0 ? { harvestLoss } : {}),
      ...(spoiledFood > 0 ? { spoiledFood } : {}),
    });
  }
  const settled = { ...state, cities, factions };
  const specializations = applyMonthlyCitySpecializations(settled);
  return {
    state: { ...settled, cities: specializations.cities },
    events: [...events, ...specializations.events],
  };
}

export function suppliedCitiesForFaction(
  state: GameState,
  factionId: FactionId,
  ownedCities: readonly GameState["cities"][string][],
): Set<CityId> {
  return new Set(factionSupplyDistances(state, factionId, ownedCities).keys());
}
