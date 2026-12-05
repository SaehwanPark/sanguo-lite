import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import test from "node:test";
import { estimateMarchStrength, nextRequestedAutoBattleCommand } from "../../../dist/packages/core/src/automation.js";
import { analyzeEnvelopment, assessMarchBattlefield, battlefieldHasPassableRoute, lanchesterAlpha } from "../../../dist/packages/core/src/battle-map.js";
import { stepGame } from "../../../dist/packages/core/src/game.js";
import { compactReplay, replayStepOptions } from "../../../dist/packages/core/src/replay.js";
import { createRng } from "../../../dist/packages/core/src/rng.js";
import { createInitialState } from "../../../dist/packages/core/src/state.js";
import { loadCampaignCatalog } from "../../../dist/packages/data/src/catalog.js";
import { readCampaignCatalog } from "../../../dist/packages/data/src/catalog-node.js";
import { GameSessionManager, loadScenarioCatalog } from "../../../dist/packages/mcp/src/session-manager.js";
import { describeAdvisorDecision } from "../../../dist/packages/web/src/AdvisorCourt.js";
import { applyBrowserCommand, createBrowserSession, restoreBrowserSession } from "../../../dist/packages/web/src/session.js";

const catalog = await readCampaignCatalog();
const guandu = catalog.get("scen_guandu_realm_200");

async function readCampaignSources() {
  const dir = new URL("../campaigns/", import.meta.url);
  const legacy = await readFile(new URL("../scenarios/guandu-200.json", import.meta.url), "utf8");
  const files = (await readdir(dir)).filter((file) => file.endsWith(".json"));
  const sources = {};
  for (const file of files) {
    sources[file] = await readFile(new URL(file, dir), "utf8");
  }
  return { legacy, sources };
}

test("battlefields-v2 validation rejects sealed unreachable passes and missing terrain types", async () => {
  const { legacy, sources } = await readCampaignSources();
  const v2 = JSON.parse(sources["battlefields-v2.json"]);

  const sealed = structuredClone(v2);
  const mountain = sealed.layouts.find((layout) => layout.kind === "mountain");
  mountain.terrain = mountain.terrain.map((tile) =>
    tile.q === 3 && tile.r === 3 ? { q: 3, r: 3, terrain: "hill" } : tile);
  assert.throws(
    () => loadCampaignCatalog(legacy, { ...sources, "battlefields-v2.json": JSON.stringify(sealed) }),
    /battlefields-v2\.json/,
  );

  const missingTerrain = structuredClone(v2);
  const plain = missingTerrain.layouts.find((layout) => layout.kind === "plain");
  plain.terrain = plain.terrain.filter((tile) => tile.terrain !== "river");
  assert.throws(
    () => loadCampaignCatalog(legacy, { ...sources, "battlefields-v2.json": JSON.stringify(missingTerrain) }),
    /five terrain types/,
  );
});

test("mountain pass forms an unflankable single-hex topological choke at the forward gate", () => {
  const base = createInitialState(guandu.scenario, "fac_ma");
  const fromCity = { ...base.cities.city_changan, troops: 12_000, morale: 85, training: 80, defense: 50, actionUsed: false };
  const toCity = { ...base.cities.city_hanzhong, troops: 10_000, morale: 85, training: 80, defense: 50 };
  const state = {
    ...base,
    cities: { ...base.cities, city_changan: fromCity, city_hanzhong: toCity },
    factions: { ...base.factions, fac_ma: { ...base.factions.fac_ma, gold: 40_000, food: 40_000 } },
  };
  const commander = Object.values(state.generals).find((g) => g.cityId === "city_changan" && g.factionId === "fac_ma");
  assert.ok(commander);
  const started = stepGame(state, {
    type: "march",
    sourceCityId: "city_changan",
    targetCityId: "city_hanzhong",
    generalId: commander.id,
    troops: 10_000,
  }, createRng(101));
  assert.equal(started.ok, true);
  const battle = started.nextState.battle;
  assert.equal(battle.formation.kind, "mountain");
  assert.equal(lanchesterAlpha("fort", false), 0.55);

  // Removing (3,3) disconnects attacker side from the stronghold castle at (5,3).
  assert.equal(battlefieldHasPassableRoute(battle.tiles, { q: 0, r: 3 }, { q: 5, r: 3 }, true), true);
  const blockedTiles = battle.tiles.map((tile) =>
    tile.position.q === 3 && tile.position.r === 3 ? { ...tile, terrain: "hill" } : tile);
  assert.equal(battlefieldHasPassableRoute(blockedTiles, { q: 0, r: 3 }, { q: 5, r: 3 }, true), false);

  // Two west-side attackers adjacent to (3,3) at (2,3) and (2,4) cannot flank across the narrow pass.
  const unitEntries = Object.values(battle.units);
  const attackerId = unitEntries.find((u) => u.factionId === battle.attackerFactionId).generalId;
  const defenderId = unitEntries.find((u) => u.factionId === battle.defenderFactionId).generalId;
  const mockBattle = {
    ...battle,
    units: {
      [attackerId]: { ...battle.units[attackerId], position: { q: 2, r: 3 }, troops: 5_000, morale: 85 },
      mock_wing: { ...battle.units[attackerId], generalId: "mock_wing", position: { q: 2, r: 4 }, troops: 5_000, morale: 85 },
      [defenderId]: { ...battle.units[defenderId], position: { q: 3, r: 3 }, troops: 5_000, morale: 85 },
    },
  };
  const envelopment = analyzeEnvelopment(mockBattle, { q: 3, r: 3 }, battle.attackerFactionId);
  assert.equal(envelopment.kind, "none");
  assert.equal(envelopment.directions, 1);
});

