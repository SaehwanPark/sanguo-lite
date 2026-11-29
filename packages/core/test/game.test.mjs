import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { createRng } from "../../../dist/packages/core/src/rng.js";
import { listLegalCommands, stepGame } from "../../../dist/packages/core/src/game.js";
import { parseScenario } from "../../../dist/packages/core/src/scenario.js";
import { createInitialState } from "../../../dist/packages/core/src/state.js";

const fixture = JSON.parse(readFileSync(new URL("../../data/scenarios/guandu-200.json", import.meta.url), "utf8"));
const parsedScenario = parseScenario(fixture);
assert.equal(parsedScenario.ok, true);
const scenario = parsedScenario.value;

test("the representative scenario creates a valid initial game state", () => {
  const state = createInitialState(scenario, "fac_cao");

  assert.equal(state.year, 200);
  assert.equal(state.month, 1);
  assert.equal(state.phase, "strategy");
  assert.equal(Object.keys(state.factions).length, 2);
  assert.equal(Object.keys(state.cities).length, 8);
  assert.equal(Object.keys(state.generals).length, 24);
});

test("developing a city spends gold once and emits a replayable domain event", () => {
  const state = createInitialState(scenario, "fac_cao");
  const rng = createRng(42);
  const command = { type: "developCity", cityId: "city_xuchang" };
  const first = stepGame(state, command, rng);
  const repeated = stepGame(state, command, rng);

  assert.equal(first.ok, true);
  assert.deepEqual(first, repeated);
  assert.equal(first.nextState.factions.fac_cao.gold, 2300);
  assert.equal(first.nextState.cities.city_xuchang.development, 85);
  assert.equal(first.nextState.cities.city_xuchang.actedThisTurn, true);
  assert.equal(first.nextRng, rng);
  assert.deepEqual(first.events, [{
    type: "cityDevelopmentImproved",
    cityId: "city_xuchang",
    factionId: "fac_cao",
    previousDevelopment: 80,
    newDevelopment: 85,
    goldSpent: 100,
  }]);
  assert.equal(state.factions.fac_cao.gold, 2400);
  assert.equal(state.cities.city_xuchang.development, 80);
  assert.equal(state.cities.city_xuchang.actedThisTurn, false);
});

test("commerce and irrigation improvements use the shared city action and gold budget", () => {
  const initial = createInitialState(scenario, "fac_cao");
  const commerce = stepGame(initial, { type: "improveCityCommerce", cityId: "city_xuchang" }, createRng(3));

  assert.equal(commerce.ok, true);
  assert.equal(commerce.nextState.cities.city_xuchang.commerce, 81);
  assert.equal(commerce.nextState.factions.fac_cao.gold, 2300);
  assert.equal(commerce.events[0].type, "cityCommerceImproved");
  assert.deepEqual(
    stepGame(commerce.nextState, { type: "improveCityIrrigation", cityId: "city_xuchang" }, createRng(3)).error,
    { code: "city-already-acted", cityId: "city_xuchang" },
  );

  const irrigation = stepGame(initial, { type: "improveCityIrrigation", cityId: "city_xuchang" }, createRng(3));
  assert.equal(irrigation.ok, true);
  assert.equal(irrigation.nextState.cities.city_xuchang.irrigation, 77);
  assert.equal(irrigation.events[0].type, "cityIrrigationImproved");
});

test("recruiting troops spends faction gold and food within city capacity", () => {
  const initial = createInitialState(scenario, "fac_cao");
  const recruited = stepGame(initial, { type: "recruitTroops", cityId: "city_xuchang", count: 1000 }, createRng(3));

  assert.equal(recruited.ok, true);
  assert.equal(recruited.nextState.cities.city_xuchang.troops, 21000);
  assert.equal(recruited.nextState.factions.fac_cao.gold, 1400);
  assert.equal(recruited.nextState.factions.fac_cao.food, 6200);
  assert.deepEqual(recruited.events[0], {
    type: "troopsRecruited", cityId: "city_xuchang", factionId: "fac_cao", count: 1000, goldSpent: 1000, foodSpent: 2000,
  });

  assert.deepEqual(
    stepGame(initial, { type: "recruitTroops", cityId: "city_xuchang", count: 750 }, createRng(3)).error,
    { code: "invalid-troop-count", count: 750 },
  );
  const fullCity = {
    ...initial,
    cities: { ...initial.cities, city_xuchang: { ...initial.cities.city_xuchang, troops: 29500 } },
  };
  assert.deepEqual(
    stepGame(fullCity, { type: "recruitTroops", cityId: "city_xuchang", count: 1000 }, createRng(3)).error,
    { code: "city-troop-capacity-exceeded", cityId: "city_xuchang", maximum: 30000 },
  );
});

