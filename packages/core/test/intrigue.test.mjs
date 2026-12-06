import assert from "node:assert/strict";
import test from "node:test";
import { createRng, nextInt } from "../../../dist/packages/core/src/rng.js";
import { createInitialState } from "../../../dist/packages/core/src/state.js";
import { listLegalCommands, previewNegotiation, previewSowDiscord, stepGame } from "../../../dist/packages/core/src/game.js";
import { previewSupportRequest, supportDebtBetween } from "../../../dist/packages/core/src/support-contracts.js";
import { pairKey } from "../../../dist/packages/core/src/relations.js";
import { readCampaignCatalog } from "../../../dist/packages/data/src/catalog-node.js";

const scenario = (await readCampaignCatalog()).get("scen_red_cliffs_realm_208").scenario;
const actor = "fac_cao";
const debtor = "fac_liu_bei";
const creditor = "fac_sun_quan";
const now = (year, month) => year * 12 + month;

function withRelation(relations, left, right, status) {
  return [...relations.filter((item) => pairKey(item.factionA, item.factionB) !== pairKey(left, right)),
    { factionA: left, factionB: right, status, expiresAtMonth: null }];
}

function discordState() {
  const base = createInitialState(scenario, actor);
  const month = now(base.year, base.month);
  const prepared = {
    ...base,
    diplomacy: withRelation(base.diplomacy, debtor, creditor, "allied"),
    supportContracts: [{ requestId: "observed-delivery", requesterFactionId: debtor, providerFactionId: creditor,
      gold: 0, food: 15_000, status: "accepted", requestedAtMonth: month - 1, acceptedAtMonth: month, expiresAtMonth: month + 3 }],
    factions: { ...base.factions, [actor]: { ...base.factions[actor], gold: 2_000, reputation: 60, diplomacyUsedThisTurn: false } },
  };
  const fulfilled = stepGame(prepared, { type: "aiAction", factionId: creditor,
    command: { type: "fulfillSupport", requestId: "observed-delivery" } }, createRng(39));
  assert.equal(fulfilled.ok, true, JSON.stringify(fulfilled.error));
  assert.equal(fulfilled.events.some((event) => event.type === "intelligenceReportRecorded"
    && event.report.evidenceKind === "food-support-delivery"), true);
  assert.equal(fulfilled.nextState.advisorQuarter.intelligenceReports.some((report) => report.evidenceKind === "food-support-delivery"), true);
  assert.equal(supportDebtBetween(fulfilled.nextState, debtor, creditor), 1_500);
  return { ...fulfilled.nextState, factions: { ...fulfilled.nextState.factions,
    [actor]: { ...fulfilled.nextState.factions[actor], gold: 2_000, reputation: 60, diplomacyUsedThisTurn: false } } };
}

function seedForRange(min, max) {
  for (let seed = 0; seed < 100_000; seed += 1) {
    const roll = nextInt(createRng(seed), 1, 100).value;
    if (roll >= min && roll <= max) return seed;
  }
  throw new Error(`No seed found for roll range ${min}..${max}.`);
}

test("sowing discord requires observed support debt between two other allied factions", () => {
  const state = discordState();
  const command = { type: "sowDiscord", debtorFactionId: debtor, creditorFactionId: creditor };
  assert.equal(state.intrigueRulesVersion, 1);
  assert.ok(listLegalCommands(state, actor).some((candidate) => JSON.stringify(candidate) === JSON.stringify(command)));
  assert.equal(previewSowDiscord(state, debtor, creditor).available, true);

  const unseen = { ...state, advisorQuarter: { ...state.advisorQuarter, intelligenceReports: [] } };
  const rejected = stepGame(unseen, command, createRng(1));
  assert.equal(rejected.ok, false);
  assert.deepEqual(rejected.error, { code: "intrigue-unavailable", reason: "evidence" });
  assert.equal(unseen.factions[actor].gold, 2_000);
  assert.deepEqual(createRng(1), { seed: 1, cursor: 0 });

  const burdenTooSmall = { ...state, supportDebts: [{ debtorFactionId: debtor, creditorFactionId: creditor, amount: 999 }] };
  assert.equal(previewSowDiscord(burdenTooSmall, debtor, creditor).error.reason, "burden");
  const oldRules = { ...state, intrigueRulesVersion: undefined };
  assert.equal(previewSowDiscord(oldRules, debtor, creditor).error.reason, "rules");
  const contracted = { ...state, supportContracts: [{ requesterFactionId: debtor, providerFactionId: creditor, status: "accepted" }] };
  assert.equal(previewSowDiscord(contracted, debtor, creditor).error.reason, "active-contract");
});

