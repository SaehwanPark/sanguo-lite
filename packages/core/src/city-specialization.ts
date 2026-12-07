import { absoluteMonth } from "./calendar.js";
import { cityCivicMorale } from "./economy.js";
import { MODELING_CONFIG } from "./modeling-config.js";
import { computeTradeSettlement } from "./trade.js";
import type { City, CitySpecialization, DomainEvent, GameState } from "./model.js";

const specializationActions: Readonly<Record<CitySpecialization, readonly string[]>> = {
  farmingLogistics: ["developCity", "improveCityIrrigation", "transportTroops"],
  commercialTrade: ["improveCityCommerce", "negotiate"],
  militaryFortress: ["recruitTroops", "trainTroops", "transportTroops", "moveGeneral"],
  royalGovernance: ["stabilizeCity", "recruitGeneral", "searchGeneral"],
};

function specializationRulesEnabled(state: GameState): boolean {
  return state.campaignRules.strategy === "realm" && (state.realmEconomyRulesVersion ?? 0) >= 4;
}

function tradeCities(state: GameState): ReadonlySet<string> {
  return new Set(computeTradeSettlement(state).routes.flatMap((route) => [route.cityA, route.cityB]));
}

function hasHostileNeighbor(state: GameState, city: City): boolean {
  return city.adjacentCityIds.some((neighborId) => {
    const neighbor = state.cities[neighborId];
    if (neighbor === undefined || neighbor.factionId === city.factionId) return false;
    const relation = state.diplomacy.find((candidate) =>
      (candidate.factionA === city.factionId && candidate.factionB === neighbor.factionId)
      || (candidate.factionB === city.factionId && candidate.factionA === neighbor.factionId));
    return relation?.status === "hostile";
  });
}

function recommendWithTradeCities(
  state: GameState,
  city: City,
  tradingCities: ReadonlySet<string>,
): CitySpecialization {
  if (cityCivicMorale(city) < MODELING_CONFIG.economy.occupation.stabilizationPriorityMorale) return "royalGovernance";
  if (hasHostileNeighbor(state, city)) return "militaryFortress";
  if (tradingCities.has(city.id)) return "commercialTrade";
  return city.development >= city.commerce ? "farmingLogistics" : "commercialTrade";
}

/** Recommends a stable, state-derived monthly assignment without consuming RNG. */
export function recommendCitySpecialization(state: GameState, city: City): CitySpecialization {
  return recommendWithTradeCities(state, city, tradeCities(state));
}

/** Resolves the current monthly assignment, including a deterministic fallback for older v4 saves. */
export function effectiveCitySpecialization(state: GameState, city: City): CitySpecialization {
  return city.specialization ?? recommendCitySpecialization(state, city);
}

/** Initializes v4 assignments after the complete city and diplomacy graph exists. */
export function initializeCitySpecializations(state: GameState): GameState {
  if (!specializationRulesEnabled(state)) return state;
  const tradingCities = tradeCities(state);
  const cities = Object.fromEntries(Object.values(state.cities).map((city) => [city.id, {
    ...city,
    specialization: recommendWithTradeCities(state, city, tradingCities),
    specializationPinned: false,
  }]));
  return { ...state, cities };
}

/** Applies queued pin or automatic requests and refreshes automatic assignments at month settlement. */
export function applyMonthlyCitySpecializations(state: GameState): {
  readonly cities: GameState["cities"];
  readonly events: readonly DomainEvent[];
} {
  if (!specializationRulesEnabled(state)) return { cities: state.cities, events: [] };
  const tradingCities = tradeCities(state);
  const events: DomainEvent[] = [];
  const cities = Object.fromEntries(Object.values(state.cities).map((city) => {
    const hasRequest = city.pendingSpecialization !== undefined;
    const pinned = hasRequest ? city.pendingSpecialization !== null : city.specializationPinned === true;
    const specialization = hasRequest
      ? city.pendingSpecialization ?? recommendWithTradeCities(state, city, tradingCities)
      : pinned ? city.specialization ?? recommendWithTradeCities(state, city, tradingCities)
        : recommendWithTradeCities(state, city, tradingCities);
    const { pendingSpecialization: _pendingSpecialization, ...current } = city;
    if (specialization !== city.specialization || pinned !== (city.specializationPinned === true)) {
      events.push({
        type: "citySpecializationApplied", cityId: city.id, factionId: city.factionId, specialization, pinned,
      });
    }
    return [city.id, { ...current, specialization, specializationPinned: pinned }];
  }));
  return { cities, events };
}

/** Scales candidate scores for actions that match the city's applied monthly assignment. */
export function citySpecializationActionMultiplier(specialization: CitySpecialization, actionType: string): number {
  return specializationActions[specialization].includes(actionType)
    ? MODELING_CONFIG.economy.citySpecialization.actionPriorityMultiplier
    : 1;
}

export function nextSpecializationApplicationMonth(state: GameState): number {
  return absoluteMonth(state.year, state.month) + 1;
}
