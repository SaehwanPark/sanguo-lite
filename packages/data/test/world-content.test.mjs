import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { listLegalCommands, stepGame } from "../../../dist/packages/core/src/game.js";
import { createInitialState } from "../../../dist/packages/core/src/state.js";
import { createRng } from "../../../dist/packages/core/src/rng.js";
import { readCampaignCatalog } from "../../../dist/packages/data/src/catalog-node.js";
import { summarizeDomainEvent, summarizeEventChoice } from "../../../dist/packages/web/src/history.js";

const worlds = [...(await readCampaignCatalog()).values()].filter(({ world }) => world);

test("three campaigns provide 15 opening paths, 120+ eligible people each, and authored outcomes", async () => {
  const { generals } = JSON.parse(await readFile(new URL("../campaigns/han-generals-v1.json", import.meta.url), "utf8"));
  assert.ok(new Set(generals.map(({ id }) => id)).size >= 200);
  assert.equal(worlds.length, 3);
  assert.equal(worlds.reduce((total, { briefings }) => total + briefings.length, 0), 15);

  for (const { scenario, briefings, epilogue } of worlds) {
    assert.equal(scenario.cities.length, 40);
    assert.ok(scenario.generals.length >= 120);
    assert.ok(scenario.events.filter(({ choices }) => choices.length === 2).length >= 4);
    assert.ok(epilogue.victory && epilogue.defeat);
    for (const { factionId } of briefings) {
      const base = createInitialState(scenario, factionId);
      const openingPolicy = listLegalCommands(base, factionId).find((command) => command.type === "approveStrategyPolicy");
      assert.ok(openingPolicy, factionId);
      const first = stepGame(base, openingPolicy, createRng(809));
      assert.equal(first.ok, true);
      const month = stepGame(first.nextState, { type: "endTurn" }, first.nextRng);
      assert.equal(month.ok, true);
      assert.equal(month.nextState.phase, "event", factionId);
      const choice = listLegalCommands(month.nextState, factionId).at(-1);
      const result = stepGame(month.nextState, choice, month.nextRng);
      assert.equal(result.ok, true);
      assert.equal(result.nextState.phase, "strategy");
      const chosen = result.events.find((event) => event.type === "eventChoiceResolved");
      assert.ok(chosen?.resultText);
    }
  }
});

test("mandatory event costs gate both preview and resolution", () => {
  const { scenario } = worlds.find(({ scenario }) => scenario.startYear === 208);
  const base = createInitialState(scenario, "fac_liu_bei");
  const report = stepGame(base, { type: "endTurn" }, createRng(809));
  const choice = report.nextState.events.find(({ id }) => id === report.nextState.pendingEventId).choices[0];
  const poor = { ...report.nextState, factions: {
    ...report.nextState.factions, fac_liu_bei: { ...report.nextState.factions.fac_liu_bei, gold: 0 },
  } };
  assert.match(summarizeEventChoice(poor, choice), /금 부족/);
  assert.deepEqual(listLegalCommands(poor, "fac_liu_bei").map(({ choiceId }) => choiceId), ["reserve"]);
  assert.equal(stepGame(poor, { type: "chooseEvent", choiceId: "commit" }, report.nextRng).error.code, "insufficient-gold");
  const funded = stepGame(report.nextState, { type: "chooseEvent", choiceId: "commit" }, report.nextRng);
  assert.equal(funded.nextState.factions.fac_liu_bei.food - report.nextState.factions.fac_liu_bei.food, 2_350);
  assert.equal(funded.nextState.factions.fac_liu_bei.gold - report.nextState.factions.fac_liu_bei.gold, -250);
});

test("city events use a single stable draw, skip scripted choices, and bind effects to the drawn city", () => {
  const { scenario } = worlds.find(({ scenario }) => scenario.startYear === 200);
  const initial = createInitialState(scenario, "fac_cao");
  const rng = createRng(2);
  const endTurn = { type: "endTurn" };
  const scripted = stepGame(initial, endTurn, rng);
  assert.equal(scripted.nextState.pendingEventId, "evt_guandu_defense_preparations");
  assert.deepEqual(scripted.nextRng, rng);
  const scriptChoice = stepGame(scripted.nextState, { type: "chooseEvent", choiceId: "keep_reserve" }, rng);
  assert.equal(scriptChoice.nextState.phase, "strategy");
  assert.deepEqual(scriptChoice.nextRng, rng);

  const summer = { ...initial, month: 7 };
  const quiet = stepGame(summer, endTurn, createRng(1));
  assert.equal(quiet.nextState.phase, "strategy");
  assert.equal(quiet.nextRng.cursor, 1);
  const ineligible = { ...summer, cityEvents: { quietWeight: 1, templates: [
    { ...summer.cityEvents.templates[0], trigger: { months: [12], minYear: 201 } },
  ] } };
  assert.deepEqual(stepGame(ineligible, endTurn, rng).nextRng, rng);

  const month = stepGame(summer, endTurn, rng);
  const title = "추수 장터";
  const eventId = "evt_city_autumn_market";
  const cityId = "city_chenliu";
  const appearance = { type: "eventTriggered", eventId, title, cityId };
  assert.deepEqual(month.events.filter(({ type }) => type === "eventTriggered"), [appearance]);
  assert.equal(month.nextRng.cursor, 1);
  const event = month.nextState.events.find(({ id }) => id === month.nextState.pendingEventId);
  assert.equal(event.randomCityId, cityId);
  assert.equal(event.choices.length, 3);
  const reversed = { ...summer, cities: Object.fromEntries(Object.entries(summer.cities).reverse()),
    cityEvents: { ...summer.cityEvents, templates: [...summer.cityEvents.templates].reverse() } };
  const repeat = stepGame(reversed, endTurn, rng);
  assert.deepEqual(repeat.events.filter(({ type }) => type === "eventTriggered"), [appearance]);
  assert.deepEqual(repeat.nextRng, month.nextRng);

  const pending = month.nextState;
  assert.match(summarizeEventChoice(pending, event.choices[0]), /군량 −450.*금 \+300/);
  const factionId = pending.playerFactionId;
  const poor = { ...pending, factions: { ...pending.factions, [factionId]: { ...pending.factions[factionId], gold: 0, food: 0 } } };
  const sell = { type: "chooseEvent", choiceId: "sell_grain" };
  assert.equal(stepGame(poor, sell, month.nextRng).error.code, "insufficient-food");
  assert.deepEqual(listLegalCommands(poor, factionId), [{ type: "chooseEvent", choiceId: "reserve_grain" }]);

  const chosen = stepGame(pending, sell, month.nextRng);
  assert.equal(chosen.nextState.factions[factionId].food, pending.factions[factionId].food - 450);
  assert.equal(chosen.nextState.factions[factionId].gold, pending.factions[factionId].gold + 300);
  assert.equal(chosen.nextState.phase, "strategy");
  assert.equal(chosen.nextState.events.includes(event), false);
  assert.deepEqual(chosen.nextRng, month.nextRng);
  assert.match(summarizeDomainEvent(chosen.events[0], chosen.nextState, pending), /진류.*군량 −450.*금 \+300/);
});
