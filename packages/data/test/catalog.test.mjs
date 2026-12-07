import assert from "node:assert/strict";
import test from "node:test";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { gunzipSync } from "node:zlib";
import { readCampaignCatalog } from "../../../dist/packages/data/src/catalog-node.js";
import { loadCampaignCatalog } from "../../../dist/packages/data/src/catalog.js";
import { loadScenarioCatalog, GameSessionManager } from "../../../dist/packages/mcp/src/session-manager.js";
import { assessStrategyPolicies, strategySearchDepth } from "../../../dist/packages/core/src/strategy.js";
import { listLegalCommands, planStrategyPolicy, previewGeneralRecruitment, stepGame, strategyAdvisor } from "../../../dist/packages/core/src/game.js";
import { nextInt } from "../../../dist/packages/core/src/rng.js";
import { applyBrowserCommand, createBrowserSession, restoreBrowserSession } from "../../../dist/packages/web/src/session.js";

test("the world map has 40 distinct playable positions and the same rules in the browser and MCP", async () => {
  const catalog = await readCampaignCatalog();
  const { scenario, source, map, roads, briefings } = catalog.get("scen_guandu_realm_200");
  assert.equal(map.cities.length, 40);
  assert.equal(scenario.cities.length, 40);
  assert.equal(briefings.length, 5);
  assert.ok(roads.some(({ terrain }) => terrain === "crossing"));
  assert.ok(roads.some(({ terrain }) => terrain === "mountain"));
  const manager = new GameSessionManager(await loadScenarioCatalog());
  const mcp = manager.createSession(scenario.id, 809, "fac_cao");
  let browser = await createBrowserSession(scenario, source, 809, "fac_cao");
  assert.equal(mcp.ok, true);
  assert.equal(mcp.value.scenarioDigest, browser.replay.scenarioDigest);
  assert.deepEqual(mcp.value.state, browser.state);
  for (const command of [{ type: "setCityDelegation", cityId: "city_xuchang", policy: null }, { type: "developCity", cityId: "city_xuchang" }, { type: "endTurn" }]) {
    const local = applyBrowserCommand(browser, command);
    const tool = manager.applyCommand(mcp.value.sessionId, command);
    assert.equal(local.ok, true, local.error);
    assert.equal(tool.ok, true, tool.error);
    browser = local.session;
    assert.deepEqual(browser.state, tool.value.state);
  }
  const exported = manager.exportReplay(mcp.value.sessionId).value;
  assert.deepEqual(browser.replay, exported.replay);
  assert.equal(manager.auditReplay(exported.json).value.matches, true);
});

test("new realm economy sessions record the rules version in browser and MCP replays", async () => {
  const { scenario, source } = (await readCampaignCatalog()).get("scen_guandu_realm_200");
  const browser = await createBrowserSession(scenario, source, 1_380, "fac_cao");
  assert.equal(browser.state.realmEconomyRulesVersion, 4);
  assert.equal(browser.replay.realmEconomyRulesVersion, 4);
  assert.deepEqual((await restoreBrowserSession(scenario, source, browser.replay)).state, browser.state);

  const versionTwoBrowser = await createBrowserSession(scenario, source, 1_380, "fac_cao",
    undefined, undefined, undefined, true, 2);
  assert.equal(versionTwoBrowser.state.realmEconomyRulesVersion, 2);
  assert.equal(versionTwoBrowser.replay.realmEconomyRulesVersion, 2);
  assert.deepEqual((await restoreBrowserSession(scenario, source, versionTwoBrowser.replay)).state, versionTwoBrowser.state);

  const versionOneBrowser = await createBrowserSession(scenario, source, 1_380, "fac_cao",
    undefined, undefined, undefined, true, 1);
  assert.equal(versionOneBrowser.replay.realmEconomyRulesVersion, 1);
  assert.deepEqual((await restoreBrowserSession(scenario, source, versionOneBrowser.replay)).state, versionOneBrowser.state);

  const manager = new GameSessionManager(await loadScenarioCatalog());
  const created = manager.createSession(scenario.id, 1_380, "fac_cao");
  assert.equal(created.ok, true);
  assert.equal(created.value.state.realmEconomyRulesVersion, 4);
  const exported = manager.exportReplay(created.value.sessionId, "compact");
  assert.equal(exported.ok, true);
  assert.equal(exported.value.replay.realmEconomyRulesVersion, 4);
  assert.equal(manager.auditReplay(exported.value.json).value.matches, true);
});

