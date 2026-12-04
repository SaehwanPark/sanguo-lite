import { ADVISOR_BALANCE_CONFIG, type AdvisorBalanceConfig } from "./advisor-balance-config.js";
import type { City, CityId, DomainEvent, FactionId, GameState } from "./model.js";
import { MODELING_CONFIG } from "./modeling-config.js";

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

/** Computes shortest hop distance along owned cities from the faction's supply origin to city. */
export function cityCapitalDistance(state: GameState, city: City): number {
  const ownedCities = Object.values(state.cities)
    .filter((candidate) => candidate.factionId === city.factionId)
    .sort((left, right) => left.id.localeCompare(right.id));
  const origin = factionSupplyOrigin(state, city.factionId, ownedCities);
  if (origin === undefined) return Number.POSITIVE_INFINITY;
  if (origin === city.id) return 0;

  const ownedIds = new Set(ownedCities.map((candidate) => candidate.id));
  const distances = new Map<CityId, number>([[origin, 0]]);
  const frontier: CityId[] = [origin];
  while (frontier.length > 0) {
    const currentId = frontier.shift()!;
    const currentDistance = distances.get(currentId)!;
    const currentCity = state.cities[currentId];
    if (currentCity === undefined) continue;
    for (const neighborId of currentCity.adjacentCityIds) {
      if (!ownedIds.has(neighborId) || distances.has(neighborId)) continue;
      const nextDistance = currentDistance + 1;
      if (neighborId === city.id) return nextDistance;
      distances.set(neighborId, nextDistance);
      frontier.push(neighborId);
    }
  }
  return Number.POSITIVE_INFINITY;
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
): number {
  if (!simulationModelingRules || !city.isSupplied) return 1;
  const hops = cityCapitalDistance(state, city);
  const {
    freeHops,
    penaltyPerExcessHop,
    minEfficiency,
    mitigatedPenaltyPerExcessHop,
    mitigatedMinEfficiency,
  } = MODELING_CONFIG.economy.lossOfStrengthGradient;
  if (!Number.isFinite(hops) || hops <= freeHops) return 1;
  const excess = hops - freeHops;
  const mitigated = hasAdministrativeMitigation(state, city);
  const penalty = mitigated ? mitigatedPenaltyPerExcessHop : penaltyPerExcessHop;
  const floor = mitigated ? mitigatedMinEfficiency : minEfficiency;
  return Math.max(floor, 1 - excess * penalty);
}

export function monthlyIncomeForCity(
  city: City,
  realm: boolean,
  administrativeEfficiency = 1,
): { readonly gold: number; readonly food: number } {
  const incomeRate = city.isSupplied ? 10 : 5;
  const rawGold = city.commerce * incomeRate + (realm ? city.development * (city.isSupplied ? 2 : 1) : 0);
  const rawFood = Math.floor(city.irrigation * incomeRate * 6);
  return {
    gold: Math.floor(rawGold * administrativeEfficiency),
    food: Math.floor(rawFood * administrativeEfficiency),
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
    const supplied = suppliedCitiesForFaction({ ...state, cities }, faction.id, ownedCities);
    const aiIncomeScale = supportsDifficulty && faction.id !== state.playerFactionId
      ? balanceConfig.aiResourceScale[state.difficulty!]
      : 1;
    let goldIncome = 0;
    let foodIncome = 0;
    let maintenance = 0;
    let totalTroops = 0;
    for (const city of ownedCities) {
      const isSupplied = supplied.has(city.id);
      if (city.isSupplied !== isSupplied) {
        events.push({ type: "citySupplyChanged", cityId: city.id, factionId: faction.id, isSupplied });
      }
      const suppliedCity = { ...city, isSupplied };
      cities[city.id] = suppliedCity;
      const efficiency = cityAdministrativeEfficiency({ ...state, cities }, suppliedCity, simulationModelingRules);
      const income = monthlyIncomeForCity(suppliedCity, state.campaignRules.strategy === "realm", efficiency);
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
      ? supplied.size * storageForCity(true) + (ownedCities.length - supplied.size) * storageForCity(false)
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
      maintenance, foodShortage, troopAttrition, ...(spoiledFood > 0 ? { spoiledFood } : {}),
    });
  }
  return { state: { ...state, cities, factions }, events };
}

export function suppliedCitiesForFaction(
  state: GameState,
  factionId: FactionId,
  ownedCities: readonly GameState["cities"][string][],
): Set<CityId> {
  const ownedIds = new Set(ownedCities.map((city) => city.id));
  if (ownedIds.size === 0) {
    return new Set();
  }
  const origin = factionSupplyOrigin(state, factionId, ownedCities)!;
  const supplied = new Set<CityId>([origin]);
  const frontier = [origin];
  while (frontier.length > 0) {
    const city = state.cities[frontier.shift()!]!;
    for (const neighborId of city.adjacentCityIds) {
      if (!ownedIds.has(neighborId) || supplied.has(neighborId)) {
        continue;
      }
      supplied.add(neighborId);
      frontier.push(neighborId);
    }
  }
  return supplied;
}
