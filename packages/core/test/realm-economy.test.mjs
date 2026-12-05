import assert from "node:assert/strict";
import test from "node:test";
import { createRng } from "../../../dist/packages/core/src/rng.js";
import { readCampaignCatalog } from "../../../dist/packages/data/src/catalog-node.js";
import { createInitialState } from "../../../dist/packages/core/src/state.js";
import { drawCityEvent } from "../../../dist/packages/core/src/city-events.js";
import {
  capturedCityMorale,
  cityAdministrativeEfficiency,
  cityMoraleEfficiency,
  expectedHarvestRetention,
  monthlyIncomeForCity,
  settleMonthlyEconomy,
} from "../../../dist/packages/core/src/economy.js";
import { recruitmentResourceCost } from "../../../dist/packages/core/src/city-economy.js";
import { estimateMarchFoodCost, listLegalCommands, planStrategyPolicy, stepGame } from "../../../dist/packages/core/src/game.js";

const { scenario } = (await readCampaignCatalog()).get("scen_guandu_realm_200");

function stateWithMorale(state, cityId, morale, overrides = {}) {
  const city = state.cities[cityId];
  return {
    ...state,
    cities: { ...state.cities, [cityId]: { ...city, morale, ...overrides } },
  };
}

test("occupation morale affects new realm economy while legacy captures retain their old loss", () => {
  const state = createInitialState(scenario, "fac_cao");
  const city = state.cities.city_xuchang;
  assert.equal(state.realmEconomyRulesVersion, 2);
  assert.equal(capturedCityMorale(state, city), Math.min(45, city.morale - 30));

  const versionOne = createInitialState(scenario, "fac_cao", "normal", undefined, true, 1);
  assert.equal(versionOne.realmEconomyRulesVersion, 1);
  assert.equal(capturedCityMorale(versionOne, city), Math.min(45, city.morale - 30));

  const legacy = createInitialState(scenario, "fac_cao", "normal", undefined, true, 0);
  assert.equal(legacy.realmEconomyRulesVersion, undefined);
  assert.equal(capturedCityMorale(legacy, city), Math.max(30, city.morale - 15));
});

test("realm economy v2 moves development income to expected food while v1 keeps historical formulas", () => {
  const state = createInitialState(scenario, "fac_cao");
  const city = { ...state.cities.city_xuchang, isSupplied: true };
  assert.deepEqual(monthlyIncomeForCity(city, true, 1, 1, 1), {
    gold: city.commerce * 10 + city.development * 2,
    food: city.irrigation * 60,
  });
  assert.deepEqual(monthlyIncomeForCity(city, true, 1, 2, 1), {
    gold: city.commerce * 10,
    food: city.development * 60,
  });
  assert.deepEqual(monthlyIncomeForCity(city, true, 0.75, 1, 1), {
    gold: Math.floor((city.commerce * 10 + city.development * 2) * 0.75),
    food: Math.floor(city.irrigation * 60 * 0.75),
  });
});

test("higher irrigation increases expected harvest retention and reduces equal-seed disaster losses", () => {
  const initial = createInitialState(scenario, "fac_cao");
  const cityId = "city_xuchang";
  const city = initial.cities[cityId];
  const lowIrrigationCity = { ...city, development: 80, irrigation: 0 };
  const highIrrigationCity = { ...city, development: 80, irrigation: 100 };
  assert.equal(expectedHarvestRetention(lowIrrigationCity), 0.95);
  assert.equal(expectedHarvestRetention(highIrrigationCity), 0.99);

  const lowState = { ...initial, cities: { ...initial.cities, [cityId]: lowIrrigationCity } };
  const highState = { ...initial, cities: { ...initial.cities, [cityId]: highIrrigationCity } };
  const settlementFor = (state, seed) => settleMonthlyEconomy(state, ["fac_cao"], true, undefined, seed);
  const seed = Array.from({ length: 1_000 }, (_, index) => index)
    .find((candidate) => {
      const low = settlementFor(lowState, candidate).events.find((event) =>
        event.type === "monthlySettlement" && event.factionId === "fac_cao");
      const high = settlementFor(highState, candidate).events.find((event) =>
        event.type === "monthlySettlement" && event.factionId === "fac_cao");
      return (low?.harvestLoss ?? 0) > (high?.harvestLoss ?? 0);
    });
  assert.notEqual(seed, undefined);

  const low = settlementFor(lowState, seed).events.find((event) =>
    event.type === "monthlySettlement" && event.factionId === "fac_cao");
  const high = settlementFor(highState, seed).events.find((event) =>
    event.type === "monthlySettlement" && event.factionId === "fac_cao");
  assert.ok(low.harvestLoss > high.harvestLoss);
  assert.deepEqual(settlementFor(lowState, seed), settlementFor(lowState, seed));

  const versionOne = { ...lowState, realmEconomyRulesVersion: 1 };
  const legacy = settlementFor(versionOne, seed).events.find((event) =>
    event.type === "monthlySettlement" && event.factionId === "fac_cao");
  assert.equal(legacy.harvestLoss, undefined);
});