test("realm diplomacy preferences are scenario data and retain the exact pre-preference replay rules", async () => {
  const catalog = await readCampaignCatalog();
  const scenarioIds = ["scen_coalition_realm_190", "scen_guandu_realm_200", "scen_red_cliffs_realm_208"];
  for (const scenarioId of scenarioIds) {
    const asset = catalog.get(scenarioId);
    assert.ok(asset.scenario.factions.every(({ diplomaticPreferences }) =>
      diplomaticPreferences?.length >= 1 && diplomaticPreferences.length <= 2
      && new Set(diplomaticPreferences).size === diplomaticPreferences.length));
    const prior = asset.previousRules.find(({ scenario }) =>
      scenario.campaignRules.battlefieldArchetypes === "archetypes-v3"
      && scenario.factions.every(({ diplomaticPreferences }) => diplomaticPreferences === undefined));
    assert.ok(prior);
    assert.equal(prior.scenario.campaignRules.battlefieldArchetypes, "archetypes-v3");
    assert.ok(prior.scenario.factions.every(({ diplomaticPreferences }) => diplomaticPreferences === undefined));
  }

  const current = catalog.get("scen_guandu_realm_200");
  const prior = current.previousRules.find(({ scenario }) =>
    scenario.campaignRules.battlefieldArchetypes === "archetypes-v3"
    && scenario.factions.every(({ diplomaticPreferences }) => diplomaticPreferences === undefined));
  const browserReplay = await createBrowserSession(prior.scenario, prior.source, 4_201, "fac_cao");
  const manager = new GameSessionManager(await loadScenarioCatalog());
  const audit = manager.auditReplay(JSON.stringify(browserReplay.replay));
  assert.equal(audit.ok, true, audit.error);
  assert.equal(audit.value.matches, true, JSON.stringify(audit.value.mismatch));
});

test("a scheduled free general appears and a chosen envoy and terms replay identically in browser and MCP", async () => {
  const prior = (await readCampaignCatalog()).get("scen_guandu_realm_200").previousRules.find(({ scenario }) =>
    scenario.campaignRules.advisorStyles !== undefined && scenario.campaignRules.advisorCourt === undefined);
  const { scenario, source } = prior;
  const manager = new GameSessionManager(new Map([[scenario.id, { scenario, digest: createHash("sha256").update(source).digest("hex") }]]));
  const created = manager.createSession(scenario.id, 2400, "fac_cao");
  assert.equal(created.ok, true);
  let browser = await createBrowserSession(scenario, source, 2400, "fac_cao");
  const cityId = "city_chenliu";
  const generalId = "gen_han_hao";
  const envoyId = "gen_xiahouyuan";
  const command = { type: "recruitGeneral", cityId, generalId, offer: { envoyId, terms: "honors" } };
  assert.equal(browser.state.generals[generalId].isKnown, false);
  assert.equal(previewGeneralRecruitment(browser.state, command).error.code, "general-not-recruitable");
  assert.equal(stepGame(browser.state, { type: "searchGeneral", cityId }, browser.rng).error.code, "general-search-unavailable");

  const advance = (action) => {
    const local = applyBrowserCommand(browser, action);
    const mcp = manager.applyCommand(created.value.sessionId, action);
    assert.equal(local.ok, true, local.error);
    assert.equal(mcp.ok, true, mcp.error);
    browser = local.session;
    assert.deepEqual(browser.state, mcp.value.state);
    return local.events;
  };
  const monthEvents = advance({ type: "endTurn" });
  assert.deepEqual(monthEvents.find((event) => event.type === "generalAppeared" && event.generalId === generalId),
    { type: "generalAppeared", cityId, generalId });
  while (browser.state.phase === "event") advance(listLegalCommands(browser.state, "fac_cao").at(-1));
  assert.equal(browser.state.cities[cityId].delegationPolicy, "balanced");
  const preview = previewGeneralRecruitment(browser.state, command);
  const standard = previewGeneralRecruitment(browser.state, { ...command, offer: { envoyId, terms: "standard" } });
  assert.equal(preview.ok, true);
  assert.equal(preview.terms.gold, 600);
  assert.ok(preview.successChance > standard.successChance);
  const wrongEnvoy = { ...command, offer: { envoyId: "gen_caocao", terms: "honors" } };
  assert.deepEqual(stepGame(browser.state, wrongEnvoy, browser.rng), { ok: false, error: { code: "invalid-recruitment-offer", cityId } });

  const roll = nextInt(browser.rng, 1, 100);
  const gold = browser.state.factions.fac_cao.gold;
  const [result] = advance(command);
  const success = roll.value <= preview.successChance;
  assert.deepEqual(result, { type: success ? "generalRecruited" : "generalRecruitmentFailed",
    cityId, factionId: "fac_cao", generalId, roll: roll.value, successChance: preview.successChance, goldSpent: 600, envoyId });
  assert.deepEqual(browser.rng, roll.nextState);
  assert.equal(browser.state.factions.fac_cao.gold, gold - 600);
  assert.equal(browser.state.cities[cityId].actionPoints, 3);
  assert.deepEqual(browser.state.cities[cityId].actionHistoryThisTurn, ["recruitGeneral"]);
  assert.equal(browser.state.generals[envoyId].actedThisTurn, true);
  assert.equal(browser.state.generals[generalId].factionId, success ? "fac_cao" : null);
  const exported = manager.exportReplay(created.value.sessionId).value;
  assert.deepEqual(browser.replay, exported.replay);
  assert.equal(manager.auditReplay(exported.json).value.matches, true);
});

