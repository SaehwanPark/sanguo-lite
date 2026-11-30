import assert from "node:assert/strict";
import test from "node:test";
import { listLegalCommands, stepGame, estimateBattleAttackCasualties } from "../../../dist/packages/core/src/game.js";
import { createInitialState } from "../../../dist/packages/core/src/state.js";
import { createRng } from "../../../dist/packages/core/src/rng.js";
import { readCampaignCatalog } from "../../../dist/packages/data/src/catalog-node.js";
import { loadScenarioCatalog, GameSessionManager } from "../../../dist/packages/mcp/src/session-manager.js";
import { applyBrowserCommand, createBrowserSession, restoreBrowserSession } from "../../../dist/packages/web/src/session.js";

const { scenario, source, roads } = (await readCampaignCatalog()).get("scen_guandu_realm_200");
const sourceCityId = "city_guandu";
const targetCityId = "city_ye";
const march = { type: "march", sourceCityId, targetCityId, generalId: "gen_caoren", troops: 12_000,
  wings: [{ generalId: "gen_caochun", troops: 4_000 }] };

test("four road types open different complete battlefields", () => {
  const used = new Set();
  for (const faction of scenario.factions) {
    const state = createInitialState(scenario, faction.id);
    for (const command of listLegalCommands(state, faction.id)) {
      if (command.type !== "march") continue;
      const road = roads.find(({ a, b }) => a === command.sourceCityId && b === command.targetCityId
        || a === command.targetCityId && b === command.sourceCityId);
      if (road === undefined || used.has(road.terrain)) continue;
      const battle = stepGame(state, command, createRng(5));
      assert.equal(battle.ok, true);
      assert.equal(battle.nextState.battle.formation.kind, road.terrain);
      assert.equal(battle.nextState.battle.tiles.length, 49);
      assert.ok(battle.nextState.battle.tiles.some(({ position }) =>
        JSON.stringify(position) === JSON.stringify(battle.nextState.battle.formation.objective)));
      used.add(road.terrain);
    }
  }
  assert.deepEqual([...used].sort(), ["crossing", "fortress", "mountain", "plain"]);
});

test("deployment is a saved choice, and browser and MCP auto-resolve the same formations", async () => {
  const manager = new GameSessionManager(await loadScenarioCatalog());
  const id = manager.createSession(scenario.id, 809, "fac_cao").value.sessionId;
  const session = await createBrowserSession(scenario, source, 809, "fac_cao");
  const invalid = applyBrowserCommand(session, { ...march, wings: [{ generalId: march.generalId, troops: 4_000 }] });
  assert.equal(invalid.ok, false);
  assert.deepEqual(invalid.session.state, session.state);
  const opened = applyBrowserCommand(session, march);
  assert.equal(opened.ok, true, opened.error);
  const mcp = manager.applyCommand(id, march);
  assert.deepEqual(mcp.value.state, opened.session.state);
  assert.equal(mcp.value.state.battle.formation.control, "pending");
  assert.equal(mcp.value.state.battle.units.gen_caochun.troops, 4_000);
  assert.equal(mcp.value.state.battle.units.gen_caoren.troops, 8_000);
  const restored = await restoreBrowserSession(scenario, source, opened.session.replay);
  assert.deepEqual(restored.state, mcp.value.state);

  const control = { type: "setBattleControl", control: "automatic" };
  const auto = applyBrowserCommand(restored, control);
  assert.equal(auto.ok, true, auto.error);
  const audit = manager.applyCommand(id, control);
  assert.equal(audit.ok, true, audit.error);
  assert.deepEqual(audit.value.state, auto.session.state);
  assert.notEqual(auto.session.state.phase, "battle");
  assert.ok(auto.events.some((event) => event.type === "battleResolved"));
  assert.ok(auto.events.some((event) => event.type === "battleAttackResolved" && event.ranged));
  assert.deepEqual(manager.exportReplay(id).value.replay, auto.session.replay);
  assert.equal(manager.auditReplay(manager.exportReplay(id).value.json).value.matches, true);
});

test("ranged damage uses the preview and the last turn resolves time or an occupied objective", () => {
  const opened = stepGame(createInitialState(scenario, "fac_cao"), march, createRng(809));
  assert.equal(opened.ok, true);
  const confirmed = stepGame(opened.nextState, { type: "setBattleControl", control: "manual" }, opened.nextRng);
  assert.equal(confirmed.ok, true);
  const { battle } = confirmed.nextState;
  const target = battle.defenderGeneralId;
  const shotState = { ...confirmed.nextState, battle: { ...battle, units: {
    ...battle.units,
    gen_caoren: { ...battle.units.gen_caoren, position: { q: 2, r: 3 } },
    [target]: { ...battle.units[target], position: { q: 4, r: 3 } },
  } } };
  const shot = { type: "shootBattleUnit", attackerGeneralId: "gen_caoren", targetGeneralId: target };
  assert.ok(listLegalCommands(shotState, "fac_cao").some((entry) => JSON.stringify(entry) === JSON.stringify(shot)));
  const expected = estimateBattleAttackCasualties(shotState, "gen_caoren", target, true);
  const fired = stepGame(shotState, shot, confirmed.nextRng);
  assert.ok(fired.events[0].casualties >= expected.minimum && fired.events[0].casualties <= expected.maximum);
  const last = { ...confirmed.nextState, battle: { ...battle, round: 12, activeFactionId: battle.defenderFactionId } };
  const expire = stepGame(last, { type: "endBattleTurn" }, confirmed.nextRng);
  assert.equal(expire.events.find((event) => event.type === "battleResolved").cause, "timeLimit");
  assert.equal(expire.nextState.cities.city_ye.factionId, "fac_yuan");
  const hold = { ...last, battle: { ...last.battle, formation: { ...battle.formation, attackerHeld: true }, units: {
    ...battle.units, gen_caochun: { ...battle.units.gen_caochun, position: battle.formation.objective },
  } } };
  const captured = stepGame(hold, { type: "endBattleTurn" }, confirmed.nextRng);
  assert.equal(captured.events.find((event) => event.type === "battleResolved").cause, "objective");
  assert.equal(captured.nextState.generals.gen_caochun.cityId, "city_ye");
  assert.equal(captured.nextState.cities.city_ye.troops, 12_000);
  assert.ok(captured.nextState.generals.gen_yuanshao.cityId !== "city_ye"
    || captured.nextState.generals.gen_yuanshao.factionId === null);
});
