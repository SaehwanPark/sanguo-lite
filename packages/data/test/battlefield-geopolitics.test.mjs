import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import test from "node:test";
import { estimateMarchStrength, nextRequestedAutoBattleCommand } from "../../../dist/packages/core/src/automation.js";
import { analyzeEnvelopment, assessMarchBattlefield, battlefieldHasPassableRoute, lanchesterAlpha } from "../../../dist/packages/core/src/battle-map.js";
import { estimateBattleAttackCasualties, estimateBattleFireCasualties, listBattleTargets, stepGame } from "../../../dist/packages/core/src/game.js";
import { FORMATION_ROUND_LIMIT } from "../../../dist/packages/core/src/siege-concentration.js";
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
  assert.match(preview.risk, /우회로: 상용\(개활지\)/);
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

  // Browser and MCP produce identical battlefieldRulesVersion=3 replays.
  const manager = new GameSessionManager(await loadScenarioCatalog());
  const created = manager.createSession(guandu.scenario.id, 809, "fac_ma");
  assert.equal(created.ok, true);
  const browser = await createBrowserSession(guandu.scenario, guandu.source, 809, "fac_ma");
  assert.equal(browser.replay.battlefieldRulesVersion, 3);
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

test("legacy v1.34.0, v1.35.0, and v1.36.0 replays restore with their historical battlefield geometry and rules", async () => {
  const v134Rule = guandu.previousRules.find(({ scenario }) => scenario.campaignRules.battlefieldArchetypes === undefined);
  assert.ok(v134Rule);
  assert.equal(v134Rule.scenario.campaignRules.battlefieldArchetypes, undefined);
  const legacySession = await createBrowserSession(v134Rule.scenario, v134Rule.source, 809, "fac_ma");
  const legacyReplay = { ...legacySession.replay };
  delete legacyReplay.battlefieldRulesVersion;
  assert.equal(replayStepOptions(legacyReplay).battlefieldRules, false);

  const restoredV134 = await restoreBrowserSession(v134Rule.scenario, v134Rule.source, compactReplay(legacyReplay));
  assert.ok(restoredV134);
  assert.equal(restoredV134.state.campaignRules.battlefieldArchetypes, undefined);
  const manager = new GameSessionManager(await loadScenarioCatalog());
  const auditedV134 = manager.auditReplay(JSON.stringify(compactReplay(legacyReplay)));
  assert.equal(auditedV134.ok, true);
  assert.equal(auditedV134.value.matches, true);

  const v135Rule = guandu.previousRules.find(({ scenario }) => scenario.campaignRules.battlefieldArchetypes === "archetypes-v1");
  assert.ok(v135Rule);
  assert.equal(v135Rule.scenario.campaignRules.battlefieldArchetypes, "archetypes-v1");
  const v135Session = await createBrowserSession(v135Rule.scenario, v135Rule.source, 809, "fac_ma");
  const v135Replay = { ...v135Session.replay, battlefieldRulesVersion: 1 };
  assert.equal(replayStepOptions(v135Replay).battlefieldRules, true);
  assert.equal(replayStepOptions(v135Replay).battlefieldRulesVersion, 1);
  const restoredV135 = await restoreBrowserSession(v135Rule.scenario, v135Rule.source, compactReplay(v135Replay));
  assert.ok(restoredV135);
  assert.equal(restoredV135.state.campaignRules.battlefieldArchetypes, "archetypes-v1");
  assert.equal(assessMarchBattlefield(restoredV135.state, "city_guandu", "city_ye", true).defenseFactor, 1);
  const auditedV135 = manager.auditReplay(JSON.stringify(compactReplay(v135Replay)));
  assert.equal(auditedV135.ok, true);
  assert.equal(auditedV135.value.matches, true);

  const v136Rule = guandu.previousRules.find(({ scenario }) => scenario.campaignRules.battlefieldArchetypes === "archetypes-v2");
  assert.ok(v136Rule);
  assert.equal(v136Rule.scenario.campaignRules.battlefieldArchetypes, "archetypes-v2");
  const v136Session = await createBrowserSession(v136Rule.scenario, v136Rule.source, 809, "fac_ma");
  const v136Replay = { ...v136Session.replay, battlefieldRulesVersion: 2 };
  assert.equal(replayStepOptions(v136Replay).battlefieldRulesVersion, 2);
  const restoredV136 = await restoreBrowserSession(v136Rule.scenario, v136Rule.source, compactReplay(v136Replay));
  assert.ok(restoredV136);
  assert.equal(restoredV136.state.campaignRules.battlefieldArchetypes, "archetypes-v2");
  assert.equal(assessMarchBattlefield(restoredV136.state, "city_hefei", "city_moling", true).defenseFactor, 1.15);
  assert.equal(assessMarchBattlefield(restoredV136.state, "city_wan", "city_xiangyang", true).defenseFactor, 1);
  const auditedV136 = manager.auditReplay(JSON.stringify(compactReplay(v136Replay)));
  assert.equal(auditedV136.ok, true);
  assert.equal(auditedV136.value.matches, true);
});