test("browser and MCP replay the same city event and restore the pending choice", async () => {
  const { scenario, source } = (await readCampaignCatalog()).get("scen_guandu_realm_200");
  const manager = new GameSessionManager(await loadScenarioCatalog());
  const created = manager.createSession(scenario.id, 2404, "fac_cao");
  assert.equal(created.ok, true);
  let browser = await createBrowserSession(scenario, source, 2404, "fac_cao");
  const apply = (command) => {
    const local = applyBrowserCommand(browser, command, { manualPlayerDefense: false });
    const remote = manager.applyCommand(created.value.sessionId, command, { manualPlayerDefense: false });
    assert.equal(local.ok, true, local.error);
    assert.equal(remote.ok, true, remote.error);
    assert.deepEqual(local.session.state, remote.value.state);
    browser = local.session;
  };
  for (let i = 0; i < 28 && !browser.state.pendingEventId?.startsWith("evt_city_"); i += 1) {
    if (browser.state.pendingDecision?.kind === "prisoners") apply({ type: "advisorDecision", choice: "release" });
    else if (browser.state.phase === "event") apply(listLegalCommands(browser.state, "fac_cao").at(-1));
    else if (browser.state.phase === "battle") apply({ type: "setBattleControl", control: "automatic" });
    else apply({ type: "endTurn" });
  }
  assert.ok(browser.state.pendingEventId?.startsWith("evt_city_"));
  const event = browser.state.events.find(({ id }) => id === browser.state.pendingEventId);
  assert.equal(browser.state.cities[event.randomCityId].factionId, "fac_cao");
  const pending = manager.exportReplay(created.value.sessionId, "compact").value;
  const loaded = await restoreBrowserSession(scenario, source, pending.replay);
  assert.deepEqual(loaded.state, browser.state);
  assert.deepEqual(loaded.rng, browser.rng);
  apply({ type: "chooseEvent", choiceId: event.choices.find((choice) => !choice.costsRequired).id });
  const exported = manager.exportReplay(created.value.sessionId).value;
  assert.deepEqual(browser.replay, exported.replay);
  assert.equal(manager.auditReplay(exported.json).value.matches, true);
});

