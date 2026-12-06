import assert from "node:assert/strict";
import test from "node:test";
import { createInitialState } from "../../../dist/packages/core/src/state.js";
import { createRng } from "../../../dist/packages/core/src/rng.js";
import { readCampaignCatalog } from "../../../dist/packages/data/src/catalog-node.js";
import { pairKey } from "../../../dist/packages/core/src/relations.js";
import { requestCooperation } from "../../../dist/packages/core/src/cooperation-contracts.js";
import { evaluateFactionThreat } from "../../../dist/packages/core/src/diplomacy.js";
import {
  canProposeAntiHegemonyRenewal,
  isAntiHegemonyNonAggressionActive,
  previewAntiHegemonyInvitation,
  reconcileAntiHegemonyContracts,
} from "../../../dist/packages/core/src/anti-hegemony-contracts.js";
import { listLegalCommands, stepGame } from "../../../dist/packages/core/src/game.js";

const proposer = "fac_liu_bei";
const invitee = "fac_sun_quan";
const target = "fac_cao";
const scenario = (await readCampaignCatalog()).get("scen_red_cliffs_realm_208").scenario;

function setRelation(relations, left, right, status, expiresAtMonth = null) {
  return [...relations.filter((relation) => pairKey(relation.factionA, relation.factionB) !== pairKey(left, right)),
    { factionA: left, factionB: right, status, expiresAtMonth }];
}

function threatState() {
  const initial = createInitialState(scenario, proposer);
  let diplomacy = initial.diplomacy;
  diplomacy = setRelation(diplomacy, proposer, invitee, "neutral");
  diplomacy = setRelation(diplomacy, proposer, target, "neutral");
  diplomacy = setRelation(diplomacy, invitee, target, "neutral");
  return {
    ...initial,
    factions: { ...initial.factions, [target]: { ...initial.factions[target], recentAggression: 6, reputation: 0 } },
    cities: Object.fromEntries(Object.entries(initial.cities).map(([id, city]) => [id,
      city.factionId === target ? { ...city, troops: 30_000 } : city])),
    diplomacy,
  };
}

function activeAs(state, factionId) {
  return { ...state, phase: "strategy", activeFactionId: factionId, battle: null, pendingEventId: null, pendingDecision: null };
}

function freshDiplomacyActions(state) {
  return {
    ...state,
    factions: Object.fromEntries(Object.entries(state.factions).map(([id, faction]) => [id, { ...faction, diplomacyUsedThisTurn: false }])),
    cities: Object.fromEntries(Object.entries(state.cities).map(([id, city]) => [id,
      city.actionPoints === undefined ? city : { ...city, actionPoints: 5, actionHistoryThisTurn: [], actedThisTurn: false }])),
  };
}

function dateAt(absoluteMonth) {
  const zeroBased = absoluteMonth - 1;
  return { year: Math.floor(zeroBased / 12), month: zeroBased % 12 + 1 };
}

function inviteAndJoin(state = threatState()) {
  const invitationId = "anti-hegemony-test-invitation";
  const invitation = stepGame(state, { type: "inviteAntiHegemony", invitationId, inviteeFactionId: invitee, targetFactionId: target }, createRng(17));
  assert.equal(invitation.ok, true, JSON.stringify(invitation.error));
  const accepted = stepGame(activeAs(invitation.nextState, invitee),
    { type: "respondAntiHegemonyInvitation", invitationId, response: "accept" }, invitation.nextRng);
  assert.equal(accepted.ok, true, JSON.stringify(accepted.error));
  return { initial: state, invitation, accepted };
}

