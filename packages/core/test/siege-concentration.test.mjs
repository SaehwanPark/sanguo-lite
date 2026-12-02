import assert from "node:assert/strict";
import test from "node:test";
import { createRng } from "../../../dist/packages/core/src/rng.js";
import { beginMonthClose, nextMonthCommand } from "../../../dist/packages/core/src/automation.js";
import { listLegalCommands, stepGame } from "../../../dist/packages/core/src/game.js";
import { CITY_GARRISON_CAP, planMarchCommitment, splitByContribution } from "../../../dist/packages/core/src/siege-concentration.js";
import { createInitialState } from "../../../dist/packages/core/src/state.js";
import { readCampaignCatalog } from "../../../dist/packages/data/src/catalog-node.js";

const scenario = (await readCampaignCatalog()).get("scen_guandu_realm_200").scenario;

test("version 2 muster fields more than one city and keeps each garrison at the cap", () => {
  const state = createInitialState(scenario, "fac_cao");
  const muster = listLegalCommands(state, "fac_cao").find((command) =>
    command.type === "march" && (command.reinforcements?.length ?? 0) > 0 && command.troops > state.cities[command.sourceCityId].troops);
  assert.ok(muster !== undefined && muster.type === "march");
  const sourceBefore = state.cities[muster.sourceCityId].troops;
  const neighborBefore = Object.fromEntries(muster.reinforcements.map((entry) => [entry.cityId, state.cities[entry.cityId].troops]));
  const sourceSpent = muster.troops - muster.reinforcements.reduce((sum, entry) => sum + entry.troops, 0);
  assert.ok(muster.troops > sourceBefore);
  assert.ok(muster.troops <= 75_000);

  const marched = stepGame(state, muster, createRng(101));
  assert.equal(marched.ok, true);
  assert.equal(marched.nextState.battle.initialAttackerTroops, muster.troops);
  assert.equal(marched.nextState.cities[muster.sourceCityId].troops, sourceBefore - sourceSpent);
  for (const entry of muster.reinforcements) {
    assert.equal(marched.nextState.cities[entry.cityId].troops, neighborBefore[entry.cityId] - entry.troops);
  }
  assert.ok(Object.values(marched.nextState.cities).every((city) => city.troops <= CITY_GARRISON_CAP));

  const ready = {
    ...marched.nextState,
    battle: {
      ...marched.nextState.battle,
      formation: { ...marched.nextState.battle.formation, control: "manual" },
    },
  };
  const retreated = stepGame(ready, { type: "retreatBattle" }, marched.nextRng);
  assert.equal(retreated.ok, true);
  assert.ok(Object.values(retreated.nextState.cities).every((city) => city.troops <= CITY_GARRISON_CAP));
  const returned = marched.nextState.battle.musterContributions.reduce((sum, entry) =>
    sum + retreated.nextState.cities[entry.cityId].troops - marched.nextState.cities[entry.cityId].troops, 0);
  assert.ok(returned > 0);
});

test("a single-city march command stays valid and a mismatched split is rejected", () => {
  const state = createInitialState(scenario, "fac_cao");
  const plain = listLegalCommands(state, "fac_cao").find((command) =>
    command.type === "march" && command.reinforcements === undefined && command.troops >= 4_000);
  assert.ok(plain !== undefined);
  const marched = stepGame(state, plain, createRng(7));
  assert.equal(marched.ok, true);
  assert.equal(marched.nextState.battle.musterContributions, undefined);

  const source = state.cities[plain.sourceCityId];
  const forged = {
    type: "march",
    sourceCityId: plain.sourceCityId,
    targetCityId: plain.targetCityId,
    generalId: plain.generalId,
    troops: plain.troops + 1_000,
    reinforcements: [{ cityId: source.adjacentCityIds[0], troops: 1_000 }],
  };
  assert.equal(stepGame(state, forged, createRng(7)).ok, false);
  assert.equal(planMarchCommitment(state, plain.sourceCityId, plain.troops).reinforcements.length, 0);
});

