import { cityActionError, diminishingImprovementGain, mergeTraining, recruitMoraleCost, recruitTraining, spendCityAction, trainingCost, trainingGain } from "./city-actions.js";
import { getAvailableOwnedCity, reject } from "./command-context.js";
import { cityAdministrativeEfficiency, cityCivicMorale, cityMoraleEfficiency } from "./economy.js";
import { MODELING_CONFIG } from "./modeling-config.js";
import { CITY_GARRISON_CAP } from "./siege-concentration.js";
import type { City, CityId, DomainError, DomainEvent, Faction, FactionId, GameCommand, GameState, RngState, StepGameResult } from "./model.js";

export const DEVELOPMENT_COST = 100;
export const MAX_DEVELOPMENT = 100;
export const TROOP_RECRUITMENT_COUNTS = [1_000, 2_000, 3_000, 4_000, 5_000] as const;
export const GOLD_PER_TROOP = 1;
export const FOOD_PER_TROOP = 2;

export interface RecruitmentResourceCost {
  readonly gold: number;
  readonly food: number;
}

/** Computes recruitment cost from the same morale efficiency used by settlement and previews. */
export function recruitmentResourceCost(state: GameState, city: City, count: number): RecruitmentResourceCost {
  const occupation = MODELING_CONFIG.economy.occupation;
  const maxMoraleEfficiencyLoss = 1 - occupation.minAdministrativeEfficiency;
  const moraleGap = maxMoraleEfficiencyLoss === 0
    ? 0
    : (1 - cityMoraleEfficiency(state, city)) / maxMoraleEfficiencyLoss;
  const multiplier = 1 + moraleGap * (occupation.maxRecruitmentCostMultiplier - 1);
  return {
    gold: Math.ceil(count * GOLD_PER_TROOP * multiplier),
    food: Math.ceil(count * FOOD_PER_TROOP * multiplier),
  };
}

// This reports resource and city-capacity limits; listLegalCommands also applies phase, delegation, and monthly-action rules.
export function listRecruitableTroopCounts(state: GameState, cityId: CityId, factionId: FactionId = state.playerFactionId): readonly number[] {
  const city = state.cities[cityId];
  const faction = state.factions[factionId];
  if (city === undefined || faction === undefined || city.factionId !== faction.id) return [];

  return TROOP_RECRUITMENT_COUNTS.filter((count) => {
    const cost = recruitmentResourceCost(state, city, count);
    return city.troops + count <= CITY_GARRISON_CAP && faction.gold >= cost.gold && faction.food >= cost.food;
  });
}

type CityEconomyCommand = Extract<GameCommand, {
  type: "developCity" | "improveCityCommerce" | "improveCityIrrigation" | "stabilizeCity" | "trainTroops" | "recruitTroops";
}>;

function cityEconomyError(state: GameState, city: City, faction: Faction, command: CityEconomyCommand): DomainError | null {
  const { cityId } = command;
  if (command.type === "recruitTroops") {
    const { count } = command;
    if (!TROOP_RECRUITMENT_COUNTS.includes(count as (typeof TROOP_RECRUITMENT_COUNTS)[number])) return { code: "invalid-troop-count", count };
    if (city.troops + count > CITY_GARRISON_CAP) return { code: "city-troop-capacity-exceeded", cityId, maximum: CITY_GARRISON_CAP };
    const cost = recruitmentResourceCost(state, city, count);
    if (faction.gold < cost.gold) return { code: "insufficient-gold", required: cost.gold, available: faction.gold };
    return faction.food < cost.food ? { code: "insufficient-food", required: cost.food, available: faction.food } : null;
  }
  if (command.type === "stabilizeCity") {
    if (state.campaignRules.strategy !== "realm" || (state.realmEconomyRulesVersion ?? 0) < 1
      || cityCivicMorale(city) >= MODELING_CONFIG.economy.occupation.stabilizationPriorityMorale) {
      return { code: "city-stabilization-unavailable", cityId };
    }
    const required = MODELING_CONFIG.economy.occupation.stabilizationCost;
    return faction.gold < required ? { code: "insufficient-gold", required, available: faction.gold } : null;
  }
  if (command.type === "trainTroops" && (city.actionPoints === undefined || city.training === undefined || city.training === 100 || city.troops === 0)) {
    return { code: "training-unavailable", cityId };
  }
  if (command.type === "developCity" && city.development >= MAX_DEVELOPMENT) return { code: "development-at-maximum", cityId };
  if (command.type === "improveCityCommerce" || command.type === "improveCityIrrigation") {
    const stat = command.type === "improveCityCommerce" ? "commerce" : "irrigation";
    if (city[stat] >= MAX_DEVELOPMENT) return { code: "city-stat-at-maximum", cityId, stat };
  }
  const required = command.type === "trainTroops" ? trainingCost : DEVELOPMENT_COST;
  return faction.gold < required ? { code: "insufficient-gold", required, available: faction.gold } : null;
}

