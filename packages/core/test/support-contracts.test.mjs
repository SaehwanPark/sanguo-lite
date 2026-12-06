import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { createRng } from "../../../dist/packages/core/src/rng.js";
import { createInitialState } from "../../../dist/packages/core/src/state.js";
import { listLegalCommands, stepGame } from "../../../dist/packages/core/src/game.js";
import { beginMonthClose, nextMonthCommand } from "../../../dist/packages/core/src/automation.js";
import { parseScenario } from "../../../dist/packages/core/src/scenario.js";
import { previewSupportRequest, supportDebtBetween } from "../../../dist/packages/core/src/support-contracts.js";
import { supportValue } from "../../../dist/packages/core/src/support-contract-config.js";

const source = JSON.parse(readFileSync(new URL("../../data/scenarios/guandu-200.json", import.meta.url), "utf8"));
const parsed = parseScenario(source);
assert.equal(parsed.ok, true);
const scenario = parsed.value;
const requester = "fac_cao";
const provider = "fac_yuan";
const requestId = "player-support-1";
const amounts = { gold: 300, food: 5_000 };

function alliedState() {
  const initial = createInitialState(scenario, requester);
  return {
    ...initial,
    diplomacy: [{ factionA: requester, factionB: provider, status: "allied", expiresAtMonth: null }],
    factions: {
      ...initial.factions,
      [requester]: { ...initial.factions[requester], gold: 1_000, food: 2_000, diplomacyUsedThisTurn: false },
      [provider]: { ...initial.factions[provider], gold: 6_000, food: 30_000, diplomacyUsedThisTurn: false },
    },
  };
}

function request(state = alliedState(), id = requestId, packageAmounts = amounts) {
  const result = stepGame(state, { type: "requestSupport", requestId: id, providerFactionId: provider, ...packageAmounts }, createRng(1));
  assert.equal(result.ok, true, JSON.stringify(result.error));
  return result;
}

function providerTurn(state) {
  return { ...state, activeFactionId: provider };
}

function absoluteMonthDate(monthKey) {
  const zeroBased = monthKey - 1;
  return { year: Math.floor(zeroBased / 12), month: zeroBased % 12 + 1 };
}

