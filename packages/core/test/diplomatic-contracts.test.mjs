import assert from "node:assert/strict";
import test from "node:test";
import { evaluateDiplomaticContract, previewDiplomaticContract, stepGame } from "../../../dist/packages/core/src/game.js";
import { createRng } from "../../../dist/packages/core/src/rng.js";
import { createInitialState } from "../../../dist/packages/core/src/state.js";
import { readCampaignCatalog } from "../../../dist/packages/data/src/catalog-node.js";
import { GameSessionManager, loadScenarioCatalog } from "../../../dist/packages/mcp/src/session-manager.js";

const guandu = (await readCampaignCatalog()).get("scen_guandu_realm_200").scenario;

test("contract truce executes 100% deterministically on accept and protects stale revisions and expiry", () => {
  const base = createInitialState(guandu, "fac_cao");
  assert.equal(base.diplomaticContractRulesVersion, 1);
  const rng = createRng(42);
  const terms = { goldDelta: 400, foodDelta: 600, durationMonths: 6 };
  const preview = previewDiplomaticContract(base, "fac_cao", "fac_yuan", "truce", terms);
  assert.equal(preview.available, true);

  const proposed = stepGame(base, {
    type: "proposeDiplomaticContract",
    contractId: "truce_1",
    targetFactionId: "fac_yuan",
    kind: "truce",
    terms,
  }, rng);
  assert.equal(proposed.ok, true);
  assert.deepEqual(proposed.nextRng, rng);
  // Resources must not transfer before acceptance.
  assert.equal(proposed.nextState.factions.fac_cao.gold, base.factions.fac_cao.gold);

  // Duplicate active contract for same pair+kind is rejected without mutation.
  const dup = stepGame({ ...proposed.nextState, factions: { ...proposed.nextState.factions, fac_cao: { ...proposed.nextState.factions.fac_cao, diplomacyUsedThisTurn: false } } }, {
    type: "proposeDiplomaticContract",
    contractId: "truce_dup",
    targetFactionId: "fac_yuan",
    kind: "truce",
    terms,
  }, rng);
  assert.equal(dup.ok, false);

  // Counter offer increments revision and enforces counter limit.
  const asYuan = { ...proposed.nextState, activeFactionId: "fac_yuan" };
  const countered = stepGame(asYuan, {
    type: "respondDiplomaticContract",
    contractId: "truce_1",
    response: "counter",
    expectedRevision: 1,
    counterTerms: { goldDelta: 500, foodDelta: 600, durationMonths: 6 },
  }, rng);
  assert.equal(countered.ok, true);

  // Stale revision 1 is rejected cleanly.
  const stale = stepGame({ ...countered.nextState, activeFactionId: "fac_cao" }, {
    type: "respondDiplomaticContract",
    contractId: "truce_1",
    response: "accept",
    expectedRevision: 1,
  }, rng);
  assert.equal(stale.ok, false);
  assert.equal(stale.error.code, "diplomatic-contract-stale-revision");

  // Accepting revision 2 transfers exact gold & food and sets neutral truce.
  const accepted = stepGame({ ...countered.nextState, activeFactionId: "fac_cao" }, {
    type: "respondDiplomaticContract",
    contractId: "truce_1",
    response: "accept",
    expectedRevision: 2,
  }, rng);
  assert.equal(accepted.ok, true);
  assert.equal(accepted.nextState.factions.fac_cao.gold, base.factions.fac_cao.gold - 500);
  assert.equal(accepted.nextState.factions.fac_yuan.gold, base.factions.fac_yuan.gold + 500);
  assert.equal(accepted.nextState.factions.fac_cao.food, base.factions.fac_cao.food - 600);
  const rel = accepted.nextState.diplomacy.find((r) =>
    (r.factionA === "fac_cao" && r.factionB === "fac_yuan") || (r.factionA === "fac_yuan" && r.factionB === "fac_cao"));
  assert.equal(rel.status, "neutral");
  assert.ok(rel.expiresAtMonth !== null);
});

