import assert from "node:assert/strict";
import test from "node:test";
import { loadScenarioCatalog } from "../../../dist/packages/mcp/src/session-manager.js";
import { createInitialState } from "../../../dist/packages/core/src/state.js";
import { assessStrategyPolicies } from "../../../dist/packages/core/src/strategy.js";
import { listLegalCommands } from "../../../dist/packages/core/src/game.js";
import { campaignAdvisor, cityAdvice, describeStrategyForecast, tacticalAdvice } from "../../../dist/packages/web/src/advice.js";

const { scenario } = (await loadScenarioCatalog()).get("scen_guandu_realm_200");
const initial = createInitialState(scenario, "fac_cao");

test("the strategist is the most intelligent own officer and advice uses legal commands at every tier", () => {
  const advisor = campaignAdvisor(initial);
  assert.equal(advisor.factionId, initial.playerFactionId);
  assert.notEqual(advisor.id, initial.factions.fac_cao.rulerGeneralId);
  assert.ok(Object.values(initial.generals).filter((general) => general.factionId === advisor.factionId
    && general.id !== initial.factions.fac_cao.rulerGeneralId).every((general) => general.stats.intellect <= advisor.stats.intellect));
  const city = { ...initial.cities.city_xuchang, commerce: 97, delegationPolicy: null };
  const state = { ...initial, cities: { ...initial.cities, [city.id]: city } };
  const legal = listLegalCommands(state, state.playerFactionId);
  const [basic, moderate, precise] = [69, 70, 90].map((intellect) => cityAdvice(state, city, legal, intellect));
  assert.deepEqual(basic.command, { type: "improveCityCommerce", cityId: city.id });
  assert.deepEqual(basic.command, moderate.command);
  assert.deepEqual(moderate.command, precise.command);
  assert.doesNotMatch(basic.detail, /\d/);
  assert.match(moderate.detail, /0–25/);
  assert.match(precise.detail, /\+10 · 보급 연결/);
  assert.equal(cityAdvice(state, city, [], 100), null);
});

test("food-shortage advice prioritizes agriculture in v2 and preserves irrigation priority in v1", () => {
  const city = { ...initial.cities.city_xuchang, delegationPolicy: null };
  const poor = { ...initial.factions.fac_cao, food: 0 };
  const versionTwo = { ...initial, cities: { ...initial.cities, [city.id]: city },
    factions: { ...initial.factions, fac_cao: poor } };
  const v2Advice = cityAdvice(versionTwo, city, listLegalCommands(versionTwo, versionTwo.playerFactionId), 90);
  assert.equal(v2Advice.action, `${city.name} 농업 개간`);
  assert.equal(v2Advice.command.type, "developCity");
  assert.match(v2Advice.detail, /월 기대 군량 \+/);

  const suppliedFood = { ...poor, food: initial.factions.fac_cao.food };
  const funded = { ...versionTwo, factions: { ...versionTwo.factions, fac_cao: suppliedFood } };
  const commerceAdvice = cityAdvice(funded, city, listLegalCommands(funded, funded.playerFactionId), 90);
  assert.equal(commerceAdvice.command.type, "improveCityCommerce");
  assert.match(commerceAdvice.detail, /월 금 수입 \+/);

  const versionOne = { ...versionTwo, realmEconomyRulesVersion: 1 };
  const v1Advice = cityAdvice(versionOne, city, listLegalCommands(versionOne, versionOne.playerFactionId), 90);
  assert.equal(v1Advice.action, `${city.name} 치수 정비`);
  assert.equal(v1Advice.command.type, "improveCityIrrigation");
});

test("battle advice does not suggest moving or attacking with an unavailable unit", () => {
  const unit = { generalId: "gen_caoren", morale: 32 };
  const state = { ...initial, battle: { units: { [unit.generalId]: unit } } };
  const rally = { type: "useBattleTactic", generalId: unit.generalId, tactic: "rally" };
  assert.equal(tacticalAdvice(state, unit.generalId, undefined, [], 99), null);
  const basic = tacticalAdvice(state, unit.generalId, undefined, [rally], 69);
  const precise = tacticalAdvice(state, unit.generalId, undefined, [rally], 90);
  assert.equal(basic.action, "고무로 사기 회복");
  assert.equal(basic.action, precise.action);
  assert.match(precise.detail, /사기 \+20/);
});