test("battlefields-v3 crossing forms a continuous river channel with passable bank exits and east-bank bridgehead", () => {
  assert.equal(guandu.scenario.campaignRules.battlefieldArchetypes, "archetypes-v3");
  const crossing = guandu.scenario.campaignRules.tactics.layouts.find((layout) => layout.kind === "crossing");
  assert.ok(crossing);
  const byKey = new Map(crossing.terrain.map((tile) => [`${tile.q},${tile.r}`, tile.terrain]));
  const tiles = [];
  for (let r = 0; r < 7; r += 1) {
    for (let q = 0; q < 7; q += 1) {
      tiles.push({ position: { q, r }, terrain: byKey.get(`${q},${r}`) ?? "plain" });
    }
  }

  // Every row along q=3 is river, and every river tile connects to passable land on both banks.
  for (let r = 0; r < 7; r += 1) {
    assert.equal(byKey.get(`3,${r}`), "river");
    const westPassable = tiles.some((tile) => tile.position.q === 2 && Math.abs(tile.position.r - r) <= 1 && tile.terrain !== "hill");
    const eastPassable = tiles.some((tile) => tile.position.q === 4 && Math.abs(tile.position.r - r) <= 1 && tile.terrain !== "hill");
    assert.equal(westPassable, true, `river tile (3,${r}) must have a west bank land exit`);
    assert.equal(eastPassable, true, `river tile (3,${r}) must have an east bank land exit`);
  }
  assert.equal(byKey.get("4,3"), "fort");
  assert.equal(byKey.get("5,3"), "fort");
  assert.equal(crossing.stronghold.q, 5);
  assert.equal(crossing.stronghold.r, 3);
  assert.equal(crossing.objectives.some((entry) => !entry.isVictoryObjective && entry.q === 4 && entry.r === 3), true);
  assert.equal(battlefieldHasPassableRoute(tiles, crossing.attacker[0], crossing.stronghold, true), true);
});

