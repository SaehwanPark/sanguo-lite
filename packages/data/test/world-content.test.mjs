import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { listLegalCommands, stepGame } from "../../../dist/packages/core/src/game.js";
import { createInitialState } from "../../../dist/packages/core/src/state.js";
import { createRng } from "../../../dist/packages/core/src/rng.js";
import { readCampaignCatalog } from "../../../dist/packages/data/src/catalog-node.js";
import { summarizeEventChoice } from "../../../dist/packages/web/src/history.js";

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
