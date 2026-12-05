import type { City, CityAction, DomainError } from "./model.js";
import { MODELING_CONFIG } from "./modeling-config.js";

export const cityActionPoints = 5;
export const defaultCityTraining = 40;
export const recruitTraining = 25;
export const trainingCost = 100;
export const trainingGain = 8;

export function cityImprovementGain(city: City): number {
  return city.actionPoints === undefined ? 5 : 3;
}

/**
 * Computes concave diminishing-returns domestic investment gain scaled by administrative efficiency.
 * Returns the legacy flat gain when simulationModelingRules is disabled for historical replay compatibility.
 */
export function diminishingImprovementGain(
  city: City,
  currentStat: number,
  administrativeEfficiency = 1,
  simulationModelingRules = true,
): number {
  const base = cityImprovementGain(city);
  if (!simulationModelingRules) return base;
  const gamma = MODELING_CONFIG.economy.diminishingReturnsGamma;
  const headroom = Math.max(0, 1 - currentStat / 100);
  return Math.max(1, Math.round(base * Math.pow(headroom, gamma) * administrativeEfficiency));
}

/** Computes morale cost ("guns vs butter") scaled by recruited troop count. */
export function recruitMoraleCost(count: number): number {
  const { minMoraleCost, maxMoraleCost, maxScaleTroops } = MODELING_CONFIG.economy.recruitment;
  const ratio = Math.max(0, Math.min(1, (count - 1_000) / Math.max(1, maxScaleTroops - 1_000)));
  return Math.round(minMoraleCost + (maxMoraleCost - minMoraleCost) * ratio);
}

export function cityActionCost(action: CityAction, troops = 0): number {
  switch (action) {
    case "moveGeneral":
    case "searchGeneral": return 1;
    case "transportTroops": return troops <= 3_000 ? 1 : 3;
    case "developCity":
    case "improveCityCommerce":
    case "improveCityIrrigation":
    case "stabilizeCity":
    case "trainTroops":
    case "recruitGeneral": return 2;
    case "march": return troops <= 10_000 ? 4 : 5;
    default: return 3;
  }
}

export function cityActionError(city: City, action: CityAction, troops = 0): DomainError | null {
  if (city.actionPoints === undefined) {
    return city.actedThisTurn ? { code: "city-already-acted", cityId: city.id } : null;
  }
  if (city.actionHistoryThisTurn?.includes(action)) {
    return { code: "city-action-repeated", cityId: city.id, action };
  }
  const required = cityActionCost(action, troops);
  return city.actionPoints < required
    ? { code: "insufficient-action-points", cityId: city.id, required, available: city.actionPoints } : null;
}

export function spendCityAction(city: City, action: CityAction, troops = 0): City {
  if (city.actionPoints === undefined) return { ...city, actedThisTurn: true };
  const actionPoints = city.actionPoints - cityActionCost(action, troops);
  return { ...city, actionPoints, actionHistoryThisTurn: [...(city.actionHistoryThisTurn ?? []), action], actedThisTurn: actionPoints === 0 };
}

export function resetCityActions(city: City): City {
  return city.actionPoints === undefined
    ? { ...city, actedThisTurn: false }
    : { ...city, actedThisTurn: false, actionPoints: cityActionPoints, actionHistoryThisTurn: [] };
}

export function mergeTraining(city: City, troops: number, training: number | undefined): Partial<City> {
  if (city.training === undefined || training === undefined || troops <= 0) return {};
  return { training: Math.round((city.troops * city.training + troops * training) / (city.troops + troops)) };
}

export function trainingDamageMultiplier(training: number | undefined): number {
  return 1 + (training ?? 0) / 400;
}

export function battleMoraleLoss(casualties: number, training: number | undefined): number {
  return Math.ceil(casualties / 250 * (1 - (training ?? 0) / 400));
}
