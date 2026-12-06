import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { createInitialState } from "../../../dist/packages/core/src/state.js";
import { chooseCooperationMarch, reconcileCooperationOperations } from "../../../dist/packages/core/src/cooperation-contracts.js";
import { beginMonthClose, nextMonthCommand } from "../../../dist/packages/core/src/automation.js";
import { listLegalCommands, stepGame } from "../../../dist/packages/core/src/game.js";
import { createRng } from "../../../dist/packages/core/src/rng.js";
import { parseScenario } from "../../../dist/packages/core/src/scenario.js";
import { readCampaignCatalog } from "../../../dist/packages/data/src/catalog-node.js";

const requester = "fac_cao";
const provider = "fac_yuan";
const target = "fac_enemy";
const operationId = "cooperation-1";
const rawScenario = JSON.parse(readFileSync(new URL("../../data/scenarios/guandu-200.json", import.meta.url), "utf8"));
const parsed = parseScenario(rawScenario);
assert.equal(parsed.ok, true);
const scenario = parsed.value;
const redCliffsScenario = (await readCampaignCatalog()).get("scen_red_cliffs_realm_208").scenario;

function conflictState() {
  const initial = createInitialState(scenario, requester, undefined, undefined, true, 0, 1, 1);
  const cities = Object.fromEntries(Object.entries(initial.cities).map(([id, city]) => [id, {
    ...city,
    delegationPolicy: null,
    ...(id === "city_luoyang" || id === "city_runan" ? { factionId: target } : {}),
  }]));
  const generals = Object.fromEntries(Object.entries(initial.generals).map(([id, general]) => [id, {
    ...general,
    ...(id === "gen_xuhuang" || id === "gen_zhangliao" || id === "gen_caochun" ? { factionId: target } : {}),
    ...(id === "gen_xuhuang" || id === "gen_zhangliao" || id === "gen_caochun" ? { cityId: "city_luoyang" } : {}),
    ...(id === "gen_dianwei" || id === "gen_caohong" || id === "gen_chengyu" ? { factionId: target, cityId: "city_runan" } : {}),
    loyalty: 100,
  }]));
  const enemy = { ...initial.factions[provider], id: target, name: "공동 적", rulerGeneralId: "gen_xuhuang", capitalCityId: "city_luoyang" };
  return {
    ...initial,
    cities,
    generals,
    factions: {
      ...initial.factions,
      [requester]: { ...initial.factions[requester], capitalCityId: "city_xuchang" },
      [provider]: { ...initial.factions[provider], capitalCityId: "city_ye" },
      [target]: enemy,
    },
    diplomacy: [
      { factionA: requester, factionB: provider, status: "allied", expiresAtMonth: null },
      { factionA: requester, factionB: target, status: "hostile", expiresAtMonth: null },
      { factionA: provider, factionB: target, status: "hostile", expiresAtMonth: null },
    ],
  };
}

function request(state, cityId = "city_runan") {
  return stepGame(state, {
    type: "requestCooperation", operationId, providerFactionId: provider,
    targetFactionId: target, requesterTargetCityId: cityId,
  }, createRng(7));
}

function activeAs(state, factionId) {
  return { ...state, phase: "strategy", activeFactionId: factionId, battle: null };
}

