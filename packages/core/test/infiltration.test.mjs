import assert from "node:assert/strict";
import test from "node:test";
import { createRng, nextInt } from "../../../dist/packages/core/src/rng.js";
import { createInitialState } from "../../../dist/packages/core/src/state.js";
import { listLegalCommands, previewPlantInfiltration, stepGame } from "../../../dist/packages/core/src/game.js";
import { infiltrationForBattle, reconcileInfiltrationState } from "../../../dist/packages/core/src/infiltration.js";
import { readCampaignCatalog } from "../../../dist/packages/data/src/catalog-node.js";

const scenario = (await readCampaignCatalog()).get("scen_red_cliffs_realm_208").scenario;
const actor = "fac_cao";

function seedForRange(minimum, maximum) {
  for (let seed = 0; seed < 100_000; seed += 1) {
    const roll = nextInt(createRng(seed), 1, 100).value;
    if (roll >= minimum && roll <= maximum) return seed;
  }
  throw new Error(`No seed found for roll range ${minimum}..${maximum}.`);
}

function setup({ morale = 30, loyalty = 50, isKnown = true } = {}) {
  const initial = createInitialState(scenario, actor);
  const targetCity = Object.values(initial.cities).find((city) => city.factionId !== actor
    && city.troops > 0 && city.adjacentCityIds.some((adjacentId) => initial.cities[adjacentId]?.factionId === actor)
    && Object.values(initial.generals).some((general) => general.cityId === city.id
      && general.factionId === city.factionId && general.status !== "captured" && general.status !== "dead"));
  assert.ok(targetCity, "campaign should have an adjacent hostile city with an active garrison general");
  const targetGeneral = Object.values(initial.generals).find((general) => general.cityId === targetCity.id
    && general.factionId === targetCity.factionId && general.status !== "captured" && general.status !== "dead");
  const sourceCityId = targetCity.adjacentCityIds.find((cityId) => initial.cities[cityId]?.factionId === actor
    && Object.values(initial.generals).some((general) => general.cityId === cityId
      && general.factionId === actor && general.status !== "captured" && general.status !== "dead" && !general.actedThisTurn));
  assert.ok(targetGeneral);
  assert.ok(sourceCityId, "adjacent source city should have a ready general");
  const sourceGeneral = Object.values(initial.generals).find((general) => general.cityId === sourceCityId
    && general.factionId === actor && general.status !== "captured" && general.status !== "dead" && !general.actedThisTurn);
  assert.ok(sourceGeneral);
  const relationMatches = (relation) => [relation.factionA, relation.factionB].includes(actor)
    && [relation.factionA, relation.factionB].includes(targetCity.factionId);
  const state = {
    ...initial,
    diplomacy: [...initial.diplomacy.filter((relation) => !relationMatches(relation)), {
      factionA: actor, factionB: targetCity.factionId, status: "hostile", expiresAtMonth: null,
    }],
    factions: { ...initial.factions, [actor]: { ...initial.factions[actor], gold: 5_000,
      diplomacyUsedThisTurn: false } },
    cities: {
      ...initial.cities,
      [targetCity.id]: { ...targetCity, morale, actionPoints: 5, actionHistoryThisTurn: [], actedThisTurn: false },
      [sourceCityId]: { ...initial.cities[sourceCityId], troops: Math.max(10_000, initial.cities[sourceCityId].troops),
        actionPoints: 5, actionHistoryThisTurn: [], actedThisTurn: false },
      [initial.factions[actor].capitalCityId]: { ...initial.cities[initial.factions[actor].capitalCityId],
        actionPoints: 5, actionHistoryThisTurn: [], actedThisTurn: false },
    },
    generals: { ...initial.generals, [targetGeneral.id]: { ...targetGeneral, loyalty, isKnown } },
  };
  return { state, targetCityId: targetCity.id, targetFactionId: targetCity.factionId,
    targetGeneralId: targetGeneral.id, sourceCityId, sourceGeneralId: sourceGeneral.id };
}

function plant(state, targetCityId, minimumRoll, maximumRoll) {
  const preview = previewPlantInfiltration(state, targetCityId);
  assert.equal(preview.available, true, JSON.stringify(preview.error));
  const result = stepGame(state, { type: "plantInfiltration", targetCityId }, createRng(seedForRange(minimumRoll, maximumRoll)));
  assert.equal(result.ok, true, JSON.stringify(result.error));
  return result;
}