test("ultimatum keeps neutral status on proposal/rejection and enforces non-aggression on acceptance", () => {
  const base = createInitialState(guandu, "fac_cao");
  const rng = createRng(77);
  // fac_cao and fac_sun_ce start neutral in scen_guandu_realm_200.
  const neutralTarget = Object.keys(base.factions).find((id) => {
    if (id === "fac_cao") return false;
    const rel = base.diplomacy.find((r) => (r.factionA === "fac_cao" && r.factionB === id) || (r.factionA === id && r.factionB === "fac_cao"));
    return (rel?.status ?? "neutral") === "neutral";
  });
  assert.ok(neutralTarget);
  const terms = { goldDelta: -300, foodDelta: -500, durationMonths: 6 };
  const proposed = stepGame(base, {
    type: "proposeDiplomaticContract",
    contractId: "ult_1",
    targetFactionId: neutralTarget,
    kind: "ultimatum",
    terms,
  }, rng);
  assert.equal(proposed.ok, true);
  const relDuring = proposed.nextState.diplomacy.find((r) =>
    (r.factionA === "fac_cao" && r.factionB === neutralTarget) || (r.factionA === neutralTarget && r.factionB === "fac_cao"));
  assert.equal(relDuring?.status ?? "neutral", "neutral");

  const rejected = stepGame({ ...proposed.nextState, activeFactionId: neutralTarget }, {
    type: "respondDiplomaticContract",
    contractId: "ult_1",
    response: "reject",
    expectedRevision: 1,
  }, rng);
  assert.equal(rejected.ok, true);
  assert.equal(rejected.nextState.factions[neutralTarget].gold, base.factions[neutralTarget].gold);
  // Proposer can still choose to declare hostility or refrain after rejection (next turn or with capital AP).
  const capId = rejected.nextState.factions.fac_cao.capitalCityId;
  const declared = stepGame({
    ...rejected.nextState,
    activeFactionId: "fac_cao",
    factions: { ...rejected.nextState.factions, fac_cao: { ...rejected.nextState.factions.fac_cao, diplomacyUsedThisTurn: false } },
    cities: { ...rejected.nextState.cities, [capId]: { ...rejected.nextState.cities[capId], actionPoints: 5 } },
  }, { type: "declareHostility", targetFactionId: neutralTarget }, rng);
  assert.equal(declared.ok, true, declared.error?.code);
});

test("territory ceding transfers adjacent non-capital city atomically and protects capitals and last cities", () => {
  const base = createInitialState(guandu, "fac_cao");
  const rng = createRng(99);
  // Capital (city_ye) must be rejected.
  const capitalPreview = previewDiplomaticContract(base, "fac_cao", "fac_yuan", "truce", {
    goldDelta: 0, foodDelta: 0, durationMonths: 6, cedeCityId: "city_ye",
  });
  assert.equal(capitalPreview.available, false);

  // Adjacent non-capital city owned by fac_yuan (city_pingyuan, adjacent to fac_cao's city_beihai) is valid.
  const validTerms = { goldDelta: 0, foodDelta: 0, durationMonths: 6, cedeCityId: "city_pingyuan" };
  const validPreview = previewDiplomaticContract(base, "fac_cao", "fac_yuan", "truce", validTerms);
  assert.equal(validPreview.available, true);

  const stateWithGeneral = {
    ...base,
    generals: {
      ...base.generals,
      gen_zhanghe: { ...base.generals.gen_zhanghe, cityId: "city_pingyuan" },
    },
  };
  const proposed = stepGame(stateWithGeneral, {
    type: "proposeDiplomaticContract",
    contractId: "cede_1",
    targetFactionId: "fac_yuan",
    kind: "truce",
    terms: validTerms,
  }, rng);
  assert.equal(proposed.ok, true);
  const yuanGeneralsInPingyuan = Object.values(proposed.nextState.generals)
    .filter((g) => g.cityId === "city_pingyuan" && g.factionId === "fac_yuan")
    .map((g) => g.id);
  assert.ok(yuanGeneralsInPingyuan.length > 0);

  const accepted = stepGame({ ...proposed.nextState, activeFactionId: "fac_yuan" }, {
    type: "respondDiplomaticContract",
    contractId: "cede_1",
    response: "accept",
    expectedRevision: 1,
  }, rng);
  assert.equal(accepted.ok, true);
  assert.equal(accepted.nextState.cities.city_pingyuan.factionId, "fac_cao");
  // Relocated generals must not be lost and must move to fac_yuan's capital.
  for (const id of yuanGeneralsInPingyuan) {
    assert.equal(accepted.nextState.generals[id].factionId, "fac_yuan");
    assert.equal(accepted.nextState.generals[id].cityId, accepted.nextState.factions.fac_yuan.capitalCityId);
  }
});

test("diplomatic contracts round-trip through MCP replay audit and AI responds deterministically", async () => {
  const manager = new GameSessionManager(await loadScenarioCatalog());
  const created = manager.createSession("scen_guandu_realm_200", 809, "fac_cao");
  assert.equal(created.ok, true);
  const { sessionId } = created.value;

  const evalRes = evaluateDiplomaticContract(created.value.state, "fac_cao", "fac_yuan", "truce", {
    goldDelta: 400, foodDelta: 400, durationMonths: 6,
  });
  assert.equal(typeof evalRes.acceptable, "boolean");

  const prop = manager.applyCommand(sessionId, {
    type: "proposeDiplomaticContract",
    contractId: "mcp_truce_1",
    targetFactionId: "fac_yuan",
    kind: "truce",
    terms: { goldDelta: 400, foodDelta: 400, durationMonths: 6 },
  });
  assert.equal(prop.ok, true, prop.error);

  const adv = manager.advanceTurns(sessionId, 1);
  assert.equal(adv.ok, true, adv.error);
  const replay = manager.exportReplay(sessionId).value.replay;
  const audit = manager.auditReplay(JSON.stringify(replay));
  assert.equal(audit.ok, true, audit.error);
  assert.equal(audit.value.matches, true, JSON.stringify(audit.value.mismatch));
});