test("realm factions can take two fronts in a month and complete a replayable elimination", async () => {
  const base = (await readCampaignCatalog()).get("scen_guandu_realm_200").scenario;
  const line = ["city_xuchang", "city_ye", "city_chenliu", "city_nanpi", "city_luoyang", "city_pingyuan"];
  const factions = base.factions.filter((faction) => ["fac_cao", "fac_yuan"].includes(faction.id));
  const scenario = {
    ...base, factions, events: [], cityEvents: undefined, campaignRules: { ...base.campaignRules, advisorStyles: undefined, advisorCourt: undefined },
    cities: line.map((id, index) => ({
      ...base.cities.find((city) => city.id === id),
      troops: index % 2 === 0 ? 0 : 16_000,
      adjacentCityIds: [line[index - 1], line[index + 1], index === 2 ? line[4] : index === 4 ? line[2] : null].filter(Boolean),
    })),
    generals: base.generals.filter((general) => line.includes(general.cityId)),
    diplomacy: [{ factionA: "fac_cao", factionB: "fac_yuan", status: "hostile", expiresAtMonth: null }],
  };
  const source = JSON.stringify(scenario);
  const browser = await createBrowserSession(scenario, source, 42, "fac_cao");
  const manager = new GameSessionManager(new Map([[scenario.id, { scenario, digest: browser.replay.scenarioDigest }]]));
  const created = manager.createSession(scenario.id, 42, "fac_cao");
  assert.equal(created.ok, true);
  const id = created.value.sessionId;
  const first = manager.advanceTurns(id, 1);
  assert.equal(first.ok, true, first.error);
  assert.equal(first.value.state.month, 2);
  assert.equal(first.value.replay.commands.filter(({ command }) =>
    command.type === "aiAction" && command.command.type === "march").length, 2);
  assert.equal(first.value.replay.domainEvents.filter(({ event }) => event.type === "capitalRelocated").length, 1);
  const second = manager.advanceTurns(id, 1);
  assert.equal(second.ok, true, second.error);
  const ended = second.value.state;
  assert.equal(ended.phase, "ended");
  assert.equal(ended.factions.fac_cao.capitalCityId, null);
  assert.equal(ended.factions.fac_yuan.capitalCityId, "city_ye");
  assert.deepEqual(ended.diplomacy, []);
  assert.ok(Object.values(ended.generals).every((general) => general.factionId !== "fac_cao" && !general.id.startsWith("garrison_")));
  assert.ok(second.value.replay.domainEvents.some(({ event }) => event.type === "factionEliminated" && event.factionId === "fac_cao"));
  assert.equal(second.value.replay.domainEvents.at(-1).event.type, "campaignEnded");
  assert.equal(manager.auditReplay(manager.exportReplay(id).value.json).value.matches, true);
});

test("general moves use the departure action and group delegation rejects atomically", async () => {
  const { scenario, source } = (await readCampaignCatalog()).get("scen_guandu_realm_200");
  let browser = await createBrowserSession(scenario, source, 71, "fac_cao");
  browser = applyBrowserCommand(browser, { type: "setCitiesDelegation", cityIds: ["city_guandu", "city_xuchang"], policy: null }).session;
  const before = browser.state;
  const moved = applyBrowserCommand(browser, {
    type: "moveGeneral", sourceCityId: "city_xuchang", targetCityId: "city_guandu", generalId: "gen_guojia",
  });
  assert.equal(moved.ok, true, moved.error);
  browser = moved.session;
  assert.equal(browser.state.generals.gen_guojia.cityId, "city_guandu");
  assert.equal(browser.state.cities.city_xuchang.actionPoints, 4);
  assert.equal(browser.state.cities.city_guandu.actionPoints, 5);
  assert.equal(browser.state.cities.city_xuchang.isSupplied, before.cities.city_xuchang.isSupplied);
  const rejected = applyBrowserCommand(browser, {
    type: "setCitiesDelegation", cityIds: ["city_guandu", "city_ye"], policy: "economy",
  });
  assert.equal(rejected.ok, false);
  assert.deepEqual(rejected.session.state, browser.state);
  const success = applyBrowserCommand(browser, {
    type: "setCitiesDelegation", cityIds: ["city_guandu", "city_xuchang"], policy: "balanced",
  });
  assert.equal(success.ok, true, success.error);
  assert.equal(success.events.length, 2);
  assert.deepEqual(success.session.state.factions.fac_cao.delegatedCityIds, Object.values(before.cities).filter((city) => city.factionId === "fac_cao").map(({ id }) => id).sort());
});