test("support requests are idempotent, reserve nothing, and transfer both resources once", () => {
  const initial = alliedState();
  const requested = request(initial);
  const contract = requested.nextState.supportContracts[0];
  assert.equal(contract.status, "pending");
  assert.equal(contract.expiresAtMonth, contract.requestedAtMonth + 3);
  assert.equal(requested.nextState.factions[requester].gold, initial.factions[requester].gold);
  assert.equal(requested.nextState.factions[provider].gold, initial.factions[provider].gold);
  assert.equal(requested.nextState.factions[requester].diplomacyUsedThisTurn, true);
  assert.deepEqual(requested.events.map(({ type }) => type), ["supportRequested"]);

  const duplicate = stepGame(requested.nextState, {
    type: "requestSupport", requestId, providerFactionId: provider, ...amounts,
  }, requested.nextRng);
  assert.equal(duplicate.ok, true);
  assert.deepEqual(duplicate.events, []);
  assert.equal(duplicate.nextState.supportContracts.length, 1);
  assert.deepEqual(stepGame(requested.nextState, {
    type: "requestSupport", requestId, providerFactionId: provider, gold: 301, food: amounts.food,
  }, requested.nextRng).error, { code: "support-request-id-conflict", requestId });

  const respondingState = providerTurn(requested.nextState);
  assert.ok(listLegalCommands(respondingState, provider).some((command) =>
    command.type === "respondSupport" && command.requestId === requestId && command.response === "accept"));
  const accepted = stepGame(respondingState, { type: "respondSupport", requestId, response: "accept" }, requested.nextRng);
  assert.equal(accepted.ok, true, JSON.stringify(accepted.error));
  assert.equal(accepted.nextState.supportContracts[0].status, "accepted");
  assert.equal(accepted.nextState.factions[provider].diplomacyUsedThisTurn, true);
  assert.equal(accepted.nextState.factions[provider].gold, initial.factions[provider].gold);

  const transferred = stepGame(accepted.nextState, { type: "fulfillSupport", requestId }, accepted.nextRng);
  assert.equal(transferred.ok, true, JSON.stringify(transferred.error));
  assert.equal(transferred.events.filter((event) => event.type === "supportFulfilled").length, 1);
  assert.equal(transferred.nextState.supportContracts[0].status, "fulfilled");
  assert.equal(transferred.nextState.factions[provider].gold, initial.factions[provider].gold - amounts.gold);
  assert.equal(transferred.nextState.factions[provider].food, initial.factions[provider].food - amounts.food);
  assert.equal(transferred.nextState.factions[requester].gold, initial.factions[requester].gold + amounts.gold);
  assert.equal(transferred.nextState.factions[requester].food, initial.factions[requester].food + amounts.food);
  assert.equal(supportDebtBetween(transferred.nextState, requester, provider), supportValue(amounts.gold, amounts.food));
  assert.equal(supportDebtBetween(transferred.nextState, provider, requester), 0);
  assert.equal(transferred.nextState.factions[requester].gold + transferred.nextState.factions[provider].gold,
    initial.factions[requester].gold + initial.factions[provider].gold);

  const duplicateTransfer = stepGame(transferred.nextState, { type: "fulfillSupport", requestId }, transferred.nextRng);
  assert.equal(duplicateTransfer.ok, false);
  assert.equal(duplicateTransfer.error.code, "support-contract-state");
  const lateRetry = stepGame(transferred.nextState, {
    type: "requestSupport", requestId, providerFactionId: provider, ...amounts,
  }, transferred.nextRng);
  assert.equal(lateRetry.ok, true);
  assert.deepEqual(lateRetry.events, []);
  assert.equal(lateRetry.nextState.factions[requester].gold, transferred.nextState.factions[requester].gold);
});

test("neutral neighbors may request, remote neutrals may not, and distant allies may", () => {
  const initial = alliedState();
  const neutralAdjacent = { ...initial, diplomacy: [] };
  assert.equal(previewSupportRequest(neutralAdjacent, requester, provider, amounts).available, true);

  const remoteCities = Object.fromEntries(Object.values(neutralAdjacent.cities).map((city) => [city.id, {
    ...city,
    factionId: city.id === "city_xuchang" ? requester : city.id === "city_ye" ? provider : "fac_transit",
  }]));
  const remote = { ...neutralAdjacent, cities: remoteCities };
  assert.equal(previewSupportRequest(remote, requester, provider, amounts).available, false);
  const remoteAlly = { ...remote, diplomacy: [{ factionA: requester, factionB: provider, status: "allied", expiresAtMonth: null }] };
  assert.equal(previewSupportRequest(remoteAlly, requester, provider, amounts).available, true);
});

test("one-resource shortages keep an accepted contract and transfer nothing", () => {
  const requested = request();
  const accepted = stepGame(providerTurn(requested.nextState), { type: "respondSupport", requestId, response: "accept" }, requested.nextRng);
  assert.equal(accepted.ok, true);
  const shortFood = {
    ...accepted.nextState,
    factions: { ...accepted.nextState.factions,
      [provider]: { ...accepted.nextState.factions[provider], food: amounts.food - 1 } },
  };
  const failed = stepGame(shortFood, { type: "fulfillSupport", requestId }, accepted.nextRng);
  assert.deepEqual(failed.error, { code: "support-transfer-unaffordable", requestId,
    goldAvailable: shortFood.factions[provider].gold, foodAvailable: amounts.food - 1 });
  assert.equal(shortFood.supportContracts[0].status, "accepted");
  assert.equal(shortFood.factions[provider].gold, accepted.nextState.factions[provider].gold);
  assert.equal(shortFood.factions[requester].gold, accepted.nextState.factions[requester].gold);

  const retryable = { ...shortFood, factions: { ...shortFood.factions,
    [provider]: { ...shortFood.factions[provider], food: amounts.food } } };
  assert.equal(stepGame(retryable, { type: "fulfillSupport", requestId }, accepted.nextRng).ok, true);
});

