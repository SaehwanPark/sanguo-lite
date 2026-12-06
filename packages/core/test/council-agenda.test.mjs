import assert from "node:assert/strict";
import test from "node:test";
import { recordCourtOutcome } from "../../../dist/packages/core/src/advisor-court.js";
import { buildCouncilAgenda } from "../../../dist/packages/core/src/council-agenda.js";
import { createInitialState } from "../../../dist/packages/core/src/state.js";
import { readCampaignCatalog } from "../../../dist/packages/data/src/catalog-node.js";

const scenario = (await readCampaignCatalog()).get("scen_guandu_realm_200").scenario;
const player = "fac_cao";
const subject = "fac_yuan";

function staffState(style) {
  const base = createInitialState(scenario, player);
  const ownGenerals = Object.values(base.generals).filter((general) => general.factionId === player);
  const governor = ownGenerals.find((general) => general.id !== base.factions[player].rulerGeneralId);
  const advisor = ownGenerals.find((general) => general.id !== governor?.id && general.id !== base.factions[player].rulerGeneralId);
  const retainer = ownGenerals.find((general) => general.id !== governor?.id && general.id !== advisor?.id);
  assert.ok(governor);
  assert.ok(advisor);
  assert.ok(retainer);
  const target = base.cities.city_xuchang;
  const source = Object.values(base.cities).find((city) => city.factionId === player && city.id !== target.id
    && city.adjacentCityIds.includes(target.id) && city.troops >= 1_000)?.id ?? target.id;
  return {
    ...base,
    factions: { ...base.factions, [player]: { ...base.factions[player], activeAdvisorId: advisor.id, keyRetainerIds: [retainer.id] } },
    generals: {
      ...base.generals,
      [advisor.id]: { ...base.generals[advisor.id], advisorStyle: style },
      [retainer.id]: { ...base.generals[retainer.id], cityId: target.id, stats: { ...base.generals[retainer.id].stats, intellect: 100 } },
    },
    cities: { ...base.cities, [target.id]: { ...target, governorGeneralId: governor.id } },
    targetCityId: target.id,
    sourceCityId: source,
    governorId: governor.id,
    advisorId: advisor.id,
    retainerId: retainer.id,
  };
}

function report(state, reportId, expiresAtMonth = state.year * 12 + state.month + 3) {
  return {
    reportId,
    observerFactionId: player,
    subjectFactionId: subject,
    relatedFactionIds: [subject],
    observedAtMonth: state.year * 12 + state.month,
    evidenceKind: "garrison-buildup",
    sourceEventType: "troopsRecruited",
    locationCityId: "city_ye",
    troopCount: 2_000,
    targetCityId: "city_ye",
    predictedTargetCityIds: [state.targetCityId],
    assessmentKind: "possible-march",
    confidence: 62,
    rationale: ["within-two-hops", "garrison-increase"],
    alternatives: ["훈련 또는 수비 증강일 수 있습니다."],
    expiresAtMonth,
  };
}

function legalOptions(state) {
  return [
    { type: "transportTroops", sourceCityId: state.sourceCityId, targetCityId: state.targetCityId, count: 1_000 },
    { type: "negotiate", targetFactionId: subject, objective: "truce" },
  ];
}

test("quarterly agenda is capped, filters stale evidence, and grounds opinions in actual assignments", () => {
  const state = staffState("defensive");
  const reports = [report(state, "r-1"), report(state, "r-2"), report(state, "r-stale", state.year * 12 + state.month - 1)];
  const agenda = buildCouncilAgenda(state, reports, legalOptions(state));
  assert.equal(agenda.length, 2);
  assert.deepEqual(agenda.map((item) => item.sourceReportId), ["r-1", "r-2"]);
  assert.deepEqual(agenda, buildCouncilAgenda(state, reports, legalOptions(state)));
  assert.ok(agenda.every((item) => item.options.length === 2));
  assert.ok(agenda.every((item) => item.expiresAtMonth <= state.year * 12 + state.month + 2));
  assert.ok(agenda.every((item) => item.opinions.length <= 4 && item.opinions.length >= 3));
  assert.ok(agenda.every((item) => item.opinions.some((opinion) => opinion.generalId === state.governorId
    && ["front-governor", "rear-governor"].includes(opinion.role))));
  assert.ok(agenda.every((item) => item.opinions.some((opinion) => opinion.generalId === state.advisorId && opinion.role === "advisor")));
  assert.ok(agenda.every((item) => item.opinions.some((opinion) => opinion.generalId === state.retainerId && opinion.role === "high-intellect")));

  const diplomatic = buildCouncilAgenda(staffState("diplomatic"), reports.map((entry) => ({
    ...entry,
    predictedTargetCityIds: ["city_xuchang"],
  })), legalOptions(state));
  assert.equal(agenda[0].opinions.find((opinion) => opinion.generalId === state.advisorId).optionId,
    `defend-${state.sourceCityId}-city_xuchang`);
  assert.equal(diplomatic[0].opinions.find((opinion) => opinion.role === "advisor").optionId, "truce-fac_yuan");
});

test("an open agenda expires automatically after its final valid month and records the outcome", () => {
  const state = staffState("balanced");
  const currentMonth = state.year * 12 + state.month;
  const item = buildCouncilAgenda(state, [report(state, "r-expiring")], legalOptions(state))[0];
  assert.ok(item);
  const before = { ...state, quarterlyBriefing: { year: state.year, month: state.month, orders: 0, trained: 0, newTroops: 0,
    citiesTaken: 0, strengthChange: 0, intent: "develop", councilAgenda: [item] } };
  const nextAbsoluteMonth = item.expiresAtMonth + 1;
  const year = Math.floor((nextAbsoluteMonth - 1) / 12);
  const month = (nextAbsoluteMonth - 1) % 12 + 1;
  const advanced = recordCourtOutcome(before, {
    ok: true,
    nextState: { ...before, year, month },
    nextRng: { seed: 1, cursor: 0 },
    events: [{ type: "turnAdvanced", factionId: player, previousYear: before.year, previousMonth: before.month, year, month }],
  });
  assert.equal(advanced.nextState.quarterlyBriefing.councilAgenda[0].status, "expired");
  assert.ok(advanced.events.some((event) => event.type === "advisorAgendaResolved"
    && event.agendaItemId === item.id && event.outcome === "expired"));
  assert.equal(currentMonth < item.expiresAtMonth, true);
});

test("legacy and unassigned councils do not receive new agenda items", () => {
  const state = staffState("balanced");
  const currentReport = report(state, "r-current");
  assert.deepEqual(buildCouncilAgenda({ ...state, councilRulesVersion: undefined }, [currentReport], legalOptions(state)), []);
  assert.deepEqual(buildCouncilAgenda({ ...state, phase: "ended", campaignOutcome: {
    result: "victory", cityId: "city_xuchang", year: state.year, month: state.month,
  } }, [currentReport], legalOptions(state)), []);
  assert.deepEqual(buildCouncilAgenda({
    ...state,
    factions: { ...state.factions, [player]: { ...state.factions[player], activeAdvisorId: null } },
  }, [currentReport], legalOptions(state)), []);
});