test("crossing river exposure raises ranged and fire casualties identically in preview and execution", () => {
  const redCliffs = catalog.get("scen_red_cliffs_realm_208");
  const v135RedCliffs = redCliffs.previousRules.find(({ scenario }) => scenario.campaignRules.battlefieldArchetypes === "archetypes-v1");
  assert.ok(v135RedCliffs);

  function buildRiverTargetBattle(scenario) {
    const initial = createInitialState(scenario, "fac_cao");
    const cityMoling = initial.cities.city_moling;
    const cityHefei = initial.cities.city_hefei;
    const sunGenerals = Object.values(initial.generals).filter((g) => g.factionId === "fac_sun_quan").slice(0, 2);
    const caoGeneral = Object.values(initial.generals).find((g) => g.factionId === "fac_cao");
    const prepared = {
      ...initial,
      factions: {
        ...initial.factions,
        fac_cao: { ...initial.factions.fac_cao, food: 500_000 },
        fac_sun_quan: { ...initial.factions.fac_sun_quan, food: 500_000 },
      },
      cities: {
        ...initial.cities,
        city_hefei: { ...cityHefei, factionId: "fac_cao", troops: 12_000, morale: 85, training: 65, actedThisTurn: false },
        city_moling: { ...cityMoling, factionId: "fac_sun_quan", troops: 10_000, morale: 85, training: 65 },
      },
      generals: {
        ...initial.generals,
        [caoGeneral.id]: { ...caoGeneral, cityId: "city_hefei", factionId: "fac_cao", status: "active", actedThisTurn: false, stats: { might: 82, intellect: 80, politics: 70 } },
        [sunGenerals[0].id]: { ...sunGenerals[0], cityId: "city_moling", factionId: "fac_sun_quan", status: "active", actedThisTurn: false, stats: { might: 86, intellect: 92, politics: 75 } },
        [sunGenerals[1].id]: { ...sunGenerals[1], cityId: "city_moling", factionId: "fac_sun_quan", status: "active", actedThisTurn: false, stats: { might: 84, intellect: 88, politics: 75 } },
      },
    };
    const marchRes = stepGame(prepared, {
      type: "march", sourceCityId: "city_hefei", targetCityId: "city_moling", generalId: caoGeneral.id, troops: 10_000,
    }, createRng(701), { battlefieldRules: true });
    assert.equal(marchRes.ok, true);
    const battle = marchRes.nextState.battle;
    const defenderId = Object.values(battle.units).find((u) => u.factionId === "fac_sun_quan").generalId;
    const attackerId = caoGeneral.id;
    const placed = {
      ...marchRes.nextState,
      battle: {
        ...battle,
        activeFactionId: "fac_sun_quan",
        formation: { ...battle.formation, control: "manual" },
        units: {
          ...battle.units,
          [defenderId]: { ...battle.units[defenderId], position: { q: 4, r: 3 }, actedThisRound: false, morale: 85, troops: 5_000 },
          [attackerId]: { ...battle.units[attackerId], position: { q: 3, r: 3 }, actedThisRound: false, morale: 85, troops: 8_000 },
        },
      },
    };
    return { state: placed, defenderId, attackerId };
  }

  const current = buildRiverTargetBattle(redCliffs.scenario);
  const legacy = buildRiverTargetBattle(v135RedCliffs.scenario);

  const curRanged = estimateBattleAttackCasualties(current.state, current.defenderId, current.attackerId, true, true);
  const oldRanged = estimateBattleAttackCasualties(legacy.state, legacy.defenderId, legacy.attackerId, true, true);
  assert.ok(curRanged && oldRanged);
  assert.ok(curRanged.minimum > oldRanged.minimum && curRanged.maximum > oldRanged.maximum);

  const curFire = estimateBattleFireCasualties(current.state, current.defenderId, current.attackerId, true);
  const oldFire = estimateBattleFireCasualties(legacy.state, legacy.defenderId, legacy.attackerId, true);
  assert.ok(curFire && oldFire);
  assert.ok(curFire.minimum > oldFire.minimum && curFire.maximum > oldFire.maximum);

  const shootTargets = listBattleTargets(current.state, current.defenderId, "shootBattleUnit");
  assert.ok(shootTargets.some((t) => t.generalId === current.attackerId && t.reasonTags.includes("도하 원거리 취약(+18%)")));
  const fireTargets = listBattleTargets(current.state, current.defenderId, "fire");
  assert.ok(fireTargets.some((t) => t.generalId === current.attackerId && t.reasonTags.includes("수상 화계(+20%)")));

  const legacyShootTargets = listBattleTargets(legacy.state, legacy.defenderId, "shootBattleUnit");
  assert.equal(legacyShootTargets.some((t) => t.reasonTags.includes("도하 원거리 취약(+18%)")), false);

  // Executed ranged attack casualties fall inside the quoted preview range.
  const shot = stepGame(current.state, {
    type: "shootBattleUnit", attackerGeneralId: current.defenderId, targetGeneralId: current.attackerId,
  }, createRng(701), { battlefieldRules: true });
  assert.equal(shot.ok, true);
  const attackEvent = shot.events.find((event) => event.type === "battleAttackResolved");
  assert.ok(attackEvent);
  assert.ok(attackEvent.casualties >= curRanged.minimum && attackEvent.casualties <= curRanged.maximum);
});