test("rejection applies a context-scaled trust cost, cooldown, and explicit cancellation", () => {
  const requested = request();
  const responded = stepGame(providerTurn(requested.nextState), { type: "respondSupport", requestId, response: "reject" }, requested.nextRng);
  assert.equal(responded.ok, true);
  assert.equal(responded.nextState.supportContracts[0].status, "rejected");
  assert.ok(responded.events[0].reputationCost > 0);
  assert.equal(responded.nextState.factions[provider].reputation, 60 - responded.events[0].reputationCost);

  const requesterAgain = { ...responded.nextState, activeFactionId: requester,
    factions: { ...responded.nextState.factions, [requester]: { ...responded.nextState.factions[requester], diplomacyUsedThisTurn: false } } };
  assert.equal(previewSupportRequest(requesterAgain, requester, provider, amounts).error.reason, "cooldown");

  const pending = request(alliedState(), "support-cancel");
  const cancelled = stepGame(pending.nextState, { type: "cancelSupport", requestId: "support-cancel" }, pending.nextRng);
  assert.equal(cancelled.ok, true);
  assert.equal(cancelled.nextState.supportContracts[0].status, "cancelled");
  assert.equal(cancelled.nextState.supportContracts[0].cancelReason, "requester-cancelled");

  const unaffordableRequest = request(alliedState(), "support-no-cost");
  const providerCannotPay = { ...unaffordableRequest.nextState, factions: { ...unaffordableRequest.nextState.factions,
    [provider]: { ...unaffordableRequest.nextState.factions[provider], gold: 0 } } };
  const noCostRejection = stepGame(providerTurn(providerCannotPay), {
    type: "respondSupport", requestId: "support-no-cost", response: "reject",
  }, unaffordableRequest.nextRng);
  assert.equal(noCostRejection.ok, true);
  assert.equal(noCostRejection.events[0].reputationCost, 0);
  assert.equal(noCostRejection.nextState.factions[provider].reputation, providerCannotPay.factions[provider].reputation);
});

test("relationship loss cancels immediately and expiry closes accepted promises once", () => {
  const requested = request(alliedState(), "support-relation");
  const accepted = stepGame(providerTurn(requested.nextState), {
    type: "respondSupport", requestId: "support-relation", response: "accept",
  }, requested.nextRng);
  assert.equal(accepted.ok, true);
  const hostile = { ...accepted.nextState, diplomacy: [{ factionA: requester, factionB: provider, status: "hostile", expiresAtMonth: null }] };
  const lost = stepGame(hostile, { type: "endTurn" }, accepted.nextRng);
  assert.equal(lost.ok, true);
  assert.equal(lost.nextState.supportContracts[0].status, "cancelled");
  assert.equal(lost.nextState.supportContracts[0].cancelReason, "relationship-lost");
  assert.equal(lost.events.filter((event) => event.type === "supportCancelled").length, 1);

  const expiringBase = { ...alliedState(), month: 2 };
  const expiringRequest = request(expiringBase, "support-expiry");
  const expiringAccepted = stepGame(providerTurn(expiringRequest.nextState), {
    type: "respondSupport", requestId: "support-expiry", response: "accept",
  }, expiringRequest.nextRng);
  assert.equal(expiringAccepted.ok, true);
  const expiresAtMonth = expiringAccepted.nextState.supportContracts[0].expiresAtMonth;
  const beforeExpiry = absoluteMonthDate(expiresAtMonth - 1);
  const ending = { ...expiringAccepted.nextState, ...beforeExpiry };
  const expired = stepGame(ending, { type: "endTurn" }, expiringAccepted.nextRng);
  assert.equal(expired.ok, true);
  assert.equal(expired.nextState.supportContracts[0].status, "expired");
  assert.equal(expired.nextState.factions[provider].reputation, 58);
  assert.equal(expired.events.filter((event) => event.type === "supportExpired").length, 1);
  const afterExpiry = stepGame(expired.nextState, { type: "endTurn" }, expired.nextRng);
  assert.equal(afterExpiry.ok, true);
  assert.equal(afterExpiry.events.some((event) => event.type === "supportExpired"), false);
});