test("a shared threat forms a time-limited coalition without changing pairwise diplomacy or starting a war", () => {
  const initial = threatState();
  assert.equal(initial.antiHegemonyRulesVersion, 1);
  assert.ok(evaluateFactionThreat(initial, proposer, target).score >= 65);
  assert.ok(evaluateFactionThreat(initial, invitee, target).score >= 65);
  assert.equal(previewAntiHegemonyInvitation(initial, proposer, invitee, target).available, true);
  assert.ok(listLegalCommands(initial, proposer).some((command) => command.type === "inviteAntiHegemony"
    && command.inviteeFactionId === invitee && command.targetFactionId === target));

  const { accepted } = inviteAndJoin(initial);
  const coalition = accepted.nextState.antiHegemonyCoalitions[0];
  assert.equal(coalition.status, "active");
  assert.equal(coalition.leaderFactionId, proposer);
  assert.deepEqual(coalition.memberFactionIds, [proposer, invitee]);
  assert.equal(coalition.expiresAtMonth, initial.year * 12 + initial.month + 12);
  assert.equal(accepted.nextState.diplomacy.find((relation) => pairKey(relation.factionA, relation.factionB) === pairKey(proposer, invitee)).status, "neutral");
  assert.equal(accepted.nextState.diplomacy.find((relation) => pairKey(relation.factionA, relation.factionB) === pairKey(proposer, target)).status, "neutral");
  assert.equal(accepted.nextState.diplomacy.find((relation) => pairKey(relation.factionA, relation.factionB) === pairKey(invitee, target)).status, "neutral");
  assert.ok(!accepted.events.some((event) => event.type === "hostilityDeclared"));
  assert.equal(isAntiHegemonyNonAggressionActive(accepted.nextState, proposer, invitee), true);
});

test("an anti-hegemony pact hides alliance breaking and rejects stale attempts without mutation", () => {
  const { accepted } = inviteAndJoin();
  const state = activeAs(freshDiplomacyActions({ ...accepted.nextState,
    diplomacy: setRelation(accepted.nextState.diplomacy, proposer, invitee, "allied"),
  }), proposer);
  const rng = createRng(23);
  const stateBefore = structuredClone(state);
  const rngBefore = structuredClone(rng);

  assert.equal(isAntiHegemonyNonAggressionActive(state, proposer, invitee), true);
  assert.ok(!listLegalCommands(state, proposer).some((command) => command.type === "breakAlliance"
    && command.targetFactionId === invitee));

  const rejected = stepGame(state, { type: "breakAlliance", targetFactionId: invitee }, rng);
  assert.equal(rejected.ok, false);
  assert.deepEqual(rejected.error, { code: "anti-hegemony-contract-unavailable", reason: "relationship" });
  assert.deepEqual(state, stateBefore);
  assert.deepEqual(rng, rngBefore);
});

test("direct hostility and a live truce both block an invitation", () => {
  const state = threatState();
  const hostilePair = { ...state, diplomacy: setRelation(state.diplomacy, proposer, invitee, "hostile") };
  assert.deepEqual(previewAntiHegemonyInvitation(hostilePair, proposer, invitee, target), {
    available: false, error: { code: "anti-hegemony-contract-unavailable", reason: "relationship" },
  });
  const activeTruce = { ...state, diplomacy: setRelation(state.diplomacy, proposer, invitee, "neutral", state.year * 12 + state.month + 3) };
  assert.deepEqual(previewAntiHegemonyInvitation(activeTruce, proposer, invitee, target), {
    available: false, error: { code: "anti-hegemony-contract-unavailable", reason: "relationship" },
  });
});

test("rejecting an invitation preserves bilateral relations and starts a pair cooldown", () => {
  const initial = threatState();
  const invitationId = "anti-hegemony-rejected-invitation";
  const invited = stepGame(initial, { type: "inviteAntiHegemony", invitationId,
    inviteeFactionId: invitee, targetFactionId: target }, createRng(19));
  assert.equal(invited.ok, true, JSON.stringify(invited.error));
  const rejected = stepGame(activeAs(invited.nextState, invitee),
    { type: "respondAntiHegemonyInvitation", invitationId, response: "reject" }, invited.nextRng);
  assert.equal(rejected.ok, true, JSON.stringify(rejected.error));
  assert.equal(rejected.nextState.antiHegemonyInvitations[0].status, "rejected");
  assert.equal(rejected.nextState.antiHegemonyInvitations[0].closedAtMonth, initial.year * 12 + initial.month);
  assert.deepEqual(rejected.nextState.antiHegemonyCoalitions, []);
  assert.deepEqual(rejected.nextState.diplomacy, initial.diplomacy);
  assert.deepEqual(previewAntiHegemonyInvitation(activeAs(rejected.nextState, proposer), proposer, invitee, target), {
    available: false, error: { code: "anti-hegemony-contract-unavailable", reason: "cooldown" },
  });
});