test("a cooperative promise records legal separate-front marches exactly once and AI prioritizes the accepted front", () => {
  const initial = conflictState();
  const requesterFront = listLegalCommands(initial, requester).filter((command) => command.type === "march"
    && command.targetCityId === "city_runan");
  assert.ok(requesterFront.length > 0);
  const beforeGold = initial.factions[requester].gold;
  const requested = request(initial);
  assert.equal(requested.ok, true, JSON.stringify(requested.error));
  assert.equal(requested.nextState.factions[requester].gold, beforeGold - 200);
  assert.equal(requested.nextState.cooperationOperations[0].status, "pending");
  assert.equal(requested.nextState.cities.city_xuchang.troops, initial.cities.city_xuchang.troops);

  const duplicate = request(requested.nextState);
  assert.equal(duplicate.ok, true);
  assert.deepEqual(duplicate.events, []);
  assert.equal(duplicate.nextState.factions[requester].gold, beforeGold - 200);

  const providerState = activeAs(requested.nextState, provider);
  const providerLegal = listLegalCommands(providerState, provider);
  assert.ok(providerLegal.some((command) => command.type === "respondCooperation" && command.operationId === operationId
    && command.response === "accept"));
  const accepted = stepGame(providerState, { type: "respondCooperation", operationId, response: "accept" }, createRng(7));
  assert.equal(accepted.ok, true, JSON.stringify(accepted.error));
  const operation = accepted.nextState.cooperationOperations[0];
  assert.equal(operation.status, "accepted");
  assert.notEqual(operation.providerTargetCityId, operation.requesterTargetCityId);
  assert.equal(accepted.nextState.factions[provider].diplomacyUsedThisTurn, true);

  const next = nextMonthCommand(activeAs(accepted.nextState, requester), {
    ...beginMonthClose("auto", "automatic"), factionIndex: 1,
  });
  assert.equal(next?.command.type, "aiAction");
  assert.equal(next?.command.command.type, "march");
  assert.equal(next?.command.command.targetCityId, operation.providerTargetCityId);
  const providerMarch = chooseCooperationMarch(activeAs(accepted.nextState, provider), provider, providerLegal);
  assert.equal(providerMarch?.targetCityId, operation.providerTargetCityId);

  const requesterState = activeAs(accepted.nextState, requester);
  const requesterMarch = listLegalCommands(requesterState, requester).find((command) => command.type === "march"
    && command.targetCityId === operation.requesterTargetCityId && command.troops === 1_000);
  assert.ok(requesterMarch);
  const firstFront = stepGame(requesterState, requesterMarch, createRng(8));
  assert.equal(firstFront.ok, true, JSON.stringify(firstFront.error));
  assert.equal(firstFront.nextState.cooperationOperations[0].requesterBattleId, firstFront.events.find((event) => event.type === "battleStarted")?.battleId);
  assert.equal(firstFront.nextState.cooperationOperations[0].status, "accepted");

  const resumedProvider = activeAs(firstFront.nextState, provider);
  const providerMarchCommand = listLegalCommands(resumedProvider, provider).find((command) => command.type === "march"
    && command.targetCityId === operation.providerTargetCityId && command.troops === 1_000);
  assert.ok(providerMarchCommand);
  const secondFront = stepGame(resumedProvider, providerMarchCommand, createRng(9));
  assert.equal(secondFront.ok, true, JSON.stringify(secondFront.error));
  assert.equal(secondFront.nextState.cooperationOperations[0].status, "fulfilled");
  assert.ok(secondFront.events.some((event) => event.type === "cooperationFulfilled"));
  assert.equal(secondFront.nextState.cities[operation.requesterTargetCityId].factionId, target);
  assert.equal(secondFront.nextState.cities[operation.providerTargetCityId].factionId, target);
});

test("a provider can accept after the requester spent its capital action points to make the request", () => {
  const requester = "fac_liu_bei";
  const provider = "fac_sun_quan";
  const target = "fac_cao";
  const targetCityId = "city_xiangyang";
  const requestId = "red-cliffs-cooperation";
  const initial = createInitialState(redCliffsScenario, requester);
  assert.ok(listLegalCommands(initial, requester).some((command) => command.type === "march"
    && command.targetCityId === targetCityId));

  const requested = stepGame(initial, { type: "requestCooperation", operationId: requestId,
    providerFactionId: provider, targetFactionId: target, requesterTargetCityId: targetCityId }, createRng(10));
  assert.equal(requested.ok, true, JSON.stringify(requested.error));
  assert.equal(requested.nextState.cities.city_jiangxia.actionPoints, initial.cities.city_jiangxia.actionPoints - 3);
  assert.ok(!listLegalCommands(requested.nextState, requester).some((command) => command.type === "march"
    && command.targetCityId === targetCityId));

  const providerState = activeAs(requested.nextState, provider);
  const accept = listLegalCommands(providerState, provider).find((command) => command.type === "respondCooperation"
    && command.operationId === requestId && command.response === "accept");
  assert.ok(accept, "The requester's already-paid diplomacy action should not make the offer impossible to accept.");
  const accepted = stepGame(providerState, accept, createRng(11));
  assert.equal(accepted.ok, true, JSON.stringify(accepted.error));
  assert.equal(accepted.nextState.cooperationOperations[0].status, "accepted");
  assert.notEqual(accepted.nextState.cooperationOperations[0].providerTargetCityId, targetCityId);
});