test("infiltration requires a visible, vulnerable, hostile adjacent garrison", () => {
  const { state, targetCityId, targetGeneralId } = setup();
  const command = { type: "plantInfiltration", targetCityId };
  assert.equal(state.infiltrationRulesVersion, 1);
  assert.equal(previewPlantInfiltration(state, targetCityId).available, true);
  assert.ok(listLegalCommands(state, actor).some((entry) => JSON.stringify(entry) === JSON.stringify(command)));
  assert.equal(previewPlantInfiltration({ ...state, cities: { ...state.cities,
    [targetCityId]: { ...state.cities[targetCityId], morale: 41 } } }, targetCityId).error.reason, "vulnerability");
  assert.equal(previewPlantInfiltration({ ...state, generals: { ...state.generals,
    [targetGeneralId]: { ...state.generals[targetGeneralId], loyalty: 56 } } }, targetCityId).error.reason, "vulnerability");
  assert.equal(previewPlantInfiltration({ ...state, generals: { ...state.generals,
    [targetGeneralId]: { ...state.generals[targetGeneralId], isKnown: false } } }, targetCityId).error.reason, "vulnerability");
  assert.equal(previewPlantInfiltration({ ...state, infiltrationRulesVersion: undefined }, targetCityId).error.reason, "rules");
});

test("successful infiltration charges once, stores a timed operation, and blocks retries", () => {
  const { state, targetCityId } = setup();
  const preview = previewPlantInfiltration(state, targetCityId);
  const result = plant(state, targetCityId, 1, preview.successChance);
  assert.equal(result.nextRng.cursor, 1);
  assert.equal(result.nextState.factions[actor].gold, state.factions[actor].gold - 200);
  assert.equal(result.nextState.factions[actor].diplomacyUsedThisTurn, true);
  const capitalId = state.factions[actor].capitalCityId;
  assert.equal(result.nextState.cities[capitalId].actionPoints, state.cities[capitalId].actionPoints - 3);
  assert.equal(result.nextState.infiltrationOperations.length, 1);
  assert.equal(result.nextState.infiltrationOperations[0].expiresAtMonth, preview.expiresAtMonth);
  assert.equal(result.nextState.infiltrationCooldowns[0].retryAfterMonth, preview.retryAfterMonth);
  assert.equal(result.events[0].type, "infiltrationResolved");
  assert.equal(result.events[0].outcome, "planted");
  assert.equal(previewPlantInfiltration(result.nextState, targetCityId).error.reason, "active-operation");
});

test("failed and exposed attempts consume one draw, set cooldown, and charge reputation only on exposure", () => {
  const failedSetup = setup();
  const failedPreview = previewPlantInfiltration(failedSetup.state, failedSetup.targetCityId);
  const failed = plant(failedSetup.state, failedSetup.targetCityId,
    failedPreview.successChance + failedPreview.exposureChance + 1, 100);
  assert.equal(failed.nextRng.cursor, 1);
  assert.equal(failed.nextState.infiltrationOperations.length, 0);
  assert.equal(failed.nextState.infiltrationCooldowns.length, 1);
  assert.equal(failed.events[0].outcome, "failed");
  assert.equal(failed.nextState.factions[actor].reputation, failedSetup.state.factions[actor].reputation);

  const exposedSetup = setup();
  const exposedPreview = previewPlantInfiltration(exposedSetup.state, exposedSetup.targetCityId);
  const exposed = plant(exposedSetup.state, exposedSetup.targetCityId,
    exposedPreview.successChance + 1, exposedPreview.successChance + exposedPreview.exposureChance);
  assert.equal(exposed.events[0].outcome, "exposed");
  assert.equal(exposed.events[0].reputationCost, 8);
  assert.equal(exposed.nextState.factions[actor].reputation, (exposedSetup.state.factions[actor].reputation ?? 60) - 8);
  assert.equal(previewPlantInfiltration(exposed.nextState, exposedSetup.targetCityId).error.reason, "cooldown");
});