test("timeout capture follows cumulative damage only under siege rules version 2", () => {
  const state = createInitialState(scenario, "fac_cao");
  const plain = listLegalCommands(state, "fac_cao").find((command) => command.type === "march" && command.troops >= 8_000);
  assert.ok(plain !== undefined && plain.type === "march");
  const opened = stepGame(state, plain, createRng(11));
  assert.equal(opened.ok, true);
  const battle = opened.nextState.battle;
  let remaining = Math.floor(battle.initialDefenderTroops * 0.6);
  if (battle.initialAttackerTroops < remaining * 1.15) remaining = Math.floor(battle.initialAttackerTroops / 1.2);
  assert.ok(remaining >= 1 && remaining < battle.initialDefenderTroops);
  const units = Object.fromEntries(Object.entries(battle.units).map(([id, unit]) => [
    id,
    unit.factionId === battle.defenderFactionId
      ? { ...unit, troops: Math.max(1, Math.floor(unit.troops * remaining / battle.initialDefenderTroops)) }
      : unit,
  ]));
  const worn = {
    ...opened.nextState,
    battle: {
      ...battle,
      round: 12,
      activeFactionId: battle.defenderFactionId,
      formation: { ...battle.formation, control: "manual" },
      units,
    },
  };
  const captured = stepGame(worn, { type: "endBattleTurn" }, opened.nextRng);
  assert.equal(captured.ok, true);
  const resolution = captured.events.find((event) => event.type === "battleResolved");
  assert.equal(resolution.cause, "attrition");
  assert.equal(captured.nextState.cities[plain.targetCityId].factionId, "fac_cao");
  assert.equal(captured.events.some((event) => event.type === "generalFateResolved"), false);

  const held = stepGame(worn, { type: "endBattleTurn" }, opened.nextRng, { siegeRules: false });
  assert.equal(held.ok, true);
  assert.equal(held.events.find((event) => event.type === "battleResolved").cause, "timeLimit");
  assert.equal(held.nextState.cities[plain.targetCityId].factionId, state.cities[plain.targetCityId].factionId);
  assert.ok(held.nextState.cities[plain.targetCityId].troops < battle.initialDefenderTroops);
  assert.ok(listLegalCommands(state, "fac_cao", false).every((command) => command.type !== "march" || command.reinforcements === undefined));
});

test("advisor-court automation commits a multi-city muster", () => {
  let cursor = createInitialState(scenario, "fac_cao");
  let rng = createRng(3);
  let progress = beginMonthClose("auto", "automatic");
  let muster = null;
  for (let guard = 0; guard < 80 && progress !== null && cursor.phase !== "ended"; guard += 1) {
    if (cursor.phase === "event" || cursor.pendingDecision != null) break;
    const next = nextMonthCommand(cursor, progress);
    assert.ok(next !== null);
    if (next.command.type === "march" && (next.command.reinforcements?.length ?? 0) > 0) {
      muster = next.command;
      break;
    }
    const stepped = stepGame(cursor, next.command, rng);
    assert.equal(stepped.ok, true);
    cursor = stepped.nextState;
    rng = stepped.nextRng;
    progress = cursor.phase === "ended" ? null : next.progress;
  }
  assert.ok(muster !== null && muster.type === "march");
  const reinforced = muster.reinforcements.reduce((sum, entry) => sum + entry.troops, 0);
  assert.ok(reinforced > 0 && muster.troops >= reinforced);
});

test("survivor shares use the largest remainder and never invent troops", () => {
  const shares = splitByContribution(10, [
    { cityId: "a", troops: 2 },
    { cityId: "b", troops: 1 },
  ]);
  assert.deepEqual(shares, [
    { cityId: "a", troops: 7 },
    { cityId: "b", troops: 3 },
  ]);
  assert.equal(shares.reduce((sum, entry) => sum + entry.troops, 0), 10);
});