test("assessMarchBattlefield flags river crossing chokepoints, finds flatter bypasses, and informs court preview", () => {
  const redCliffs = catalog.get("scen_red_cliffs_realm_208");
  const state = createInitialState(redCliffs.scenario, "fac_cao");
  const yangtze = assessMarchBattlefield(state, "city_hefei", "city_moling", true);
  assert.equal(yangtze.kind, "crossing");
  assert.equal(yangtze.isChokepoint, true);
  assert.equal(yangtze.defenseFactor, 1.15);

  const legacyYangtze = assessMarchBattlefield(state, "city_hefei", "city_moling", false);
  assert.equal(legacyYangtze.isChokepoint, false);
  assert.equal(legacyYangtze.defenseFactor, 1);

  // If Cao Cao also holds Wu (plain route to Moling), assessMarchBattlefield surfaces it as a bypass.
  const withBypass = {
    ...state,
    cities: {
      ...state.cities,
      city_wu: { ...state.cities.city_wu, factionId: "fac_cao" },
    },
  };
  const bypass = assessMarchBattlefield(withBypass, "city_hefei", "city_moling", true);
  assert.equal(bypass.alternateRoutes.some((route) => route.sourceCityId === "city_wu" && route.kind === "plain"), true);

  const hefeiCommander = Object.values(withBypass.generals).find((g) => g.cityId === "city_hefei" && g.factionId === "fac_cao");
  const marchOrder = {
    type: "march", sourceCityId: "city_hefei", targetCityId: "city_moling", generalId: hefeiCommander.id, troops: 8_000,
  };
  const withRules = estimateMarchStrength(withBypass, marchOrder, true);
  const withoutRules = estimateMarchStrength(withBypass, marchOrder, false);
  assert.ok(withRules && withoutRules && withRules.defense > withoutRules.defense);

  const courtPreview = describeAdvisorDecision(withBypass, marchOrder, { battlefieldRules: true });
  assert.match(courtPreview.reason, /수전·도하/);
  assert.match(courtPreview.risk, /수전·도하 요충지/);
  assert.match(courtPreview.risk, /우회로/);
});

