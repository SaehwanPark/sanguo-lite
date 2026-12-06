import assert from "node:assert/strict";
import test from "node:test";
import { readCampaignCatalog } from "../../../dist/packages/data/src/catalog-node.js";
import { createInitialState } from "../../../dist/packages/core/src/state.js";
import { coercionAcceptanceScore, estimatePublicFactionPower, previewCoercionOffer, publicFactionPowerRatio, reconcileCoercionOffers } from "../../../dist/packages/core/src/coercion-contracts.js";
import { canDeclareHostility } from "../../../dist/packages/core/src/diplomacy-commands.js";
import { listLegalCommands, stepGame } from "../../../dist/packages/core/src/game.js";
import { createRng } from "../../../dist/packages/core/src/rng.js";

const proposer = "fac_cao";
const target = "fac_liu_bei";
const rival = "fac_sun_quan";
const offerId = "coercion-test-1";
const scenario = (await readCampaignCatalog()).get("scen_red_cliffs_realm_208").scenario;

function coercionState() {
  const initial = createInitialState(scenario, proposer);
  const sourceCities = Object.values(initial.cities).filter((city) => city.factionId === proposer);
  const targetCities = Object.values(initial.cities).filter((city) => city.factionId === target);
  const targetCount = targetCities.length;
  const targetCityShare = targetCount / Math.max(1, sourceCities.length);
  const targetComponent = Math.max(0.05, Math.min(0.9,
    (0.30 - 0.25 * targetCityShare) / (0.35 + 0.25)));
  const targetTroops = Math.round(20_000 * sourceCities.length * targetComponent / Math.max(1, targetCount));
  const targetEconomy = Math.round(100 * sourceCities.length * targetComponent / Math.max(1, targetCount));
  const cities = Object.fromEntries(Object.values(initial.cities).map((city) => {
    if (city.factionId === proposer) return [city.id, { ...city, troops: 20_000, development: 50, commerce: 50, isSupplied: true }];
    if (city.factionId === target) return [city.id, { ...city, troops: targetTroops, development: Math.floor(targetEconomy / 2), commerce: Math.ceil(targetEconomy / 2), isSupplied: false }];
    return [city.id, city];
  }));
  const factions = Object.fromEntries(Object.entries(initial.factions).map(([id, faction]) => [id,
    id === proposer || id === target ? faction : { ...faction, capitalCityId: null }]));
  return {
    ...initial,
    cities,
    factions,
    diplomacy: [{ factionA: proposer, factionB: target, status: "hostile", expiresAtMonth: null }],
  };
}

function activeAs(state, factionId) {
  return { ...state, phase: "strategy", activeFactionId: factionId, battle: null };
}

function monthState(state, monthKey) {
  const zeroBased = monthKey - 1;
  return { ...state, year: Math.floor(zeroBased / 12), month: zeroBased % 12 + 1 };
}

function request(state = coercionState(), id = offerId) {
  return stepGame(state, { type: "requestCoercion", offerId: id, targetFactionId: target }, createRng(3));
}

test("public power estimate is bounded, normalized, and safe when a component denominator is zero", () => {
  const state = coercionState();
  const estimate = estimatePublicFactionPower(state, proposer);
  assert.ok(estimate.score >= 0 && estimate.score <= 100);
  assert.ok(Object.values(estimate).every(Number.isFinite));

  const noTroopsOrEconomy = { ...state, cities: Object.fromEntries(Object.entries(state.cities).map(([id, city]) => [id,
    { ...city, troops: 0, development: 0, commerce: 0, isSupplied: false }])) };
  const emptyEstimate = estimatePublicFactionPower(noTroopsOrEconomy, proposer);
  assert.equal(emptyEstimate.troops, 0);
  assert.equal(emptyEstimate.economy, 0);
  assert.equal(emptyEstimate.supply, 0);
  assert.equal(emptyEstimate.cities, 1);
  assert.ok(Number.isFinite(publicFactionPowerRatio(noTroopsOrEconomy, proposer, target)));
});

