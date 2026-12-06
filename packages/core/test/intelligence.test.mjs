import assert from "node:assert/strict";
import test from "node:test";
import { observeAiActionForFaction } from "../../../dist/packages/core/src/intelligence.js";
import { stepGame } from "../../../dist/packages/core/src/game.js";
import { createRng } from "../../../dist/packages/core/src/rng.js";
import { createInitialState } from "../../../dist/packages/core/src/state.js";
import { readCampaignCatalog } from "../../../dist/packages/data/src/catalog-node.js";

const scenario = (await readCampaignCatalog()).get("scen_guandu_realm_200").scenario;
const observer = "fac_cao";
const subject = "fac_yuan";

function stateWithIntellect(intellect) {
  const state = createInitialState(scenario, observer);
  const rulerId = state.factions[observer].rulerGeneralId;
  return {
    ...state,
    diplomacy: [],
    factions: { ...state.factions, [observer]: { ...state.factions[observer], activeAdvisorId: null } },
    generals: { ...state.generals, [rulerId]: { ...state.generals[rulerId], stats: { ...state.generals[rulerId].stats, intellect } } },
  };
}

function stateWithAdvisor(intellect, advisorStyle) {
  const state = stateWithIntellect(intellect);
  const advisorId = "gen_guojia";
  return {
    ...state,
    factions: { ...state.factions, [observer]: { ...state.factions[observer], activeAdvisorId: advisorId } },
    generals: { ...state.generals, [advisorId]: {
      ...state.generals[advisorId], advisorStyle, stats: { ...state.generals[advisorId].stats, intellect },
    } },
  };
}

function distances(state, origin) {
  const result = new Map([[origin, 0]]);
  const queue = [origin];
  for (let index = 0; index < queue.length; index += 1) {
    const cityId = queue[index];
    for (const next of state.cities[cityId].adjacentCityIds) {
      if (!result.has(next)) {
        result.set(next, result.get(cityId) + 1);
        queue.push(next);
      }
    }
  }
  return result;
}

function farEnemyCity(state) {
  const observerCities = Object.values(state.cities).filter((city) => city.factionId === observer).map((city) => city.id);
  return Object.values(state.cities).find((city) => city.factionId === subject
    && Math.min(...observerCities.map((cityId) => distances(state, cityId).get(city.id) ?? Infinity)) > 2)?.id;
}

function enemyCityAtDistance(state, maximumDistance) {
  const observerCities = Object.values(state.cities).filter((city) => city.factionId === observer).map((city) => city.id);
  return Object.values(state.cities).find((city) => city.factionId === subject
    && Math.min(...observerCities.map((cityId) => distances(state, cityId).get(city.id) ?? Infinity)) === maximumDistance)?.id;
}

test("new realm intelligence is versioned and legacy/local rules remain disabled", () => {
  const current = createInitialState(scenario, observer);
  const legacy = createInitialState(scenario, observer, undefined, undefined, true, 4, 1, 1, 1, 1, 1, 0);
  assert.equal(current.intelligenceRulesVersion, 1);
  assert.equal(legacy.intelligenceRulesVersion, undefined);
  assert.deepEqual(observeAiActionForFaction(legacy, subject, observer, [
    { type: "troopsRecruited", factionId: subject, cityId: "city_ye", count: 1_000, goldSpent: 1_000, foodSpent: 2_000 },
  ]), []);
});

