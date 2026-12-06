import assert from "node:assert/strict";
import test from "node:test";
import { readCampaignCatalog } from "../../../dist/packages/data/src/catalog-node.js";
import { createInitialState } from "../../../dist/packages/core/src/state.js";
import { previewAnnexationOffer, annexationAcceptanceScore } from "../../../dist/packages/core/src/annexation-contracts.js";
import { listLegalCommands, stepGame } from "../../../dist/packages/core/src/game.js";
import { createRng } from "../../../dist/packages/core/src/rng.js";

const proposer = "fac_cao";
const target = "fac_liu_bei";
const rival = "fac_sun_quan";
const offerId = "annexation-test-1";
const scenario = (await readCampaignCatalog()).get("scen_red_cliffs_realm_208").scenario;

function annexationState() {
  const initial = createInitialState(scenario, proposer);
  const firstTargetCityId = Object.values(initial.cities).find((city) => city.factionId === target).id;
  const captive = Object.values(initial.generals).find((general) => general.factionId === null);
  const cities = Object.fromEntries(Object.values(initial.cities).map((city) => {
    if (city.factionId === proposer) return [city.id, { ...city, troops: 30_000, development: 100, commerce: 100, isSupplied: true }];
    if (city.factionId === target) return [city.id, { ...city, troops: 0, development: 0, commerce: 0, isSupplied: false }];
    return [city.id, city];
  }));
  return {
    ...initial,
    cities,
    generals: { ...initial.generals,
      [captive.id]: { ...captive, status: "captured", capturedByFactionId: target, cityId: firstTargetCityId } },
    diplomacy: [
      { factionA: proposer, factionB: target, status: "hostile", expiresAtMonth: null },
      { factionA: proposer, factionB: rival, status: "neutral", expiresAtMonth: null },
    ],
    supportDebts: [
      { debtorFactionId: target, creditorFactionId: rival, amount: 500 },
      { debtorFactionId: rival, creditorFactionId: target, amount: 250 },
      { debtorFactionId: target, creditorFactionId: proposer, amount: 30 },
      { debtorFactionId: proposer, creditorFactionId: target, amount: 40 },
      { debtorFactionId: proposer, creditorFactionId: rival, amount: 90 },
    ],
  };
}

function activeAs(state, factionId) {
  return { ...state, phase: "strategy", activeFactionId: factionId, battle: null, pendingEventId: null, pendingDecision: null };
}

function request(state = annexationState()) {
  return stepGame(state, { type: "requestAnnexation", offerId, targetFactionId: target }, createRng(5));
}

test("a five-times public-power candidate creates a pending offer, not an automatic annexation", () => {
  const state = annexationState();
  const ratio = previewAnnexationOffer(state, proposer, target).powerRatio;
  assert.ok(ratio >= 5, `ratio=${ratio}`);
  assert.equal(previewAnnexationOffer(state, proposer, target).available, true);
  assert.ok(listLegalCommands(state, proposer).some((command) => command.type === "requestAnnexation" && command.targetFactionId === target));

  const offered = request(state);
  assert.equal(offered.ok, true, JSON.stringify(offered.error));
  assert.equal(offered.nextState.annexationOffers[0].status, "pending");
  assert.deepEqual(Object.values(offered.nextState.cities).filter((city) => city.factionId === target).map((city) => city.id),
    Object.values(state.cities).filter((city) => city.factionId === target).map((city) => city.id));
  assert.equal(offered.nextState.factions[target].capitalCityId, state.factions[target].capitalCityId);
  assert.equal(offered.nextState.factions[proposer].diplomacyUsedThisTurn, true);
  assert.equal(offered.nextRng.cursor, 0);

  const targetTurn = activeAs(offered.nextState, target);
  const rejected = stepGame(targetTurn, { type: "respondAnnexation", offerId, response: "reject" }, offered.nextRng);
  assert.equal(rejected.ok, true, JSON.stringify(rejected.error));
  assert.equal(rejected.nextState.annexationOffers[0].status, "rejected");
  assert.equal(rejected.nextState.factions[target].capitalCityId, state.factions[target].capitalCityId);
  assert.deepEqual(rejected.nextRng, offered.nextRng);
  assert.ok(rejected.events.some((event) => event.type === "annexationRejected"));
});