export function prepareCityEconomyAction(state: GameState, command: CityEconomyCommand) {
  const context = getAvailableOwnedCity(state, command.cityId, command.type);
  if (!context.ok) return context;
  const error = cityEconomyError(state, context.city, context.faction, command);
  return error === null ? context : { ok: false as const, result: reject(error) };
}

export function cityEconomyCommands(state: GameState, city: City, faction: Faction): readonly CityEconomyCommand[] {
  const { id: cityId } = city;
  const candidates: CityEconomyCommand[] = [
    { type: "developCity", cityId }, { type: "improveCityCommerce", cityId },
    { type: "improveCityIrrigation", cityId }, { type: "trainTroops", cityId },
    ...TROOP_RECRUITMENT_COUNTS.map((count) => ({ type: "recruitTroops" as const, cityId, count })),
  ];
  if (state.campaignRules.strategy === "realm" && (state.realmEconomyRulesVersion ?? 0) >= 1
    && cityCivicMorale(city) < MODELING_CONFIG.economy.occupation.stabilizationPriorityMorale) {
    candidates.push({ type: "stabilizeCity", cityId });
  }
  return candidates.filter((command) => cityActionError(city, command.type) === null
    && cityEconomyError(state, city, faction, command) === null);
}

export function developCity(
  state: GameState,
  cityId: CityId,
  rng: RngState,
  simulationModelingRules = true,
): StepGameResult {
  const context = prepareCityEconomyAction(state, { type: "developCity", cityId });
  if (!context.ok) return context.result;
  const { city, faction } = context;

  const efficiency = cityAdministrativeEfficiency(state, city, simulationModelingRules);
  const gain = diminishingImprovementGain(city, city.development, efficiency, simulationModelingRules);
  const newDevelopment = Math.min(MAX_DEVELOPMENT, city.development + gain);
  const nextState: GameState = {
    ...state,
    factions: {
      ...state.factions,
      [faction.id]: { ...faction, gold: faction.gold - DEVELOPMENT_COST },
    },
    cities: {
      ...state.cities,
      [city.id]: { ...spendCityAction(city, "developCity"), development: newDevelopment },
    },
  };

  return {
    ok: true,
    nextState,
    nextRng: rng,
    events: [
      {
        type: "cityDevelopmentImproved",
        cityId: city.id,
        factionId: faction.id,
        previousDevelopment: city.development,
        newDevelopment,
        goldSpent: DEVELOPMENT_COST,
      },
    ],
  };
}