test("crossing bridgehead holds balanced assaults without wading into water and yields to overwhelming force", () => {
  const redCliffs = catalog.get("scen_red_cliffs_realm_208");

  function runCrossingBattle(attackerTroops) {
    const initial = createInitialState(redCliffs.scenario, "fac_cao");
    const caoGenerals = Object.values(initial.generals).filter((g) => g.factionId === "fac_cao").slice(0, 3);
    const sunGenerals = Object.values(initial.generals).filter((g) => g.factionId === "fac_sun_quan").slice(0, 3);
    const generals = { ...initial.generals };
    for (const general of caoGenerals) {
      generals[general.id] = { ...general, cityId: "city_hefei", status: "active", actedThisTurn: false, traitId: null, stats: { might: 80, intellect: 80, politics: 70 } };
    }
    for (const general of sunGenerals) {
      generals[general.id] = { ...general, cityId: "city_moling", status: "active", actedThisTurn: false, traitId: null, stats: { might: 80, intellect: 80, politics: 70 } };
    }
    let state = {
      ...initial,
      factions: {
        ...initial.factions,
        fac_cao: { ...initial.factions.fac_cao, food: 500_000 },
        fac_sun_quan: { ...initial.factions.fac_sun_quan, food: 500_000 },
      },
      cities: {
        ...initial.cities,
        city_hefei: { ...initial.cities.city_hefei, factionId: "fac_cao", troops: attackerTroops + 2_000, morale: 85, training: 65, actedThisTurn: false },
        city_moling: { ...initial.cities.city_moling, factionId: "fac_sun_quan", troops: 10_000, morale: 85, training: 65, actedThisTurn: false },
      },
      generals,
    };
    let rng = createRng(709);
    const wingShare = Math.floor(attackerTroops / 3_000) * 1_000;
    const opened = stepGame(state, {
      type: "march",
      sourceCityId: "city_hefei",
      targetCityId: "city_moling",
      generalId: caoGenerals[0].id,
      troops: attackerTroops,
      wings: [
        { generalId: caoGenerals[1].id, troops: wingShare },
        { generalId: caoGenerals[2].id, troops: wingShare },
      ],
    }, rng, { battlefieldRules: true });
    assert.equal(opened.ok, true);
    state = opened.nextState;
    rng = opened.nextRng;
    const autoStart = stepGame(state, { type: "setBattleControl", control: "automatic" }, rng, { battlefieldRules: true });
    assert.equal(autoStart.ok, true);
    state = autoStart.nextState;
    rng = autoStart.nextRng;

    let bridgeheadOccupied = false;
    let defenderWadedIntoRiver = false;
    let resolved = null;
    for (let guard = 0; guard < 240 && state.battle !== null; guard += 1) {
      const cmd = nextRequestedAutoBattleCommand(state, undefined, true);
      assert.ok(cmd);
      const next = stepGame(state, cmd, rng, { battlefieldRules: true });
      assert.equal(next.ok, true);
      state = next.nextState;
      rng = next.nextRng;
      if (state.battle !== null) {
        const defenders = Object.values(state.battle.units).filter((u) => u.factionId === "fac_sun_quan" && u.troops > 0 && u.morale > 0);
        if (defenders.some((u) => u.position.q === 4 && u.position.r === 3)) bridgeheadOccupied = true;
        if (defenders.some((u) => u.position.q === 3)) defenderWadedIntoRiver = true;
      }
      const endEvent = next.events.find((event) => event.type === "battleResolved");
      if (endEvent) resolved = endEvent;
    }
    assert.ok(resolved);
    return { resolved, bridgeheadOccupied, defenderWadedIntoRiver };
  }

  const balanced = runCrossingBattle(10_000);
  assert.equal(balanced.bridgeheadOccupied, true);
  assert.equal(balanced.defenderWadedIntoRiver, false);
  assert.equal(balanced.resolved.winnerFactionId, "fac_sun_quan");

  const overwhelming = runCrossingBattle(24_000);
  assert.equal(overwhelming.bridgeheadOccupied, true);
  assert.equal(overwhelming.resolved.winnerFactionId, "fac_cao");
});

function tilesFromLayout(layout) {
  const byKey = new Map(layout.terrain.map((tile) => [`${tile.q},${tile.r}`, tile.terrain]));
  const tiles = [];
  for (let r = 0; r < 7; r += 1) {
    for (let q = 0; q < 7; q += 1) {
      tiles.push({ position: { q, r }, terrain: byKey.get(`${q},${r}`) ?? "plain" });
    }
  }
  return tiles;
}