test("success weakens the target alliance, charges once, and sets a pair-wide cooldown", () => {
  const state = discordState();
  const preview = previewSowDiscord(state, debtor, creditor);
  const result = stepGame(state, { type: "sowDiscord", debtorFactionId: debtor, creditorFactionId: creditor },
    createRng(seedForRange(1, preview.successChance)));
  assert.equal(result.ok, true, JSON.stringify(result.error));
  assert.equal(result.nextState.diplomacy.find((item) => pairKey(item.factionA, item.factionB) === pairKey(debtor, creditor)).status, "neutral");
  assert.equal(result.nextState.factions[actor].gold, 2_000 - preview.goldCost);
  assert.equal(result.nextState.factions[actor].reputation, 60);
  assert.equal(result.nextState.intrigueCooldowns[0].retryAfterMonth, preview.retryAfterMonth);
  assert.equal(result.events[0].type, "intrigueResolved");
  assert.equal(result.events[0].outcome, "alliance-weakened");
  assert.equal(result.nextState.activeFactionId, actor);
  const restoredAlliance = { ...result.nextState, diplomacy: withRelation(result.nextState.diplomacy, debtor, creditor, "allied") };
  assert.equal(previewSowDiscord(restoredAlliance, debtor, creditor).error.reason, "cooldown");
  const recovery = { ...result.nextState, activeFactionId: debtor, diplomacy: withRelation(result.nextState.diplomacy, debtor, creditor, "neutral"),
    factions: { ...result.nextState.factions, [debtor]: { ...result.nextState.factions[debtor], diplomacyUsedThisTurn: false } } };
  const recoveryPreview = previewNegotiation(recovery, creditor, "alliance");
  assert.equal(recoveryPreview.available, true);
  const recovered = stepGame(recovery, { type: "negotiate", targetFactionId: creditor, objective: "alliance" },
    createRng(seedForRange(1, recoveryPreview.successChance)));
  assert.equal(recovered.ok, true);
  assert.equal(recovered.nextState.diplomacy.find((item) => pairKey(item.factionA, item.factionB) === pairKey(debtor, creditor)).status, "allied");
});

test("failed and exposed rolls consume one draw, with trust loss only when exposed", () => {
  const state = discordState();
  const preview = previewSowDiscord(state, debtor, creditor);
  const exposed = stepGame(state, { type: "sowDiscord", debtorFactionId: debtor, creditorFactionId: creditor },
    createRng(seedForRange(preview.successChance + 1, preview.successChance + preview.exposureChance)));
  assert.equal(exposed.ok, true);
  assert.equal(exposed.events[0].outcome, "exposed");
  assert.equal(exposed.nextState.factions[actor].gold, 1_800);
  assert.equal(exposed.nextState.factions[actor].reputation, 60 - exposed.events[0].reputationCost);
  assert.equal(exposed.nextRng.cursor, 1);

  const failed = stepGame(state, { type: "sowDiscord", debtorFactionId: debtor, creditorFactionId: creditor },
    createRng(seedForRange(preview.successChance + preview.exposureChance + 1, 100)));
  assert.equal(failed.ok, true);
  assert.equal(failed.events[0].outcome, "failed");
  assert.equal(failed.nextState.factions[actor].gold, 1_800);
  assert.equal(failed.nextState.factions[actor].reputation, 60);
  assert.equal(failed.nextRng.cursor, 1);
  assert.equal(failed.nextState.diplomacy.find((item) => pairKey(item.factionA, item.factionB) === pairKey(debtor, creditor)).status, "allied");
});

test("AI success reports the weakened alliance without naming the source", () => {
  const state = discordState();
  const aiActor = "fac_liu_zhang";
  const report = state.advisorQuarter.intelligenceReports.find((item) => item.evidenceKind === "food-support-delivery");
  const aiState = {
    ...state,
    activeFactionId: aiActor,
    advisorQuarter: { ...state.advisorQuarter, intelligenceReports: [
      ...state.advisorQuarter.intelligenceReports,
      { ...report, reportId: "ai-observed-support", observerFactionId: aiActor },
    ] },
    factions: { ...state.factions, [aiActor]: { ...state.factions[aiActor], diplomacyUsedThisTurn: false } },
  };
  const preview = previewSowDiscord(aiState, debtor, creditor);
  const result = stepGame(aiState, { type: "sowDiscord", debtorFactionId: debtor, creditorFactionId: creditor },
    createRng(seedForRange(1, preview.successChance)));
  assert.equal(result.ok, true);
  assert.equal(result.events[0].outcome, "alliance-weakened");
  assert.equal("initiatorFactionId" in result.events[0], false);
});

test("a targeted support request records a shared hostile rival and charges only its extra cost", () => {
  const base = createInitialState(scenario, actor);
  const target = creditor;
  const state = {
    ...base,
    diplomacy: withRelation(withRelation(withRelation(base.diplomacy, actor, debtor, "allied"), actor, target, "hostile"), debtor, target, "hostile"),
    supportContracts: [], supportDebts: [],
    factions: {
      ...base.factions,
      [actor]: { ...base.factions[actor], gold: 1_000, diplomacyUsedThisTurn: false },
      [debtor]: { ...base.factions[debtor], diplomacyUsedThisTurn: false },
    },
  };
  const amounts = { gold: 300, food: 2_000 };
  const preview = previewSupportRequest(state, actor, debtor, amounts, target);
  assert.equal(preview.available, true);
  assert.equal(preview.strategicGoldCost, 200);
  const command = { type: "requestSupport", requestId: "rival-support", providerFactionId: debtor, ...amounts,
    strategicTargetFactionId: target };
  const result = stepGame(state, command, createRng(20));
  assert.equal(result.ok, true, JSON.stringify(result.error));
  assert.equal(result.nextState.factions[actor].gold, 800);
  assert.equal(result.nextState.supportContracts[0].strategicTargetFactionId, target);
  assert.equal(result.events[0].strategicTargetFactionId, target);
  assert.equal(result.events[0].goldSpent, 200);
  assert.equal(result.nextState.supportContracts[0].status, "pending");

  const invalid = { ...state, diplomacy: withRelation(state.diplomacy, debtor, target, "neutral") };
  assert.equal(previewSupportRequest(invalid, actor, debtor, amounts, target).error.reason, "strategic-target");
  const poor = { ...state, factions: { ...state.factions, [actor]: { ...state.factions[actor], gold: 199 } } };
  assert.equal(previewSupportRequest(poor, actor, debtor, amounts, target).error.code, "insufficient-gold");
});