test("assessMarchBattlefield flags mountain chokepoints, finds flatter bypasses, and informs court preview", () => {
  const base = createInitialState(guandu.scenario, "fac_ma");
  const withBypass = {
    ...base,
    cities: {
      ...base.cities,
      city_shangyong: { ...base.cities.city_shangyong, factionId: "fac_ma", troops: 10_000 },
    },
  };
  const assessment = assessMarchBattlefield(withBypass, "city_changan", "city_hanzhong", true);
  assert.equal(assessment.kind, "mountain");
  assert.equal(assessment.isChokepoint, true);
  assert.ok(assessment.defenseFactor > 1);
  assert.equal(assessment.alternateRoutes.length, 1);
  assert.equal(assessment.alternateRoutes[0].sourceCityId, "city_shangyong");
  assert.equal(assessment.alternateRoutes[0].kind, "plain");

  const legacyAssessment = assessMarchBattlefield(withBypass, "city_changan", "city_hanzhong", false);
  assert.equal(legacyAssessment.isChokepoint, false);
  assert.equal(legacyAssessment.defenseFactor, 1);

  const commander = Object.values(withBypass.generals).find((g) => g.cityId === "city_changan" && g.factionId === "fac_ma");
  const order = { type: "march", sourceCityId: "city_changan", targetCityId: "city_hanzhong", generalId: commander.id, troops: 8_000 };
  const withRules = estimateMarchStrength(withBypass, order, true);
  const withoutRules = estimateMarchStrength(withBypass, order, false);
  assert.ok(withRules !== null && withoutRules !== null);
  assert.ok(withRules.defense > withoutRules.defense);

  const preview = describeAdvisorDecision(withBypass, order, { battlefieldRules: true });
  assert.match(preview.reason, /관문·협곡/);
  assert.match(preview.risk, /우회로: 상용\(평야\)/);
});

