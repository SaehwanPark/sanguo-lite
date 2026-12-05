import assert from "node:assert/strict";
import test from "node:test";
import { readCampaignCatalog } from "../../../dist/packages/data/src/catalog-node.js";
import { createInitialState } from "../../../dist/packages/core/src/state.js";
import { estimateCityImprovementIncomeChange, projectStrategyMonth } from "../../../dist/packages/core/src/game.js";
import { settleMonthlyEconomy } from "../../../dist/packages/core/src/economy.js";
import {
  applyTradeDiminishingReturns,
  computeTradeSettlement,
  projectedTradeIncomeChange,
} from "../../../dist/packages/core/src/trade.js";

const { scenario } = (await readCampaignCatalog()).get("scen_guandu_realm_200");

function tradeState(relation = { status: "allied", expiresAtMonth: null }) {
  const base = createInitialState(scenario, "fac_cao", "normal", undefined, true, 3);
  const cities = {};
  const addCity = (id, factionId, adjacentCityIds, commerce) => {
    cities[id] = {
      ...base.cities.city_xuchang,
      id,
      factionId,
      adjacentCityIds,
      commerce,
      isSupplied: false,
    };
  };

  addCity("cao-cap", "fac_cao", ["cao-port-1", "cao-port-2", "cao-port-3"], 0);
  addCity("cao-port-1", "fac_cao", ["cao-cap", "yuan-port-1"], 90);
  addCity("cao-port-2", "fac_cao", ["cao-cap", "yuan-port-2"], 70);
  addCity("cao-port-3", "fac_cao", ["cao-cap", "yuan-port-3"], 50);
  addCity("yuan-cap", "fac_yuan", ["yuan-port-1", "yuan-port-2", "yuan-port-3"], 0);
  addCity("yuan-port-1", "fac_yuan", ["yuan-cap", "cao-port-1"], 80);
  addCity("yuan-port-2", "fac_yuan", ["yuan-cap", "cao-port-2"], 60);
  addCity("yuan-port-3", "fac_yuan", ["yuan-cap", "cao-port-3"], 100);

  const currentMonth = base.year * 12 + base.month;
  return {
    ...base,
    realmEconomyRulesVersion: 3,
    cities,
    factions: {
      ...base.factions,
      fac_cao: { ...base.factions.fac_cao, capitalCityId: "cao-cap" },
      fac_yuan: { ...base.factions.fac_yuan, capitalCityId: "yuan-cap" },
    },
    diplomacy: relation === null ? [] : [{
      factionA: "fac_cao",
      factionB: "fac_yuan",
      ...relation,
    }],
    currentMonth,
  };
}

test("trade uses the two best supplied cross-border roads once per bilateral pair", () => {
  const state = tradeState();
  const settlement = computeTradeSettlement(state, state.currentMonth + 1);

  assert.equal(settlement.routes.length, 2);
  assert.deepEqual(settlement.routes.map(({ cityA, cityB, grossGold }) => ({ cityA, cityB, grossGold })), [
    { cityA: "cao-port-1", cityB: "yuan-port-1", grossGold: 32 },
    { cityA: "cao-port-2", cityB: "yuan-port-2", grossGold: 24 },
  ]);
  assert.equal(settlement.grossGoldByFaction.fac_cao, 56);
  assert.equal(settlement.grossGoldByFaction.fac_yuan, 56);
  assert.equal(settlement.goldByFaction.fac_cao, 56);
  assert.equal(settlement.routeCountByFaction.fac_cao, 2);
});

test("trade requires an alliance or an unexpired explicit truce", () => {
  const allied = tradeState();
  const neutral = tradeState({ status: "neutral", expiresAtMonth: null });
  const activeTruce = tradeState({ status: "neutral", expiresAtMonth: allied.currentMonth + 2 });
  const expiredTruce = tradeState({ status: "neutral", expiresAtMonth: allied.currentMonth + 1 });
  const hostile = tradeState({ status: "hostile", expiresAtMonth: null });
  const unrecorded = tradeState(null);

  assert.equal(computeTradeSettlement(allied, allied.currentMonth + 1).goldByFaction.fac_cao, 56);
  assert.equal(computeTradeSettlement(activeTruce, activeTruce.currentMonth + 1).goldByFaction.fac_cao, 56);
  for (const state of [neutral, expiredTruce, hostile, unrecorded]) {
    assert.equal(computeTradeSettlement(state, state.currentMonth + 1).goldByFaction.fac_cao, 0);
  }
});

