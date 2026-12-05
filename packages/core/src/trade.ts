import { absoluteMonth } from "./calendar.js";
import { MODELING_CONFIG } from "./modeling-config.js";
import { pairKey } from "./relations.js";
import { factionSupplyDistances } from "./supply.js";
import type { CityId, DiplomacyRelation, FactionId, GameState, RelationStatus } from "./model.js";

export interface TradeRoute {
  readonly factionA: FactionId;
  readonly factionB: FactionId;
  readonly cityA: CityId;
  readonly cityB: CityId;
  readonly roadHops: number;
  readonly grossGold: number;
}

export interface TradeSettlement {
  readonly grossGoldByFaction: Readonly<Record<string, number>>;
  readonly goldByFaction: Readonly<Record<string, number>>;
  readonly routeCountByFaction: Readonly<Record<string, number>>;
  readonly routes: readonly TradeRoute[];
}

function activeTradeAgreement(
  state: GameState,
  factionA: FactionId,
  factionB: FactionId,
  settlementMonth: number,
): boolean {
  const relation = state.diplomacy.find((candidate) =>
    pairKey(candidate.factionA, candidate.factionB) === pairKey(factionA, factionB));
  if (relation?.status === "allied") return true;
  return relation?.status === "neutral" && relation.expiresAtMonth !== null
    && relation.expiresAtMonth > settlementMonth;
}

function emptySettlement(state: GameState): TradeSettlement {
  const values = Object.fromEntries(Object.keys(state.factions).sort().map((factionId) => [factionId, 0]));
  return { grossGoldByFaction: values, goldByFaction: values, routeCountByFaction: values, routes: [] };
}

export function applyTradeDiminishingReturns(
  grossGold: number,
  config = MODELING_CONFIG.economy.trade,
): number {
  const gross = Math.max(0, Math.floor(grossGold));
  const fullValue = Math.min(gross, config.fullValueMonthlyGold);
  const reducedValue = Math.min(Math.max(0, gross - fullValue), config.reducedValueMonthlyGold);
  const surplusValue = Math.max(0, gross - fullValue - reducedValue);
  const effective = fullValue
    + Math.floor(reducedValue * config.reducedValueRatePercent / 100)
    + Math.floor(surplusValue * config.surplusValueRatePercent / 100);
  return Math.min(config.maxMonthlyGold, effective);
}

