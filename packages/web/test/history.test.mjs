import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { applyBrowserCommand, createBrowserSession } from "../../../dist/packages/web/src/session.js";
import { latestMonthOutcome, recentCampaignHistory, replayEventDate, summarizeDomainEvent, summarizeEventChoice, summarizeResolvedBattle } from "../../../dist/packages/web/src/history.js";
import { parseScenario } from "../../../dist/packages/core/src/scenario.js";

const scenarioSource = readFileSync(new URL("../../data/scenarios/guandu-200.json", import.meta.url), "utf8");
const parsed = parseScenario(JSON.parse(scenarioSource));
assert.equal(parsed.ok, true);
const scenario = parsed.value;
const choiceEventScenario = structuredClone(scenario);
choiceEventScenario.events[0].choices = [
  { id: "choice_store_gold", label: "보급 준비에 금 200을 쓴다", hint: "금 200 지출", effects: [{ type: "adjustFactionGold", factionId: "fac_cao", delta: -200 }] },
  { id: "choice_reward_general", label: "장료를 치하한다", hint: "장료 충성도 상승", effects: [{ type: "adjustGeneralLoyalty", generalId: "gen_zhangliao", delta: 8 }] },
];
const choiceEventScenarioSource = JSON.stringify(choiceEventScenario);

function apply(session, command) {
  const result = applyBrowserCommand(session, command);
  assert.equal(result.ok, true, result.error ?? "The browser command should be accepted.");
  return result;
}

test("month outcome uses the prior month's settlement and event dates preserve settlement order", async () => {
  let session = await createBrowserSession(scenario, scenarioSource, 809, "fac_cao");
  session = apply(session, { type: "developCity", cityId: "city_xuchang" }).session;
  session = apply(session, { type: "endTurn" }).session;

  const summary = latestMonthOutcome(session.replay);
  const settlement = session.replay.domainEvents.find((entry) =>
    entry.event.type === "monthlySettlement" && entry.event.factionId === "fac_cao");
  const advanced = session.replay.domainEvents.find((entry) => entry.event.type === "turnAdvanced");
  const triggered = session.replay.domainEvents.find((entry) => entry.event.type === "eventTriggered");

  assert.ok(summary);
  assert.equal(summary.year, 200);
  assert.equal(summary.month, 1);
  assert.equal(summary.factionName, "조조군");
  assert.ok(settlement);
  assert.equal(summary.goldIncome, settlement.event.goldIncome);
  assert.equal(summary.foodChange, settlement.event.foodIncome - settlement.event.maintenance);
  assert.equal(summary.foodIncome, settlement.event.foodIncome);
  assert.equal(summary.maintenance, settlement.event.maintenance);
  const stateAfterSettlement = session.replay.snapshots.at(-1).state;
  const legacySettlementSummary = summarizeDomainEvent(settlement.event, stateAfterSettlement);
  assert.doesNotMatch(legacySettlementSummary, /수확 재해/);
  const tradeSettlementSummary = summarizeDomainEvent(
    { ...settlement.event, tradeGoldIncome: 40, tradeRouteCount: 2 },
    stateAfterSettlement,
  );
  assert.match(tradeSettlementSummary, /교역 \+40 · 경로 2개/);
  const v2SettlementSummary = summarizeDomainEvent(
    { ...settlement.event, harvestLoss: 1234 },
    { ...stateAfterSettlement, realmEconomyRulesVersion: 2 },
  );
  assert.match(v2SettlementSummary, /수확 재해 −1,234/);
  assert.match(summary.outcome, /^낙양 방어 성공 · 병력 -[0-9,]+명$/);
  assert.ok(advanced);
  assert.ok(triggered);
  assert.deepEqual(replayEventDate(session.replay, advanced), { year: 200, month: 2 });
  assert.deepEqual(replayEventDate(session.replay, settlement), { year: 200, month: 1 });
  assert.deepEqual(replayEventDate(session.replay, triggered), { year: 200, month: 2 });
});