test("coalition membership does not grant P3A eligibility or permit member hostility", () => {
  const { accepted } = inviteAndJoin();
  const state = accepted.nextState;
  const readyState = freshDiplomacyActions(state);
  const declineAllianceBreak = stepGame(activeAs(readyState, proposer), { type: "declareHostility", targetFactionId: invitee }, accepted.nextRng);
  assert.equal(declineAllianceBreak.ok, false);
  assert.equal(declineAllianceBreak.error.code, "hostility-unavailable");

  const targeted = freshDiplomacyActions({ ...state,
    diplomacy: setRelation(setRelation(state.diplomacy, proposer, target, "hostile"), invitee, target, "hostile"),
  });
  assert.ok(!listLegalCommands(targeted, proposer).some((command) => command.type === "requestCooperation"
    && command.providerFactionId === invitee && command.targetFactionId === target));
  const unsupported = stepGame(activeAs(targeted, proposer), { type: "requestCooperation", operationId: "coalition-is-not-alliance",
    providerFactionId: invitee, targetFactionId: target, requesterTargetCityId: "city_xiangyang" }, accepted.nextRng);
  assert.equal(unsupported.ok, false);
  assert.deepEqual(unsupported.error, { code: "cooperation-request-unavailable", reason: "relationship" });
});

test("a coalition target can have only one active P3A operation, including after a member leaves", () => {
  const members = [proposer, invitee, "fac_liu_zhang", "fac_zhang_lu"];
  const initial = createInitialState(scenario, proposer);
  let diplomacy = initial.diplomacy;
  for (const member of members) diplomacy = setRelation(diplomacy, member, target, "hostile");
  diplomacy = setRelation(diplomacy, proposer, invitee, "allied");
  diplomacy = setRelation(diplomacy, members[2], members[3], "allied");
  const targetCityIds = Object.values(initial.cities).filter((city) => city.factionId === target).map((city) => city.id);
  assert.ok(targetCityIds.length >= 2);
  const coalitionId = "anti-hegemony-operation-guard";
  const state = { ...initial, diplomacy, antiHegemonyCoalitions: [{ coalitionId, leaderFactionId: proposer,
    targetFactionId: target, memberFactionIds: members, formedAtMonth: initial.year * 12 + initial.month,
    expiresAtMonth: initial.year * 12 + initial.month + 12, status: "active" }] };
  const marchTo = (targetCityId) => ({ type: "march", sourceCityId: "unused-source", targetCityId,
    generalId: "unused-general", troops: 1_000 });
  const first = requestCooperation(state, "first-coalition-operation", invitee, target, targetCityIds[0], createRng(23),
    [marchTo(targetCityIds[0])], [marchTo(targetCityIds[1])]);
  assert.equal(first.ok, true, JSON.stringify(first.error));
  assert.equal(first.nextState.cooperationOperations[0].antiHegemonyCoalitionId, coalitionId);

  const secondRequester = members[2];
  const secondProvider = members[3];
  const attempt = (currentState) => requestCooperation({ ...currentState, activeFactionId: secondRequester,
    factions: { ...currentState.factions,
      [secondRequester]: { ...currentState.factions[secondRequester], diplomacyUsedThisTurn: false },
      [secondProvider]: { ...currentState.factions[secondProvider], diplomacyUsedThisTurn: false },
    } }, "second-coalition-operation", secondProvider, target, targetCityIds[1], createRng(23),
  [marchTo(targetCityIds[1])], [marchTo(targetCityIds[0])]);
  const duplicate = attempt(first.nextState);
  assert.equal(duplicate.ok, false);
  assert.deepEqual(duplicate.error, { code: "cooperation-request-unavailable", reason: "active-operation" });

  const leftCoalition = { ...first.nextState, antiHegemonyCoalitions: [{ ...state.antiHegemonyCoalitions[0], status: "dissolved" }] };
  const afterLeave = attempt(leftCoalition);
  assert.equal(afterLeave.ok, false);
  assert.deepEqual(afterLeave.error, { code: "cooperation-request-unavailable", reason: "active-operation" });
});