test("battlefields-v4 fortress keeps a single barbican between moat and walls, and the open plain stays clear", () => {
  assert.equal(guandu.scenario.campaignRules.battlefieldArchetypes, "archetypes-v3");
  assert.equal(FORMATION_ROUND_LIMIT, 12);
  const fortress = guandu.scenario.campaignRules.tactics.layouts.find((layout) => layout.kind === "fortress");
  const plain = guandu.scenario.campaignRules.tactics.layouts.find((layout) => layout.kind === "plain");
  assert.ok(fortress && plain);
  const fortByKey = new Map(fortress.terrain.map((tile) => [`${tile.q},${tile.r}`, tile.terrain]));
  assert.equal(fortByKey.get("4,3"), "fort");
  assert.equal(fortByKey.get("5,3"), "fort");
  assert.equal(fortByKey.get("4,2"), "river");
  assert.equal(fortByKey.get("4,4"), "river");
  for (const key of ["4,1", "5,1", "6,1", "4,5", "5,5", "6,5", "6,2", "6,3", "6,4"]) {
    assert.equal(fortByKey.get(key), "hill", `${key} must stay a fortress wall`);
  }
  assert.equal(fortress.objectives.some((entry) => entry.isVictoryObjective && entry.q === 5 && entry.r === 3), true);
  assert.equal(fortress.objectives.some((entry) => !entry.isVictoryObjective && entry.q === 4 && entry.r === 3), true);

  const fortTiles = tilesFromLayout(fortress);
  assert.equal(battlefieldHasPassableRoute(fortTiles, { q: 0, r: 3 }, { q: 5, r: 3 }, true), true);
  const sealedGate = fortTiles.map((tile) =>
    tile.position.q === 4 && tile.position.r === 3 ? { ...tile, terrain: "hill" } : tile);
  assert.equal(battlefieldHasPassableRoute(sealedGate, { q: 0, r: 3 }, { q: 5, r: 3 }, true), true);
  const sealedApproaches = fortTiles.map((tile) =>
    tile.position.q === 4 && tile.position.r >= 2 && tile.position.r <= 4 ? { ...tile, terrain: "hill" } : tile);
  assert.equal(battlefieldHasPassableRoute(sealedApproaches, { q: 0, r: 3 }, { q: 5, r: 3 }, true), false);

  const plainBlocked = new Set(plain.terrain
    .filter((tile) => tile.terrain === "hill" || tile.terrain === "river")
    .map((tile) => `${tile.q},${tile.r}`));
  for (let q = 1; q <= 4; q += 1) {
    for (let r = 2; r <= 4; r += 1) {
      assert.equal(plainBlocked.has(`${q},${r}`), false, `open center (${q},${r}) must stay clear`);
    }
  }
});

test("open plain wings envelop a defender while the fortress barbican stays a narrow front", () => {
  const base = createInitialState(guandu.scenario, "fac_cao");
  const commander = Object.values(base.generals).find((general) => general.factionId === "fac_cao");
  assert.ok(commander);
  const state = {
    ...base,
    cities: {
      ...base.cities,
      city_jiangling: { ...base.cities.city_jiangling, factionId: "fac_cao", troops: 12_000, morale: 85, training: 80, defense: 50, actionUsed: false },
      city_xiangyang: { ...base.cities.city_xiangyang, factionId: "fac_yuan", troops: 10_000, morale: 85, training: 80, defense: 50 },
    },
    factions: { ...base.factions, fac_cao: { ...base.factions.fac_cao, gold: 40_000, food: 40_000 } },
    generals: { ...base.generals, [commander.id]: { ...commander, cityId: "city_jiangling", actedThisTurn: false } },
  };
  const started = stepGame(state, {
    type: "march", sourceCityId: "city_jiangling", targetCityId: "city_xiangyang", generalId: commander.id, troops: 8_000,
  }, createRng(101));
  assert.equal(started.ok, true);
  const battle = started.nextState.battle;
  assert.equal(battle.formation.kind, "plain");
  const attackerId = Object.values(battle.units).find((unit) => unit.factionId === battle.attackerFactionId).generalId;
  const defenderId = Object.values(battle.units).find((unit) => unit.factionId === battle.defenderFactionId).generalId;
  const flanked = {
    ...battle,
    units: {
      [attackerId]: { ...battle.units[attackerId], position: { q: 4, r: 2 }, troops: 4_000, morale: 85 },
      mock_wing: { ...battle.units[attackerId], generalId: "mock_wing", position: { q: 4, r: 4 }, troops: 4_000, morale: 85 },
      [defenderId]: { ...battle.units[defenderId], position: { q: 4, r: 3 }, troops: 5_000, morale: 85 },
    },
  };
  const envelopment = analyzeEnvelopment(flanked, { q: 4, r: 3 }, battle.attackerFactionId);
  assert.equal(envelopment.kind, "flank");
  assert.equal(envelopment.directions, 2);

  const fortressBattle = { ...battle, formation: { ...battle.formation, kind: "fortress" } };
  const queued = {
    ...fortressBattle,
    units: {
      [attackerId]: { ...battle.units[attackerId], position: { q: 3, r: 3 }, troops: 4_000, morale: 85 },
      mock_wing: { ...battle.units[attackerId], generalId: "mock_wing", position: { q: 3, r: 4 }, troops: 4_000, morale: 85 },
      [defenderId]: { ...battle.units[defenderId], position: { q: 4, r: 3 }, troops: 5_000, morale: 85 },
    },
  };
  const narrow = analyzeEnvelopment(queued, { q: 4, r: 3 }, battle.attackerFactionId);
  assert.equal(narrow.kind, "none");
  assert.equal(narrow.directions, 1);
  assert.equal(lanchesterAlpha("fort", false), 0.55);
});