test("a 20-city campaign mixes direct orders and delegated settlement", async () => {
  const base = (await readCampaignCatalog()).get("scen_guandu_realm_200").scenario;
  const byId = new Map(base.cities.map((city) => [city.id, city]));
  const playerCities = new Set();
  const queue = ["city_xuchang"];
  while (playerCities.size < 20) {
    const id = queue.shift();
    if (playerCities.has(id)) continue;
    playerCities.add(id);
    queue.push(...byId.get(id).adjacentCityIds.filter((neighbor) => !playerCities.has(neighbor)));
  }
  const factionFor = (id) => playerCities.has(id) ? "fac_cao" : "fac_yuan";
  const enemyCapital = base.cities.find((city) => !playerCities.has(city.id)).id;
  const scenario = {
    ...base, diplomacy: [], events: [],
    cities: base.cities.map((city) => ({ ...city, factionId: factionFor(city.id) })),
    factions: base.factions.filter(({ id }) => id === "fac_cao" || id === "fac_yuan")
      .map((faction) => faction.id === "fac_cao" ? faction : { ...faction, capitalCityId: enemyCapital }),
    generals: base.generals.map((general) => {
      const cityId = general.id === "gen_yuanshao" ? enemyCapital : general.cityId;
      return { ...general, cityId, factionId: factionFor(cityId) };
    }),
  };
  const manager = new GameSessionManager(new Map([[scenario.id, { scenario, digest: createHash("sha256").update(JSON.stringify(scenario)).digest("hex") }]]));
  const { sessionId } = manager.createSession(scenario.id, 90, "fac_cao").value;
  const delegated = [...playerCities].slice(1, 9);
  const manual = [...playerCities].filter((cityId) => !delegated.includes(cityId));
  assert.equal(manager.applyCommand(sessionId, { type: "setCitiesDelegation", cityIds: manual, policy: null }).value.outcome.ok, true);
  const batch = manager.applyCommand(sessionId, { type: "setCitiesDelegation", cityIds: delegated, policy: "economy" });
  assert.equal(batch.value.events.length, 8);
  const direct = manager.applyCommand(sessionId, { type: "developCity", cityId: "city_xuchang" });
  assert.equal(direct.value.outcome.ok, true);
  const closed = manager.advanceTurns(sessionId, 1, "passive");
  const approval = closed.value.replay.domainEvents.find(({ event }) => event.type === "strategyPolicyApproved").event;
  assert.equal(approval.actionCount, 16);
  assert.equal(new Set(approval.orders.map(({ cityId }) => cityId)).size, 8);
  assert.equal(Object.values(closed.value.state.cities).filter((city) => city.factionId === "fac_cao").length, 20);
  assert.ok(manager.auditReplay(manager.exportReplay(sessionId).value.json).value.matches);
});

test("a non-player capture can remove an opponent while the player continues", async () => {
  const base = (await readCampaignCatalog()).get("scen_guandu_realm_200").scenario;
  const ids = ["city_xuchang", "city_ye", "city_moling"];
  const first = ids[0], second = ids[1];
  const scenario = {
    ...base, events: [],
    cities: ids.map((id) => ({
      ...base.cities.find((city) => city.id === id),
      ...(id === first ? { troops: 0, adjacentCityIds: [second] }
        : { adjacentCityIds: id === second ? [first, ids[2]] : [second] }),
    })),
    factions: base.factions.filter((faction) => ids.includes(faction.capitalCityId))
      .map((faction) => faction.id === "fac_cao" ? { ...faction, gold: 0 } : faction),
    generals: base.generals.filter((general) => ids.includes(general.cityId)),
    diplomacy: [{ factionA: "fac_cao", factionB: "fac_yuan", status: "hostile", expiresAtMonth: null }],
  };
  const digest = createHash("sha256").update(JSON.stringify(scenario)).digest("hex");
  const manager = new GameSessionManager(new Map([[scenario.id, { scenario, digest }]]));
  const { sessionId } = manager.createSession(scenario.id, 809, "fac_sun_ce").value;
  const advanced = manager.advanceTurns(sessionId, 1);
  assert.equal(advanced.value.state.phase, "strategy");
  assert.equal(advanced.value.state.factions.fac_cao.capitalCityId, null);
  assert.ok(advanced.value.replay.domainEvents.some(({ event }) => event.type === "factionEliminated" && event.factionId === "fac_cao"));
  assert.ok(manager.auditReplay(manager.exportReplay(sessionId).value.json).value.matches);
});