test("a planted operation affects only its march, survives rejected marches, and stays exhausted after retreat", () => {
  const { state, targetCityId, sourceCityId, sourceGeneralId } = setup();
  const preview = previewPlantInfiltration(state, targetCityId);
  const planted = plant(state, targetCityId, 1, preview.successChance);
  const operationId = planted.nextState.infiltrationOperations[0].operationId;
  const unrelatedCityId = Object.values(state.cities).find((city) => city.id !== targetCityId)?.id;
  assert.equal(infiltrationForBattle(planted.nextState, actor, unrelatedCityId), undefined);
  const rejected = stepGame(planted.nextState, { type: "march", sourceCityId, targetCityId,
    generalId: sourceGeneralId, troops: 0 }, planted.nextRng);
  assert.equal(rejected.ok, false);
  assert.equal(planted.nextState.infiltrationOperations[0].operationId, operationId);

  const started = stepGame(planted.nextState, { type: "march", sourceCityId, targetCityId,
    generalId: sourceGeneralId, troops: 5_000 }, planted.nextRng);
  assert.equal(started.ok, true, JSON.stringify(started.error));
  assert.equal(started.nextState.infiltrationOperations.length, 0);
  assert.equal(started.events[0].type, "infiltrationEffectApplied");
  assert.equal(started.events[0].defenderMoraleLoss, 12);
  const defenderMorale = started.nextState.battle.units[started.nextState.battle.defenderGeneralId].morale;
  assert.equal(defenderMorale, Math.max(1, state.cities[targetCityId].morale - 12));
  const deployed = stepGame(started.nextState, { type: "setBattleControl", control: "manual" }, started.nextRng);
  assert.equal(deployed.ok, true, JSON.stringify(deployed.error));
  const retreated = stepGame(deployed.nextState, { type: "retreatBattle" }, deployed.nextRng);
  assert.equal(retreated.ok, true, JSON.stringify(retreated.error));
  assert.equal(retreated.nextState.infiltrationOperations.length, 0);
});

test("stabilizing a target clears its operation before a later battle", () => {
  const { state, targetCityId, targetFactionId } = setup();
  const preview = previewPlantInfiltration(state, targetCityId);
  const planted = plant(state, targetCityId, 1, preview.successChance);
  const defendingTurn = { ...planted.nextState, activeFactionId: targetFactionId,
    factions: { ...planted.nextState.factions, [targetFactionId]: { ...planted.nextState.factions[targetFactionId], gold: 5_000 } } };
  const stabilized = stepGame(defendingTurn, { type: "stabilizeCity", cityId: targetCityId }, planted.nextRng);
  assert.equal(stabilized.ok, true, JSON.stringify(stabilized.error));
  assert.ok(stabilized.nextState.cities[targetCityId].morale > 40);
  assert.equal(stabilized.nextState.infiltrationOperations.length, 0);
});

test("ownership changes and expiry prune an operation, while legacy rules ignore its marker data", () => {
  const { state, targetCityId } = setup();
  const preview = previewPlantInfiltration(state, targetCityId);
  const planted = plant(state, targetCityId, 1, preview.successChance);
  const operation = planted.nextState.infiltrationOperations[0];

  const transferred = { ...planted.nextState, cities: { ...planted.nextState.cities,
    [targetCityId]: { ...planted.nextState.cities[targetCityId], factionId: "fac_sun_quan" } } };
  assert.equal(reconcileInfiltrationState(transferred).infiltrationOperations.length, 0);
  const expired = { ...planted.nextState, infiltrationOperations: [{ ...operation,
    expiresAtMonth: planted.nextState.year * 12 + planted.nextState.month }] };
  assert.equal(reconcileInfiltrationState(expired).infiltrationOperations.length, 0);

  const legacy = createInitialState(scenario, actor, undefined, undefined, true, 4, 1, 1, 1, 1, 1, 1, 1, 1, 0);
  const withOldPayload = { ...legacy, infiltrationOperations: [operation] };
  assert.equal(legacy.infiltrationRulesVersion, undefined);
  assert.equal(listLegalCommands(legacy, actor).some((command) => command.type === "plantInfiltration"), false);
  assert.equal(infiltrationForBattle(withOldPayload, actor, targetCityId), undefined);
  assert.equal(reconcileInfiltrationState(withOldPayload).infiltrationOperations.length, 1,
    "legacy state must preserve unknown payload without activating the new rule");
});