test("isolated and eliminated factions immediately lose derived trade routes", () => {
  const state = tradeState();
  const isolatedCities = Object.fromEntries(Object.entries(state.cities).map(([id, city]) => [id,
    id === "cao-cap" ? { ...city, adjacentCityIds: [] }
      : id.startsWith("cao-port-") ? { ...city, adjacentCityIds: city.adjacentCityIds.filter((neighbor) => neighbor !== "cao-cap") }
        : city,
  ]));
  const isolated = { ...state, cities: isolatedCities };
  assert.equal(computeTradeSettlement(isolated, isolated.currentMonth + 1).goldByFaction.fac_cao, 0);

  const eliminated = {
    ...state,
    factions: { ...state.factions, fac_yuan: { ...state.factions.fac_yuan, capitalCityId: null } },
  };
  assert.equal(computeTradeSettlement(eliminated, eliminated.currentMonth + 1).goldByFaction.fac_cao, 0);
});

test("trade route and income calculations do not depend on input order", () => {
  const state = tradeState();
  const reversed = {
    ...state,
    cities: Object.fromEntries(Object.entries(state.cities).reverse().map(([id, city]) =>
      [id, { ...city, adjacentCityIds: [...city.adjacentCityIds].reverse() }])),
    factions: Object.fromEntries(Object.entries(state.factions).reverse()),
    diplomacy: [...state.diplomacy].reverse(),
  };

  assert.deepEqual(
    computeTradeSettlement(reversed, reversed.currentMonth + 1),
    computeTradeSettlement(state, state.currentMonth + 1),
  );
});

test("diplomacy projections use after-curve trade deltas and expiry removes income before settlement", () => {
  const allied = tradeState();
  const hostile = tradeState({ status: "hostile", expiresAtMonth: null });
  assert.equal(projectedTradeIncomeChange(hostile, "fac_cao", "fac_yuan", "allied", null), 56);
  assert.equal(projectedTradeIncomeChange(allied, "fac_cao", "fac_yuan", "hostile", null), -56);

  const expiring = tradeState({ status: "neutral", expiresAtMonth: allied.currentMonth + 1 });
  const projected = projectStrategyMonth(expiring, ["fac_cao", "fac_yuan"]);
  assert.equal(projected.diplomacy[0].status, "hostile");
  assert.equal(computeTradeSettlement(projected).goldByFaction.fac_cao, 0);
});

test("large trade totals have lower marginal returns and a hard monthly ceiling", () => {
  const firstBand = applyTradeDiminishingReturns(240);
  const secondBand = applyTradeDiminishingReturns(480);
  const beyondCeiling = applyTradeDiminishingReturns(10_000);

  assert.equal(firstBand, 240);
  assert.equal(secondBand, 360);
  assert.ok(secondBand - firstBand < 240);
  assert.equal(beyondCeiling, 600);
});

test("monthly settlement includes trade in gold totals and exposes route details", () => {
  const allied = tradeState();
  const hostile = tradeState({ status: "hostile", expiresAtMonth: null });
  const alliedResult = settleMonthlyEconomy(allied, ["fac_cao", "fac_yuan"]);
  const hostileResult = settleMonthlyEconomy(hostile, ["fac_cao", "fac_yuan"]);
  const alliedEvent = alliedResult.events.find((event) => event.type === "monthlySettlement" && event.factionId === "fac_cao");
  const hostileEvent = hostileResult.events.find((event) => event.type === "monthlySettlement" && event.factionId === "fac_cao");

  assert.equal(alliedEvent.tradeGoldIncome, 56);
  assert.equal(alliedEvent.tradeRouteCount, 2);
  assert.equal(alliedEvent.goldIncome - hostileEvent.goldIncome, 56);
  assert.equal(alliedResult.state.factions.fac_cao.gold - allied.factions.fac_cao.gold, alliedEvent.goldIncome);
  assert.equal(hostileEvent.tradeGoldIncome, undefined);
});

test("commerce improvement previews include the resulting bilateral trade change", () => {
  const stateWithRouteThreshold = (relation) => {
    const state = tradeState(relation);
    return {
      ...state,
      cities: {
        ...state.cities,
        "cao-port-1": { ...state.cities["cao-port-1"], commerce: 99 },
        "yuan-port-1": { ...state.cities["yuan-port-1"], commerce: 100 },
      },
    };
  };
  const allied = stateWithRouteThreshold({ status: "allied", expiresAtMonth: null });
  const hostile = stateWithRouteThreshold({ status: "hostile", expiresAtMonth: null });
  const alliedPreview = estimateCityImprovementIncomeChange(allied, "cao-port-1", "commerce");
  const hostilePreview = estimateCityImprovementIncomeChange(hostile, "cao-port-1", "commerce");

  assert.equal(alliedPreview.gold - hostilePreview.gold, 1);
});