test("observed buildup uses road visibility, explains uncertainty, and ignores hidden intent", () => {
  const state = stateWithIntellect(100);
  const observedEvent = {
    type: "troopsRecruited", factionId: subject, cityId: "city_ye", count: 1_000, goldSpent: 1_000, foodSpent: 2_000,
  };
  const observed = observeAiActionForFaction(state, subject, observer, [observedEvent]);
  assert.equal(observed.length, 1);
  const [report] = observed;
  assert.equal(report.evidenceKind, "garrison-buildup");
  assert.equal(report.assessmentKind, "possible-march");
  assert.ok(report.confidence < 89);
  assert.equal(report.expiresAtMonth, report.observedAtMonth + 3);
  assert.ok(report.rationale.includes("within-two-hops"));
  assert.ok(report.rationale.includes("garrison-increase"));
  assert.ok(report.alternatives.length >= 2);
  assert.ok(report.predictedTargetCityIds.length > 0);
  assert.ok(report.predictedTargetCityIds.every((cityId) => state.cities[cityId].factionId === observer));
  assert.equal("intent" in report, false);

  const hiddenVariant = observeAiActionForFaction(state, subject, observer, [{ ...observedEvent, secretIntent: "attack-xuchang" }]);
  assert.deepEqual(hiddenVariant, observed);
  assert.doesNotMatch(JSON.stringify(hiddenVariant), /secretIntent|attack-xuchang/);

  const distantCityId = farEnemyCity(state);
  assert.ok(distantCityId, "scenario should contain an enemy city outside the two-hop observation range");
  const unseen = observeAiActionForFaction(state, subject, observer, [{ ...observedEvent, cityId: distantCityId }]);
  assert.deepEqual(unseen, []);

  const boundaryCityId = enemyCityAtDistance(state, 2);
  assert.ok(boundaryCityId, "scenario should contain an enemy city at the two-hop boundary");
  assert.equal(observeAiActionForFaction(state, subject, observer, [{ ...observedEvent, cityId: boundaryCityId }]).length, 1);
});

test("diplomatic evidence is public to a party and intellect anchors interpolate at boundaries", () => {
  const event = {
    type: "diplomacySucceeded", factionId: subject, targetFactionId: observer, objective: "truce",
    relationStatus: "truce", expiresAtMonth: null, roll: 1, successChance: 80, goldSpent: 200,
  };
  const confidences = new Map();
  for (const intellect of [79, 80, 84, 85, 92, 95]) {
    const state = stateWithIntellect(intellect);
    const reports = observeAiActionForFaction(state, subject, observer, [event]);
    assert.equal(reports.length, 1);
    const [report] = reports;
    assert.equal(report.evidenceKind, "public-diplomacy");
    assert.equal(report.assessmentKind, "possible-diplomatic-pressure");
    assert.ok(report.rationale.includes("public-diplomacy-event"));
    assert.equal(report.relatedFactionIds.includes(observer), true);
    confidences.set(intellect, report.confidence);
  }
  assert.deepEqual([...confidences], [[79, 42], [80, 46], [84, 53], [85, 56], [92, 69], [95, 78]]);

  const supply = observeAiActionForFaction(stateWithIntellect(85), subject, observer, [{
    type: "supportFulfilled", requestId: "food-support-1", providerFactionId: subject, requesterFactionId: observer,
    gold: 0, food: 4_000, debtRepaid: 0, debtAdded: 0,
  }]);
  assert.equal(supply.length, 1);
  assert.equal(supply[0].evidenceKind, "food-support-delivery");
  assert.equal(supply[0].foodCount, 4_000);
  assert.equal(supply[0].assessmentKind, "supply-transfer-observed");
  assert.equal(supply[0].confidence, 100);
  assert.equal(supply[0].expiresAtMonth, undefined);
  assert.deepEqual(supply[0].predictedTargetCityIds, []);
  assert.ok(supply[0].rationale.includes("food-support"));
});

test("adviser style changes plausible interpretations and matching confidence", () => {
  const evidence = {
    type: "troopsRecruited", factionId: subject, cityId: "city_ye", count: 1_000, goldSpent: 1_000, foodSpent: 2_000,
  };
  const offensive = observeAiActionForFaction(stateWithAdvisor(85, "offensive"), subject, observer, [evidence])[0];
  const defensive = observeAiActionForFaction(stateWithAdvisor(85, "defensive"), subject, observer, [evidence])[0];
  const domestic = observeAiActionForFaction(stateWithAdvisor(85, "domestic"), subject, observer, [evidence])[0];
  assert.ok(offensive.rationale.includes("adviser-style-match"));
  assert.ok(defensive.rationale.includes("adviser-style-match"));
  assert.equal(domestic.rationale.includes("adviser-style-match"), false);
  assert.ok(offensive.confidence > domestic.confidence);
  assert.notDeepEqual(offensive.alternatives, defensive.alternatives);
  assert.notDeepEqual(domestic.alternatives, defensive.alternatives);

  const negotiation = {
    type: "diplomacySucceeded", factionId: subject, targetFactionId: observer, objective: "truce",
    relationStatus: "truce", expiresAtMonth: null, roll: 1, successChance: 80, goldSpent: 200,
  };
  const diplomatic = observeAiActionForFaction(stateWithAdvisor(85, "diplomatic"), subject, observer, [negotiation])[0];
  const balanced = observeAiActionForFaction(stateWithAdvisor(85, "balanced"), subject, observer, [negotiation])[0];
  assert.ok(diplomatic.rationale.includes("adviser-style-match"));
  assert.equal(diplomatic.confidence, balanced.confidence + 3);
  assert.notDeepEqual(diplomatic.alternatives, balanced.alternatives);
});