test("city specialization history names the reserved assignment and its effective month", async () => {
  const session = await createBrowserSession(scenario, scenarioSource, 809, "fac_cao");
  const cityName = session.state.cities.city_xuchang.name;
  const scheduleEvent = {
    type: "citySpecializationScheduled", cityId: "city_xuchang", factionId: "fac_cao",
    specialization: "militaryFortress", effectiveAtMonth: 2402,
  };
  assert.match(summarizeDomainEvent(scheduleEvent, session.state, session.state),
    new RegExp(`${cityName} · 군사 요새 고정 예약 · 200년 2월부터 적용`));
  const appliedEvent = {
    type: "citySpecializationApplied", cityId: "city_xuchang", factionId: "fac_cao",
    specialization: "militaryFortress", pinned: true,
  };
  assert.equal(summarizeDomainEvent(appliedEvent, session.state, session.state), `${cityName} · 군사 요새 · 도시별 고정`);
});

test("retreat history names the defending city, return city, and exact retreat loss", async () => {
  let session = await createBrowserSession(scenario, scenarioSource, 809, "fac_cao");
  session = apply(session, {
    type: "march", sourceCityId: "city_chenliu", targetCityId: "city_puyang", generalId: "gen_xiahoudun", troops: 1_000,
  }).session;
  const before = session.replay.snapshots.at(-1).state;
  const result = apply(session, { type: "retreatBattle" });
  const after = result.session.replay.snapshots.at(-1).state;
  const retreated = result.events.find((event) => event.type === "battleRetreated");

  assert.ok(retreated);
  assert.match(summarizeDomainEvent(retreated, after, before), /복양 퇴각 · 진류 귀환 · 900명 생존 · 100명 손실/);
  assert.match(summarizeResolvedBattle(result.session.replay, retreated.battleId, "fac_cao"), /복양에서 퇴각 · 900명 귀환 · 100명 손실/);
});

test("event previews and history show the same clamped player effect", async () => {
  let session = await createBrowserSession(choiceEventScenario, choiceEventScenarioSource, 809, "fac_cao");
  session = apply(session, { type: "developCity", cityId: "city_xuchang" }).session;
  session = apply(session, { type: "endTurn" }).session;
  const event = session.state.events.find((candidate) => candidate.id === session.state.pendingEventId);

  assert.ok(event);
  assert.equal(summarizeEventChoice(session.state, event.choices[0]), "조조군 · 금 −200 (5,090 → 4,890)");
  assert.equal(summarizeEventChoice(session.state, event.choices[1]), "장료 · 충성 +4 (96 → 100 · 상한)");

  const before = session.state;
  const result = apply(session, { type: "chooseEvent", choiceId: event.choices[1].id });
  const resolved = result.events.find((entry) => entry.type === "eventChoiceResolved");
  assert.ok(resolved);
  assert.equal(summarizeDomainEvent(resolved, result.session.state, before), "선택 장료를 치하한다 · 장료 · 충성 +4 (96 → 100 · 상한)");
});

test("choice-free supply reports are recorded without opening a blocking event", async () => {
  let session = await createBrowserSession(scenario, scenarioSource, 0, "fac_cao");
  const result = apply(session, { type: "endTurn" });
  session = result.session;
  const report = session.replay.domainEvents.find((entry) => entry.event.type === "eventTriggered");

  assert.equal(session.state.phase, "strategy");
  assert.equal(session.state.pendingEventId, null);
  assert.ok(report);
  assert.match(summarizeDomainEvent(report.event, session.state, session.replay.snapshots[report.commandIndex]?.state), /관도의 군량 보고 · 지난달 군량 결산을 확인했습니다/);
});

