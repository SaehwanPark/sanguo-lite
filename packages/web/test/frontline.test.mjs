import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";
import { parseScenario } from "../../../dist/packages/core/src/scenario.js";
import { listLegalCommands } from "../../../dist/packages/core/src/game.js";
import { GameSessionManager } from "../../../dist/packages/mcp/src/session-manager.js";
import { applyBrowserCommand, createBrowserSession, restoreBrowserSession } from "../../../dist/packages/web/src/session.js";
import { findVulnerableFronts, hasPendingMonthCloseAfterDefense } from "../../../dist/packages/web/src/frontline.js";
import { latestMonthOutcome } from "../../../dist/packages/web/src/history.js";

const scenarioSource = readFileSync(new URL("../../data/scenarios/guandu-200.json", import.meta.url), "utf8");
const parsed = parseScenario(JSON.parse(scenarioSource));
assert.equal(parsed.ok, true);
const scenario = parsed.value;
const replayAuditor = new GameSessionManager(new Map([[scenario.id, {
  scenario,
  digest: createHash("sha256").update(scenarioSource).digest("hex"),
}]]));

function auditReplay(replay) {
  const audit = replayAuditor.auditReplay(JSON.stringify(replay));
  assert.equal(audit.ok, true, audit.error ?? "The replay should be accepted.");
  assert.equal(audit.value.matches, true, JSON.stringify(audit.value.mismatch));
}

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

  const closeResult = applyBrowserCommand(session, { type: "endTurn" });
  assert.equal(closeResult.ok, true, closeResult.error ?? "The default month close should finish.");
  const resolved = closeResult.session;
  const startedBattle = resolved.replay.domainEvents.find((entry) => entry.event.type === "battleStarted");
  const finishedBattle = resolved.replay.domainEvents.find((entry) => entry.event.type === "battleResolved");
  const monthOutcome = latestMonthOutcome(resolved.replay);
  assert.equal(startedBattle?.event.targetCityId, risks[0].cityId);
  assert.equal(finishedBattle?.event.targetCityId, risks[0].cityId);
  assert.ok(closeResult.events.some((event) => event.type === "turnAdvanced"), "The default one-click close should finish the month.");
  assert.match(monthOutcome?.outcome ?? "", /진류/, "The month result should name the city that was warned about.");
  auditReplay(resolved.replay);
});

test("an outgoing transfer without a legal adjacent attack does not warn", async () => {
  let session = await createBrowserSession(scenario, scenarioSource, 809, "fac_cao");
  session = apply(session, { type: "transportTroops", sourceCityId: "city_chenliu", targetCityId: "city_xuchang", count: 1_000 });

  assert.deepEqual(findVulnerableFronts(session.state, session.replay), []);
});

test("optional direct defense pauses on the player turn and leaves month close resumable", async () => {
  let session = await createBrowserSession(scenario, scenarioSource, 809, "fac_cao");
  session = apply(session, { type: "improveCityCommerce", cityId: "city_xuchang" });
  session = apply(session, { type: "transportTroops", sourceCityId: "city_chenliu", targetCityId: "city_xuchang", count: 3_000 });

  const paused = applyBrowserCommand(session, { type: "endTurn" }, { manualPlayerDefense: true });
  assert.equal(paused.ok, true, paused.error ?? "Direct defense should pause at the friendly battle turn.");
  session = paused.session;
  assert.equal(session.state.phase, "battle");
  assert.equal(session.state.battle?.defenderFactionId, "fac_cao");
  assert.equal(session.state.battle?.activeFactionId, "fac_cao");
  assert.ok(!session.replay.commands.some((entry) => entry.command.type === "endTurn"));
  const restored = await restoreBrowserSession(scenario, scenarioSource, session.replay);
  assert.ok(restored);
  assert.deepEqual(restored.state, session.state);
  auditReplay(session.replay);

  for (let turn = 0; session.state.phase === "battle" && turn < 40; turn += 1) {
    const action = listLegalCommands(session.state, session.state.playerFactionId).find((command) => command.type === "waitBattleUnit");
    assert.ok(action, "The player should have a legal defensive wait action.");
    const actionResult = applyBrowserCommand(session, action);
    assert.equal(actionResult.ok, true, actionResult.error ?? "The defensive action should be accepted.");
    session = actionResult.session;
  }

  assert.equal(session.state.phase, "strategy");
  assert.equal(hasPendingMonthCloseAfterDefense(session.replay, session.state.playerFactionId), true);
  auditReplay(session.replay);
  const resumed = applyBrowserCommand(session, { type: "endTurn" });
  assert.equal(resumed.ok, true, resumed.error ?? "The remaining month close should resume.");
  assert.ok(resumed.session.state.month === 2 || resumed.session.state.phase === "event");
  assert.equal(hasPendingMonthCloseAfterDefense(resumed.session.replay, resumed.session.state.playerFactionId), false);
  auditReplay(resumed.session.replay);
});