test("acceptance atomically merges territory, people, resources, relations, and support debts", () => {
  const state = annexationState();
  const targetCityIds = Object.values(state.cities).filter((city) => city.factionId === target).map((city) => city.id).sort();
  const activeTargetGenerals = Object.values(state.generals).filter((general) => general.factionId === target
    && (general.status === undefined || general.status === "active"));
  assert.ok(targetCityIds.length > 0);
  assert.ok(activeTargetGenerals.length > 0);
  const capitalCityId = state.factions[target].capitalCityId;
  const totalGold = Object.values(state.factions).reduce((sum, faction) => sum + faction.gold, 0);
  const totalFood = Object.values(state.factions).reduce((sum, faction) => sum + faction.food, 0);
  const totalTroops = Object.values(state.cities).reduce((sum, city) => sum + city.troops, 0);
  const requested = request(state);
  assert.equal(requested.ok, true, JSON.stringify(requested.error));

  const targetTurn = activeAs(requested.nextState, target);
  const pendingOffer = targetTurn.annexationOffers[0];
  assert.equal(annexationAcceptanceScore(targetTurn, pendingOffer) >= 0, true);
  assert.ok(listLegalCommands(targetTurn, target).some((command) => command.type === "respondAnnexation"
    && command.offerId === offerId && command.response === "accept"));
  const accepted = stepGame(targetTurn, { type: "respondAnnexation", offerId, response: "accept" }, requested.nextRng);
  assert.equal(accepted.ok, true, JSON.stringify(accepted.error));
  assert.equal(accepted.nextState.annexationOffers[0].status, "accepted");
  assert.equal(accepted.nextState.annexationOffers[0].acceptedAtMonth, state.year * 12 + state.month);
  assert.equal(accepted.nextState.factions[target].capitalCityId, null);
  assert.equal(accepted.nextState.factions[proposer].gold, state.factions[proposer].gold + state.factions[target].gold);
  assert.equal(accepted.nextState.factions[proposer].food, state.factions[proposer].food + state.factions[target].food);
  assert.equal(accepted.nextState.factions[target].gold, 0);
  assert.equal(accepted.nextState.factions[target].food, 0);
  assert.equal(accepted.nextState.factions[proposer].gold + accepted.nextState.factions[target].gold
    + Object.entries(state.factions).filter(([id]) => id !== proposer && id !== target).reduce((sum, [, faction]) => sum + faction.gold, 0), totalGold);
  assert.equal(Object.values(accepted.nextState.cities).reduce((sum, city) => sum + city.troops, 0), totalTroops);
  assert.equal(Object.values(accepted.nextState.factions).reduce((sum, faction) => sum + faction.food, 0), totalFood);
  for (const cityId of targetCityIds) assert.equal(accepted.nextState.cities[cityId].factionId, proposer);
  for (const general of activeTargetGenerals) {
    assert.equal(accepted.nextState.generals[general.id].factionId, proposer);
    assert.equal(accepted.nextState.generals[general.id].cityId, general.cityId);
  }
  const captive = Object.values(state.generals).find((general) => general.status === "captured" && general.capturedByFactionId === target);
  assert.equal(accepted.nextState.generals[captive.id].capturedByFactionId, proposer);
  assert.ok(!accepted.nextState.diplomacy.some((relation) => relation.factionA === target || relation.factionB === target));
  assert.ok(accepted.nextState.diplomacy.some((relation) => relation.factionA === proposer && relation.factionB === rival));
  assert.deepEqual(accepted.nextState.supportDebts, [
    { debtorFactionId: proposer, creditorFactionId: rival, amount: 590 },
    { debtorFactionId: rival, creditorFactionId: proposer, amount: 250 },
  ]);
  const event = accepted.events.find((item) => item.type === "annexationAccepted");
  assert.equal(event.capitalCityId, capitalCityId);
  assert.deepEqual([...event.cityIds].sort(), targetCityIds);
  assert.equal(event.generalsRetained, activeTargetGenerals.length);
  assert.equal(event.captivesTransferred, 1);
  assert.equal(event.supportDebtInherited, 750);
  assert.equal(event.supportDebtExtinguished, 70);
  assert.equal(accepted.events.filter((item) => item.type === "annexationAccepted").length, 1);
  assert.deepEqual(accepted.nextRng, requested.nextRng);
});