test("mountain pass holds balanced assaults, yields to overwhelming force, and replays identically in browser and MCP", async () => {
  const runMountainBattle = (attackerTroops) => {
    const base = createInitialState(guandu.scenario, "fac_cao");
    const [pair] = Object.entries(base.campaignRules.tactics.roadKinds).find(([, kind]) => kind === "mountain");
    const [fromId, toId] = pair.split(":");
    const state0 = {
      ...base,
      cities: {
        ...base.cities,
        [fromId]: { ...base.cities[fromId], factionId: "fac_cao", troops: attackerTroops + 2_000, morale: 85, training: 80, defense: 50, actionUsed: false },
        [toId]: { ...base.cities[toId], factionId: "fac_yuan", troops: 10_000, morale: 85, training: 80, defense: 50 },
      },
      factions: {
        ...base.factions,
        fac_cao: { ...base.factions.fac_cao, gold: 50_000, food: 50_000 },
        fac_yuan: { ...base.factions.fac_yuan, gold: 50_000, food: 50_000 },
      },
      generals: Object.fromEntries(Object.entries(base.generals).map(([id, general]) => {
        if (general.cityId === fromId) return [id, { ...general, factionId: "fac_cao", status: "active" }];
        if (general.cityId === toId) return [id, { ...general, factionId: "fac_yuan", status: "active" }];
        return [id, general];
      })),
    };
    const commander = Object.values(state0.generals).find((g) => g.cityId === fromId);
    let state = state0;
    let rng = createRng(101);
    const marched = stepGame(state, { type: "march", sourceCityId: fromId, targetCityId: toId, generalId: commander.id, troops: attackerTroops }, rng);
    assert.equal(marched.ok, true);
    state = { ...marched.nextState, battle: { ...marched.nextState.battle, formation: { ...marched.nextState.battle.formation, control: "automatic" } } };
    rng = marched.nextRng;
    let gateOccupiedByDefender = false;
    let resolved = null;
    while (state.battle !== null) {
      if (Object.values(state.battle.units).some((u) => u.factionId === state.battle.defenderFactionId && u.position.q === 3 && u.position.r === 3 && u.troops > 0)) {
        gateOccupiedByDefender = true;
      }
      const cmd = nextRequestedAutoBattleCommand(state);
      assert.ok(cmd);
      const next = stepGame(state, cmd, rng);
      assert.equal(next.ok, true);
      state = next.nextState;
      rng = next.nextRng;
      const done = next.events.find((e) => e.type === "battleResolved");
      if (done !== undefined) resolved = done;
    }
    return { resolved, gateOccupiedByDefender };
  };

  const balanced = runMountainBattle(10_000);
  assert.equal(balanced.gateOccupiedByDefender, true);
  assert.equal(balanced.resolved.winnerFactionId, "fac_yuan");

  const overwhelming = runMountainBattle(24_000);
  assert.equal(overwhelming.gateOccupiedByDefender, true);
  assert.equal(overwhelming.resolved.winnerFactionId, "fac_cao");

  // Browser and MCP produce identical battlefieldRulesVersion=1 replays.
  const manager = new GameSessionManager(await loadScenarioCatalog());
  const created = manager.createSession(guandu.scenario.id, 809, "fac_ma");
  assert.equal(created.ok, true);
  const browser = await createBrowserSession(guandu.scenario, guandu.source, 809, "fac_ma");
  assert.equal(browser.replay.battlefieldRulesVersion, 1);
  const commander = Object.values(browser.state.generals).find((g) => g.cityId === "city_changan" && g.factionId === "fac_ma");
  const march = { type: "march", sourceCityId: "city_changan", targetCityId: "city_hanzhong", generalId: commander.id, troops: 8_000 };
  const webOpened = applyBrowserCommand(browser, march);
  const mcpOpened = manager.applyCommand(created.value.sessionId, march);
  assert.equal(webOpened.ok, true);
  assert.equal(mcpOpened.ok, true);
  assert.deepEqual(webOpened.session.state, mcpOpened.value.state);
  const audited = manager.auditReplay(JSON.stringify(compactReplay(webOpened.session.replay)));
  assert.equal(audited.ok, true);
  assert.equal(audited.value.matches, true);
});

test("legacy v1.34.0 replays without battlefieldRulesVersion restore with battlefields-v1 geometry", async () => {
  const legacyRule = guandu.previousRules.at(-1);
  assert.ok(legacyRule);
  assert.equal(legacyRule.scenario.campaignRules.battlefieldArchetypes, undefined);
  const legacySession = await createBrowserSession(legacyRule.scenario, legacyRule.source, 809, "fac_ma");
  const legacyReplay = { ...legacySession.replay };
  delete legacyReplay.battlefieldRulesVersion;
  assert.equal(replayStepOptions(legacyReplay).battlefieldRules, false);

  const restored = await restoreBrowserSession(legacyRule.scenario, legacyRule.source, compactReplay(legacyReplay));
  assert.ok(restored);
  assert.equal(restored.state.campaignRules.battlefieldArchetypes, undefined);
  const manager = new GameSessionManager(await loadScenarioCatalog());
  const audited = manager.auditReplay(JSON.stringify(compactReplay(legacyReplay)));
  assert.equal(audited.ok, true);
  assert.equal(audited.value.matches, true);
});