test("diplomacy history names both factions, costs, relation changes, and truce expiry dates", async () => {
  let session = await createBrowserSession(scenario, scenarioSource, 0, "fac_cao");
  const beforeNegotiation = session.state;
  const negotiated = apply(session, { type: "negotiate", targetFactionId: "fac_yuan", objective: "truce" });
  session = negotiated.session;
  const success = negotiated.events.find((event) => event.type === "diplomacySucceeded");
  assert.ok(success);
  assert.match(summarizeDomainEvent(success, session.state, beforeNegotiation), /조조군 · 원소군과 휴전 성립 · 200년 7월부터 출진 가능 · 금 −200/);

  const failed = {
    type: "diplomacyFailed", factionId: "fac_yuan", targetFactionId: "fac_cao", objective: "truce",
    roll: 90, successChance: 65, goldSpent: 200,
  };
  assert.match(summarizeDomainEvent(failed, session.state, beforeNegotiation), /원소군 · 조조군의 휴전 제안 거절 · 금 −200/);

  const cancelled = { type: "allianceCancelled", factionId: "fac_cao", targetFactionId: "fac_yuan", goldSpent: 200 };
  assert.match(summarizeDomainEvent(cancelled, session.state, beforeNegotiation), /조조군 · 원소군과 동맹 해제 · 적대 관계 복귀 · 금 −200/);

  const expired = { type: "truceExpired", factionA: "fac_cao", factionB: "fac_yuan", month: 2407 };
  const expirationEntry = { commandIndex: 0, event: expired };
  const nextMonthEntry = { commandIndex: 0, event: { type: "turnAdvanced", factionId: "fac_cao", previousYear: 200, previousMonth: 6, year: 200, month: 7 } };
  const replay = { ...session.replay, domainEvents: [expirationEntry, nextMonthEntry] };
  assert.deepEqual(replayEventDate(replay, expirationEntry), { year: 200, month: 7 });
  assert.match(summarizeDomainEvent(expired, session.state, beforeNegotiation), /조조군 · 원소군 휴전 만료 · 적대 관계 복귀/);
});

test("intelligence history shows evidence, confidence, reasons, alternatives, and horizon", async () => {
  const session = await createBrowserSession(scenario, scenarioSource, 809, "fac_cao");
  const event = {
    type: "intelligenceReportRecorded",
    report: {
      reportId: "intel-test",
      observerFactionId: "fac_cao",
      subjectFactionId: "fac_yuan",
      relatedFactionIds: ["fac_cao", "fac_yuan"],
      observedAtMonth: 2401,
      evidenceKind: "garrison-buildup",
      sourceEventType: "troopsRecruited",
      locationCityId: "city_ye",
      targetCityId: "city_ye",
      troopCount: 1_000,
      predictedTargetCityIds: ["city_xuchang"],
      assessmentKind: "possible-march",
      confidence: 78,
      rationale: ["within-two-hops", "adjacent-frontier", "garrison-increase"],
      alternatives: ["접경 수비 보강", "예비 병력 재배치"],
      expiresAtMonth: 2404,
    },
  };
  const summary = summarizeDomainEvent(event, session.state, session.state);
  assert.match(summary, /원소군 접경 병력 증강 · 업 1,000명 · 허창 출진 추정 · 신뢰도 78%/);
  assert.match(summary, /근거: 2홉 관찰권\/ 접경 인접\/ 주둔 증강/);
  assert.match(summary, /대안: 접경 수비 보강\/예비 병력 재배치/);
  assert.match(summary, /200년 4월까지 관찰/);
  const replay = { ...session.replay, domainEvents: [{ commandIndex: 0, event }] };
  assert.equal(recentCampaignHistory(replay, "fac_cao").length, 1);
  assert.equal(recentCampaignHistory(replay, "fac_yuan").length, 0);
});

test("intelligence history identifies an actual public food-support transfer", async () => {
  const session = await createBrowserSession(scenario, scenarioSource, 809, "fac_cao");
  const event = {
    type: "intelligenceReportRecorded",
    report: {
      reportId: "intel-food-support",
      observerFactionId: "fac_cao",
      subjectFactionId: "fac_yuan",
      relatedFactionIds: ["fac_cao", "fac_yuan"],
      observedAtMonth: 2401,
      evidenceKind: "food-support-delivery",
      sourceEventType: "supportFulfilled",
      foodCount: 4_000,
      predictedTargetCityIds: [],
      assessmentKind: "supply-transfer-observed",
      confidence: 100,
      rationale: ["public-diplomacy-event", "food-support"],
      alternatives: [],
    },
  };
  const summary = summarizeDomainEvent(event, session.state, session.state);
  assert.match(summary, /원소군 공개 군량 지원 · 군량 4,000 이전 · 군량 지원 이행 관측 · 신뢰도 100%/);
  assert.match(summary, /지원 계약 군량 이전/);
});
