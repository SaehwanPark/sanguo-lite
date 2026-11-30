import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { parseScenario } from "../../../dist/packages/core/src/scenario.js";
import { applyBrowserCommand, createBrowserSession } from "../../../dist/packages/web/src/session.js";
import { findVulnerableFronts } from "../../../dist/packages/web/src/frontline.js";

const scenarioSource = readFileSync(new URL("../../data/scenarios/guandu-200.json", import.meta.url), "utf8");
const parsed = parseScenario(JSON.parse(scenarioSource));
assert.equal(parsed.ok, true);
const scenario = parsed.value;

function apply(session, command) {
  const result = applyBrowserCommand(session, command);
  assert.equal(result.ok, true, result.error ?? "The browser command should be accepted.");
  return result.session;
}

test("month close flags a weakened front that an adjacent AI city can attack", async () => {
  let session = await createBrowserSession(scenario, scenarioSource, 809, "fac_cao");
  session = apply(session, { type: "improveCityCommerce", cityId: "city_xuchang" });
  session = apply(session, { type: "transportTroops", sourceCityId: "city_chenliu", targetCityId: "city_xuchang", count: 3_000 });

  const risks = findVulnerableFronts(session.state, session.replay);
  assert.equal(risks.length, 1);
  assert.equal(risks[0].cityId, "city_chenliu");
  assert.equal(risks[0].garrison, 17_000);
  assert.equal(risks[0].movedOut, 3_000);
  assert.deepEqual(risks[0].threats.map((threat) => [threat.cityId, threat.troops]), [["city_puyang", 17_000]]);

  const resolved = apply(session, { type: "endTurn" });
  const startedBattle = resolved.replay.domainEvents.find((entry) => entry.event.type === "battleStarted");
  const finishedBattle = resolved.replay.domainEvents.find((entry) => entry.event.type === "battleResolved");
  assert.equal(startedBattle?.event.targetCityId, risks[0].cityId);
  assert.equal(finishedBattle?.event.targetCityId, risks[0].cityId);
});

test("an outgoing transfer without a legal adjacent attack does not warn", async () => {
  let session = await createBrowserSession(scenario, scenarioSource, 809, "fac_cao");
  session = apply(session, { type: "transportTroops", sourceCityId: "city_chenliu", targetCityId: "city_xuchang", count: 1_000 });

  assert.deepEqual(findVulnerableFronts(session.state, session.replay), []);
});