test("power ratio in the candidate band creates one pending demand and acceptance transfers tribute once", () => {
  const initial = coercionState();
  const ratio = publicFactionPowerRatio(initial, proposer, target);
  assert.ok(ratio >= 2.5 && ratio <= 4, `ratio=${ratio}`);
  const preview = previewCoercionOffer(initial, proposer, target);
  assert.equal(preview.available, true);
  assert.equal(listLegalCommands(initial, proposer).some((command) => command.type === "requestCoercion"
    && command.targetFactionId === target), true);

  const beforeCombinedGold = initial.factions[proposer].gold + initial.factions[target].gold;
  const requested = request(initial);
  assert.equal(requested.ok, true, JSON.stringify(requested.error));
  assert.equal(requested.nextState.coercionOffers[0].status, "pending");
  assert.equal(requested.nextState.coercionOffers[0].powerRatioAtOffer, ratio);
  assert.equal(requested.nextState.factions[proposer].diplomacyUsedThisTurn, true);
  assert.equal(requested.nextState.factions[proposer].gold, initial.factions[proposer].gold);

  const targetTurn = activeAs(requested.nextState, target);
  const accept = listLegalCommands(targetTurn, target).find((command) => command.type === "respondCoercion"
    && command.offerId === offerId && command.response === "accept");
  assert.ok(accept);
  const accepted = stepGame(targetTurn, accept, requested.nextRng);
  assert.equal(accepted.ok, true, JSON.stringify(accepted.error));
  const contract = accepted.nextState.coercionOffers[0];
  assert.equal(contract.status, "accepted");
  assert.equal(contract.expiresAtMonth, contract.acceptedAtMonth + 6);
  assert.equal(accepted.nextState.factions[target].gold, targetTurn.factions[target].gold - 200);
  assert.equal(accepted.nextState.factions[proposer].gold, targetTurn.factions[proposer].gold + 200);
  assert.equal(accepted.nextState.factions[target].gold + accepted.nextState.factions[proposer].gold, beforeCombinedGold);
  assert.equal(accepted.nextState.diplomacy[0].status, "neutral");
  assert.equal(canDeclareHostility(accepted.nextState, proposer, target), false);
  assert.ok(!listLegalCommands(accepted.nextState, target).some((command) => command.type === "declareHostility"
    && command.targetFactionId === proposer));
  assert.equal(accepted.events.filter((event) => event.type === "coercionAccepted").length, 1);
});

test("agreement expiry restores only a still-neutral preexisting hostile relation", () => {
  const pending = request();
  const accepted = stepGame(activeAs(pending.nextState, target), { type: "respondCoercion", offerId, response: "accept" }, pending.nextRng);
  const contract = accepted.nextState.coercionOffers[0];
  const atExpiry = monthState(accepted.nextState, contract.expiresAtMonth);
  const expired = reconcileCoercionOffers({ ok: true, nextState: atExpiry, nextRng: accepted.nextRng, events: [] });
  assert.equal(expired.nextState.coercionOffers[0].status, "expired");
  assert.equal(expired.nextState.diplomacy[0].status, "hostile");
  assert.ok(expired.events.some((event) => event.type === "coercionExpired" && event.phase === "agreement"));

  const allyState = { ...accepted.nextState, diplomacy: [
    { factionA: proposer, factionB: target, status: "allied", expiresAtMonth: null },
  ] };
  const superseded = reconcileCoercionOffers({ ok: true, nextState: allyState,
    nextRng: accepted.nextRng, events: [] });
  assert.equal(superseded.nextState.coercionOffers[0].status, "cancelled");
  assert.equal(superseded.nextState.diplomacy[0].status, "allied");
});

