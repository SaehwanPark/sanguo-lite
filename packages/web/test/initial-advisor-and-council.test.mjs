import assert from "node:assert/strict";
import test from "node:test";
import { createInitialState } from "../../../dist/packages/core/src/state.js";
import { readCampaignCatalog } from "../../../dist/packages/data/src/catalog-node.js";
import { GameSessionManager, loadScenarioCatalog } from "../../../dist/packages/mcp/src/session-manager.js";
import { createBrowserSession, restoreBrowserSession } from "../../../dist/packages/web/src/session.js";

const redCliffs = (await readCampaignCatalog()).get("scen_red_cliffs_realm_208");

test("createInitialState supports explicit initial advisor, direct rule (null), and rejects ineligible choices", () => {
  const defaultState = createInitialState(redCliffs.scenario, "fac_liu_bei");
  assert.equal(defaultState.factions.fac_liu_bei.activeAdvisorId, "gen_zhuge_liang");
  assert.ok(defaultState.factions.fac_liu_bei.delegatedCityIds.length > 0);

  const chosenState = createInitialState(
    redCliffs.scenario, "fac_liu_bei", "normal", undefined, true, 4, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, "gen_jian_yong",
  );
  assert.equal(chosenState.factions.fac_liu_bei.activeAdvisorId, "gen_jian_yong");
  assert.equal(chosenState.factions.fac_liu_bei.advisorCooldownTurns, 0);
  assert.equal(chosenState.factions.fac_liu_bei.gold, defaultState.factions.fac_liu_bei.gold);

  const directState = createInitialState(
    redCliffs.scenario, "fac_liu_bei", "normal", undefined, true, 4, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, null,
  );
  assert.equal(directState.factions.fac_liu_bei.activeAdvisorId, null);
  assert.deepEqual(directState.factions.fac_liu_bei.delegatedCityIds, []);

  assert.throws(
    () => createInitialState(redCliffs.scenario, "fac_liu_bei", "normal", undefined, true, 4, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, "gen_liubei"),
    RangeError,
  );
  assert.throws(
    () => createInitialState(redCliffs.scenario, "fac_liu_bei", "normal", undefined, true, 4, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, "gen_caocao"),
    RangeError,
  );
});

test("initialAdvisorId round-trips through browser save/restore and MCP replay audit", async () => {
  const manager = new GameSessionManager(await loadScenarioCatalog());
  for (const initialAdvisorId of [null, "gen_jian_yong"]) {
    const browser = await createBrowserSession(
      redCliffs.scenario,
      redCliffs.source,
      809,
      "fac_liu_bei",
      undefined,
      "normal",
      undefined,
      true,
      4,
      1, 1, 1, 1, 1, 1, 1, 1, 1, 1,
      initialAdvisorId,
    );
    assert.equal(browser.replay.initialAdvisorId, initialAdvisorId);
    assert.equal(browser.state.factions.fac_liu_bei.activeAdvisorId, initialAdvisorId);

    const restored = await restoreBrowserSession(redCliffs.scenario, redCliffs.source, browser.replay);
    assert.ok(restored);
    assert.equal(restored.state.factions.fac_liu_bei.activeAdvisorId, initialAdvisorId);

    const audit = manager.auditReplay(JSON.stringify(browser.replay));
    assert.equal(audit.ok, true, audit.error);
    assert.equal(audit.value.matches, true, JSON.stringify(audit.value.mismatch));
  }
});