test("hard campaigns use shared AI assessments and restore the same browser and MCP replay", async () => {
  const { scenario, source } = (await readCampaignCatalog()).get("scen_guandu_realm_200");
  const manager = new GameSessionManager(await loadScenarioCatalog());
  const created = manager.createSession(scenario.id, 809, "fac_cao", "hard").value;
  const browser = await createBrowserSession(scenario, source, 809, "fac_cao", undefined, "hard");
  assert.deepEqual(browser.state, created.state);
  const result = applyBrowserCommand(browser, { type: "endTurn" }, { manualPlayerDefense: false });
  assert.equal(result.ok, true, result.error);
  const replay = result.session.replay;
  const index = replay.commands.findIndex(({ command }) => command.type === "aiAction" && command.command.type === "approveStrategyPolicy");
  assert.ok(index > 0);
  const { factionId, command } = replay.commands[index].command;
  const assessments = assessStrategyPolicies(replay.snapshots[index].state, factionId);
  const topScore = assessments[0].score;
  const chosen = assessments.find(({ policy }) => policy === command.policy);
  assert.ok(chosen !== undefined);
  const gapNormalized = ((topScore - chosen.score) / Math.max(1, Math.abs(topScore))) * 100;
  assert.ok(gapNormalized <= 12, `expected bounded-rational choice within decisive gap, got ${gapNormalized}`);
  assert.equal(manager.applyCommand(created.sessionId, { type: "endTurn" }).ok, true);
  const exported = manager.exportReplay(created.sessionId).value;
  assert.deepEqual(exported.replay, replay);
  assert.equal(manager.auditReplay(exported.json).value.matches, true);
  const restored = await restoreBrowserSession(scenario, source, replay);
  assert.equal(restored.state.difficulty, "hard");
  assert.deepEqual(restored.state, result.session.state);
});

test("training and recruitment spend all five AP once and replay through browser and MCP", async () => {
  const { scenario, source } = (await readCampaignCatalog()).get("scen_guandu_realm_200");
  const manager = new GameSessionManager(await loadScenarioCatalog());
  const created = manager.createSession(scenario.id, 1900, "fac_cao");
  let browser = await createBrowserSession(scenario, source, 1900, "fac_cao");
  const cityId = "city_xuchang";
  const train = { type: "trainTroops", cityId };
  const apply = (command) => {
    const local = applyBrowserCommand(browser, command, { aiPolicy: "passive" });
    const tool = manager.applyCommand(created.value.sessionId, command, { aiPolicy: "passive" });
    assert.equal(local.ok, true, local.error);
    assert.equal(tool.ok, true, tool.error);
    browser = local.session;
    assert.deepEqual(browser.state, tool.value.state);
  };
  apply({ type: "setCityDelegation", cityId, policy: null });
  const initial = browser.state.cities[cityId];
  assert.equal(initial.actionPoints, 5);
  const rng = browser.rng;
  apply(train);
  assert.deepEqual(browser.rng, rng);
  assert.equal(browser.state.cities[cityId].training, initial.training + 8);
  assert.equal(browser.state.cities[cityId].actionPoints, 3);
  assert.deepEqual(stepGame(browser.state, train, rng).error, { code: "city-action-repeated", cityId, action: "trainTroops" });
  assert.ok(!listLegalCommands(browser.state, "fac_cao").some((command) => command.type === "trainTroops" && command.cityId === cityId));
  const count = 2_000;
  apply({ type: "recruitTroops", cityId, count });
  assert.equal(browser.state.cities[cityId].training, Math.round((initial.troops * (initial.training + 8) + count * 25) / (initial.troops + count)));
  assert.equal(browser.state.cities[cityId].actionPoints, 0);
  assert.deepEqual(stepGame(browser.state, { type: "developCity", cityId }, rng).error,
    { code: "insufficient-action-points", cityId, required: 2, available: 0 });
  apply({ type: "endTurn" });
  assert.equal(browser.state.cities[cityId].actionPoints, 5);
  assert.deepEqual(browser.state.cities[cityId].actionHistoryThisTurn, []);
  const exported = manager.exportReplay(created.value.sessionId, "compact").value;
  assert.equal(manager.auditReplay(exported.json).value.matches, true);
  assert.deepEqual((await restoreBrowserSession(scenario, source, exported.replay)).state, browser.state);
});

