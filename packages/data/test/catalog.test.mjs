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
