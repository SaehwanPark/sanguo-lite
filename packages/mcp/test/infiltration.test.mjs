import assert from "node:assert/strict";
import test from "node:test";
import { readCampaignCatalog } from "../../../dist/packages/data/src/catalog-node.js";
import { createInitialState } from "../../../dist/packages/core/src/state.js";
import { eventsVisibleToPlayer, visibleStateForPlayer } from "../../../dist/packages/mcp/src/session-manager.js";

const scenario = (await readCampaignCatalog()).get("scen_red_cliffs_realm_208").scenario;

test("MCP public state and event views hide enemy operations except when exposed", () => {
  const base = createInitialState(scenario, "fac_cao");
  const state = {
    ...base,
    infiltrationOperations: [
      { operationId: "own", infiltratorFactionId: "fac_cao", targetCityId: "city_jiangxia",
        targetFactionId: "fac_liu_bei", vulnerableGeneralId: "gen_liubei", expiresAtMonth: 2_507,
        defenderMoralePenalty: 12 },
      { operationId: "hidden", infiltratorFactionId: "fac_sun_quan", targetCityId: "city_xuchang",
        targetFactionId: "fac_cao", vulnerableGeneralId: "gen_caocao", expiresAtMonth: 2_507,
        defenderMoralePenalty: 12 },
    ],
    infiltrationCooldowns: [
      { infiltratorFactionId: "fac_cao", targetCityId: "city_jiangxia", retryAfterMonth: 2_510 },
      { infiltratorFactionId: "fac_sun_quan", targetCityId: "city_xuchang", retryAfterMonth: 2_510 },
    ],
  };
  const visible = visibleStateForPlayer(state);
  assert.deepEqual(visible.infiltrationOperations.map((operation) => operation.operationId), ["own"]);
  assert.deepEqual(visible.infiltrationCooldowns.map((cooldown) => cooldown.infiltratorFactionId), ["fac_cao"]);
  assert.equal(state.infiltrationOperations.length, 2, "redaction must not mutate the deterministic game state");

  const events = [
    { type: "infiltrationResolved", targetCityId: "city_jiangxia", initiatorFactionId: "fac_cao",
      outcome: "planted", roll: 1, successChance: 60, exposureChance: 20, goldSpent: 200, reputationCost: 0 },
    { type: "infiltrationResolved", targetCityId: "city_xuchang", initiatorFactionId: "fac_sun_quan",
      outcome: "exposed", roll: 70, successChance: 60, exposureChance: 20, goldSpent: 200, reputationCost: 8 },
    { type: "infiltrationResolved", targetCityId: "city_xuchang", initiatorFactionId: "fac_sun_quan",
      outcome: "failed", roll: 95, successChance: 60, exposureChance: 20, goldSpent: 200, reputationCost: 0 },
    { type: "infiltrationResolved", targetCityId: "city_moling", initiatorFactionId: "fac_liu_bei",
      outcome: "exposed", roll: 70, successChance: 60, exposureChance: 20, goldSpent: 200, reputationCost: 8 },
  ];
  assert.deepEqual(eventsVisibleToPlayer(events, visible).map((event) => event.outcome), ["planted", "exposed"]);
});