test("city delegation runs its policy at turn end and disables direct city commands", () => {
  const initial = createInitialState(scenario, "fac_cao");
  const delegated = stepGame(initial, {
    type: "setCityDelegation", cityId: "city_xuchang", policy: "economy",
  }, createRng(3));

  assert.equal(delegated.ok, true);
  assert.equal(delegated.nextState.cities.city_xuchang.delegationPolicy, "economy");
  assert.deepEqual(delegated.nextState.factions.fac_cao.delegatedCityIds, ["city_xuchang"]);
  assert.deepEqual(
    stepGame(delegated.nextState, { type: "developCity", cityId: "city_xuchang" }, createRng(3)).error,
    { code: "city-delegated", cityId: "city_xuchang" },
  );
  assert.ok(!listLegalCommands(delegated.nextState, "fac_cao").some((command) => command.type === "developCity" && command.cityId === "city_xuchang"));

  const advanced = stepGame(delegated.nextState, { type: "endTurn" }, createRng(3));
  assert.equal(advanced.ok, true);
  assert.equal(advanced.nextState.month, 2);
  assert.equal(advanced.nextState.cities.city_xuchang.commerce, 81);
  assert.equal(advanced.nextState.factions.fac_cao.gold, 2300);
  assert.equal(advanced.nextState.cities.city_xuchang.actedThisTurn, false);
  assert.deepEqual(advanced.events.map((event) => event.type), ["cityCommerceImproved", "turnAdvanced"]);
});

test("invalid ownership, phase, action reuse, and insufficient funds are rejected without mutation", () => {
  const initial = createInitialState(scenario, "fac_cao");
  const rng = createRng(123);
  const command = { type: "developCity", cityId: "city_xuchang" };
  const otherFactionCommand = { type: "developCity", cityId: "city_ye" };
  const usedCity = {
    ...initial,
    cities: { ...initial.cities, city_xuchang: { ...initial.cities.city_xuchang, actedThisTurn: true } },
  };
  const noFunds = {
    ...initial,
    factions: { ...initial.factions, fac_cao: { ...initial.factions.fac_cao, gold: 99 } },
  };
  const wrongPhase = { ...initial, phase: "battle" };

  assert.deepEqual(stepGame(initial, otherFactionCommand, rng).error, {
    code: "city-not-owned", cityId: "city_ye", factionId: "fac_cao",
  });
  assert.deepEqual(stepGame(usedCity, command, rng).error, { code: "city-already-acted", cityId: "city_xuchang" });
  assert.deepEqual(stepGame(noFunds, command, rng).error, { code: "insufficient-gold", required: 100, available: 99 });
  assert.deepEqual(stepGame(wrongPhase, command, rng).error, { code: "invalid-phase", phase: "battle" });
  assert.deepEqual(initial.factions.fac_cao.gold, 2400);
  assert.deepEqual(initial.cities.city_xuchang.development, 80);
  assert.deepEqual(rng, { seed: 123, cursor: 0 });
});

test("a city at maximum development is rejected", () => {
  const initial = createInitialState(scenario, "fac_cao");
  const state = {
    ...initial,
    cities: { ...initial.cities, city_xuchang: { ...initial.cities.city_xuchang, development: 100 } },
  };
  const result = stepGame(state, { type: "developCity", cityId: "city_xuchang" }, createRng(7));

  assert.deepEqual(result.error, { code: "development-at-maximum", cityId: "city_xuchang" });
});

test("legal command previews match active ownership, action state, and available gold", () => {
  const initial = createInitialState(scenario, "fac_cao");
  const commands = listLegalCommands(initial, "fac_cao");

  assert.ok(commands.some((command) => command.type === "developCity" && command.cityId === "city_xuchang"));
  assert.ok(!commands.some((command) => command.type === "developCity" && command.cityId === "city_ye"));
  assert.ok(commands.some((command) => command.type === "endTurn"));

  const unavailable = {
    ...initial,
    factions: { ...initial.factions, fac_cao: { ...initial.factions.fac_cao, gold: 99 } },
  };
  const poorCommands = listLegalCommands(unavailable, "fac_cao");
  assert.ok(!poorCommands.some((command) => command.type === "developCity"));
  assert.ok(poorCommands.some((command) => command.type === "endTurn"));
  assert.deepEqual(listLegalCommands(initial, "fac_yuan"), []);
});

test("ending a strategy turn advances the month and resets action flags", () => {
  const initial = createInitialState(scenario, "fac_cao");
  const acted = {
    ...initial,
    cities: { ...initial.cities, city_xuchang: { ...initial.cities.city_xuchang, actedThisTurn: true } },
    generals: { ...initial.generals, gen_caocao: { ...initial.generals.gen_caocao, actedThisTurn: true } },
  };
  const result = stepGame(acted, { type: "endTurn" }, createRng(42));

  assert.equal(result.ok, true);
  assert.equal(result.nextState.month, 2);
  assert.equal(result.nextState.year, 200);
  assert.equal(result.nextState.cities.city_xuchang.actedThisTurn, false);
  assert.equal(result.nextState.generals.gen_caocao.actedThisTurn, false);
  assert.deepEqual(result.events, [{
    type: "turnAdvanced",
    factionId: "fac_cao",
    previousYear: 200,
    previousMonth: 1,
    year: 200,
    month: 2,
  }]);
});

test("the December turn wraps to January of the next year", () => {
  const initial = createInitialState(scenario, "fac_cao");
  const december = { ...initial, year: 200, month: 12 };
  const result = stepGame(december, { type: "endTurn" }, createRng(42));

  assert.equal(result.ok, true);
  assert.equal(result.nextState.year, 201);
  assert.equal(result.nextState.month, 1);
});
