import type { City, CityId, DomainEvent, FactionId, GameState } from "./model.js";

export function monthlyIncomeForCity(city: City, realm: boolean): { readonly gold: number; readonly food: number } {
  const incomeRate = city.isSupplied ? 10 : 5;
  return {
    gold: city.commerce * incomeRate + (realm ? city.development * (city.isSupplied ? 2 : 1) : 0),
    food: Math.floor(city.irrigation * incomeRate * 6),
  };
}

export function settleMonthlyEconomy(state: GameState, factionIds = Object.keys(state.factions).sort()): { readonly state: GameState; readonly events: readonly DomainEvent[] } {
  const cities = { ...state.cities };
  const factions = { ...state.factions };
  const events: DomainEvent[] = [];
  for (const factionId of factionIds) {
    const faction = factions[factionId]!;
    if (faction.capitalCityId === null) continue;
    const ownedCities = Object.values(cities)
      .filter((city) => city.factionId === faction.id)
      .sort((left, right) => left.id.localeCompare(right.id));
    const supplied = suppliedCitiesForFaction({ ...state, cities }, faction.id, ownedCities);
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
      const income = monthlyIncomeForCity(suppliedCity, state.campaignRules.strategy === "realm");
      goldIncome += income.gold;
      foodIncome += income.food;
      maintenance += Math.ceil(city.troops / 10);
      totalTroops += city.troops;
    }
    const availableFood = faction.food + foodIncome;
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
      food: Math.max(0, availableFood - maintenance),
    };
    events.push({
      type: "monthlySettlement", factionId: faction.id, goldIncome, foodIncome,
      maintenance, foodShortage, troopAttrition,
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
  const faction = state.factions[factionId]!;
  const rulerCity = state.generals[faction.rulerGeneralId]?.cityId;
  const preferred = state.campaignRules.strategy === "realm" ? faction.capitalCityId : rulerCity;
  const origin = preferred != null && ownedIds.has(preferred) ? preferred : [...ownedIds].sort()[0]!;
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