test("external alliance, pending battle, and unsafe transfer references block offers without mutation", () => {
  const state = annexationState();
  const alliedTarget = { ...state, diplomacy: [...state.diplomacy,
    { factionA: target, factionB: rival, status: "allied", expiresAtMonth: null }] };
  assert.equal(previewAnnexationOffer(alliedTarget, proposer, target).error.reason, "isolation");
  const supportedTarget = { ...state, supportContracts: [{ requestId: "outside-support", requesterFactionId: target,
    providerFactionId: rival, gold: 100, food: 0, status: "accepted", requestedAtMonth: 1, expiresAtMonth: 20 }] };
  assert.equal(previewAnnexationOffer(supportedTarget, proposer, target).error.reason, "isolation");

  const battling = { ...state, battle: { id: "battle-1" } };
  assert.equal(previewAnnexationOffer(battling, proposer, target).error.reason, "phase");
  const awaitingDecision = { ...state, pendingDecision: {} };
  assert.equal(previewAnnexationOffer(awaitingDecision, proposer, target).error.reason, "phase");

  const targetGeneral = Object.values(state.generals).find((general) => general.factionId === target
    && (general.status === undefined || general.status === "active"));
  const brokenReferences = { ...state, generals: { ...state.generals,
    [targetGeneral.id]: { ...targetGeneral, cityId: "missing-city" } } };
  const brokenReferencesSnapshot = structuredClone(brokenReferences);
  const invalid = stepGame(brokenReferences, { type: "requestAnnexation", offerId, targetFactionId: target }, createRng(5));
  assert.equal(invalid.ok, false);
  assert.equal(invalid.error.reason, "references");
  assert.deepEqual(brokenReferences, brokenReferencesSnapshot);

  const missingCapital = { ...state, factions: { ...state.factions,
    [target]: { ...state.factions[target], capitalCityId: "missing-city" } } };
  assert.equal(previewAnnexationOffer(missingCapital, proposer, target).error.reason, "references");

  const belowThreshold = { ...state, cities: Object.fromEntries(Object.values(state.cities).map((city) => {
    if (city.factionId === proposer) return [city.id, { ...city, troops: 0, development: 0, commerce: 0, isSupplied: false }];
    if (city.factionId === target) return [city.id, { ...city, troops: 30_000, development: 100, commerce: 100, isSupplied: true }];
    return [city.id, city];
  })) };
  assert.equal(previewAnnexationOffer(belowThreshold, proposer, target).error.reason, "power");
});

test("annexing the final rival city immediately evaluates the campaign outcome", () => {
  const initial = annexationState();
  const cities = Object.fromEntries(Object.values(initial.cities).map((city) => [city.id, city.factionId === target
    ? city : { ...city, factionId: proposer, governorGeneralId: null, delegationPolicy: null }]));
  const factions = Object.fromEntries(Object.entries(initial.factions).map(([id, faction]) => [id, id === proposer || id === target
    ? faction : { ...faction, capitalCityId: null, delegatedCityIds: [] }]));
  const endgame = { ...initial, cities, factions };
  const requested = request(endgame);
  assert.equal(requested.ok, true, JSON.stringify(requested.error));
  const accepted = stepGame(activeAs(requested.nextState, target),
    { type: "respondAnnexation", offerId, response: "accept" }, requested.nextRng);
  assert.equal(accepted.ok, true, JSON.stringify(accepted.error));
  assert.equal(accepted.nextState.phase, "ended");
  assert.equal(accepted.nextState.campaignOutcome.result, "victory");
  assert.ok(accepted.events.some((event) => event.type === "campaignEnded" && event.result === "victory"));
});

test("legacy local campaigns keep annexation disabled", () => {
  const local = createInitialState({ ...scenario, campaignRules: { ...scenario.campaignRules, strategy: "local" } }, proposer);
  assert.equal(local.annexationRulesVersion, undefined);
  assert.equal(local.annexationOffers, undefined);
  assert.ok(!listLegalCommands(local, proposer).some((command) => command.type === "requestAnnexation"));
});