test("transport and a nearby march are distinguished as movement evidence", () => {
  const state = stateWithIntellect(85);
  const transfer = observeAiActionForFaction(state, subject, observer, [{
    type: "troopsTransported", factionId: subject, sourceCityId: "city_nanpi", targetCityId: "city_ye", count: 2_000,
  }]);
  assert.equal(transfer.length, 1);
  assert.equal(transfer[0].evidenceKind, "troop-transfer");
  assert.equal(transfer[0].sourceCityId, "city_nanpi");
  assert.equal(transfer[0].targetCityId, "city_ye");
  assert.ok(transfer[0].rationale.includes("troop-transfer"));

  const march = observeAiActionForFaction(state, subject, observer, [{
    type: "battleStarted", battleId: "battle-visible", sourceCityId: "city_ye", targetCityId: "city_luoyang",
    attackerFactionId: subject, defenderFactionId: observer, attackerGeneralId: "gen_zhanghe", defenderTroops: 1_000,
    attackerTroops: 5_000,
  }]);
  assert.equal(march.length, 1);
  assert.equal(march[0].assessmentKind, "march-observed");
  assert.equal(march[0].confidence, 100);
  assert.equal(march[0].expiresAtMonth, undefined);
});

test("AI actions record observable reports without consuming extra RNG", () => {
  const state = createInitialState(scenario, observer);
  const rng = createRng(420);
  const result = stepGame(state, {
    type: "aiAction", factionId: subject,
    command: { type: "recruitTroops", cityId: "city_ye", count: 1_000 },
  }, rng);
  assert.equal(result.ok, true, JSON.stringify(result.error));
  const recruitment = result.events.find((event) => event.type === "troopsRecruited");
  const report = result.events.find((event) => event.type === "intelligenceReportRecorded");
  assert.ok(recruitment);
  assert.ok(report);
  assert.equal(report.report.sourceEventType, "troopsRecruited");
  assert.deepEqual(result.nextRng, rng);

  const legacy = createInitialState(scenario, observer, undefined, undefined, true, 4, 1, 1, 1, 1, 1, 0);
  const legacyResult = stepGame(legacy, {
    type: "aiAction", factionId: subject,
    command: { type: "recruitTroops", cityId: "city_ye", count: 1_000 },
  }, rng);
  assert.equal(legacyResult.ok, true, JSON.stringify(legacyResult.error));
  assert.equal(legacyResult.events.some((event) => event.type === "intelligenceReportRecorded"), false);
  assert.deepEqual(legacyResult.nextRng, rng);

  const supportState = {
    ...createInitialState(scenario, observer),
    diplomacy: [{ factionA: observer, factionB: subject, status: "allied", expiresAtMonth: null }],
    supportContracts: [{
      requestId: "observable-food-support", requesterFactionId: observer, providerFactionId: subject,
      gold: 0, food: 4_000, status: "accepted", requestedAtMonth: 2_400, expiresAtMonth: 2_403, acceptedAtMonth: 2_400,
    }],
  };
  const fulfilled = stepGame(supportState, {
    type: "aiAction", factionId: subject, command: { type: "fulfillSupport", requestId: "observable-food-support" },
  }, rng);
  assert.equal(fulfilled.ok, true, JSON.stringify(fulfilled.error));
  const transferReport = fulfilled.events.find((event) => event.type === "intelligenceReportRecorded");
  assert.equal(transferReport?.report.evidenceKind, "food-support-delivery");
  assert.equal(transferReport?.report.foodCount, 4_000);
  assert.deepEqual(fulfilled.nextRng, rng);
});