/** Calculates active bilateral trade from supplied cross-border roads without persisting route state. */
export function computeTradeSettlement(
  state: GameState,
  settlementMonth = absoluteMonth(state.year, state.month),
): TradeSettlement {
  if (state.campaignRules.strategy !== "realm" || (state.realmEconomyRulesVersion ?? 0) < 3) {
    return emptySettlement(state);
  }

  const config = MODELING_CONFIG.economy.trade;
  const factions = Object.values(state.factions).filter((faction) =>
    faction.capitalCityId !== null && faction.capitalCityId !== undefined
    && state.cities[faction.capitalCityId]?.factionId === faction.id)
    .sort((left, right) => left.id.localeCompare(right.id));
  const ownedByFaction = new Map(factions.map((faction) => [faction.id,
    Object.values(state.cities).filter((city) => city.factionId === faction.id).sort((left, right) => left.id.localeCompare(right.id))]));
  const distancesByFaction = new Map(factions.map((faction) => [
    faction.id,
    factionSupplyDistances(state, faction.id, ownedByFaction.get(faction.id) ?? []),
  ]));
  const grossGoldByFaction: Record<string, number> = Object.fromEntries(Object.keys(state.factions).map((id) => [id, 0]));
  const routeCountByFaction: Record<string, number> = Object.fromEntries(Object.keys(state.factions).map((id) => [id, 0]));
  const routes: TradeRoute[] = [];

  for (let leftIndex = 0; leftIndex < factions.length; leftIndex += 1) {
    const factionA = factions[leftIndex]!;
    for (let rightIndex = leftIndex + 1; rightIndex < factions.length; rightIndex += 1) {
      const factionB = factions[rightIndex]!;
      if (!activeTradeAgreement(state, factionA.id, factionB.id, settlementMonth)) continue;
      const distancesA = distancesByFaction.get(factionA.id)!;
      const distancesB = distancesByFaction.get(factionB.id)!;
      const citiesA = ownedByFaction.get(factionA.id)!;
      const citiesB = ownedByFaction.get(factionB.id)!;
      const citiesBById = new Map(citiesB.map((city) => [city.id, city]));
      const candidates = new Map<string, TradeRoute>();

      for (const cityA of citiesA) {
        const distanceA = distancesA.get(cityA.id);
        if (distanceA === undefined) continue;
        for (const neighborId of cityA.adjacentCityIds) {
          const cityB = citiesBById.get(neighborId);
          const distanceB = distancesB.get(neighborId);
          if (cityB === undefined || distanceB === undefined) continue;
          const edgeKey = [cityA.id, cityB.id].sort().join(":");
          if (candidates.has(edgeKey)) continue;
          candidates.set(edgeKey, {
            factionA: factionA.id,
            factionB: factionB.id,
            cityA: cityA.id,
            cityB: cityB.id,
            roadHops: distanceA + distanceB + 1,
            grossGold: Math.floor(Math.min(cityA.commerce, cityB.commerce) * config.commerceGoldPercent / 100),
          });
        }
      }

      const selected = [...candidates.values()].sort((left, right) =>
        right.grossGold - left.grossGold || left.roadHops - right.roadHops
        || left.cityA.localeCompare(right.cityA) || left.cityB.localeCompare(right.cityB))
        .slice(0, config.maxRoutesPerFactionPair);
      if (selected.length === 0) continue;
      routes.push(...selected);
      const pairGrossGold = selected.reduce((total, route) => total + route.grossGold, 0);
      grossGoldByFaction[factionA.id] = (grossGoldByFaction[factionA.id] ?? 0) + pairGrossGold;
      grossGoldByFaction[factionB.id] = (grossGoldByFaction[factionB.id] ?? 0) + pairGrossGold;
      routeCountByFaction[factionA.id] = (routeCountByFaction[factionA.id] ?? 0) + selected.length;
      routeCountByFaction[factionB.id] = (routeCountByFaction[factionB.id] ?? 0) + selected.length;
    }
  }

  routes.sort((left, right) => left.factionA.localeCompare(right.factionA)
    || left.factionB.localeCompare(right.factionB) || left.roadHops - right.roadHops
    || left.cityA.localeCompare(right.cityA) || left.cityB.localeCompare(right.cityB));
  const goldByFaction = Object.fromEntries(Object.entries(grossGoldByFaction).map(([factionId, gross]) =>
    [factionId, applyTradeDiminishingReturns(gross)]));
  return { grossGoldByFaction, goldByFaction, routeCountByFaction, routes };
}

/** Returns one faction's monthly trade-income delta after a hypothetical bilateral relation change. */
export function projectedTradeIncomeChange(
  state: GameState,
  factionId: FactionId,
  targetFactionId: FactionId,
  status: RelationStatus,
  expiresAtMonth: number | null,
  settlementMonth = absoluteMonth(state.year, state.month) + 1,
): number {
  if (factionId === targetFactionId || state.campaignRules.strategy !== "realm"
    || (state.realmEconomyRulesVersion ?? 0) < 3) return 0;
  const before = computeTradeSettlement(state, settlementMonth).goldByFaction[factionId] ?? 0;
  const relation: DiplomacyRelation = { factionA: factionId, factionB: targetFactionId, status, expiresAtMonth };
  const key = pairKey(factionId, targetFactionId);
  const existing = state.diplomacy.some((candidate) => pairKey(candidate.factionA, candidate.factionB) === key);
  const diplomacy = existing
    ? state.diplomacy.map((candidate) => pairKey(candidate.factionA, candidate.factionB) === key ? relation : candidate)
    : [...state.diplomacy, relation];
  const after = computeTradeSettlement({ ...state, diplomacy }, settlementMonth).goldByFaction[factionId] ?? 0;
  return after - before;
}