test("renewal needs every member, then expiry removes non-aggression at the exact boundary", () => {
  const { accepted } = inviteAndJoin();
  const formed = accepted.nextState;
  const coalition = formed.antiHegemonyCoalitions[0];
  const beforeExpiry = { ...formed, ...dateAt(coalition.expiresAtMonth - 3),
    factions: Object.fromEntries(Object.entries(formed.factions).map(([id, faction]) => [id, { ...faction, diplomacyUsedThisTurn: false }])),
    cities: Object.fromEntries(Object.entries(formed.cities).map(([id, city]) => [id, { ...city, actionPoints: 5, actionHistoryThisTurn: [] }])),
  };
  assert.equal(canProposeAntiHegemonyRenewal(activeAs(beforeExpiry, proposer), coalition.coalitionId), true);
  const proposed = stepGame(activeAs(beforeExpiry, proposer),
    { type: "proposeAntiHegemonyRenewal", renewalId: "renewal-one", coalitionId: coalition.coalitionId }, accepted.nextRng);
  assert.equal(proposed.ok, true, JSON.stringify(proposed.error));
  const voted = stepGame(activeAs(proposed.nextState, invitee),
    { type: "respondAntiHegemonyRenewal", renewalId: "renewal-one", response: "accept" }, proposed.nextRng);
  assert.equal(voted.ok, true, JSON.stringify(voted.error));
  const renewed = voted.nextState.antiHegemonyCoalitions[0];
  assert.equal(renewed.expiresAtMonth, (coalition.expiresAtMonth - 3) + 12);
  assert.equal(voted.nextState.antiHegemonyRenewals[0].status, "accepted");

  const boundary = { ...voted.nextState, ...dateAt(renewed.expiresAtMonth) };
  const reconciled = reconcileAntiHegemonyContracts({ ok: true, nextState: boundary, nextRng: voted.nextRng, events: [] });
  assert.equal(reconciled.nextState.antiHegemonyCoalitions[0].status, "expired");
  assert.equal(isAntiHegemonyNonAggressionActive(reconciled.nextState, proposer, invitee), false);
  assert.ok(reconciled.events.some((event) => event.type === "antiHegemonyCoalitionClosed" && event.reason === "expired"));
});

test("leader or target elimination dissolves the active coalition immediately", () => {
  const { accepted } = inviteAndJoin();
  const formed = accepted.nextState;
  const leaderLoss = { ...formed, factions: { ...formed.factions, [proposer]: { ...formed.factions[proposer], capitalCityId: null } } };
  const leaderClosed = reconcileAntiHegemonyContracts({ ok: true, nextState: leaderLoss, nextRng: accepted.nextRng, events: [] });
  assert.equal(leaderClosed.nextState.antiHegemonyCoalitions[0].closeReason, "leader-eliminated");

  const targetLoss = { ...formed, factions: { ...formed.factions, [target]: { ...formed.factions[target], capitalCityId: null } } };
  const targetClosed = reconcileAntiHegemonyContracts({ ok: true, nextState: targetLoss, nextRng: accepted.nextRng, events: [] });
  assert.equal(targetClosed.nextState.antiHegemonyCoalitions[0].closeReason, "target-eliminated");
});