test("low morale lowers administration and raises recruitment cost without unbounded penalties", () => {
  const state = createInitialState(scenario, "fac_cao");
  const city = state.cities.city_xuchang;
  const troubled = stateWithMorale(state, city.id, 0).cities[city.id];
  assert.equal(cityMoraleEfficiency(state, city), 1);
  assert.equal(cityMoraleEfficiency(state, troubled), 0.65);
  assert.ok(cityAdministrativeEfficiency(state, troubled) >= 0.65);
  assert.ok(cityAdministrativeEfficiency(state, troubled) < cityAdministrativeEfficiency(state, city));

  const normalCost = recruitmentResourceCost(state, city, 5_000);
  const troubledState = stateWithMorale(state, city.id, 0);
  const troubledCost = recruitmentResourceCost(troubledState, troubled, 5_000);
  assert.deepEqual(normalCost, { gold: 5_000, food: 10_000 });
  assert.deepEqual(troubledCost, { gold: 7_500, food: 15_000 });

  const legacy = createInitialState(scenario, "fac_cao", "normal", undefined, true, 0);
  assert.equal(cityMoraleEfficiency(stateWithMorale(legacy, city.id, 0), troubled), 1);
  assert.deepEqual(recruitmentResourceCost(legacy, troubled, 5_000), normalCost);
});

test("advisor recruitment preserves the gold and food reserves after occupation pricing", () => {
  for (const advisorStyles of [scenario.campaignRules.advisorStyles, undefined]) {
    const policyScenario = advisorStyles === undefined
      ? { ...scenario, campaignRules: { ...scenario.campaignRules, advisorStyles: undefined } }
      : scenario;
    const initial = createInitialState(policyScenario, "fac_cao");
    const cityId = "city_xuchang";
    const stateWithCity = stateWithMorale(initial, cityId, 0, {
      delegationPolicy: null,
      actionPoints: 5,
      actionHistoryThisTurn: [],
      actedThisTurn: false,
      troops: 0,
    });
    const cities = Object.fromEntries(Object.entries(stateWithCity.cities).map(([id, city]) => [id, {
      ...city,
      actedThisTurn: id !== cityId,
    }]));
    const faction = stateWithCity.factions.fac_cao;
    const state = {
      ...stateWithCity,
      cities,
      factions: { ...stateWithCity.factions, fac_cao: { ...faction, gold: 1_500, food: 5_000 } },
    };
    assert.deepEqual(recruitmentResourceCost(state, state.cities[cityId], 1_000), { gold: 1_500, food: 3_000 });

    const plan = planStrategyPolicy(state, "fac_cao", "arm", true);
    assert.ok(plan.commands.some((command) => command.cityId === cityId));
    assert.equal(plan.commands.some((command) => command.type === "recruitTroops" && command.cityId === cityId), false);
  }
});

