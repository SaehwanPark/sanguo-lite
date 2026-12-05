import type { City, CityId, FactionId, GameState } from "./model.js";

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