test("invalid ratios, unaffordable payments, late responses, and duplicate offers do not mutate state or RNG", () => {
  const initial = coercionState();
  const tooStrong = { ...initial, cities: Object.fromEntries(Object.entries(initial.cities).map(([id, city]) => [id,
    city.factionId === target ? { ...city, troops: 0, development: 0, commerce: 0 } : city])) };
  assert.equal(previewCoercionOffer(tooStrong, proposer, target).available, false);
  const invalid = stepGame(tooStrong, { type: "requestCoercion", offerId, targetFactionId: target }, createRng(3));
  assert.equal(invalid.ok, false);
  assert.equal(invalid.error.reason, "power");

  const pending = request(initial);
  const pendingSnapshot = structuredClone(pending.nextState);
  const duplicate = request(pending.nextState, "coercion-test-2");
  assert.equal(duplicate.ok, false);
  const retryPreview = previewCoercionOffer({ ...pending.nextState, factions: {
    ...pending.nextState.factions, [proposer]: { ...pending.nextState.factions[proposer], diplomacyUsedThisTurn: false },
  } }, proposer, target);
  assert.equal(retryPreview.error.reason, "active-offer");
  assert.deepEqual(pending.nextState, pendingSnapshot);

  const poorTarget = activeAs({ ...pending.nextState, factions: {
    ...pending.nextState.factions, [target]: { ...pending.nextState.factions[target], gold: 100 },
  } }, target);
  assert.equal(canDeclareHostility(poorTarget, proposer, target), false);
  const noAccept = listLegalCommands(poorTarget, target).find((command) => command.type === "respondCoercion"
    && command.offerId === offerId && command.response === "accept");
  assert.equal(noAccept, undefined);
  const poorTargetSnapshot = structuredClone(poorTarget);
  const failedAccept = stepGame(poorTarget, { type: "respondCoercion", offerId, response: "accept" }, pending.nextRng);
  assert.equal(failedAccept.ok, false);
  assert.equal(failedAccept.error.code, "coercion-transfer-unaffordable");
  assert.deepEqual(poorTarget, poorTargetSnapshot);

  const late = monthState(activeAs(pending.nextState, target), pending.nextState.coercionOffers[0].responseDueMonth);
  const lateSnapshot = structuredClone(late);
  const lateAccept = stepGame(late, { type: "respondCoercion", offerId, response: "accept" }, pending.nextRng);
  assert.equal(lateAccept.ok, false);
  assert.equal(lateAccept.error.reason, "response-expired");
  assert.deepEqual(late, lateSnapshot);
});

test("AI acceptance changes with isolation, ruler policy, proposer reputation, and available external aid", () => {
  const state = coercionState();
  const offer = { offerId, proposerFactionId: proposer, targetFactionId: target, powerRatioAtOffer: 3.2,
    tributeGold: 200, requestedAtMonth: state.year * 12 + state.month,
    responseDueMonth: state.year * 12 + state.month + 2, status: "pending" };
  const expansion = { ...state, factions: { ...state.factions,
    [target]: { ...state.factions[target], diplomaticPreferences: ["expansion"] } } };
  const statusQuo = { ...state, factions: { ...state.factions,
    [target]: { ...state.factions[target], diplomaticPreferences: ["statusQuo"] } } };
  assert.ok(coercionAcceptanceScore(statusQuo, offer) > coercionAcceptanceScore(expansion, offer));

  const reputable = { ...statusQuo, factions: { ...statusQuo.factions,
    [proposer]: { ...statusQuo.factions[proposer], reputation: 100 } } };
  const disreputable = { ...statusQuo, factions: { ...statusQuo.factions,
    [proposer]: { ...statusQuo.factions[proposer], reputation: 0 } } };
  assert.ok(coercionAcceptanceScore(reputable, offer) > coercionAcceptanceScore(disreputable, offer));

  const allied = { ...statusQuo,
    factions: { ...statusQuo.factions, [rival]: { ...statusQuo.factions[rival], capitalCityId: "city_jianye" } },
    diplomacy: [...statusQuo.diplomacy, { factionA: target, factionB: rival, status: "allied", expiresAtMonth: null }],
  };
  assert.ok(coercionAcceptanceScore(statusQuo, offer) > coercionAcceptanceScore(allied, offer));

  const supported = { ...statusQuo,
    supportContracts: [{ requestId: "outside-aid", requesterFactionId: target, providerFactionId: rival,
      gold: 100, food: 0, status: "accepted", requestedAtMonth: 1, expiresAtMonth: 10 }],
  };
  assert.ok(coercionAcceptanceScore(statusQuo, offer) > coercionAcceptanceScore(supported, offer));
});

test("old local campaigns do not activate coercion rules", () => {
  const local = createInitialState({ ...scenario, campaignRules: { ...scenario.campaignRules, strategy: "local" } }, proposer);
  assert.equal(local.coercionRulesVersion, undefined);
  assert.equal(local.coercionOffers, undefined);
  assert.ok(!listLegalCommands(local, proposer).some((command) => command.type === "requestCoercion"));
});