test("reject, cancellation, relationship loss, and expiry close the agreement with a reason", () => {
  const pending = request(conflictState());
  assert.equal(pending.ok, true);
  const providerState = activeAs(pending.nextState, provider);
  const rejected = stepGame(providerState, { type: "respondCooperation", operationId, response: "reject" }, createRng(4));
  assert.equal(rejected.ok, true);
  assert.equal(rejected.nextState.cooperationOperations[0].closeReason, "rejected");
  assert.equal(rejected.nextState.factions[provider].reputation, (providerState.factions[provider].reputation ?? 60) - 1);

  const pendingAgain = request(conflictState(), "city_runan");
  const cancelled = stepGame(pendingAgain.nextState, { type: "cancelCooperation", operationId }, pendingAgain.nextRng);
  assert.equal(cancelled.ok, true);
  assert.equal(cancelled.nextState.cooperationOperations[0].closeReason, "requester-cancelled");

  const accepted = stepGame(providerState, { type: "respondCooperation", operationId, response: "accept" }, pending.nextRng);
  const brokenRelation = { ...accepted.nextState, diplomacy: accepted.nextState.diplomacy.filter((relation) =>
    !(relation.factionA === requester && relation.factionB === provider)) };
  const relationshipLost = stepGame(brokenRelation, { type: "endTurn" }, accepted.nextRng);
  assert.equal(relationshipLost.ok, true);
  assert.equal(relationshipLost.nextState.cooperationOperations[0].closeReason, "relationship-lost");

  const expiryMonth = accepted.nextState.cooperationOperations[0].expiresAtMonth;
  const expiredState = activeAs(accepted.nextState, requester);
  const expiryDate = { year: Math.floor((expiryMonth - 1) / 12), month: ((expiryMonth - 1) % 12) + 1 };
  const expired = reconcileCooperationOperations({ ok: true, nextState: { ...expiredState, ...expiryDate },
    nextRng: accepted.nextRng, events: [] });
  assert.equal(expired.ok, true);
  assert.equal(expired.nextState.cooperationOperations[0].status, "expired");
  assert.deepEqual(expired.events.filter((event) => event.type === "cooperationExpired")[0].missingFactionIds.sort(), [requester, provider].sort());
  assert.equal(expired.nextState.factions[requester].reputation, (expiredState.factions[requester].reputation ?? 60) - 2);
  assert.equal(expired.nextState.factions[provider].reputation, (expiredState.factions[provider].reputation ?? 60) - 2);
});

test("old saves with cooperation disabled keep no cooperation data", () => {
  const legacy = createInitialState(scenario, requester, undefined, undefined, true, 4, 0, 0);
  assert.equal(legacy.cooperationRulesVersion, undefined);
  assert.equal(legacy.cooperationOperations, undefined);
  assert.deepEqual(stepGame(legacy, { type: "requestCooperation", operationId, providerFactionId: provider,
    targetFactionId: target, requesterTargetCityId: "city_runan" }, createRng(1)).error,
  { code: "cooperation-request-unavailable", reason: "rules" });
});

test("new local scenarios keep cooperation disabled", () => {
  const local = createInitialState(scenario, requester);
  assert.equal(local.campaignRules.strategy, undefined);
  assert.equal(local.cooperationRulesVersion, undefined);
  assert.equal(local.cooperationOperations, undefined);
});