test("assessMarchBattlefield flags fortress chokepoints, finds open-plain bypasses, and informs court preview", () => {
  const base = createInitialState(guandu.scenario, "fac_cao");
  const commander = Object.values(base.generals).find((general) => general.factionId === "fac_cao");
  assert.ok(commander);
  const state = {
    ...base,
    cities: {
      ...base.cities,
      city_wan: { ...base.cities.city_wan, factionId: "fac_cao", troops: 14_000, morale: 85, training: 80, defense: 50, actionUsed: false },
      city_jiangling: { ...base.cities.city_jiangling, factionId: "fac_cao", troops: 8_000 },
      city_xiangyang: { ...base.cities.city_xiangyang, factionId: "fac_yuan", troops: 10_000, morale: 85, training: 80, defense: 50 },
    },
    factions: { ...base.factions, fac_cao: { ...base.factions.fac_cao, gold: 40_000, food: 40_000 } },
    generals: { ...base.generals, [commander.id]: { ...commander, cityId: "city_wan", actedThisTurn: false } },
  };
  const assessment = assessMarchBattlefield(state, "city_wan", "city_xiangyang", true);
  assert.equal(assessment.kind, "fortress");
  assert.equal(assessment.isChokepoint, true);
  assert.equal(assessment.defenseFactor, 1.03);
  assert.equal(assessment.alternateRoutes.some((route) => route.sourceCityId === "city_jiangling" && route.kind === "plain"), true);
  const legacy = assessMarchBattlefield(state, "city_wan", "city_xiangyang", false);
  assert.equal(legacy.isChokepoint, false);
  assert.equal(legacy.defenseFactor, 1);
  const order = { type: "march", sourceCityId: "city_wan", targetCityId: "city_xiangyang", generalId: commander.id, troops: 8_000 };
  const withRules = estimateMarchStrength(state, order, true);
  const withoutRules = estimateMarchStrength(state, order, false);
  assert.ok(withRules !== null && withoutRules !== null);
  assert.ok(withRules.defense > withoutRules.defense);
  const preview = describeAdvisorDecision(state, order, { battlefieldRules: true });
  assert.match(preview.reason, /성채/);
  assert.match(preview.risk, /성채 요충지/);
  assert.match(preview.risk, /우회로: 강릉\(개활지\)/);
});

