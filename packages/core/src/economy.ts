import { ADVISOR_BALANCE_CONFIG, type AdvisorBalanceConfig } from "./advisor-balance-config.js";
import type { City, CityId, DomainEvent, FactionId, GameState } from "./model.js";
import { MODELING_CONFIG } from "./modeling-config.js";
import { nextUnitFloat, seededDecisionRng } from "./rng.js";

function factionSupplyOrigin(
  state: GameState,
  factionId: FactionId,
  ownedCities: readonly City[],
): CityId | undefined {
  const ownedIds = new Set(ownedCities.map((city) => city.id));
  if (ownedIds.size === 0) return undefined;
  const faction = state.factions[factionId];
  if (faction === undefined) return [...ownedIds].sort()[0];
  const rulerCity = state.generals[faction.rulerGeneralId]?.cityId;
  const preferred = state.campaignRules.strategy === "realm" ? faction.capitalCityId : rulerCity;
  return preferred != null && ownedIds.has(preferred) ? preferred : [...ownedIds].sort()[0];
}

export function factionSupplyDistances(
  state: GameState,
  factionId: FactionId,
  ownedCities: readonly City[] = Object.values(state.cities).filter((city) => city.factionId === factionId),
): ReadonlyMap<CityId, number> {
  const origin = factionSupplyOrigin(state, factionId, ownedCities);
  if (origin === undefined) return new Map();
  const ownedIds = new Set(ownedCities.map((city) => city.id));
  const distances = new Map<CityId, number>([[origin, 0]]);
  const frontier = [origin];
  for (let index = 0; index < frontier.length; index += 1) {
    const cityId = frontier[index]!;
    const distance = distances.get(cityId)!;
    for (const neighbor of state.cities[cityId]?.adjacentCityIds ?? []) {
      if (!ownedIds.has(neighbor) || distances.has(neighbor)) continue;
      distances.set(neighbor, distance + 1);
      frontier.push(neighbor);
    }
  }
  return distances;
}

/** Computes shortest hop distance along owned cities from the faction's supply origin to city. */
export function cityCapitalDistance(state: GameState, city: City): number {
  return factionSupplyDistances(state, city.factionId).get(city.id) ?? Number.POSITIVE_INFINITY;
}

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

/** Returns the settlement efficiency imposed by public order in a new realm economy. */
export function cityMoraleEfficiency(state: GameState, city: City): number {
  if (state.campaignRules.strategy !== "realm" || (state.realmEconomyRulesVersion ?? 0) < 1) return 1;
  const { fullEfficiencyMorale, minAdministrativeEfficiency } = MODELING_CONFIG.economy.occupation;
  if (city.morale >= fullEfficiencyMorale) return 1;
  const moraleRatio = Math.max(0, city.morale) / fullEfficiencyMorale;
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

/** Returns post-capture morale while keeping historical campaigns on their original loss rule. */
export function capturedCityMorale(state: GameState, city: City): number {
  if (state.campaignRules.strategy !== "realm" || (state.realmEconomyRulesVersion ?? 0) < 1) {
    return Math.max(30, city.morale - 15);
  }
  const { captureMoraleLoss, captureMoraleCeiling } = MODELING_CONFIG.economy.occupation;
  return Math.max(0, Math.min(captureMoraleCeiling, city.morale - captureMoraleLoss));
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
      ...(harvestLoss > 0 ? { harvestLoss } : {}),
      ...(spoiledFood > 0 ? { spoiledFood } : {}),
    });
  }
  return { state: { ...state, cities, factions }, events };
}

export function suppliedCitiesForFaction(
  state: GameState,
  factionId: FactionId,
  ownedCities: readonly GameState["cities"][string][],
): Set<CityId> {
  return new Set(factionSupplyDistances(state, factionId, ownedCities).keys());
}