test("request amount, action budget, and debt cap are domain rules", () => {
  const state = alliedState();
  assert.equal(previewSupportRequest(state, requester, provider, { gold: 0, food: 0 }).error.reason, "amount");
  assert.equal(previewSupportRequest(state, requester, provider, { gold: 3_001, food: 0 }).error.reason, "amount");
  const spent = { ...state, factions: { ...state.factions,
    [requester]: { ...state.factions[requester], diplomacyUsedThisTurn: true } } };
  assert.equal(previewSupportRequest(spent, requester, provider, amounts).error.reason, "diplomacy-action");
  const indebted = { ...state, supportDebts: [{ debtorFactionId: requester, creditorFactionId: provider, amount: 8_000 }] };
  assert.equal(previewSupportRequest(indebted, requester, provider, amounts).error.reason, "debt-limit");
});

test("AI fulfills accepted support before domestic commands and creates a deterministic request when depleted", () => {
  const pending = request();
  const accepted = stepGame(providerTurn(pending.nextState), { type: "respondSupport", requestId, response: "accept" }, pending.nextRng);
  assert.equal(accepted.ok, true);
  const progress = { ...beginMonthClose("auto", "automatic"), factionIndex: 0, remainingCities: [] };
  const fulfillment = nextMonthCommand(accepted.nextState, progress);
  assert.deepEqual(fulfillment.command, { type: "aiAction", factionId: provider, command: { type: "fulfillSupport", requestId } });
  const fulfilled = stepGame(accepted.nextState, fulfillment.command, accepted.nextRng);
  assert.equal(fulfilled.ok, true);
  assert.equal(fulfilled.nextState.supportContracts[0].status, "fulfilled");

  const depleted = {
    ...alliedState(),
    playerFactionId: provider,
    activeFactionId: provider,
    factions: {
      ...alliedState().factions,
      [requester]: { ...alliedState().factions[requester], gold: 0, food: 0, diplomacyUsedThisTurn: false },
      [provider]: { ...alliedState().factions[provider], gold: 10_000, food: 40_000, diplomacyUsedThisTurn: false },
    },
  };
  const requestProgress = { ...beginMonthClose("auto", "automatic"), factionIndex: 0, remainingCities: [] };
  const requestAction = nextMonthCommand(depleted, requestProgress);
  assert.equal(requestAction.command.type, "aiAction");
  assert.equal(requestAction.command.factionId, requester);
  assert.equal(requestAction.command.command.type, "requestSupport");
  assert.deepEqual(nextMonthCommand(depleted, requestProgress), requestAction);
  const created = stepGame(depleted, requestAction.command, createRng(1));
  assert.equal(created.ok, true);
  assert.equal(created.nextState.activeFactionId, provider);
  assert.equal(created.nextState.supportContracts[0].status, "pending");

  const legacy = { ...depleted, activeFactionId: requester, supportContractsRulesVersion: undefined };
  assert.equal(previewSupportRequest(legacy, requester, provider, { gold: 1_000, food: 10_000 }).error.reason, "rules");
  const legacyRequestAction = nextMonthCommand(legacy, requestProgress);
  assert.notEqual(legacyRequestAction?.command?.command?.type, "requestSupport");
});