test("stabilizing a captured city spends one affordable action and recovery also happens with time", () => {
  const initial = createInitialState(scenario, "fac_cao");
  const cityId = "city_xuchang";
  const lowMorale = stateWithMorale(initial, cityId, 24, {
    delegationPolicy: null,
    actionPoints: 5,
    actionHistoryThisTurn: [],
    actedThisTurn: false,
  });
  const faction = lowMorale.factions.fac_cao;
  const state = {
    ...lowMorale,
    factions: { ...lowMorale.factions, fac_cao: { ...faction, gold: 500 } },
  };
  const command = { type: "stabilizeCity", cityId };
  assert.ok(listLegalCommands(state, "fac_cao").some((candidate) => candidate.type === command.type && candidate.cityId === cityId));
  const result = stepGame(state, command, createRng(7));
  assert.equal(result.ok, true);
  assert.equal(result.nextState.cities[cityId].morale, 39);
  assert.equal(result.nextState.cities[cityId].actionPoints, 3);
  assert.equal(result.nextState.factions.fac_cao.gold, 400);
  assert.deepEqual(result.events[0], {
    type: "cityStabilized", cityId, factionId: "fac_cao", previousMorale: 24, newMorale: 39, goldSpent: 100,
  });

  const settlement = settleMonthlyEconomy(stateWithMorale(state, cityId, 24));
  assert.equal(settlement.state.cities[cityId].morale, 26);

  const legacy = createInitialState(scenario, "fac_cao", "normal", undefined, true, 0);
  const oldState = stateWithMorale(legacy, cityId, 24, { delegationPolicy: null, actionPoints: 5, actionHistoryThisTurn: [] });
  assert.ok(listLegalCommands(oldState, "fac_cao").every((candidate) => candidate.type !== "stabilizeCity"));
  assert.equal(stepGame(oldState, command, createRng(7)).error.code, "city-stabilization-unavailable");
});

test("public-order crisis event is version-gated and offers a recoverable response", () => {
  const active = stateWithMorale(createInitialState(scenario, "fac_cao"), "city_xuchang", 10);
  const eventSeed = Array.from({ length: 20_000 }, (_, index) => index + 1).find((seed) =>
    drawCityEvent(active, createRng(seed)).state.pendingEventId === "evt_city_civic_unrest");
  assert.notEqual(eventSeed, undefined);
  const event = drawCityEvent(active, createRng(eventSeed)).state.events.at(-1);
  assert.equal(event.title, "흔들리는 민심");
  assert.ok(event.choices.some((choice) => !choice.costsRequired));

  const legacy = stateWithMorale(createInitialState(scenario, "fac_cao", "normal", undefined, true, 0), "city_xuchang", 10);
  assert.notEqual(drawCityEvent(legacy, createRng(eventSeed)).state.pendingEventId, "evt_city_civic_unrest");
});

test("repeated same-target expedition fatigue is capped and clears after a full month off", () => {
  const state = createInitialState(scenario, "fac_cao");
  const march = listLegalCommands(state, "fac_cao").filter((command) => command.type === "march").find((candidate) => {
    const carryover = { months: 3, lastMonthKey: state.year * 12 + state.month };
    const previewState = { ...state, expeditionCarryover: { [`${state.playerFactionId}:${candidate.targetCityId}`]: carryover } };
    return estimateMarchFoodCost(previewState, candidate.sourceCityId, candidate.targetCityId, candidate.troops)
      > estimateMarchFoodCost(state, candidate.sourceCityId, candidate.targetCityId, candidate.troops);
  });
  assert.ok(march !== undefined && march.type === "march");
  const base = estimateMarchFoodCost(state, march.sourceCityId, march.targetCityId, march.troops);
  const key = `${state.playerFactionId}:${march.targetCityId}`;
  const saturated = {
    ...state,
    expeditionCarryover: { [key]: { months: 99, lastMonthKey: state.year * 12 + state.month } },
  };
  const capped = estimateMarchFoodCost(saturated, march.sourceCityId, march.targetCityId, march.troops);
  const atConfiguredCap = estimateMarchFoodCost({
    ...saturated,
    expeditionCarryover: { [key]: { months: 3, lastMonthKey: state.year * 12 + state.month } },
  }, march.sourceCityId, march.targetCityId, march.troops);
  assert.equal(capped, atConfiguredCap);
  assert.ok(capped > base);

  const recoveredState = { ...saturated, month: state.month + 2 };
  assert.equal(estimateMarchFoodCost(recoveredState, march.sourceCityId, march.targetCityId, march.troops), base);
});