export function improveCityStat(
  state: GameState,
  cityId: CityId,
  stat: "commerce" | "irrigation",
  rng: RngState,
  simulationModelingRules = true,
): StepGameResult {
  const action = stat === "commerce" ? "improveCityCommerce" : "improveCityIrrigation";
  const context = prepareCityEconomyAction(state, { type: action, cityId });
  if (!context.ok) return context.result;
  const { city, faction } = context;
  const currentValue = city[stat];

  const efficiency = cityAdministrativeEfficiency(state, city, simulationModelingRules);
  const gain = diminishingImprovementGain(city, currentValue, efficiency, simulationModelingRules);
  const newValue = Math.min(MAX_DEVELOPMENT, currentValue + gain);
  const nextState: GameState = {
    ...state,
    factions: { ...state.factions, [faction.id]: { ...faction, gold: faction.gold - DEVELOPMENT_COST } },
    cities: { ...state.cities, [city.id]: { ...spendCityAction(city, action), [stat]: newValue } },
  };
  const event: DomainEvent = stat === "commerce"
    ? { type: "cityCommerceImproved", cityId, factionId: faction.id, previousCommerce: currentValue, newCommerce: newValue, goldSpent: DEVELOPMENT_COST }
    : { type: "cityIrrigationImproved", cityId, factionId: faction.id, previousIrrigation: currentValue, newIrrigation: newValue, goldSpent: DEVELOPMENT_COST };

  return { ok: true, nextState, nextRng: rng, events: [event] };
}

export function trainTroops(state: GameState, cityId: CityId, rng: RngState): StepGameResult {
  const context = prepareCityEconomyAction(state, { type: "trainTroops", cityId });
  if (!context.ok) return context.result;
  const { city, faction } = context;
  const training = city.training!;
  const newTraining = Math.min(100, training + trainingGain);
  return {
    ok: true,
    nextRng: rng,
    nextState: {
      ...state,
      factions: { ...state.factions, [faction.id]: { ...faction, gold: faction.gold - trainingCost } },
      cities: { ...state.cities, [city.id]: { ...spendCityAction(city, "trainTroops"), training: newTraining } },
    },
    events: [{ type: "troopsTrained", factionId: faction.id, cityId, previousTraining: training, newTraining, goldSpent: trainingCost }],
  };
}

export function recruitTroops(state: GameState, cityId: CityId, count: number, rng: RngState, simulationModelingRules = true): StepGameResult {
  const context = prepareCityEconomyAction(state, { type: "recruitTroops", cityId, count });
  if (!context.ok) return context.result;
  const { city, faction } = context;
  const { gold: goldCost, food: foodCost } = recruitmentResourceCost(state, city, count);

  const moraleBurden = simulationModelingRules ? recruitMoraleCost(count) : 0;
  return {
    ok: true,
    nextState: {
      ...state,
      factions: {
        ...state.factions,
        [faction.id]: { ...faction, gold: faction.gold - goldCost, food: faction.food - foodCost },
      },
      cities: {
        ...state.cities,
        [city.id]: {
          ...spendCityAction(city, "recruitTroops"),
          ...mergeTraining(city, count, recruitTraining),
          troops: city.troops + count,
          morale: Math.max(0, city.morale - moraleBurden),
        },
      },
    },
    nextRng: rng,
    events: [{ type: "troopsRecruited", cityId, factionId: faction.id, count, goldSpent: goldCost, foodSpent: foodCost }],
  };
}

export function stabilizeCity(state: GameState, cityId: CityId, rng: RngState): StepGameResult {
  const context = prepareCityEconomyAction(state, { type: "stabilizeCity", cityId });
  if (!context.ok) return context.result;
  const { city, faction } = context;
  const { stabilizationCost, stabilizationMoraleGain } = MODELING_CONFIG.economy.occupation;
  const previousMorale = cityCivicMorale(city);
  const newMorale = Math.min(100, previousMorale + stabilizationMoraleGain);
  const spent = spendCityAction(city, "stabilizeCity");
  const updatedCity = city.civicMorale !== undefined
    ? { ...spent, civicMorale: newMorale }
    : { ...spent, morale: newMorale };
  return {
    ok: true,
    nextState: {
      ...state,
      factions: { ...state.factions, [faction.id]: { ...faction, gold: faction.gold - stabilizationCost } },
      cities: { ...state.cities, [city.id]: updatedCity },
    },
    nextRng: rng,
    events: [{ type: "cityStabilized", cityId, factionId: faction.id, previousMorale, newMorale, goldSpent: stabilizationCost }],
  };
}
