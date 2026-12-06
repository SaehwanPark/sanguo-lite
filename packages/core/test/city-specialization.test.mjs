import assert from "node:assert/strict";
import test from "node:test";
import { readCampaignCatalog } from "../../../dist/packages/data/src/catalog-node.js";
import { createInitialState } from "../../../dist/packages/core/src/state.js";
import { createRng } from "../../../dist/packages/core/src/rng.js";
import { listDelegatedActions, listLegalCommands, stepGame } from "../../../dist/packages/core/src/game.js";
import { settleMonthlyEconomy } from "../../../dist/packages/core/src/economy.js";
import { computeTradeSettlement } from "../../../dist/packages/core/src/trade.js";
import { citySpecializationActionMultiplier, recommendCitySpecialization } from "../../../dist/packages/core/src/city-specialization.js";

const { scenario } = (await readCampaignCatalog()).get("scen_guandu_realm_200");

function cityWith(state, cityId, overrides) {
  const city = { ...state.cities[cityId], ...overrides };
  return { ...state, cities: { ...state.cities, [cityId]: city } };
}

function isolatedState(state, cityId, overrides) {
  return { ...cityWith(state, cityId, { adjacentCityIds: [], morale: 80, ...overrides }), diplomacy: [] };
}

function crossBorderTradeState(base) {
  const caoCity = { ...base.cities.city_xuchang, factionId: "fac_cao", adjacentCityIds: ["city_ye"], commerce: 80, morale: 80 };
  const yuanCity = { ...base.cities.city_ye, factionId: "fac_yuan", adjacentCityIds: ["city_xuchang"], commerce: 70, morale: 80 };
  const factions = Object.fromEntries(Object.entries(base.factions).map(([id, faction]) => [id, {
    ...faction,
    capitalCityId: id === "fac_cao" ? caoCity.id : id === "fac_yuan" ? yuanCity.id : null,
  }]));
  return {
    ...base,
    factions,
    cities: { [caoCity.id]: caoCity, [yuanCity.id]: yuanCity },
    diplomacy: [{ factionA: "fac_cao", factionB: "fac_yuan", status: "allied", expiresAtMonth: null }],
  };
}

test("automatic city specialization responds to morale, hostile fronts, trade roads, and rear investment", () => {
  const state = createInitialState(scenario, "fac_cao");
  const city = state.cities.city_xuchang;

  const governance = isolatedState(state, city.id, { morale: 54, development: 80, commerce: 20 });
  assert.equal(recommendCitySpecialization(governance, governance.cities[city.id]), "royalGovernance");

  const front = cityWith(state, city.id, { morale: 80, adjacentCityIds: ["city_ye"], development: 80, commerce: 20 });
  const hostileFront = { ...front, diplomacy: [{ factionA: "fac_cao", factionB: "fac_yuan", status: "hostile", expiresAtMonth: null }] };
  assert.equal(recommendCitySpecialization(hostileFront, hostileFront.cities[city.id]), "militaryFortress");

  const trade = crossBorderTradeState(state);
  assert.equal(computeTradeSettlement(trade).routes.length, 1);
  assert.equal(recommendCitySpecialization(trade, trade.cities.city_xuchang), "commercialTrade");

  const rear = isolatedState(state, city.id, { development: 80, commerce: 20 });
  assert.equal(recommendCitySpecialization(rear, rear.cities[city.id]), "farmingLogistics");
  const market = isolatedState(state, city.id, { development: 20, commerce: 80 });
  assert.equal(recommendCitySpecialization(market, market.cities[city.id]), "commercialTrade");
});

test("v4 player pins and clears one monthly specialization request without spending AP", () => {
  const state = createInitialState(scenario, "fac_cao");
  const cityId = "city_xuchang";
  const currentSpecialization = state.cities[cityId].specialization;
  const rng = createRng(927);
  const scheduled = stepGame(state, { type: "setCitySpecialization", cityId, specialization: "militaryFortress" }, rng);

  assert.equal(scheduled.ok, true);
  assert.equal(scheduled.nextRng, rng);
  assert.equal(scheduled.nextState.cities[cityId].specialization, currentSpecialization);
  assert.equal(scheduled.nextState.cities[cityId].pendingSpecialization, "militaryFortress");
  assert.equal(scheduled.nextState.cities[cityId].actionPoints, state.cities[cityId].actionPoints);
  assert.deepEqual(scheduled.events[0], {
    type: "citySpecializationScheduled", cityId, factionId: "fac_cao", specialization: "militaryFortress",
    effectiveAtMonth: state.year * 12 + state.month + 1,
  });
  assert.equal(listDelegatedActions(scheduled.nextState).length, listDelegatedActions(state).length);
  assert.equal(listLegalCommandsForCity(scheduled.nextState, cityId), false);

  const repeated = stepGame(scheduled.nextState, { type: "setCitySpecialization", cityId, specialization: "commercialTrade" }, scheduled.nextRng);
  assert.equal(repeated.ok, false);
  assert.equal(repeated.error.code, "city-specialization-change-throttled");
  assert.equal(repeated.nextRng, undefined);

  const settled = settleMonthlyEconomy(scheduled.nextState);
  assert.equal(settled.state.cities[cityId].specialization, "militaryFortress");
  assert.equal(settled.state.cities[cityId].specializationPinned, true);
  assert.equal(settled.state.cities[cityId].pendingSpecialization, undefined);
  assert.ok(settled.events.some((event) => event.type === "citySpecializationApplied" && event.cityId === cityId));

  const nextMonth = { ...settled.state, month: settled.state.month + 1 };
  const clear = stepGame(nextMonth, { type: "setCitySpecialization", cityId, specialization: null }, rng);
  assert.equal(clear.ok, true);
  assert.equal(clear.nextState.cities[cityId].specializationPinned, true);
  const automatic = settleMonthlyEconomy(clear.nextState).state;
  assert.equal(automatic.cities[cityId].specializationPinned, false);
  assert.equal(automatic.cities[cityId].pendingSpecialization, undefined);
  assert.equal(automatic.cities[cityId].specialization, recommendCitySpecialization(automatic, automatic.cities[cityId]));

  const historical = createInitialState(scenario, "fac_cao", "normal", undefined, true, 3);
  const unsupported = stepGame(historical, { type: "setCitySpecialization", cityId, specialization: "militaryFortress" }, rng);
  assert.equal(unsupported.ok, false);
  assert.equal(unsupported.error.code, "city-specialization-unavailable");
  assert.equal(historical.cities[cityId].specialization, undefined);
});

test("city specialization weights only the matching delegated action and preserves realm policy choices", () => {
  assert.equal(citySpecializationActionMultiplier("farmingLogistics", "developCity"), 1.015);
  assert.equal(citySpecializationActionMultiplier("farmingLogistics", "improveCityCommerce"), 1);

  const base = createInitialState(scenario, "fac_cao");
  const cityId = "city_xuchang";
  const actionFor = (specialization) => {
    const state = {
      ...base,
      campaignRules: { ...base.campaignRules, strategyBriefing: undefined },
      cities: { ...base.cities, [cityId]: {
        ...base.cities[cityId], delegationPolicy: "economy", specialization, specializationPinned: true,
      } },
    };
    return listDelegatedActions(state).find((command) => command.cityId === cityId)?.command.type;
  };
  assert.equal(actionFor("farmingLogistics"), "developCity");
  assert.equal(actionFor("commercialTrade"), "improveCityCommerce");
});

function listLegalCommandsForCity(state, cityId) {
  return listLegalCommands(state, state.playerFactionId)
    .some((command) => command.type === "setCitySpecialization" && command.cityId === cityId);
}
