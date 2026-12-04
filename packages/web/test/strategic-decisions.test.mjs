import assert from "node:assert/strict";
import test from "node:test";
import { stepGame } from "../../../dist/packages/core/src/game.js";
import { compactReplay, replayStepOptions } from "../../../dist/packages/core/src/replay.js";
import { readCampaignCatalog } from "../../../dist/packages/data/src/catalog-node.js";
import { GameSessionManager, loadScenarioCatalog } from "../../../dist/packages/mcp/src/session-manager.js";
import { applyBrowserCommand, createBrowserSession, restoreBrowserSession } from "../../../dist/packages/web/src/session.js";

const catalog = await readCampaignCatalog();
const manager = new GameSessionManager(await loadScenarioCatalog());
const redCliffs = catalog.get("scen_red_cliffs_realm_208");
const guandu = catalog.get("scen_guandu_realm_200");
const options = { manualPlayerDefense: true };

async function waitForDecision(campaign, faction) {
  const session = await createBrowserSession(campaign.scenario, campaign.source, 809, faction);
  const result = applyBrowserCommand(session, { type: "endTurn" }, options);
  assert.equal(result.ok, true, result.error);
  assert.equal(result.session.state.pendingDecision?.kind, "strategy");
  return result.session;
}

test("the same required offensive approval can start a battle or spend gold on a truce", async () => {
  const session = await waitForDecision(redCliffs, "fac_cao");
  const { order, alternative } = session.state.pendingDecision;
  assert.equal(order.type, "march");
  assert.equal(alternative.type, "negotiate");
  assert.equal(alternative.objective, "truce");

  const pending = compactReplay(session.replay);
  const restored = await restoreBrowserSession(redCliffs.scenario, redCliffs.source, pending, {
    ...session.persistence, monthProgress: session.monthProgress,
  });
  assert.deepEqual(restored?.state, session.state);
  assert.deepEqual(restored?.monthProgress, session.monthProgress);
  for (const [choice, eventType] of [["approve", "battleStarted"], ["alternative", "diplomacySucceeded"]]) {
    const branch = applyBrowserCommand(restored, { type: "advisorDecision", choice }, options);
    assert.equal(branch.ok, true, branch.error);
    const first = branch.session.replay.domainEvents.filter(({ commandIndex }) => commandIndex === session.replay.commands.length)
      .map(({ event }) => event);
    assert.equal(first[0].choice, choice);
    assert.equal(first[1].type, eventType);
    const audit = manager.auditReplay(JSON.stringify(compactReplay(branch.session.replay)));
    assert.ok(audit.ok && audit.value.matches);
    const afterChoice = branch.session.replay.snapshots[session.replay.commands.length + 1];
    const duplicate = stepGame(afterChoice.state, { type: "advisorDecision", choice }, afterChoice.rng, replayStepOptions(session.replay));
    assert.equal(duplicate.ok, false);
  }
});

test("a threatened small realm can reinforce or negotiate within the same decision", async () => {
  const session = await waitForDecision(guandu, "fac_liu_bei");
  const state = session.state;
  assert.equal(state.pendingDecision.order.type, "approveStrategyPolicy");
  assert.equal(state.pendingDecision.alternative.type, "negotiate");
  const rules = replayStepOptions(session.replay);
  const reinforce = stepGame(state, { type: "advisorDecision", choice: "approve" }, session.rng, rules);
  const negotiate = stepGame(state, { type: "advisorDecision", choice: "alternative" }, session.rng, rules);
  assert.ok(reinforce.ok && negotiate.ok);
  const front = "city_xiaopei";
  assert.ok(reinforce.nextState.cities[front].troops > state.cities[front].troops);
  assert.equal(negotiate.nextState.cities[front].troops, state.cities[front].troops);
  assert.ok(negotiate.events.some((event) => event.type === "diplomacySucceeded"));
  assert.equal(reinforce.nextRng, session.rng);

  const unavailable = {
    ...state,
    factions: { ...state.factions, fac_liu_bei: { ...state.factions.fac_liu_bei, diplomacyUsedThisTurn: true } },
  };
  const failed = stepGame(unavailable, { type: "advisorDecision", choice: "alternative" }, session.rng, rules);
  assert.equal(failed.ok, false);
  const declined = stepGame(unavailable, { type: "advisorDecision", choice: "decline" }, session.rng, rules);
  assert.ok(declined.ok);
  assert.equal(declined.nextState.pendingDecision, null);
});

test("older continuation keeps the original proposal shape and forced approval", async () => {
  const session = await createBrowserSession(redCliffs.scenario, redCliffs.source, 809, "fac_cao");
  const { strategicDecisionsRulesVersion: _version, ...legacy } = session.replay;
  const restored = await restoreBrowserSession(redCliffs.scenario, redCliffs.source, legacy);
  assert.ok(restored);
  const result = applyBrowserCommand(restored, { type: "endTurn" }, options);
  assert.equal(result.ok, true, result.error);
  assert.equal(result.session.state.pendingDecision?.order?.type, "march");
  assert.equal(result.session.state.pendingDecision.alternative, undefined);
});
