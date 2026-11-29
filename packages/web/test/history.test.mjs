import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { applyBrowserCommand, createBrowserSession } from "../../../dist/packages/web/src/session.js";
import { latestMonthOutcome, replayEventDate, summarizeDomainEvent, summarizeResolvedBattle } from "../../../dist/packages/web/src/history.js";
import { parseScenario } from "../../../dist/packages/core/src/scenario.js";

const scenarioSource = readFileSync(new URL("../../data/scenarios/guandu-200.json", import.meta.url), "utf8");
const parsed = parseScenario(JSON.parse(scenarioSource));
assert.equal(parsed.ok, true);
const scenario = parsed.value;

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
  assert.equal(summary.foodChange, 10_930);
  assert.equal(summary.foodIncome, settlement.event.foodIncome);
  assert.equal(summary.maintenance, settlement.event.maintenance);
  assert.equal(summary.outcome, "낙양 방어 성공 · 병력 -8,304명");
  assert.ok(advanced);
  assert.ok(triggered);
  assert.deepEqual(replayEventDate(session.replay, advanced), { year: 200, month: 2 });
  assert.deepEqual(replayEventDate(session.replay, settlement), { year: 200, month: 1 });
  assert.deepEqual(replayEventDate(session.replay, triggered), { year: 200, month: 2 });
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