test("pre-AP campaign replays keep their original action and battle rules", async () => {
  const fixture = new URL("../../../artifacts/simulation-audit/city-events/guandu-2404.json.gz", import.meta.url);
  const json = gunzipSync(await readFile(fixture)).toString();
  const replay = JSON.parse(json);
  const { scenario, source } = (await readCampaignCatalog()).get(replay.scenarioId);
  const manager = new GameSessionManager(await loadScenarioCatalog());
  assert.equal(manager.auditReplay(json).value.matches, true);
  const browser = await restoreBrowserSession(scenario, source, replay);
  assert.equal(browser.restoreMode, "checkpoint");
  assert.deepEqual(browser.state, replay.snapshots.at(-1).state);
  assert.deepEqual(browser.rng, replay.snapshots.at(-1).rng);
});

test("advisor styles bias a shared policy without changing search depth or duplicating orders", async () => {
  const { scenario, source } = (await readCampaignCatalog()).get("scen_guandu_realm_200");
  const browser = await createBrowserSession(scenario, source, 809, "fac_cao");
  const { state } = browser;
  assert.equal(state.generals.gen_guojia.advisorStyle, "offensive");
  assert.equal(state.generals.gen_xunyu.advisorStyle, "domestic");
  assert.equal(scenario.generals.find(({ name }) => name === "전풍").advisorStyle, "defensive");
  assert.equal(state.generals.gen_lusu.advisorStyle, "diplomatic");
  assert.ok(Object.values(state.generals).every(({ advisorStyle }) => advisorStyle !== undefined));
  const advisor = strategyAdvisor(state, "fac_cao");
  const setStyle = (advisorStyle) => ({ ...state, generals: { ...state.generals, [advisor.id]: { ...advisor, advisorStyle } } });
  const domestic = planStrategyPolicy(setStyle("domestic"), "fac_cao", "arm");
  const defensive = planStrategyPolicy(setStyle("defensive"), "fac_cao", "arm");
  const trainingCount = (plan) => plan.commands.filter(({ type }) => type === "trainTroops").length;
  assert.ok(trainingCount(defensive) > trainingCount(domestic));
  assert.equal(strategySearchDepth(setStyle("defensive"), "fac_cao"), strategySearchDepth(setStyle("domestic"), "fac_cao"));
  for (const city of Object.values(defensive.nextState.cities)) {
    assert.ok(city.actionPoints >= 0 && city.actionPoints <= 5);
    assert.equal(city.actionHistoryThisTurn.length, new Set(city.actionHistoryThisTurn).size);
  }
});

test("court interruptions preserve their pending order and resume deterministically", async () => {
  const { scenario: base } = (await readCampaignCatalog()).get("scen_guandu_realm_200");
  const scenario = { ...base, cities: base.cities.map((city) => city.id === "city_ye"
    ? { ...city, troops: 1_000 } : city) };
  const source = JSON.stringify(scenario);
  let browser = await createBrowserSession(scenario, source, 809, "fac_cao");
  const manager = new GameSessionManager(new Map([[scenario.id, { scenario, digest: browser.replay.scenarioDigest }]]));
  const { sessionId } = manager.createSession(scenario.id, 809, "fac_cao").value;
  const apply = (command) => {
    const options = { manualPlayerDefense: true };
    const local = applyBrowserCommand(browser, command, options);
    const tool = manager.applyCommand(sessionId, command, options);
    assert.equal(local.ok, true, local.error);
    assert.equal(tool.ok, true, tool.error);
    browser = local.session;
    assert.deepEqual(browser.state, tool.value.state);
  };
  apply({ type: "endTurn" });
  assert.equal(browser.state.pendingDecision.kind, "strategy");
  assert.ok(browser.monthProgress);
  assert.equal(stepGame(browser.state, { type: "endTurn" }, browser.rng).error.code, "decision-pending");
  const saved = manager.exportReplay(sessionId, "compact").value;
  assert.equal(manager.auditReplay(saved.json).value.matches, true);
  const restored = await restoreBrowserSession(scenario, source, saved.replay, {
    sessionId: "court-test", revision: 1, allowReplacement: false, formatVersion: 2, monthProgress: browser.monthProgress,
  });
  assert.deepEqual(restored.state.pendingDecision, browser.state.pendingDecision);
  assert.deepEqual(restored.monthProgress, browser.monthProgress);
  browser = restored;
  apply({ type: "advisorDecision", choice: "decline" });
  assert.equal(browser.state.pendingDecision?.kind, "strategy");
  assert.equal(browser.state.pendingDecision?.order?.type, "march");
  assert.equal(manager.auditReplay(manager.exportReplay(sessionId, "compact").value.json).value.matches, true);
});