test("fortress barbican holds a balanced assault without sallying and yields to overwhelming force", () => {
  function runFortressBattle(attackerTroops) {
    const initial = createInitialState(guandu.scenario, "fac_cao");
    const caoGenerals = Object.values(initial.generals).filter((general) => general.factionId === "fac_cao").slice(0, 3);
    const yuanGenerals = Object.values(initial.generals).filter((general) => general.factionId === "fac_yuan").slice(0, 3);
    assert.equal(caoGenerals.length, 3);
    assert.equal(yuanGenerals.length, 3);
    const generals = { ...initial.generals };
    for (const general of caoGenerals) {
      generals[general.id] = { ...general, cityId: "city_wan", status: "active", actedThisTurn: false, traitId: null, stats: { might: 80, intellect: 80, politics: 70 } };
    }
    for (const general of yuanGenerals) {
      generals[general.id] = { ...general, cityId: "city_xiangyang", status: "active", actedThisTurn: false, traitId: null, stats: { might: 80, intellect: 80, politics: 70 } };
    }
    let state = {
      ...initial,
      factions: {
        ...initial.factions,
        fac_cao: { ...initial.factions.fac_cao, food: 500_000, gold: 50_000 },
        fac_yuan: { ...initial.factions.fac_yuan, food: 500_000, gold: 50_000 },
      },
      cities: {
        ...initial.cities,
        city_wan: { ...initial.cities.city_wan, factionId: "fac_cao", troops: attackerTroops + 2_000, morale: 85, training: 65, actionUsed: false, actedThisTurn: false },
        city_xiangyang: { ...initial.cities.city_xiangyang, factionId: "fac_yuan", troops: 10_000, morale: 85, training: 65, actedThisTurn: false },
      },
      generals,
    };
    let rng = createRng(709);
    const wingShare = Math.floor(attackerTroops / 3_000) * 1_000;
    const opened = stepGame(state, {
      type: "march",
      sourceCityId: "city_wan",
      targetCityId: "city_xiangyang",
      generalId: caoGenerals[0].id,
      troops: attackerTroops,
      wings: [
        { generalId: caoGenerals[1].id, troops: wingShare },
        { generalId: caoGenerals[2].id, troops: wingShare },
      ],
    }, rng, { battlefieldRules: true });
    assert.equal(opened.ok, true);
    state = opened.nextState;
    rng = opened.nextRng;
    assert.equal(state.battle.formation.kind, "fortress");
    const autoStart = stepGame(state, { type: "setBattleControl", control: "automatic" }, rng, { battlefieldRules: true });
    assert.equal(autoStart.ok, true);
    state = autoStart.nextState;
    rng = autoStart.nextRng;

    let barbicanOccupied = false;
    let defenderSallied = false;
    let resolved = null;
    for (let guard = 0; guard < 240 && state.battle !== null; guard += 1) {
      const cmd = nextRequestedAutoBattleCommand(state, undefined, true);
      assert.ok(cmd);
      const next = stepGame(state, cmd, rng, { battlefieldRules: true });
      assert.equal(next.ok, true);
      state = next.nextState;
      rng = next.nextRng;
      if (state.battle !== null) {
        const defenders = Object.values(state.battle.units).filter((unit) => unit.factionId === "fac_yuan" && unit.troops > 0 && unit.morale > 0);
        if (defenders.some((unit) => unit.position.q === 4 && unit.position.r === 3)) barbicanOccupied = true;
        if (defenders.some((unit) => unit.position.q < 4)) defenderSallied = true;
      }
      const endEvent = next.events.find((event) => event.type === "battleResolved");
      if (endEvent) resolved = endEvent;
    }
    assert.ok(resolved);
    return { resolved, barbicanOccupied, defenderSallied };
  }

  const balanced = runFortressBattle(10_000);
  assert.equal(balanced.barbicanOccupied, true);
  assert.equal(balanced.defenderSallied, false);
  assert.equal(balanced.resolved.winnerFactionId, "fac_yuan");

  const overwhelming = runFortressBattle(24_000);
  assert.equal(overwhelming.barbicanOccupied, true);
  assert.equal(overwhelming.resolved.winnerFactionId, "fac_cao");
});
