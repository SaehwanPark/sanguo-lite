import assert from "node:assert/strict";
import test from "node:test";
import { readCampaignCatalog } from "../../../dist/packages/data/src/catalog-node.js";
import { loadScenarioCatalog, GameSessionManager } from "../../../dist/packages/mcp/src/session-manager.js";
import { applyBrowserCommand, createBrowserSession } from "../../../dist/packages/web/src/session.js";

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
  for (const command of [{ type: "developCity", cityId: "city_xuchang" }, { type: "endTurn" }]) {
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

test("realm factions can take two fronts in a month and complete a replayable elimination", async () => {
  const base = (await readCampaignCatalog()).get("scen_guandu_realm_200").scenario;
  const line = ["city_xuchang", "city_ye", "city_chenliu", "city_nanpi", "city_luoyang", "city_pingyuan"];
  const factions = base.factions.filter((faction) => ["fac_cao", "fac_yuan"].includes(faction.id));
  const scenario = {
    ...base, factions, events: [],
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
  const before = browser.state;
  const moved = applyBrowserCommand(browser, {
    type: "moveGeneral", sourceCityId: "city_xuchang", targetCityId: "city_guandu", generalId: "gen_guojia",
  });
  assert.equal(moved.ok, true, moved.error);
  browser = moved.session;
  assert.equal(browser.state.generals.gen_guojia.cityId, "city_guandu");
  assert.equal(browser.state.cities.city_xuchang.actedThisTurn, true);
  assert.equal(browser.state.cities.city_guandu.actedThisTurn, false);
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
  assert.deepEqual(success.session.state.factions.fac_cao.delegatedCityIds, ["city_guandu", "city_xuchang"]);
});