test("attack advice finds a legal detour to the objective and keeps the unit there", () => {
  const objective = { q: 2, r: 0 };
  const actor = "gen_caoren";
  const enemy = "gen_gaolan";
  const unit = { generalId: actor, factionId: "fac_cao", troops: 5_000, morale: 60, position: { q: 0, r: 0 } };
  const defender = { generalId: enemy, factionId: "fac_yuan", troops: 5_000, morale: 60, position: { q: 0, r: 2 } };
  const battle = {
    attackerFactionId: unit.factionId,
    activeFactionId: unit.factionId,
    formation: { objective, stronghold: defender.position },
    units: { [actor]: unit, [enemy]: defender },
    tiles: Array.from({ length: 9 }, (_, index) => ({
      position: { q: index % 3, r: Math.floor(index / 3) },
      terrain: index === 1 ? "hill" : index === 4 ? "forest" : "plain",
    })),
  };
  const move = (q, r) => ({ type: "moveBattleUnit", generalId: actor, destination: { q, r } });
  const shot = { type: "shootBattleUnit", attackerGeneralId: actor, targetGeneralId: enemy };
  const state = { ...initial, battle };
  const advice = tacticalAdvice(state, actor, enemy, [move(0, 1)], 90);
  assert.deepEqual(advice.command, move(0, 1));
  assert.match(advice.action, /점령 목표/);

  const nearby = { ...defender, generalId: "gen_yuantan", position: { q: 0, r: 1 } };
  const adjacentBattle = { ...battle, units: { ...battle.units, [nearby.generalId]: nearby } };
  const melee = { type: "attackBattleUnit", attackerGeneralId: actor, targetGeneralId: nearby.generalId };
  const combat = tacticalAdvice({ ...state, battle: adjacentBattle }, actor, enemy, [move(0, 1), melee], 69);
  assert.deepEqual(combat.command, melee);
  assert.match(combat.action, /근접 공격/);
  assert.deepEqual(tacticalAdvice(state, actor, enemy, [move(0, 1), shot], 90).command, shot);

  const wait = { type: "waitBattleUnit", generalId: actor };
  const atObjective = { ...state, battle: { ...battle, units: { ...battle.units, [actor]: { ...unit, position: objective } } } };
  assert.deepEqual(tacticalAdvice(atObjective, actor, undefined, [move(2, 1), wait], 90).command, wait);
});

test("the forecast shown to the player names the horizon and strongest opposing faction", () => {
  const option = assessStrategyPolicies(initial, initial.playerFactionId)[0];
  const explanation = describeStrategyForecast(initial, option);
  assert.match(explanation, new RegExp(`${option.forecast.depth}개월 뒤`));
  assert.match(explanation, /대응 반영/);
  assert.equal(explanation.split("\n").length, 1);
});

test("court proposal preview reports the domain odds and the consequences of both choices", async () => {
  const { describeAdvisorDecision } = await import("../../../dist/packages/web/src/AdvisorCourt.js");
  const { previewNegotiation } = await import("../../../dist/packages/core/src/game.js");
  const order = { type: "negotiate", targetFactionId: "fac_liu_biao", objective: "truce" };
  const expected = previewNegotiation(initial, order.targetFactionId, order.objective);
  assert.equal(expected.available, true);
  const preview = describeAdvisorDecision({ ...initial, pendingDecision: { kind: "strategy", order } }, order);
  assert.match(preview.reason, new RegExp(`성공 가능성 ${expected.successChance}%`));
  assert.match(preview.approved, new RegExp(`${expected.durationMonths}개월 휴전`));
  assert.match(preview.declined, /금과 이번 달 외교 행동을 보존/);
});
