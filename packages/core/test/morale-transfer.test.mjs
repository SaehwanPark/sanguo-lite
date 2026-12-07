import assert from "node:assert/strict";
import test from "node:test";
import { cityAdministrativeEfficiency, cityCivicMorale, victoryTransferredMorale } from "../../../dist/packages/core/src/economy.js";
import { stepGame } from "../../../dist/packages/core/src/game.js";
import { createRng } from "../../../dist/packages/core/src/rng.js";
import { createInitialState } from "../../../dist/packages/core/src/state.js";
import { readCampaignCatalog } from "../../../dist/packages/data/src/catalog-node.js";

const guandu = (await readCampaignCatalog()).get("scen_guandu_realm_200").scenario;

test("moraleTransferRulesVersion transfers surviving attacker morale and separates civicMorale on capture", () => {
  const base = createInitialState(guandu, "fac_cao");
  assert.equal(base.moraleTransferRulesVersion, 1);

  // Set up an empty adjacent capture first, then a real battle capture.
  const sourceId = "city_chenliu";
  const targetId = "city_guandu";
  const battle = {
    id: "bat_test_1",
    sourceCityId: sourceId,
    targetCityId: targetId,
    attackerFactionId: "fac_cao",
    defenderFactionId: "fac_yuan",
    activeFactionId: "fac_cao",
    attackerGeneralId: "gen_xiahoudun",
    defenderGeneralId: "gen_yanliang",
    initialAttackerTroops: 10_000,
    initialDefenderTroops: 5_000,
    round: 3,
    tiles: [],
    units: {
      gen_xiahoudun: { generalId: "gen_xiahoudun", factionId: "fac_cao", troops: 6_000, position: { q: 1, r: 1 }, morale: 80, actedThisRound: false },
      gen_caoren: { generalId: "gen_caoren", factionId: "fac_cao", troops: 3_000, position: { q: 1, r: 2 }, morale: 65, actedThisRound: false },
      gen_yanliang: { generalId: "gen_yanliang", factionId: "fac_yuan", troops: 0, position: { q: 5, r: 3 }, morale: 0, actedThisRound: false },
    },
  };
  // Weighted average = (6000*80 + 3000*65)/9000 = 75; casualtyRate = 10% (<=15%) => +8 bonus => 83.
  assert.equal(victoryTransferredMorale(battle, "routed", 85), 83);

  // Bloodless empty capture gives 0 bonus (no infinite morale farming).
  const emptyBattle = { ...battle, initialDefenderTroops: 0 };
  assert.equal(victoryTransferredMorale(emptyBattle, "empty", 85), 75);

  // High-casualty (>50%) Pyrrhic victory applies -5 instead of a positive bonus.
  const costlyBattle = {
    ...battle,
    units: {
      ...battle.units,
      gen_xiahoudun: { ...battle.units.gen_xiahoudun, troops: 3_000, morale: 60 },
      gen_caoren: { ...battle.units.gen_caoren, troops: 1_000, morale: 60 },
    },
  };
  assert.equal(victoryTransferredMorale(costlyBattle, "routed", 85), 55);
});

test("single-unit and formation captures keep military morale independent of defender city morale", () => {
  const modern = createInitialState(guandu, "fac_cao");
  const legacy = createInitialState(guandu, "fac_cao", undefined, undefined, true, 4, 1, 1, 1, 1, 1, 1, 1, 1, 1, 0);
  assert.equal(legacy.moraleTransferRulesVersion, undefined);

  const sourceId = "city_guandu";
  const targetId = "city_ye";
  const prep = (state, targetMorale) => {
    const withArmies = {
      ...state,
      cities: {
        ...state.cities,
        [sourceId]: { ...state.cities[sourceId], morale: 85, troops: 15_000 },
        [targetId]: { ...state.cities[targetId], morale: targetMorale, troops: 100 },
      },
    };
    const marched = stepGame(withArmies, {
      type: "march",
      sourceCityId: sourceId,
      targetCityId: targetId,
      generalId: "gen_caoren",
      troops: 10_000,
    }, createRng(11));
    assert.equal(marched.ok, true, marched.error?.code);
    const controlled = marched.nextState.battle?.formation?.control === "pending"
      ? stepGame(marched.nextState, { type: "setBattleControl", control: "manual" }, marched.nextRng)
      : marched;
    assert.equal(controlled.ok, true, controlled.error?.code);
    const battle = controlled.nextState.battle;
    const defenderId = battle.defenderGeneralId;
    return {
      ...controlled.nextState,
      battle: {
        ...battle,
        units: {
          ...battle.units,
          gen_caoren: { ...battle.units.gen_caoren, position: { q: 4, r: 3 }, morale: 75 },
          [defenderId]: { ...battle.units[defenderId], position: { q: 5, r: 3 }, troops: 50, morale: 5 },
        },
      },
    };
  };

  // Legacy rule drops occupied city morale to 40 (70 - 30).
  const sLegacy = prep(legacy, 70);
  const legacyWin = stepGame(sLegacy, { type: "attackBattleUnit", attackerGeneralId: "gen_caoren", targetGeneralId: sLegacy.battle.defenderGeneralId }, createRng(11));
  assert.equal(legacyWin.ok, true);
  assert.equal(legacyWin.nextState.cities[targetId].morale, 40);

  // New rule transfers attacker morale + bonus, regardless of defender morale (70 vs 40).
  const sHigh = prep(modern, 70);
  const sLow = prep(modern, 40);
  const modernHighDef = stepGame(sHigh, { type: "attackBattleUnit", attackerGeneralId: "gen_caoren", targetGeneralId: sHigh.battle.defenderGeneralId }, createRng(11));
  const modernLowDef = stepGame(sLow, { type: "attackBattleUnit", attackerGeneralId: "gen_caoren", targetGeneralId: sLow.battle.defenderGeneralId }, createRng(11));
  assert.equal(modernHighDef.ok, true);
  assert.equal(modernLowDef.ok, true);
  assert.equal(modernHighDef.nextState.cities[targetId].morale, modernLowDef.nextState.cities[targetId].morale);
  assert.ok(modernHighDef.nextState.cities[targetId].morale >= 75);
  assert.equal(modernHighDef.nextState.cities[targetId].civicMorale, 40);
  assert.equal(cityCivicMorale(modernHighDef.nextState.cities[targetId]), 40);

  // Stabilization raises civicMorale and administrative efficiency without altering military morale.
  const captured = modernHighDef.nextState;
  const readyToStabilize = {
    ...captured,
    cities: {
      ...captured.cities,
      [targetId]: { ...captured.cities[targetId], actionPoints: 2, actedThisTurn: false, delegationPolicy: null },
    },
  };
  const beforeEff = cityAdministrativeEfficiency(readyToStabilize, readyToStabilize.cities[targetId]);
  const stabilized = stepGame(readyToStabilize, { type: "stabilizeCity", cityId: targetId }, modernHighDef.nextRng);
  assert.equal(stabilized.ok, true);
  assert.equal(stabilized.nextState.cities[targetId].morale, captured.cities[targetId].morale);
  assert.ok(stabilized.nextState.cities[targetId].civicMorale > captured.cities[targetId].civicMorale);
  assert.ok(cityAdministrativeEfficiency(stabilized.nextState, stabilized.nextState.cities[targetId]) > beforeEff);
});