test("a ruler can dismiss an advisor, fill leftover AP, and reappoint after three monthly settlements", async () => {
  const catalog = await loadScenarioCatalog();
  const manager = new GameSessionManager(catalog);
  const { sessionId } = manager.createSession("scen_guandu_realm_200", 809, "fac_cao").value;
  const ok = (command) => {
    const result = manager.applyCommand(sessionId, command);
    assert.ok(result.ok && result.value.outcome.ok, JSON.stringify(result.ok ? result.value.outcome : result.error));
    return result.value.state;
  };
  let state = ok({ type: "assignAdvisor", generalId: "gen_guojia" });
  assert.equal(state.factions.fac_cao.advisorCooldownTurns, 3);
  state = ok({ type: "dismissAdvisor" });
  assert.equal(state.factions.fac_cao.activeAdvisorId, null);
  assert.equal(state.cities.city_xuchang.delegationPolicy, null);
  assert.equal(manager.applyCommand(sessionId, { type: "assignAdvisor", generalId: "gen_xunyu" }).value.outcome.error.code, "advisor-cooldown");
  state = ok({ type: "trainTroops", cityId: "city_xuchang" });
  assert.equal(state.cities.city_xuchang.actionPoints, 3);
  state = ok({ type: "endTurn", delegateRemaining: true });
  for (let month = 1; month < 3; month += 1) {
    while (state.phase === "event") state = ok(manager.listLegalCommands(sessionId, "fac_cao").value.at(-1));
    state = ok({ type: "endTurn" });
  }
  assert.equal(state.quarterlyBriefing.trained >= 1, true);
  assert.equal(state.factions.fac_cao.advisorCooldownTurns, 0);
  assert.ok(manager.exportReplay(sessionId).value.replay.commands.some(({ command }) => command.type === "delegateRemaining"));
  assert.equal(manager.auditReplay(manager.exportReplay(sessionId, "compact").value.json).value.matches, true);
});

test("battlefields validation requires exactly one castle victory objective per layout", async () => {
  const campaignsDir = new URL("../campaigns/", import.meta.url);
  const legacySource = await readFile(new URL("../scenarios/guandu-200.json", import.meta.url), "utf8");
  const index = JSON.parse(await readFile(new URL("index.json", campaignsDir), "utf8"));
  const fileNames = new Set(["guandu-local-map.json"]);
  for (const world of index.worlds) {
    for (const key of ["placement", "map", "generals", "legacyGenerals", "battlefields", "cityEvents", "diplomaticPreferences"]) {
      if (world[key]) fileNames.add(world[key]);
    }
  }
  const sources = { "index.json": JSON.stringify(index) };
  for (const file of fileNames) {
    sources[file] = await readFile(new URL(file, campaignsDir), "utf8");
  }
  const validBattlefields = JSON.parse(sources["battlefields-v1.json"]);
  const noVictory = structuredClone(validBattlefields);
  noVictory.layouts[0].objectives[0].isVictoryObjective = false;
  noVictory.layouts[0].objectives[0].kind = "outpost";
  assert.throws(() => loadCampaignCatalog(legacySource, { ...sources, "battlefields-v1.json": JSON.stringify(noVictory) }),
    /exactly one castle victory objective/);

  const twoVictories = structuredClone(validBattlefields);
  twoVictories.layouts[0].objectives[1].isVictoryObjective = true;
  twoVictories.layouts[0].objectives[1].kind = "castle";
  assert.throws(() => loadCampaignCatalog(legacySource, { ...sources, "battlefields-v1.json": JSON.stringify(twoVictories) }),
    /exactly one castle victory objective/);
});
