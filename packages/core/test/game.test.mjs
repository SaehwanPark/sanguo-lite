import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { createRng, nextInt } from "../../../dist/packages/core/src/rng.js";
import { beginMonthClose, diplomacyPreferenceScore, nextMonthCommand, planAutomaticActions, planAutomaticBattleActions } from "../../../dist/packages/core/src/automation.js";
import {
  REWARD_GENERAL_GOLD,
  cityEconomicReasonTags,
  estimateBattleAttackCasualties,
  estimateBattleFireCasualties,
  estimateCityImprovementIncomeChange,
  estimateDiplomacySuccessChance,
  estimateMarchFoodCost,
  estimatePrisonerRecruitChance,
  expeditionSupplyExcessHops,
  isPlayerInvolvedBattleSummary,
  listBattleTargets,
  listLegalCommands,
  listRecruitableTroopCounts,
  planStrategyPolicy,
  strategyAdvisor,
  strategyBriefingReasonTags,
  summarizeBattleEnd,
  previewNegotiation,
  stepGame,
  validateCommand,
} from "../../../dist/packages/core/src/game.js";
import {
  diplomacyReasonTags,
  evaluateFactionThreat,
  factionReputation,
  identifyHegemon,
} from "../../../dist/packages/core/src/diplomacy.js";
import { cityAdministrativeEfficiency, cityCapitalDistance, monthlyIncomeForCity } from "../../../dist/packages/core/src/economy.js";
import { diminishingImprovementGain, recruitMoraleCost } from "../../../dist/packages/core/src/city-actions.js";
import {
  analyzeEnvelopment,
  effectiveLanchesterTroops,
  lanchesterAlpha,
  moraleCohesionMultiplier,
} from "../../../dist/packages/core/src/battle-map.js";
import { parseScenario } from "../../../dist/packages/core/src/scenario.js";
import { ADVISOR_BALANCE_CONFIG, resolveDecisionProfile } from "../../../dist/packages/core/src/advisor-balance-config.js";
import { assessStrategyPolicies, strategySearchDepth } from "../../../dist/packages/core/src/strategy.js";
import { createInitialState } from "../../../dist/packages/core/src/state.js";

const fixture = JSON.parse(readFileSync(new URL("../../data/scenarios/guandu-200.json", import.meta.url), "utf8"));
const parsedScenario = parseScenario(fixture);
assert.equal(parsedScenario.ok, true);
const scenario = parsedScenario.value;

function findSeedForRolls(maxRolls) {
  for (let seed = 1; seed < 100_000; seed += 1) {
    let state = createRng(seed);
    let matches = true;
    for (const maxRoll of maxRolls) {
      const roll = nextInt(state, 1, 100);
      state = roll.nextState;
      if (roll.value > maxRoll) {
        matches = false;
        break;
      }
    }
    if (matches) {
      return seed;
    }
  }
  throw new Error("No seed found for requested deterministic rolls.");
}

function findSeedForRollAbove(minimumRoll) {
  for (let candidate = 1; candidate < 100_000; candidate += 1) {
    if (nextInt(createRng(candidate), 1, 100).value > minimumRoll) return candidate;
  }
  throw new Error("No seed found for a failed negotiation.");
}

function findSeedForBattleRoll(maxRoll) {
  for (let seed = 1; seed < 100_000; seed += 1) {
    const terrain = nextInt(createRng(seed), 0, 2);
    if (nextInt(terrain.nextState, 1, 100).value <= maxRoll) return seed;
  }
  throw new Error("No seed found for requested battle roll.");
}

function captureLastCity(playerFactionId, seed) {
  const initial = createInitialState(scenario, playerFactionId);
  const cities = Object.fromEntries(Object.values(initial.cities).map((city) => [city.id, {
    ...city,
    factionId: city.id === "city_ye" ? "fac_yuan" : "fac_cao",
    troops: city.id === "city_ye" ? 100 : city.troops,
    morale: city.id === "city_ye" ? 1 : city.morale,
  }]));
  const attackerState = { ...initial, activeFactionId: "fac_cao", cities };
  const started = stepGame(attackerState, {
    type: "march", sourceCityId: "city_luoyang", targetCityId: "city_ye", generalId: "gen_xuhuang", troops: 5_000,
  }, createRng(seed));
  assert.equal(started.ok, true, JSON.stringify(started.error));

  const battle = started.nextState.battle;
  const adjacentBattle = {
    ...started.nextState,
    battle: {
      ...battle,
      units: {
        ...battle.units,
        gen_xuhuang: { ...battle.units.gen_xuhuang, position: { q: 1, r: 2 }, actedThisRound: false },
        gen_yuantan: { ...battle.units.gen_yuantan, position: { q: 2, r: 2 }, actedThisRound: false },
      },
    },
  };
  return stepGame(adjacentBattle, {
    type: "attackBattleUnit", attackerGeneralId: "gen_xuhuang", targetGeneralId: "gen_yuantan",
  }, started.nextRng);
}

test("the representative scenario creates a valid initial game state", () => {
  const state = createInitialState(scenario, "fac_cao");

  assert.equal(state.year, 200);
  assert.equal(state.month, 1);
  assert.equal(state.phase, "strategy");
  assert.equal(state.campaignOutcome, null);
  assert.deepEqual(state.campaignRules, { victoryCondition: "controlAllCities", defeatCondition: "noOwnedCities" });
  assert.equal(Object.keys(state.factions).length, 2);
  assert.equal(Object.keys(state.cities).length, 8);
  assert.equal(Object.keys(state.generals).length, 25);
});

test("developing a city spends gold once and emits a replayable domain event", () => {
  const state = createInitialState(scenario, "fac_cao");
  const rng = createRng(42);
  const command = { type: "developCity", cityId: "city_xuchang" };
  const first = stepGame(state, command, rng);
  const repeated = stepGame(state, command, rng);

  assert.equal(first.ok, true);
  assert.deepEqual(first, repeated);
  assert.equal(first.nextState.factions.fac_cao.gold, 2300);
  assert.equal(first.nextState.cities.city_xuchang.development, 82);
  assert.equal(first.nextState.cities.city_xuchang.actedThisTurn, true);
  assert.equal(first.nextRng, rng);
  assert.deepEqual(first.events, [{
    type: "cityDevelopmentImproved",
    cityId: "city_xuchang",
    factionId: "fac_cao",
    previousDevelopment: 80,
    newDevelopment: 82,
    goldSpent: 100,
  }]);
  assert.equal(state.factions.fac_cao.gold, 2400);
  assert.equal(state.cities.city_xuchang.development, 80);
  assert.equal(state.cities.city_xuchang.actedThisTurn, false);
});

test("commerce and irrigation improvements use the shared city action and gold budget", () => {
  const initial = createInitialState(scenario, "fac_cao");
  const commerce = stepGame(initial, { type: "improveCityCommerce", cityId: "city_xuchang" }, createRng(3));

  assert.equal(commerce.ok, true);
  assert.equal(commerce.nextState.cities.city_xuchang.commerce, 78);
  assert.equal(commerce.nextState.factions.fac_cao.gold, 2300);
  assert.equal(commerce.events[0].type, "cityCommerceImproved");
  assert.deepEqual(
    stepGame(commerce.nextState, { type: "improveCityIrrigation", cityId: "city_xuchang" }, createRng(3)).error,
    { code: "city-already-acted", cityId: "city_xuchang" },
  );

  const irrigation = stepGame(initial, { type: "improveCityIrrigation", cityId: "city_xuchang" }, createRng(3));
  assert.equal(irrigation.ok, true);
  assert.equal(irrigation.nextState.cities.city_xuchang.irrigation, 74);
  assert.equal(irrigation.events[0].type, "cityIrrigationImproved");
});

test("recruiting troops spends faction gold and food within city capacity", () => {
  const initial = createInitialState(scenario, "fac_cao");
  const recruited = stepGame(initial, { type: "recruitTroops", cityId: "city_xuchang", count: 1000 }, createRng(3));

  assert.equal(recruited.ok, true);
  assert.equal(recruited.nextState.cities.city_xuchang.troops, 21000);
  assert.equal(recruited.nextState.factions.fac_cao.gold, 1400);
  assert.equal(recruited.nextState.factions.fac_cao.food, 6200);
  assert.deepEqual(recruited.events[0], {
    type: "troopsRecruited", cityId: "city_xuchang", factionId: "fac_cao", count: 1000, goldSpent: 1000, foodSpent: 2000,
  });

  assert.deepEqual(
    stepGame(initial, { type: "recruitTroops", cityId: "city_xuchang", count: 750 }, createRng(3)).error,
    { code: "invalid-troop-count", count: 750 },
  );
  const fullCity = {
    ...initial,
    cities: { ...initial.cities, city_xuchang: { ...initial.cities.city_xuchang, troops: 29500 } },
  };
  assert.deepEqual(
    stepGame(fullCity, { type: "recruitTroops", cityId: "city_xuchang", count: 1000 }, createRng(3)).error,
    { code: "city-troop-capacity-exceeded", cityId: "city_xuchang", maximum: 30000 },
  );
});

test("transporting troops moves forces between adjacent owned cities and uses the source city action", () => {
  const initial = createInitialState(scenario, "fac_cao");
  const command = { type: "transportTroops", sourceCityId: "city_xuchang", targetCityId: "city_chenliu", count: 5_000 };
  assert.ok(listLegalCommands(initial, "fac_cao").some((candidate) => JSON.stringify(candidate) === JSON.stringify(command)));

  const transported = stepGame(initial, command, createRng(3));
  assert.equal(transported.ok, true);
  assert.equal(transported.nextState.cities.city_xuchang.troops, 15_000);
  assert.equal(transported.nextState.cities.city_xuchang.actedThisTurn, true);
  assert.equal(transported.nextState.cities.city_chenliu.troops, 25_000);
  assert.equal(transported.nextState.cities.city_chenliu.actedThisTurn, false);
  assert.equal(transported.nextState.factions.fac_cao.gold, initial.factions.fac_cao.gold);
  assert.equal(transported.nextState.factions.fac_cao.food, initial.factions.fac_cao.food);
  assert.deepEqual(transported.events[0], {
    type: "troopsTransported", sourceCityId: "city_xuchang", targetCityId: "city_chenliu", factionId: "fac_cao", count: 5_000,
  });
  assert.deepEqual(
    stepGame(transported.nextState, { type: "developCity", cityId: "city_xuchang" }, transported.nextRng).error,
    { code: "city-already-acted", cityId: "city_xuchang" },
  );
  assert.deepEqual(
    stepGame(initial, { ...command, count: 21_000 }, createRng(3)).error,
    { code: "invalid-troop-count", count: 21_000 },
  );
  assert.deepEqual(
    stepGame(initial, { type: "transportTroops", sourceCityId: "city_luoyang", targetCityId: "city_ye", count: 1_000 }, createRng(3)).error,
    { code: "city-not-owned", cityId: "city_ye", factionId: "fac_cao" },
  );
});

test("searching reveals a hidden general and recruitment updates faction membership", () => {
  const initial = createInitialState(scenario, "fac_cao");
  const rng = createRng(findSeedForRolls([93, 66]));
  const searched = stepGame(initial, { type: "searchGeneral", cityId: "city_xuchang" }, rng);

  assert.equal(searched.ok, true);
  assert.equal(searched.nextState.generals.gen_liuye.isKnown, true);
  assert.equal(searched.nextState.generals.gen_liuye.factionId, null);
  assert.equal(searched.nextState.factions.fac_cao.gold, 2350);
  assert.equal(searched.events[0].type, "generalDiscovered");

  const newMonth = stepGame(searched.nextState, { type: "endTurn" }, searched.nextRng);
  assert.equal(newMonth.ok, true);
  assert.equal(newMonth.nextState.phase, "strategy");
  assert.equal(newMonth.nextState.factions.fac_cao.gold, 5_140);
  const recruited = stepGame(newMonth.nextState, {
    type: "recruitGeneral", cityId: "city_xuchang", generalId: "gen_liuye",
  }, newMonth.nextRng);

  assert.equal(recruited.ok, true);
  assert.equal(recruited.nextState.generals.gen_liuye.factionId, "fac_cao");
  assert.equal(recruited.nextState.generals.gen_liuye.loyalty, 70);
  assert.equal(recruited.nextState.factions.fac_cao.gold, 4_840);
  assert.equal(recruited.events[0].type, "generalRecruited");
});

test("failed searches spend their stated cost and consume only the supplied RNG state", () => {
  const initial = createInitialState(scenario, "fac_cao");
  const seed = (() => {
    for (let candidate = 1; candidate < 100_000; candidate += 1) {
      if (nextInt(createRng(candidate), 1, 100).value > 93) return candidate;
    }
    throw new Error("No seed found for a failed search.");
  })();
  const rng = createRng(seed);
  const result = stepGame(initial, { type: "searchGeneral", cityId: "city_xuchang" }, rng);

  assert.equal(result.ok, true);
  assert.equal(result.nextState.factions.fac_cao.gold, 2350);
  assert.equal(result.nextState.cities.city_xuchang.actedThisTurn, true);
  assert.equal(result.nextState.generals.gen_liuye.isKnown, false);
  assert.equal(result.nextRng.cursor, 1);
  assert.equal(result.events[0].type, "generalSearchFailed");
});

test("successful diplomacy creates a six-month truce and expiry restores hostility", () => {
  const initial = createInitialState(scenario, "fac_cao");
  const negotiated = stepGame(initial, {
    type: "negotiate", targetFactionId: "fac_yuan", objective: "truce",
  }, createRng(findSeedForRolls([65])));

  assert.equal(negotiated.ok, true);
  assert.equal(negotiated.nextState.factions.fac_cao.gold, 2200);
  assert.equal(negotiated.nextState.factions.fac_cao.diplomacyUsedThisTurn, true);
  assert.equal(negotiated.nextState.diplomacy[0].status, "neutral");
  assert.equal(negotiated.nextState.diplomacy[0].expiresAtMonth, 2407);
  assert.equal(negotiated.events[0].type, "diplomacySucceeded");

  const beforeExpiry = { ...negotiated.nextState, month: 6 };
  const expired = stepGame(beforeExpiry, { type: "endTurn" }, negotiated.nextRng);
  assert.equal(expired.ok, true);
  assert.equal(expired.nextState.month, 7);
  assert.equal(expired.nextState.diplomacy[0].status, "hostile");
  assert.equal(expired.events.some((event) => event.type === "truceExpired"), true);
  assert.equal(expired.nextState.factions.fac_cao.diplomacyUsedThisTurn, false);
});

test("failed diplomacy records a target-specific AI cooldown without restricting player commands", () => {
  const campaign = {
    ...scenario,
    campaignRules: { ...scenario.campaignRules, strategy: "realm", aiPressure: true },
  };
  const initial = createInitialState(campaign, "fac_cao");
  const successChance = estimateDiplomacySuccessChance(initial, "fac_yuan", "truce");
  const failed = stepGame(initial, {
    type: "negotiate", targetFactionId: "fac_yuan", objective: "truce",
  }, createRng(findSeedForRollAbove(successChance)));

  assert.equal(failed.ok, true);
  assert.equal(failed.events[0].type, "diplomacyFailed");
  assert.equal(failed.nextState.factions.fac_cao.gold, initial.factions.fac_cao.gold - 200);
  assert.equal(
    failed.nextState.factions.fac_cao.diplomacyRetryAfter.fac_yuan.truce,
    initial.year * 12 + initial.month + 4,
  );

  const nextDiplomaticTurn = {
    ...failed.nextState,
    factions: {
      ...failed.nextState.factions,
      fac_cao: { ...failed.nextState.factions.fac_cao, diplomacyUsedThisTurn: false },
    },
  };
  assert.ok(listLegalCommands(nextDiplomaticTurn, "fac_cao").some((command) =>
    command.type === "negotiate" && command.targetFactionId === "fac_yuan" && command.objective === "truce"));

  const succeeded = stepGame(nextDiplomaticTurn, {
    type: "negotiate", targetFactionId: "fac_yuan", objective: "truce",
  }, createRng(findSeedForRolls([successChance])));
  assert.equal(succeeded.ok, true);
  assert.equal(succeeded.nextState.factions.fac_cao.diplomacyRetryAfter, undefined);
});

test("automatic diplomacy waits three full months before retrying the same offer", () => {
  const campaign = {
    ...scenario,
    campaignRules: { ...scenario.campaignRules, strategy: "realm", aiPressure: true },
  };
  const initial = createInitialState(campaign, "fac_cao");
  const month = initial.year * 12 + initial.month;
  const state = automaticDiplomacyState(initial, {
    fac_cao: {
      truce: month + 4,
    },
  });
  const choose = (given) => nextMonthCommand(given, beginMonthClose("auto", "automatic"))?.command;

  assert.equal(choose(state).type, "endTurn");
  assert.equal(choose(atDiplomaticMonth(state, month + 3)).type, "endTurn");
  assert.deepEqual(choose(atDiplomaticMonth(state, month + 4)), {
    type: "aiAction",
    factionId: "fac_yuan",
    command: { type: "negotiate", targetFactionId: "fac_cao", objective: "truce" },
  });

  const otherObjective = automaticDiplomacyState(initial, { fac_cao: { alliance: month + 4 } });
  assert.deepEqual(choose(otherObjective), {
    type: "aiAction",
    factionId: "fac_yuan",
    command: { type: "negotiate", targetFactionId: "fac_cao", objective: "truce" },
  });

  const alternateEnemy = automaticDiplomacyState(initial, { fac_cao: { truce: month + 4 } }, true);
  assert.deepEqual(choose(alternateEnemy), {
    type: "aiAction",
    factionId: "fac_yuan",
    command: { type: "negotiate", targetFactionId: "fac_extra", objective: "truce" },
  });
});

test("stable diplomatic preferences softly rank legal AI offers without changing neutral legacy states", () => {
  const initial = createInitialState(scenario, "fac_cao");
  const cities = Object.fromEntries(Object.entries(initial.cities).map(([id, city]) => [id, {
    ...city,
    troops: city.factionId === "fac_cao" ? 15_000 : 5_000,
  }]));
  const base = { ...initial, cities };
  const hostility = { type: "declareHostility", targetFactionId: "fac_yuan" };
  const alliance = { type: "negotiate", targetFactionId: "fac_yuan", objective: "alliance" };
  const withPreference = (preferences, targetReputation = 60) => ({
    ...base,
    factions: {
      ...base.factions,
      fac_cao: { ...base.factions.fac_cao, diplomaticPreferences: preferences },
      fac_yuan: { ...base.factions.fac_yuan, reputation: targetReputation },
    },
  });

  assert.equal(diplomacyPreferenceScore(base, "fac_cao", hostility), 0);
  assert.equal(diplomacyPreferenceScore(withPreference(["expansion"]), "fac_cao", hostility), 8);
  assert.equal(diplomacyPreferenceScore(withPreference(["statusQuo"]), "fac_cao", hostility), -9);
  assert.equal(diplomacyPreferenceScore(withPreference(["opportunism"]), "fac_cao", hostility), 7);
  assert.equal(diplomacyPreferenceScore(withPreference(["legitimacy"], 90), "fac_cao", alliance), 7);
});

test("breaking an alliance spends one diplomacy action and restores legal sorties", () => {
  const initial = createInitialState(scenario, "fac_cao");
  const successChance = estimateDiplomacySuccessChance(initial, "fac_yuan", "alliance");
  assert.notEqual(successChance, null);
  const allianceSeed = findSeedForRolls([successChance]);
  const allied = stepGame(initial, {
    type: "negotiate", targetFactionId: "fac_yuan", objective: "alliance",
  }, createRng(allianceSeed));
  assert.equal(allied.ok, true);
  assert.equal(allied.nextState.diplomacy[0].status, "allied");
  assert.equal(allied.nextState.diplomacy[0].expiresAtMonth, null);
  assert.deepEqual(stepGame(allied.nextState, { type: "breakAlliance", targetFactionId: "fac_yuan" }, allied.nextRng).error, {
    code: "diplomacy-already-used", factionId: "fac_cao",
  });

  const nextDiplomaticTurn = {
    ...allied.nextState,
    factions: { ...allied.nextState.factions, fac_cao: { ...allied.nextState.factions.fac_cao, diplomacyUsedThisTurn: false } },
  };
  const beforeBreakLegal = listLegalCommands(nextDiplomaticTurn, "fac_cao");
  assert.ok(beforeBreakLegal.some((command) => command.type === "breakAlliance" && command.targetFactionId === "fac_yuan"));
  assert.ok(!beforeBreakLegal.some((command) => command.type === "march" && command.sourceCityId === "city_chenliu" && command.targetCityId === "city_puyang"));

  const broken = stepGame(nextDiplomaticTurn, { type: "breakAlliance", targetFactionId: "fac_yuan" }, allied.nextRng);
  assert.equal(broken.ok, true);
  assert.equal(broken.nextState.diplomacy[0].status, "hostile");
  assert.equal(broken.nextState.diplomacy[0].expiresAtMonth, null);
  assert.equal(broken.nextState.factions.fac_cao.gold, allied.nextState.factions.fac_cao.gold - 200);
  assert.equal(broken.nextState.factions.fac_cao.diplomacyUsedThisTurn, true);
  assert.deepEqual(broken.nextRng, allied.nextRng);
  assert.deepEqual(broken.events, [{
    type: "allianceCancelled", factionId: "fac_cao", targetFactionId: "fac_yuan", goldSpent: 200,
  }]);
  const afterBreakLegal = listLegalCommands(broken.nextState, "fac_cao");
  assert.ok(afterBreakLegal.some((command) => command.type === "march" && command.sourceCityId === "city_chenliu" && command.targetCityId === "city_puyang"));

  const aiState = { ...broken.nextState, activeFactionId: "fac_yuan" };
  assert.ok(listLegalCommands(aiState, "fac_yuan").some((command) => command.type === "march"));
});

test("monthly settlement logs a choice-free supply report without blocking the next month", () => {
  const initial = createInitialState(scenario, "fac_cao");
  const settled = stepGame(initial, { type: "endTurn" }, createRng(81));
  assert.equal(settled.ok, true);
  assert.equal(settled.nextState.month, 2);
  assert.equal(settled.nextState.phase, "strategy");
  assert.equal(settled.nextState.pendingEventId, null);
  assert.deepEqual(settled.nextState.triggeredEventIds, ["evt_supply_report"]);
  assert.deepEqual(settled.nextState.resolvedEventIds, ["evt_supply_report"]);
  assert.equal(settled.nextState.factions.fac_cao.gold, 5_190);
  assert.equal(settled.nextState.factions.fac_cao.food, 18_300);
  assert.equal(settled.nextState.factions.fac_yuan.gold, 5_100);
  assert.equal(settled.nextState.factions.fac_yuan.food, 18_780);
  assert.equal(settled.events.filter((event) => event.type === "monthlySettlement").length, 2);
  assert.ok(settled.events.some((event) => event.type === "eventTriggered" && event.eventId === "evt_supply_report"));
  assert.equal(listLegalCommands(settled.nextState, "fac_cao").some((command) => command.type === "chooseEvent"), false);

  const march = stepGame(settled.nextState, { type: "endTurn" }, settled.nextRng);
  assert.equal(march.ok, true);
  assert.equal(march.nextState.month, 3);
  assert.equal(march.nextState.phase, "strategy");
  assert.equal(march.events.some((event) => event.type === "eventTriggered"), false);
});

test("a faction-specific event does not ask another player faction to decide", () => {
  const initial = createInitialState(scenario, "fac_yuan");
  const settled = stepGame(initial, { type: "endTurn" }, createRng(81));

  assert.equal(settled.ok, true);
  assert.equal(settled.nextState.month, 2);
  assert.equal(settled.nextState.phase, "strategy");
  assert.equal(settled.nextState.pendingEventId, null);
  assert.equal(settled.events.some((event) => event.type === "eventTriggered"), false);
});

test("AI strategy commands are recorded as selected actions and preserve player control", () => {
  const initial = createInitialState(scenario, "fac_cao");
  const aiAction = { type: "aiAction", factionId: "fac_yuan", command: { type: "developCity", cityId: "city_ye" } };
  const result = stepGame(initial, aiAction, createRng(83));
  assert.equal(result.ok, true);
  assert.equal(result.nextState.activeFactionId, "fac_cao");
  assert.equal(result.nextState.cities.city_ye.development, 86);
  assert.equal(result.nextState.factions.fac_yuan.gold, 2_150);
  assert.equal(result.events[0].type, "cityDevelopmentImproved");
  assert.deepEqual(stepGame(initial, { ...aiAction, factionId: "fac_cao" }, createRng(83)).error, {
    code: "invalid-ai-faction", factionId: "fac_cao",
  });
});

test("automatic faction policy attacks a neighboring garrison when it can match its force", () => {
  const initial = createInitialState(scenario, "fac_yuan");
  const plan = planAutomaticActions(initial, createRng(2026));
  assert.equal(plan.ok, true);
  assert.equal(plan.commands[0].type, "aiAction");
  assert.equal(plan.commands[0].factionId, "fac_cao");
  assert.deepEqual(plan.commands[0].command, {
    type: "march",
    sourceCityId: "city_chenliu",
    targetCityId: "city_puyang",
    generalId: plan.commands[0].command.generalId,
    troops: 20_000,
  });
  assert.ok(Object.values(initial.generals).some((general) => general.id === plan.commands[0].command.generalId && general.cityId === "city_chenliu"));
  assert.equal(plan.nextState.phase, "strategy");
});

test("disconnected cities lose supply, morale, and troops at monthly settlement", () => {
  const initial = createInitialState(scenario, "fac_cao");
  const isolated = {
    ...initial,
    cities: {
      ...initial.cities,
      city_xuchang: { ...initial.cities.city_xuchang, factionId: "fac_yuan" },
    },
  };
  const settled = stepGame(isolated, { type: "endTurn" }, createRng(82));
  assert.equal(settled.ok, true);
  assert.equal(settled.nextState.cities.city_runan.isSupplied, false);
  assert.equal(settled.nextState.cities.city_runan.troops, 11_400);
  assert.equal(settled.nextState.cities.city_runan.morale, 76);
  assert.ok(settled.events.some((event) => event.type === "citySupplyChanged" && event.cityId === "city_runan" && !event.isSupplied));
});

test("march starts an adjacent hex battle and retreat returns survivors to the source city", () => {
  const initial = createInitialState(scenario, "fac_cao");
  const rng = createRng(42);
  const commands = listLegalCommands(initial, "fac_cao");
  assert.ok(commands.some((command) => command.type === "march" && command.sourceCityId === "city_luoyang" && command.targetCityId === "city_ye"));

  const started = stepGame(initial, {
    type: "march", sourceCityId: "city_luoyang", targetCityId: "city_ye", generalId: "gen_xuhuang", troops: 5_000,
  }, rng);
  assert.equal(started.ok, true);
  assert.equal(started.nextState.phase, "battle");
  assert.equal(started.nextState.activeFactionId, "fac_cao");
  assert.equal(started.nextState.cities.city_luoyang.troops, 13_000);
  assert.equal(started.nextState.battle.tiles.length, 25);
  assert.equal(started.nextState.battle.units.gen_xuhuang.position.q, 0);
  assert.equal(started.events[0].type, "battleStarted");
  assert.ok(listLegalCommands(started.nextState, "fac_cao").some((command) => command.type === "moveBattleUnit" && command.generalId === "gen_xuhuang"));

  const moved = stepGame(started.nextState, {
    type: "moveBattleUnit", generalId: "gen_xuhuang", destination: { q: 1, r: 2 },
  }, started.nextRng);
  assert.equal(moved.ok, true);
  assert.equal(moved.nextState.battle.units.gen_xuhuang.position.q, 1);
  assert.equal(moved.nextRng.cursor, started.nextRng.cursor);
  assert.deepEqual(stepGame(moved.nextState, {
    type: "moveBattleUnit", generalId: "gen_xuhuang", destination: { q: 2, r: 2 },
  }, moved.nextRng).error, { code: "battle-unit-already-acted", generalId: "gen_xuhuang" });

  const retreated = stepGame(started.nextState, { type: "retreatBattle" }, started.nextRng);
  assert.equal(retreated.ok, true);
  assert.equal(retreated.nextState.phase, "strategy");
  assert.equal(retreated.nextState.battle, null);
  assert.equal(retreated.nextState.cities.city_luoyang.troops, 17_500);
  assert.equal(retreated.nextState.cities.city_ye.troops, 20_000);
  assert.deepEqual(retreated.events.map((event) => event.type), ["battleRetreated", "battleResolved"]);
});

test("a battle unit can wait once and the command is recorded without changing the random stream", () => {
  const initial = createInitialState(scenario, "fac_cao");
  const started = stepGame(initial, {
    type: "march", sourceCityId: "city_luoyang", targetCityId: "city_ye", generalId: "gen_xuhuang", troops: 5_000,
  }, createRng(42));
  assert.equal(started.ok, true);

  const wait = { type: "waitBattleUnit", generalId: "gen_xuhuang" };
  assert.ok(listLegalCommands(started.nextState, "fac_cao").some((command) => JSON.stringify(command) === JSON.stringify(wait)));
  const waited = stepGame(started.nextState, wait, started.nextRng);

  assert.equal(waited.ok, true);
  assert.equal(waited.nextState.battle.units.gen_xuhuang.actedThisRound, true);
  assert.equal(waited.nextRng, started.nextRng);
  assert.deepEqual(waited.events, [{ type: "battleUnitWaited", battleId: started.nextState.battle.id, generalId: "gen_xuhuang" }]);
  assert.deepEqual(stepGame(waited.nextState, wait, waited.nextRng).error, { code: "battle-unit-already-acted", generalId: "gen_xuhuang" });
});

test("automatic battle skips acted and confused units using only legal commands", () => {
  const initial = createInitialState(scenario, "fac_cao");
  const started = stepGame(initial, {
    type: "march", sourceCityId: "city_luoyang", targetCityId: "city_ye", generalId: "gen_xuhuang", troops: 5_000,
  }, createRng(42));
  assert.equal(started.ok, true);
  const battle = started.nextState.battle;
  const base = {
    ...started.nextState,
    battle: {
      ...battle,
      activeFactionId: "fac_cao",
      units: {
        ...battle.units,
        gen_xuhuang: { ...battle.units.gen_xuhuang, position: { q: 2, r: 2 } },
        gen_yuantan: { ...battle.units.gen_yuantan, position: { q: 3, r: 2 } },
      },
    },
  };
  const blockedUnits = [
    { ...base, battle: { ...base.battle, units: { ...base.battle.units, gen_xuhuang: { ...base.battle.units.gen_xuhuang, actedThisRound: true } } } },
    { ...base, battle: { ...base.battle, units: { ...base.battle.units, gen_xuhuang: { ...base.battle.units.gen_xuhuang, confusedUntilRound: base.battle.round } } } },
  ];

  for (const state of blockedUnits) {
    const commands = listLegalCommands(state, "fac_cao");
    assert.ok(commands.some((command) => command.type === "endBattleTurn"));
    assert.ok(!commands.some((command) => command.type === "attackBattleUnit"));
    const plan = planAutomaticBattleActions(state, started.nextRng);
    assert.equal(plan.ok, true, JSON.stringify(plan.error));
    assert.deepEqual(plan.commands[0], { type: "endBattleTurn" });

    let replayState = state;
    let replayRng = started.nextRng;
    for (const command of plan.commands) {
      const activeFactionId = replayState.battle.activeFactionId;
      const legal = listLegalCommands(replayState, activeFactionId);
      assert.ok(legal.some((candidate) => JSON.stringify(candidate) === JSON.stringify(command)), JSON.stringify(command));
      const result = stepGame(replayState, command, replayRng);
      assert.equal(result.ok, true, JSON.stringify(result.error));
      replayState = result.nextState;
      replayRng = result.nextRng;
    }
    assert.deepEqual(replayState, plan.nextState);
    assert.deepEqual(replayRng, plan.nextRng);
  }
});

test("a routed attacker returns strategy control to the player after defender counterattack", () => {
  const initial = createInitialState(scenario, "fac_cao");
  const weakGarrison = {
    ...initial,
    cities: {
      ...initial.cities,
      city_luoyang: { ...initial.cities.city_luoyang, troops: 1_000, morale: 1 },
    },
  };
  const started = stepGame(weakGarrison, {
    type: "march", sourceCityId: "city_luoyang", targetCityId: "city_ye", generalId: "gen_xuhuang", troops: 1_000,
  }, createRng(11));
  assert.equal(started.ok, true);
  const battle = started.nextState.battle;
  const defenderTurn = {
    ...started.nextState,
    battle: {
      ...battle,
      activeFactionId: "fac_yuan",
      units: {
        ...battle.units,
        gen_xuhuang: { ...battle.units.gen_xuhuang, position: { q: 3, r: 1 } },
        gen_yuantan: { ...battle.units.gen_yuantan, position: { q: 4, r: 1 } },
      },
    },
  };
  const counterattack = stepGame(defenderTurn, {
    type: "attackBattleUnit", attackerGeneralId: "gen_yuantan", targetGeneralId: "gen_xuhuang",
  }, started.nextRng);
  assert.equal(counterattack.ok, true);
  assert.equal(counterattack.nextState.phase, "strategy");
  assert.equal(counterattack.nextState.activeFactionId, "fac_cao");
  assert.equal(counterattack.nextState.battle, null);
  assert.equal(counterattack.nextState.cities.city_ye.factionId, "fac_yuan");
  assert.equal(counterattack.events.at(-1).winnerFactionId, "fac_yuan");
});

test("confuse delays a defender and a routed garrison transfers the city", () => {
  const initial = createInitialState(scenario, "fac_cao");
  const seed = findSeedForBattleRoll(52);
  const weakGarrison = {
    ...initial,
    cities: {
      ...initial.cities,
      city_ye: { ...initial.cities.city_ye, troops: 1_000, morale: 1 },
    },
  };
  const started = stepGame(weakGarrison, {
    type: "march", sourceCityId: "city_luoyang", targetCityId: "city_ye", generalId: "gen_xuhuang", troops: 5_000,
  }, createRng(seed));
  assert.equal(started.ok, true);

  const advanced = (state, rng, command) => {
    const result = stepGame(state, command, rng);
    assert.equal(result.ok, true, JSON.stringify(result.error));
    return result;
  };
  const movedNear = advanced(started.nextState, started.nextRng, {
    type: "moveBattleUnit", generalId: "gen_xuhuang", destination: { q: 1, r: 2 },
  });
  const defenderTurn = advanced(movedNear.nextState, movedNear.nextRng, { type: "endBattleTurn" });
  const firstAttackerTurn = advanced(defenderTurn.nextState, defenderTurn.nextRng, { type: "endBattleTurn" });
  const confused = advanced(firstAttackerTurn.nextState, firstAttackerTurn.nextRng, {
    type: "useBattleTactic", generalId: "gen_xuhuang", tactic: "confuse", targetGeneralId: "gen_yuantan",
  });
  assert.equal(confused.events[0].success, true);
  assert.equal(confused.nextState.battle.units.gen_yuantan.confusedUntilRound, 2);

  const defenderTurnAfterConfusion = advanced(confused.nextState, confused.nextRng, { type: "endBattleTurn" });
  assert.deepEqual(listLegalCommands(defenderTurnAfterConfusion.nextState, "fac_yuan"), [{ type: "endBattleTurn" }]);
  const nextRound = advanced(defenderTurnAfterConfusion.nextState, defenderTurnAfterConfusion.nextRng, { type: "endBattleTurn" });
  assert.equal(nextRound.nextState.battle.units.gen_yuantan.confusedUntilRound, null);

  const attackerMoved = advanced(nextRound.nextState, nextRound.nextRng, {
    type: "moveBattleUnit", generalId: "gen_xuhuang", destination: { q: 2, r: 2 },
  });
  const defenderTurnAgain = advanced(attackerMoved.nextState, attackerMoved.nextRng, { type: "endBattleTurn" });
  const defenderMoved = advanced(defenderTurnAgain.nextState, defenderTurnAgain.nextRng, {
    type: "moveBattleUnit", generalId: "gen_yuantan", destination: { q: 4, r: 1 },
  });
  const attackerTurn = advanced(defenderMoved.nextState, defenderMoved.nextRng, { type: "endBattleTurn" });
  const attackerMovedAgain = advanced(attackerTurn.nextState, attackerTurn.nextRng, {
    type: "moveBattleUnit", generalId: "gen_xuhuang", destination: { q: 3, r: 1 },
  });
  const defenderTurnThird = advanced(attackerMovedAgain.nextState, attackerMovedAgain.nextRng, { type: "endBattleTurn" });
  const attackerTurnThird = advanced(defenderTurnThird.nextState, defenderTurnThird.nextRng, { type: "endBattleTurn" });
  const captured = advanced(attackerTurnThird.nextState, attackerTurnThird.nextRng, {
    type: "attackBattleUnit", attackerGeneralId: "gen_xuhuang", targetGeneralId: "gen_yuantan",
  });
  assert.equal(captured.nextState.phase, "strategy");
  assert.equal(captured.nextState.battle, null);
  assert.equal(captured.nextState.cities.city_ye.factionId, "fac_cao");
  assert.equal(captured.nextState.cities.city_ye.troops, captured.events.find((event) => event.type === "cityCaptured").survivingTroops);
  assert.equal(captured.nextState.generals.gen_yuantan.factionId, null);
  assert.ok(captured.events.some((event) => event.type === "cityCaptured"));
  assert.ok(captured.events.some((event) => event.type === "battleResolved"));
});

test("capturing the final city ends the campaign with a replayable victory", () => {
  const result = captureLastCity("fac_cao", 71);
  const repeated = captureLastCity("fac_cao", 71);

  assert.equal(result.ok, true, JSON.stringify(result.error));
  assert.equal(result.nextState.phase, "ended");
  assert.deepEqual(result.nextState.campaignOutcome, { result: "victory", cityId: "city_ye", year: 200, month: 1 });
  assert.equal(Object.values(result.nextState.cities).filter((city) => city.factionId === "fac_cao").length, 8);
  assert.deepEqual(result.events.at(-1), {
    type: "campaignEnded", result: "victory", cityId: "city_ye", year: 200, month: 1, playerFactionId: "fac_cao",
  });
  assert.deepEqual(result.nextState, repeated.nextState);
  assert.deepEqual(result.events, repeated.events);
  assert.deepEqual(result.nextRng, repeated.nextRng);
  assert.deepEqual(listLegalCommands(result.nextState, "fac_cao"), []);
  assert.deepEqual(stepGame(result.nextState, { type: "endTurn" }, result.nextRng), { ok: false, error: { code: "game-ended" } });
  const postCampaignPlan = planAutomaticActions(result.nextState, result.nextRng);
  assert.deepEqual(postCampaignPlan.commands, []);
  assert.deepEqual(postCampaignPlan.nextState, result.nextState);
});

test("losing the final owned city ends the campaign with a replayable defeat", () => {
  const result = captureLastCity("fac_yuan", 71);

  assert.equal(result.ok, true, JSON.stringify(result.error));
  assert.equal(result.nextState.phase, "ended");
  assert.deepEqual(result.nextState.campaignOutcome, { result: "defeat", cityId: "city_ye", year: 200, month: 1 });
  assert.equal(Object.values(result.nextState.cities).filter((city) => city.factionId === "fac_yuan").length, 0);
  assert.deepEqual(result.events.at(-1), {
    type: "campaignEnded", result: "defeat", cityId: "city_ye", year: 200, month: 1, playerFactionId: "fac_yuan",
  });
  assert.deepEqual(listLegalCommands(result.nextState, "fac_yuan"), []);
  assert.deepEqual(planAutomaticActions(result.nextState, result.nextRng).commands, []);
});

test("fire tactics use seeded rolls and terrain damage while retaining replay determinism", () => {
  const initial = createInitialState(scenario, "fac_cao");
  const started = stepGame(initial, {
    type: "march", sourceCityId: "city_luoyang", targetCityId: "city_ye", generalId: "gen_xuhuang", troops: 5_000,
  }, createRng(2026));
  assert.equal(started.ok, true);
  const moved = stepGame(started.nextState, {
    type: "moveBattleUnit", generalId: "gen_xuhuang", destination: { q: 1, r: 2 },
  }, started.nextRng);
  const defenderTurn = stepGame(moved.nextState, { type: "endBattleTurn" }, moved.nextRng);
  const defenderMoved = stepGame(defenderTurn.nextState, {
    type: "moveBattleUnit", generalId: "gen_yuantan", destination: { q: 4, r: 1 },
  }, defenderTurn.nextRng);
  const attackerTurn = stepGame(defenderMoved.nextState, { type: "endBattleTurn" }, defenderMoved.nextRng);
  const attackerMoved = stepGame(attackerTurn.nextState, {
    type: "moveBattleUnit", generalId: "gen_xuhuang", destination: { q: 2, r: 2 },
  }, attackerTurn.nextRng);
  assert.equal(attackerMoved.ok, true);
  const defenderTurnAgain = stepGame(attackerMoved.nextState, { type: "endBattleTurn" }, attackerMoved.nextRng);
  const attackerTurnAgain = stepGame(defenderTurnAgain.nextState, { type: "endBattleTurn" }, defenderTurnAgain.nextRng);
  assert.ok(listLegalCommands(attackerTurnAgain.nextState, "fac_cao").some((command) => command.type === "useBattleTactic" && command.tactic === "fire"));

  const command = { type: "useBattleTactic", generalId: "gen_xuhuang", tactic: "fire", targetGeneralId: "gen_yuantan" };
  const fire = stepGame(attackerTurnAgain.nextState, command, attackerTurnAgain.nextRng);
  const repeated = stepGame(attackerTurnAgain.nextState, command, attackerTurnAgain.nextRng);
  assert.equal(fire.ok, true);
  assert.deepEqual(fire, repeated);
  assert.equal(fire.events[0].type, "battleTacticResolved");
  assert.equal(fire.events[0].tactic, "fire");
  assert.ok(fire.events[0].roll >= 1 && fire.events[0].roll <= 100);
  if (fire.events[0].success) {
    assert.ok(fire.events[0].powerRoll >= 80 && fire.events[0].powerRoll <= 120);
    assert.ok(fire.events[0].casualties > 0);
  }
});

test("city delegation runs its policy at turn end and disables direct city commands", () => {
  const initial = createInitialState(scenario, "fac_cao");
  const delegated = stepGame(initial, {
    type: "setCityDelegation", cityId: "city_xuchang", policy: "economy",
  }, createRng(3));

  assert.equal(delegated.ok, true);
  assert.equal(delegated.nextState.cities.city_xuchang.delegationPolicy, "economy");
  assert.deepEqual(delegated.nextState.factions.fac_cao.delegatedCityIds, ["city_xuchang"]);
  assert.deepEqual(
    stepGame(delegated.nextState, { type: "developCity", cityId: "city_xuchang" }, createRng(3)).error,
    { code: "city-delegated", cityId: "city_xuchang" },
  );
  assert.ok(!listLegalCommands(delegated.nextState, "fac_cao").some((command) => command.type === "developCity" && command.cityId === "city_xuchang"));

  const advanced = stepGame(delegated.nextState, { type: "endTurn" }, createRng(3));
  assert.equal(advanced.ok, true);
  assert.equal(advanced.nextState.month, 2);
  assert.equal(advanced.nextState.cities.city_xuchang.commerce, 78);
  assert.equal(advanced.nextState.factions.fac_cao.gold, 5_110);
  assert.equal(advanced.nextState.phase, "strategy");
  assert.equal(advanced.nextState.cities.city_xuchang.actedThisTurn, false);
  assert.deepEqual(advanced.events.map((event) => event.type), [
    "cityCommerceImproved", "monthlySettlement", "monthlySettlement", "turnAdvanced", "eventTriggered",
  ]);
});

test("invalid ownership, phase, action reuse, and insufficient funds are rejected without mutation", () => {
  const initial = createInitialState(scenario, "fac_cao");
  const rng = createRng(123);
  const command = { type: "developCity", cityId: "city_xuchang" };
  const otherFactionCommand = { type: "developCity", cityId: "city_ye" };
  const usedCity = {
    ...initial,
    cities: { ...initial.cities, city_xuchang: { ...initial.cities.city_xuchang, actedThisTurn: true } },
  };
  const noFunds = {
    ...initial,
    factions: { ...initial.factions, fac_cao: { ...initial.factions.fac_cao, gold: 99 } },
  };
  const wrongPhase = { ...initial, phase: "battle" };

  assert.deepEqual(stepGame(initial, otherFactionCommand, rng).error, {
    code: "city-not-owned", cityId: "city_ye", factionId: "fac_cao",
  });
  assert.deepEqual(stepGame(usedCity, command, rng).error, { code: "city-already-acted", cityId: "city_xuchang" });
  assert.deepEqual(stepGame(noFunds, command, rng).error, { code: "insufficient-gold", required: 100, available: 99 });
  assert.deepEqual(stepGame(wrongPhase, command, rng).error, { code: "invalid-phase", phase: "battle" });
  assert.deepEqual(initial.factions.fac_cao.gold, 2400);
  assert.deepEqual(initial.cities.city_xuchang.development, 80);
  assert.deepEqual(rng, { seed: 123, cursor: 0 });
});

test("a city at maximum development is rejected", () => {
  const initial = createInitialState(scenario, "fac_cao");
  const state = {
    ...initial,
    cities: { ...initial.cities, city_xuchang: { ...initial.cities.city_xuchang, development: 100 } },
  };
  const result = stepGame(state, { type: "developCity", cityId: "city_xuchang" }, createRng(7));

  assert.deepEqual(result.error, { code: "development-at-maximum", cityId: "city_xuchang" });
});

test("legal command previews match active ownership, action state, and available gold", () => {
  const initial = createInitialState(scenario, "fac_cao");
  const commands = listLegalCommands(initial, "fac_cao");

  assert.ok(commands.some((command) => command.type === "developCity" && command.cityId === "city_xuchang"));
  assert.ok(!commands.some((command) => command.type === "developCity" && command.cityId === "city_ye"));
  assert.ok(commands.some((command) => command.type === "endTurn"));

  const unavailable = {
    ...initial,
    factions: { ...initial.factions, fac_cao: { ...initial.factions.fac_cao, gold: 99 } },
  };
  const poorCommands = listLegalCommands(unavailable, "fac_cao");
  assert.ok(!poorCommands.some((command) => command.type === "developCity"));
  assert.ok(poorCommands.some((command) => command.type === "searchGeneral" && command.cityId === "city_xuchang"));
  assert.ok(poorCommands.some((command) => command.type === "endTurn"));
  assert.deepEqual(listLegalCommands(initial, "fac_yuan"), []);
});

test("recruitment options expose the actual resource and city capacity limit", () => {
  const initial = createInitialState(scenario, "fac_cao");
  assert.deepEqual(listRecruitableTroopCounts(initial, "city_xuchang"), [1_000, 2_000]);

  const limitedGold = {
    ...initial,
    factions: { ...initial.factions, fac_cao: { ...initial.factions.fac_cao, gold: 999 } },
  };
  assert.deepEqual(listRecruitableTroopCounts(limitedGold, "city_xuchang"), []);

  const limitedCapacity = {
    ...initial,
    cities: { ...initial.cities, city_xuchang: { ...initial.cities.city_xuchang, troops: 29_000 } },
  };
  assert.deepEqual(listRecruitableTroopCounts(limitedCapacity, "city_xuchang"), [1_000]);
  assert.deepEqual(listRecruitableTroopCounts(initial, "city_ye"), []);
});

test("city improvement previews use the monthly settlement formula and supply state", () => {
  const initial = createInitialState(scenario, "fac_cao");
  assert.deepEqual(estimateCityImprovementIncomeChange(initial, "city_xuchang", "commerce"), { gold: 20, food: 0 });
  assert.deepEqual(estimateCityImprovementIncomeChange(initial, "city_xuchang", "irrigation"), { gold: 0, food: 120 });

  const unsupplied = {
    ...initial,
    cities: Object.fromEntries(Object.values(initial.cities).map((city) => [city.id, {
      ...city,
      adjacentCityIds: city.id === "city_luoyang" ? [] : city.adjacentCityIds.filter((neighborId) => neighborId !== "city_luoyang"),
    }])),
  };
  assert.deepEqual(estimateCityImprovementIncomeChange(unsupplied, "city_luoyang", "commerce"), { gold: 10, food: 0 });
  assert.deepEqual(estimateCityImprovementIncomeChange(unsupplied, "city_luoyang", "irrigation"), { gold: 0, food: 60 });

  const nearlyMaxed = {
    ...initial,
    cities: { ...initial.cities, city_xuchang: { ...initial.cities.city_xuchang, commerce: 99 } },
  };
  assert.deepEqual(estimateCityImprovementIncomeChange(nearlyMaxed, "city_xuchang", "commerce"), { gold: 10, food: 0 });
});

test("ending a strategy turn advances the month and resets action flags", () => {
  const initial = createInitialState(scenario, "fac_cao");
  const acted = {
    ...initial,
    cities: { ...initial.cities, city_xuchang: { ...initial.cities.city_xuchang, actedThisTurn: true } },
    generals: { ...initial.generals, gen_caocao: { ...initial.generals.gen_caocao, actedThisTurn: true } },
  };
  const result = stepGame(acted, { type: "endTurn" }, createRng(42));

  assert.equal(result.ok, true);
  assert.equal(result.nextState.month, 2);
  assert.equal(result.nextState.year, 200);
  assert.equal(result.nextState.cities.city_xuchang.actedThisTurn, false);
  assert.equal(result.nextState.generals.gen_caocao.actedThisTurn, false);
  assert.deepEqual(result.events.map((event) => event.type), [
    "monthlySettlement", "monthlySettlement", "turnAdvanced", "eventTriggered",
  ]);
  assert.deepEqual(result.events[2], {
    type: "turnAdvanced", factionId: "fac_cao", previousYear: 200, previousMonth: 1, year: 200, month: 2,
  });
});

test("the December turn wraps to January of the next year", () => {
  const initial = createInitialState(scenario, "fac_cao");
  const december = { ...initial, year: 200, month: 12 };
  const result = stepGame(december, { type: "endTurn" }, createRng(42));

  assert.equal(result.ok, true);
  assert.equal(result.nextState.year, 201);
  assert.equal(result.nextState.month, 1);
});

test("truce previews use the same availability, cost and duration as the command", () => {
  const state = createInitialState(scenario, "fac_cao");
  const target = "fac_yuan";
  const command = { type: "negotiate", targetFactionId: target, objective: "truce" };
  const ready = previewNegotiation(state, target, "truce");
  assert.deepEqual(ready, {
    available: true, successChance: estimateDiplomacySuccessChance(state, target, "truce"),
    goldCost: 200, durationMonths: 6,
  });
  for (const [condition, code] of [
    [{ ...state, diplomacy: [] }, "diplomacy-objective-unavailable"],
    [{ ...state, factions: { ...state.factions, fac_cao: { ...state.factions.fac_cao, gold: 199 } } }, "insufficient-gold"],
    [{ ...state, factions: { ...state.factions, fac_cao: { ...state.factions.fac_cao, diplomacyUsedThisTurn: true } } }, "diplomacy-already-used"],
  ]) {
    const outcome = stepGame(condition, command, createRng(809));
    assert.equal(outcome.ok, false);
    assert.equal(outcome.error.code, code);
    assert.deepEqual(previewNegotiation(condition, target, "truce"), { available: false, error: outcome.error });
  }
});

test("a strategy directive projects exact legal city effects against a shared budget", () => {
  const state = createInitialState({ ...scenario, campaignRules: { ...scenario.campaignRules, strategyBriefing: "directives" } }, "fac_cao");
  const owned = Object.values(state.cities).filter((city) => city.factionId === state.playerFactionId);
  assert.ok(owned.every((city) => city.delegationPolicy === "balanced"));
  const rng = createRng(123);
  const manual = stepGame(state, { type: "setCityDelegation", cityId: owned[0].id, policy: null }, rng).nextState;
  const factionId = state.playerFactionId;
  const limited = { ...manual, factions: { ...manual.factions, [factionId]: { ...manual.factions[factionId], gold: 200 } } };
  const plan = planStrategyPolicy(limited, factionId, "stabilize");
  assert.equal(plan.commands.length, 2);
  assert.ok(plan.commands.every(({ cityId }) => cityId !== owned[0].id));
  const command = { type: "approveStrategyPolicy", policy: "stabilize" };
  const executed = stepGame(limited, command, rng);
  assert.equal(executed.ok, true);
  assert.equal(executed.nextState.factions[factionId].gold, 0);
  assert.deepEqual(executed.nextRng, rng);
  assert.deepEqual(executed.nextState.cities, plan.nextState.cities);
  assert.deepEqual(executed.events.slice(1), plan.events);
  assert.deepEqual(stepGame(executed.nextState, command, rng), { ok: false, error: { code: "strategy-policy-unavailable" } });
});

function lookaheadScenario() {
  return { ...scenario, campaignRules: { ...scenario.campaignRules, strategyBriefing: "lookahead" } };
}

function automaticDiplomacyState(initial, retryAfter, includeAlternateEnemy = false) {
  let cities = Object.fromEntries(Object.entries(initial.cities).map(([id, city]) => [id, {
    ...city,
    actedThisTurn: true,
    delegationPolicy: null,
    troops: city.factionId === "fac_yuan" ? 1_000 : 25_000,
  }]));
  let factions = {
    ...initial.factions,
    fac_yuan: {
      ...initial.factions.fac_yuan,
      gold: 5_000,
      diplomacyUsedThisTurn: false,
      ...(Object.keys(retryAfter).length === 0 ? {} : { diplomacyRetryAfter: retryAfter }),
    },
  };
  let diplomacy = initial.diplomacy.map((relation) => ({ ...relation, status: "hostile", expiresAtMonth: null }));

  if (includeAlternateEnemy) {
    const neighbor = cities.city_ye;
    cities = {
      ...cities,
      city_ye: { ...neighbor, adjacentCityIds: [...neighbor.adjacentCityIds, "city_extra"] },
      city_extra: {
        ...neighbor,
        id: "city_extra",
        name: "추가 접경",
        factionId: "fac_extra",
        adjacentCityIds: [neighbor.id],
        troops: 150_000,
      },
    };
    factions = {
      ...factions,
      fac_extra: {
        ...initial.factions.fac_yuan,
        id: "fac_extra",
        name: "추가 세력",
        capitalCityId: "city_extra",
        gold: 5_000,
        food: 5_000,
        delegatedCityIds: [],
        diplomacyUsedThisTurn: false,
      },
    };
    diplomacy = [...diplomacy, {
      factionA: "fac_yuan", factionB: "fac_extra", status: "hostile", expiresAtMonth: null,
    }];
  }

  return { ...initial, cities, factions, diplomacy };
}

function atDiplomaticMonth(state, absoluteMonth) {
  const year = Math.floor((absoluteMonth - 1) / 12);
  return {
    ...state,
    year,
    month: absoluteMonth - year * 12,
    factions: Object.fromEntries(Object.entries(state.factions).map(([id, faction]) => [id, {
      ...faction,
      diplomacyUsedThisTurn: false,
    }])),
  };
}

test("strategy search uses intelligence to choose a reproducible projection horizon", () => {
  const state = createInitialState(lookaheadScenario(), "fac_cao");
  const advisor = strategyAdvisor(state, "fac_cao");
  const outcomes = [75, 88, 96].map((intellect, index) => {
    const generals = Object.fromEntries(Object.entries(state.generals).map(([id, general]) => [id,
      general.factionId !== "fac_cao" ? general : { ...general, stats: { ...general.stats, intellect: id === advisor.id ? intellect : 30 } }]));
    const given = { ...state, generals };
    const before = JSON.stringify(given);
    const options = assessStrategyPolicies(given, "fac_cao");
    assert.equal(options.length, 3);
    assert.ok(options.every(({ forecast }) => forecast.depth === index + 1 && forecast.opponent === "fac_yuan"));
    assert.deepEqual(assessStrategyPolicies(given, "fac_cao"), options);
    assert.equal(JSON.stringify(given), before);
    return options[0].score;
  });
  assert.equal(new Set(outcomes).size, 3);
});

test("player advisor intellect is invariant across difficulty while AI starts and depth scale by difficulty", () => {
  const normal = createInitialState(lookaheadScenario(), "fac_cao", "normal");
  const easy = createInitialState(lookaheadScenario(), "fac_cao", "easy");
  const hard = createInitialState(lookaheadScenario(), "fac_cao", "hard");
  assert.deepEqual(easy.factions.fac_cao, normal.factions.fac_cao);
  assert.deepEqual(hard.factions.fac_cao, normal.factions.fac_cao);
  const raw = lookaheadScenario();
  const rawYuan = raw.factions.find(({ id }) => id === "fac_yuan");
  const rawTroops = Object.fromEntries(raw.cities.map((city) => [city.id, city.troops]));
  for (const [state, scale] of [
    [easy, ADVISOR_BALANCE_CONFIG.aiResourceScale.easy],
    [normal, ADVISOR_BALANCE_CONFIG.aiResourceScale.normal],
    [hard, ADVISOR_BALANCE_CONFIG.aiResourceScale.hard],
  ]) {
    assert.equal(state.factions.fac_yuan.gold, Math.round(rawYuan.gold * scale));
    assert.equal(state.factions.fac_yuan.food, Math.round(rawYuan.food * scale));
    for (const city of Object.values(state.cities)) {
      assert.equal(city.troops, city.factionId === "fac_cao" ? rawTroops[city.id]
        : Math.min(30_000, Math.round(rawTroops[city.id] * scale)));
    }
  }
  assert.equal(strategySearchDepth(easy, "fac_yuan"), 1);
  assert.equal(strategySearchDepth(normal, "fac_yuan"), 2);
  // Hard no longer forces every AI to full-depth search. Doing so stacked with the resource spike into
  // a 0% cliff for a surrounded power, so hard is capped at depth 2 while its intellect/resource edge
  // still out-scales normal. A player advisor with top intellect still reaches depth 3.
  assert.ok(strategySearchDepth(hard, "fac_yuan") >= strategySearchDepth(normal, "fac_yuan"));
  assert.equal(strategySearchDepth(hard, "fac_yuan"), 2);
  assert.ok(ADVISOR_BALANCE_CONFIG.aiEffectiveInt.hard > ADVISOR_BALANCE_CONFIG.aiEffectiveInt.normal);
  assert.equal(resolveDecisionProfile({ role: "player_advisor", intelligence: 97, difficulty: "hard" }).lookaheadDepth, 3);
  assert.equal(strategySearchDepth(hard, "fac_cao"), strategySearchDepth(easy, "fac_cao"));
});

test("the advisor keeps a reserve against hostile cities outside its march target", () => {
  const campaign = {
    ...scenario,
    campaignRules: {
      ...scenario.campaignRules,
      strategy: "realm",
      aiPressure: true,
      strategyBriefing: "lookahead",
      advisorCourt: "court-v1",
      advisorStyles: "styles-v1",
    },
  };
  const initial = createInitialState(campaign, "fac_cao");
  const cities = Object.fromEntries(Object.entries(initial.cities).map(([id, city]) => [id, {
    ...city,
    actedThisTurn: id !== "city_luoyang",
    ...(id === "city_luoyang" ? { troops: 30_000 } : {}),
    ...(id === "city_ye" ? { troops: 10_000 } : {}),
    ...(id === "city_chenliu" ? { factionId: "fac_yuan", troops: 20_000 } : {}),
  }]));
  const state = {
    ...initial,
    cities,
    diplomacy: initial.diplomacy.map((relation) => ({ ...relation, status: "hostile" })),
    factions: {
      ...initial.factions,
      fac_cao: { ...initial.factions.fac_cao, diplomacyUsedThisTurn: true },
    },
  };

  const selected = nextMonthCommand(state, beginMonthClose("auto", "automatic"));

  assert.equal(selected?.command.type, "march");
  assert.equal(selected.command.sourceCityId, "city_luoyang");
  assert.ok(selected.command.troops <= 23_000);
});

test("summarizeBattleEnd produces deterministic player and carryover summaries and ignores AI-only battles", () => {
  const initial = createInitialState(scenario, "fac_cao");
  const opened = stepGame(initial, {
    type: "march",
    sourceCityId: "city_luoyang",
    targetCityId: "city_ye",
    generalId: "gen_xuhuang",
    troops: 5_000,
  }, createRng(101));
  assert.equal(opened.ok, true);

  const retreated = stepGame(opened.nextState, { type: "retreatBattle" }, opened.nextRng);
  assert.equal(retreated.ok, true);
  const summary = summarizeBattleEnd(opened.nextState, retreated.nextState, retreated.events);
  assert.ok(summary !== null);
  assert.equal(summary.outcomeForAttacker, "retreat");
  assert.equal(summary.carriedOver, false);
  assert.equal(summary.initialAttackerTroops, 5_000);
  assert.equal(summary.remainingAttackerTroops, 4_500);
  assert.equal(isPlayerInvolvedBattleSummary(summary, "fac_cao"), true);
  assert.equal(isPlayerInvolvedBattleSummary(summary, "fac_sun"), false);

  const syntheticCarryover = summarizeBattleEnd(opened.nextState, retreated.nextState, [{
    type: "battleResolved",
    battleId: opened.nextState.battle.id,
    winnerFactionId: "fac_yuan",
    loserFactionId: "fac_cao",
    targetCityId: "city_ye",
    cause: "timeLimit",
    attackerSurvivors: 4_000,
    defenderSurvivors: 18_000,
  }]);
  assert.equal(syntheticCarryover?.carriedOver, true);
  assert.equal(syntheticCarryover?.outcomeForAttacker, "carryover");

  // Same-step fatal damage reports exact 0 remaining attacker troops rather than pre-damage half.
  const fatalBefore = {
    ...opened.nextState,
    battle: {
      ...opened.nextState.battle,
      activeFactionId: "fac_yuan",
      units: {
        ...opened.nextState.battle.units,
        gen_xuhuang: { ...opened.nextState.battle.units.gen_xuhuang, position: { q: 3, r: 2 }, troops: 1_000 },
      },
    },
  };
  const fatalAfter = stepGame(fatalBefore, {
    type: "attackBattleUnit",
    attackerGeneralId: fatalBefore.battle.defenderGeneralId,
    targetGeneralId: "gen_xuhuang",
  }, opened.nextRng);
  if (fatalAfter.ok && fatalAfter.events.some((e) => e.type === "battleResolved")) {
    const fatalSummary = summarizeBattleEnd(fatalBefore, fatalAfter.nextState, fatalAfter.events);
    assert.equal(fatalSummary?.remainingAttackerTroops, 0);
  }
});

test("defeated generals resolve deterministic fates, never die on timeLimit, and handle ruler succession", () => {
  const initial = createInitialState(scenario, "fac_cao");
  const setup = {
    ...initial,
    cities: {
      ...initial.cities,
      city_chenliu: { ...initial.cities.city_chenliu, troops: 20_000, morale: 95 },
      city_puyang: { ...initial.cities.city_puyang, factionId: "fac_yuan", troops: 200, morale: 5 },
    },
    generals: {
      ...initial.generals,
      gen_yanliang: { ...initial.generals.gen_yanliang, cityId: "city_puyang", factionId: "fac_yuan" },
    },
  };
  const opened = stepGame(setup, {
    type: "march",
    sourceCityId: "city_chenliu",
    targetCityId: "city_puyang",
    generalId: "gen_caoren",
    troops: 12_000,
  }, createRng(700));
  assert.equal(opened.ok, true);

  // Auto-resolve the rout and assert generalFateResolved fired cleanly.
  const battlePlan = planAutomaticBattleActions(opened.nextState, opened.nextRng);
  assert.equal(battlePlan.ok, true);
  assert.equal(battlePlan.nextState.phase, "strategy");
  const allBattleEvents = battlePlan.commands.flatMap((cmd, idx) => {
    const prev = battlePlan.commands.slice(0, idx).reduce(
      (acc, c) => stepGame(acc.nextState, c, acc.nextRng),
      { ok: true, nextState: opened.nextState, nextRng: opened.nextRng, events: [] },
    );
    return stepGame(prev.nextState, cmd, prev.nextRng).events ?? [];
  });
  const fateEvent = allBattleEvents.find((e) => e.type === "generalFateResolved");
  assert.ok(fateEvent !== undefined);
  assert.ok(["escaped", "captured", "kia"].includes(fateEvent.fate));

  // Time-limit resolution on round 12 never sets status = "dead".
  const timedBattle = {
    ...opened.nextState,
    battle: {
      ...opened.nextState.battle,
      round: 12,
      formation: { control: "manual", road: "plain", objective: { q: 4, r: 2 }, stronghold: { q: 4, r: 2 }, attackerHeld: false },
    },
  };
  const timedEnd = stepGame(timedBattle, { type: "endBattleTurn" }, createRng(42));
  assert.equal(timedEnd.ok, true);
  assert.equal(timedEnd.events.some((e) => e.type === "generalFateResolved" && e.fate === "kia"), false);

  // Ruler loss in a multi-city faction triggers ruler succession to highest-charisma officer.
  const successionSetup = {
    ...initial,
    cities: {
      ...initial.cities,
      city_chenliu: { ...initial.cities.city_chenliu, troops: 20_000, morale: 95 },
      city_puyang: { ...initial.cities.city_puyang, factionId: "fac_yuan", troops: 200, morale: 5 },
      city_ye: { ...initial.cities.city_ye, factionId: "fac_yuan", troops: 12_000 },
    },
    generals: {
      ...initial.generals,
      gen_yuanshang: { ...initial.generals.gen_yuanshang, cityId: "city_ye" },
      gen_zhanghe: { ...initial.generals.gen_zhanghe, cityId: "city_ye" },
      gen_gaolan: { ...initial.generals.gen_gaolan, cityId: "city_ye" },
      gen_yuanshao: { ...initial.generals.gen_yuanshao, cityId: "city_puyang", factionId: "fac_yuan" },
    },
  };
  const vsRuler = stepGame(successionSetup, {
    type: "march",
    sourceCityId: "city_chenliu",
    targetCityId: "city_puyang",
    generalId: "gen_caoren",
    troops: 12_000,
  }, createRng(100));
  assert.equal(vsRuler.ok, true);
  assert.equal(vsRuler.nextState.battle.defenderGeneralId, "gen_yuanshao");
  // Find a seed step where gen_yuanshao is captured/kia (not escaped) and verify rulerSucceeded fires.
  let foundSuccession = false;
  for (let seedOffset = 1; seedOffset <= 80 && !foundSuccession; seedOffset += 1) {
    const curState = {
      ...vsRuler.nextState,
      battle: {
        ...vsRuler.nextState.battle,
        units: {
          ...vsRuler.nextState.battle.units,
          gen_caoren: { ...vsRuler.nextState.battle.units.gen_caoren, position: { q: 2, r: 2 } },
          gen_yuanshao: { ...vsRuler.nextState.battle.units.gen_yuanshao, position: { q: 3, r: 2 }, troops: 200 },
        },
      },
    };
    const res = stepGame(curState, { type: "attackBattleUnit", attackerGeneralId: "gen_caoren", targetGeneralId: "gen_yuanshao" }, createRng(seedOffset));
    assert.equal(res.ok, true);
    if (res.events.some((e) => e.type === "rulerSucceeded")) {
      foundSuccession = true;
      const ev = res.events.find((e) => e.type === "rulerSucceeded");
      assert.equal(ev.factionId, "fac_yuan");
      assert.equal(ev.previousRulerId, "gen_yuanshao");
      assert.notEqual(res.nextState.factions.fac_yuan.rulerGeneralId, "gen_yuanshao");
    }
  }
  assert.equal(foundSuccession, true);
});

test("prisoner disposition handles recruit, refusal, execute penalty, and release bonus", () => {
  const initial = createInitialState(scenario, "fac_cao");
  const withPrisoner = {
    ...initial,
    generals: {
      ...initial.generals,
      gen_yanliang: {
        ...initial.generals.gen_yanliang,
        factionId: null,
        cityId: "city_xuchang",
        status: "captured",
        capturedByFactionId: "fac_cao",
        originFactionId: "fac_yuan",
        loyalty: 50,
        recruitRefused: false,
      },
      gen_wenchou: {
        ...initial.generals.gen_wenchou,
        factionId: null,
        cityId: "city_xuchang",
        status: "captured",
        capturedByFactionId: "fac_cao",
        originFactionId: "fac_yuan",
        loyalty: 85,
        recruitRefused: false,
      },
    },
  };

  const baseChance = estimatePrisonerRecruitChance(withPrisoner, "fac_cao", "gen_yanliang");
  assert.ok(baseChance !== null && baseChance > 0 && baseChance <= 90);

  // Executing lowers future recruit probability (-5 per execution).
  const exec = stepGame(withPrisoner, { type: "resolvePrisoner", generalId: "gen_wenchou", disposition: "execute" }, createRng(10));
  assert.equal(exec.ok, true);
  assert.equal(exec.nextState.generals.gen_wenchou.status, "dead");
  assert.equal(exec.nextState.factions.fac_cao.executionCount, 1);
  assert.equal(estimatePrisonerRecruitChance(exec.nextState, "fac_cao", "gen_yanliang"), Math.max(15, baseChance - 5));

  // Releasing returns prisoner to surviving origin faction (or free if eliminated) and eases execution penalty.
  const rel = stepGame(exec.nextState, { type: "resolvePrisoner", generalId: "gen_yanliang", disposition: "release" }, exec.nextRng);
  assert.equal(rel.ok, true);
  assert.equal(rel.nextState.generals.gen_yanliang.status, "active");
  assert.equal(rel.nextState.generals.gen_yanliang.factionId, "fac_yuan");
  assert.equal(rel.nextState.factions.fac_cao.releaseCount, 1);
  assert.equal(rel.nextState.factions.fac_cao.executionCount, 0);

  // Recruiting can either succeed (becomes active in captor faction) or refuse (locks retry).
  let sawSuccess = false;
  let sawRefusal = false;
  for (let s = 1; s <= 50 && (!sawSuccess || !sawRefusal); s += 1) {
    const attempt = stepGame(withPrisoner, { type: "resolvePrisoner", generalId: "gen_yanliang", disposition: "recruit" }, createRng(s));
    assert.equal(attempt.ok, true);
    const ev = attempt.events.find((e) => e.type === "prisonerResolved");
    assert.ok(ev !== undefined);
    if (ev.success) {
      sawSuccess = true;
      assert.equal(attempt.nextState.generals.gen_yanliang.status, "active");
      assert.equal(attempt.nextState.generals.gen_yanliang.factionId, "fac_cao");
    } else {
      sawRefusal = true;
      assert.equal(attempt.nextState.generals.gen_yanliang.status, "captured");
      assert.equal(attempt.nextState.generals.gen_yanliang.recruitRefused, true);
      const retry = stepGame(attempt.nextState, { type: "resolvePrisoner", generalId: "gen_yanliang", disposition: "recruit" }, attempt.nextRng);
      assert.equal(retry.ok, false);
      assert.equal(retry.error.code, "prisoner-recruit-refused");
    }
  }
  assert.ok(sawSuccess && sawRefusal);
});

test("loyalty reward, key retainers max 3, quarterly bonus, and advisor auto-rewarding behave deterministically", () => {
  const initial = createInitialState(scenario, "fac_cao");
  const officers = Object.values(initial.generals)
    .filter((g) => g.factionId === "fac_cao" && g.id !== initial.factions.fac_cao.rulerGeneralId)
    .sort((a, b) => a.id.localeCompare(b.id));
  assert.ok(officers.length >= 4);

  let state = {
    ...initial,
    month: 3,
    factions: {
      ...initial.factions,
      fac_cao: { ...initial.factions.fac_cao, gold: 5_000 },
    },
    generals: {
      ...initial.generals,
      [officers[0].id]: { ...officers[0], loyalty: 62 },
    },
  };
  let rng = createRng(55);

  // Reward costs 200 gold, raises loyalty +12, and blocks duplicate reward same turn.
  const rewarded = stepGame(state, { type: "rewardGeneral", generalId: officers[0].id }, rng);
  assert.equal(rewarded.ok, true);
  assert.equal(rewarded.nextState.generals[officers[0].id].loyalty, 74);
  assert.equal(rewarded.nextState.factions.fac_cao.gold, 5_000 - REWARD_GENERAL_GOLD);
  const dupReward = stepGame(rewarded.nextState, { type: "rewardGeneral", generalId: officers[0].id }, rewarded.nextRng);
  assert.equal(dupReward.ok, false);
  assert.equal(dupReward.error.code, "general-reward-unavailable");

  // Assign up to 3 key retainers; 4th must be rejected.
  state = rewarded.nextState;
  rng = rewarded.nextRng;
  for (let i = 0; i < 3; i += 1) {
    const res = stepGame(state, { type: "designateKeyRetainer", generalId: officers[i].id, role: "retainer", assign: true }, rng);
    assert.equal(res.ok, true);
    state = res.nextState;
    rng = res.nextRng;
  }
  const fourth = stepGame(state, { type: "designateKeyRetainer", generalId: officers[3].id, role: "retainer", assign: true }, rng);
  assert.equal(fourth.ok, false);
  assert.equal(fourth.error.code, "key-retainer-limit-reached");

  // Un-honored low-loyalty officer in an isolated unsupplied city (city_runan) decays -2 at quarterly turn (month 3 -> month 4),
  // while key retainer gains quarterly +4.
  const lowId = officers[3].id;
  state = {
    ...state,
    factions: {
      ...state.factions,
      fac_cao: { ...state.factions.fac_cao, capitalCityId: "city_chenliu" },
    },
    cities: {
      ...state.cities,
      city_xuchang: { ...state.cities.city_xuchang, factionId: "fac_yuan" },
      city_ye: { ...state.cities.city_ye, factionId: "fac_yuan" },
      city_runan: { ...state.cities.city_runan, factionId: "fac_cao", isSupplied: false, governorGeneralId: null },
    },
    generals: {
      ...state.generals,
      [lowId]: { ...state.generals[lowId], cityId: "city_runan", loyalty: 65, honoredThisTurn: false },
      [officers[0].id]: { ...state.generals[officers[0].id], cityId: "city_chenliu", loyalty: 80 },
    },
  };
  const ended = stepGame(state, { type: "endTurn" }, rng);
  assert.equal(ended.ok, true);
  assert.equal(ended.nextState.month, 4);
  assert.equal(ended.nextState.generals[officers[0].id].loyalty, 84);
  assert.equal(ended.nextState.generals[lowId].loyalty, 63);
  assert.equal(ended.nextState.generals[officers[0].id].rewardedThisTurn, false);

  // Advisor auto-rewarding & AI prisoner resolution in nextMonthCommand.
  const lowAi = Object.values(initial.generals).find((g) => g.factionId === "fac_yuan" && g.id !== initial.factions.fac_yuan.rulerGeneralId);
  const autoState = {
    ...initial,
    factions: {
      ...initial.factions,
      fac_yuan: { ...initial.factions.fac_yuan, gold: 2_000 },
    },
    generals: {
      ...initial.generals,
      [lowAi.id]: { ...lowAi, loyalty: 60 },
      gen_xuhuang: {
        ...initial.generals.gen_xuhuang,
        factionId: null,
        status: "captured",
        capturedByFactionId: "fac_yuan",
        originFactionId: "fac_cao",
        recruitRefused: true,
      },
    },
  };
  const aiMonthCmd = nextMonthCommand(autoState, beginMonthClose("auto", "automatic"));
  assert.ok(aiMonthCmd !== null && aiMonthCmd.command.type === "aiAction");
  assert.equal(aiMonthCmd.command.factionId, "fac_yuan");
  assert.equal(aiMonthCmd.command.command.type, "resolvePrisoner");
});

test("Lanchester normalization, morale cohesion collapse, and reason tags apply consistently in preview and combat", () => {
  assert.equal(effectiveLanchesterTroops(1_000, lanchesterAlpha("hill", false)), 1_000);
  assert.equal(effectiveLanchesterTroops(1_000, lanchesterAlpha("plain", false)), 1_000);
  assert.ok(
    effectiveLanchesterTroops(5_000, lanchesterAlpha("plain", false))
      > effectiveLanchesterTroops(5_000, lanchesterAlpha("hill", false)),
  );
  assert.ok(
    effectiveLanchesterTroops(5_000, lanchesterAlpha("plain", true))
      > effectiveLanchesterTroops(5_000, lanchesterAlpha("plain", false)),
  );
  assert.equal(moraleCohesionMultiplier(45), 1);
  assert.ok(Math.abs(moraleCohesionMultiplier(25) - 0.85) < 1e-9);
  assert.ok(moraleCohesionMultiplier(10) < 0.65);

  const initial = createInitialState(scenario, "fac_cao");
  const started = stepGame(initial, {
    type: "march",
    sourceCityId: "city_luoyang",
    targetCityId: "city_ye",
    generalId: "gen_xuhuang",
    troops: 5_000,
  }, createRng(15));
  assert.equal(started.ok, true);

  const baseBattle = started.nextState.battle;
  const makeState = (attackerMorale, targetMorale, tilePos) => ({
    ...started.nextState,
    battle: {
      ...baseBattle,
      tiles: baseBattle.tiles.map((t) =>
        t.position.q === tilePos.q && t.position.r === tilePos.r ? { ...t, terrain: "hill" } : t),
      units: {
        ...baseBattle.units,
        gen_xuhuang: { ...baseBattle.units.gen_xuhuang, position: { q: 1, r: 2 }, morale: attackerMorale, actedThisRound: false },
        gen_yuantan: { ...baseBattle.units.gen_yuantan, position: tilePos, morale: targetMorale, actedThisRound: false },
      },
    },
  });

  const normalHill = makeState(80, 80, { q: 2, r: 2 });
  const shakenHill = makeState(30, 80, { q: 2, r: 2 });
  const collapsedHill = makeState(15, 20, { q: 2, r: 2 });

  const normalPreview = listBattleTargets(normalHill, "gen_xuhuang", "attackBattleUnit")[0];
  const shakenPreview = listBattleTargets(shakenHill, "gen_xuhuang", "attackBattleUnit")[0];
  const collapsedPreview = listBattleTargets(collapsedHill, "gen_xuhuang", "attackBattleUnit")[0];

  assert.ok(shakenPreview.casualties.maximum < normalPreview.casualties.maximum);
  assert.ok(collapsedPreview.casualties.maximum < shakenPreview.casualties.maximum);
  assert.ok(normalPreview.reasonTags.includes("길목 방어(집중 제한)"));
  assert.ok(shakenPreview.reasonTags.includes("사기 동요"));
  assert.ok(collapsedPreview.reasonTags.includes("응집력 붕괴"));
  assert.ok(collapsedPreview.reasonTags.length <= 2);

  // Actual combat stays within friction preview range and applies +25% extra morale damage when target < 25 morale.
  const execNormal = stepGame(normalHill, { type: "attackBattleUnit", attackerGeneralId: "gen_xuhuang", targetGeneralId: "gen_yuantan" }, started.nextRng);
  const execCollapsed = stepGame(collapsedHill, { type: "attackBattleUnit", attackerGeneralId: "gen_xuhuang", targetGeneralId: "gen_yuantan" }, started.nextRng);
  assert.equal(execNormal.ok, true);
  assert.equal(execCollapsed.ok, true);
  const cNorm = execNormal.events[0].casualties;
  assert.ok(cNorm >= normalPreview.casualties.minimum && cNorm <= normalPreview.casualties.maximum);
  const cColl = execCollapsed.events[0].casualties;
  assert.ok(cColl >= collapsedPreview.casualties.minimum && cColl <= collapsedPreview.casualties.maximum);

  const fireEstimate = estimateBattleFireCasualties(normalHill, "gen_xuhuang", "gen_yuantan");
  assert.ok(fireEstimate !== null && fireEstimate.minimum <= fireEstimate.maximum);
});

test("non-adjacent hex envelopment detects 2-way flank and 3-way surround without manual facing", () => {
  const initial = createInitialState(scenario, "fac_cao");
  const started = stepGame(initial, {
    type: "march",
    sourceCityId: "city_luoyang",
    targetCityId: "city_ye",
    generalId: "gen_xuhuang",
    troops: 5_000,
  }, createRng(21));
  const battle = started.nextState.battle;
  const targetPos = { q: 2, r: 2 };
  const makeMultiUnitBattle = (positions, confusedFirst = false) => ({
    ...started.nextState,
    battle: {
      ...battle,
      units: {
        gen_yuantan: { ...battle.units.gen_yuantan, position: targetPos, troops: 8_000, morale: 90 },
        ...Object.fromEntries(positions.map((pos, idx) => {
          const generalId = idx === 0 ? "gen_xuhuang" : `ally_${idx}`;
          return [
            generalId,
            {
              generalId,
              factionId: "fac_cao",
              troops: 3_000,
              morale: 90,
              position: pos,
              actedThisRound: false,
              confusedUntilRound: idx === 1 && confusedFirst ? battle.round : null,
            },
          ];
        })),
      },
    },
  });

  // Adjacent indices 0 (3,2) and 1 (3,1) are 60 deg apart -> NOT flanked.
  const adjacentState = makeMultiUnitBattle([{ q: 3, r: 2 }, { q: 3, r: 1 }]);
  assert.equal(analyzeEnvelopment(adjacentState.battle, targetPos, "fac_cao").kind, "none");

  // Non-adjacent indices 0 (3,2) and 3 (1,2) -> 2-way flank (+15%, -5 morale).
  const flankState = makeMultiUnitBattle([{ q: 3, r: 2 }, { q: 1, r: 2 }]);
  assert.equal(analyzeEnvelopment(flankState.battle, targetPos, "fac_cao").kind, "flank");
  const confusedFlankState = makeMultiUnitBattle([{ q: 3, r: 2 }, { q: 1, r: 2 }], true);
  assert.equal(analyzeEnvelopment(confusedFlankState.battle, targetPos, "fac_cao").kind, "none");

  // Non-adjacent indices 0 (3,2), 2 (2,1), 4 (1,3) -> 3-way surround (+25%, -10 morale).
  const surroundState = makeMultiUnitBattle([{ q: 3, r: 2 }, { q: 2, r: 1 }, { q: 1, r: 3 }]);
  assert.equal(analyzeEnvelopment(surroundState.battle, targetPos, "fac_cao").kind, "surround");

  const baseEst = estimateBattleAttackCasualties(adjacentState, "gen_xuhuang", "gen_yuantan", false);
  const flankEst = estimateBattleAttackCasualties(flankState, "gen_xuhuang", "gen_yuantan", false);
  const surroundEst = estimateBattleAttackCasualties(surroundState, "gen_xuhuang", "gen_yuantan", false);
  assert.ok(flankEst.maximum > baseEst.maximum);
  assert.ok(surroundEst.maximum > flankEst.maximum);

  const flankTarget = listBattleTargets(flankState, "gen_xuhuang", "attackBattleUnit")[0];
  const surroundTarget = listBattleTargets(surroundState, "gen_xuhuang", "attackBattleUnit")[0];
  assert.ok(flankTarget.reasonTags.includes("양면 협공(+15%)"));
  assert.ok(surroundTarget.reasonTags.includes("포위 섬멸(+25%)"));

  const baseHit = stepGame(
    adjacentState,
    { type: "attackBattleUnit", attackerGeneralId: "gen_xuhuang", targetGeneralId: "gen_yuantan" },
    createRng(5),
  );
  const flankHit = stepGame(
    flankState,
    { type: "attackBattleUnit", attackerGeneralId: "gen_xuhuang", targetGeneralId: "gen_yuantan" },
    createRng(5),
  );
  assert.ok(flankHit.events[0].moraleLoss >= baseHit.events[0].moraleLoss + 5);
});

test("expedition supply distance and battle carryover apply food surcharge, efficiency decay, and morale loss", () => {
  const initial = createInitialState(scenario, "fac_cao");
  // Setup a 3-hop chain from capital: city_xuchang (capital) -> city_chenliu (1 hop) -> city_luoyang (2 hops) -> city_ye (hostile)
  const realmState = {
    ...initial,
    campaignRules: { ...initial.campaignRules, strategy: "realm" },
    factions: {
      ...initial.factions,
      fac_cao: { ...initial.factions.fac_cao, capitalCityId: "city_xuchang", food: 20_000 },
    },
    cities: {
      ...initial.cities,
      city_xuchang: { ...initial.cities.city_xuchang, factionId: "fac_cao", isSupplied: true },
      city_chenliu: { ...initial.cities.city_chenliu, factionId: "fac_cao", isSupplied: true },
      city_luoyang: { ...initial.cities.city_luoyang, factionId: "fac_cao", isSupplied: true, troops: 10_000 },
      city_ye: { ...initial.cities.city_ye, factionId: "fac_yuan", isSupplied: true, troops: 5_000 },
    },
  };

  assert.equal(expeditionSupplyExcessHops(realmState, "fac_cao", "city_xuchang"), 0);
  const luoyangExcess = expeditionSupplyExcessHops(realmState, "fac_cao", "city_luoyang");
  assert.ok(luoyangExcess >= 1);
  assert.ok(
    estimateMarchFoodCost(realmState, "city_luoyang", "city_ye", 5_000)
      > estimateMarchFoodCost(realmState, "city_xuchang", "city_luoyang", 5_000),
  );

  // With 1 month of carryover against city_ye, food cost increases +10% and attacker starts with -4 morale.
  const monthKeyNow = realmState.year * 12 + realmState.month;
  const carryoverState = {
    ...realmState,
    expeditionCarryover: { "fac_cao:city_ye": { months: 1, lastMonthKey: monthKeyNow - 1 } },
  };
  assert.ok(
    estimateMarchFoodCost(carryoverState, "city_luoyang", "city_ye", 5_000)
      > estimateMarchFoodCost(realmState, "city_luoyang", "city_ye", 5_000),
  );
  const marched = stepGame(carryoverState, {
    type: "march",
    sourceCityId: "city_luoyang",
    targetCityId: "city_ye",
    generalId: "gen_xuhuang",
    troops: 5_000,
  }, createRng(10));
  assert.equal(marched.ok, true);
  assert.equal(marched.nextState.battle.carryoverMonths, 1);
  assert.equal(marched.nextState.battle.expeditionExcessHops, luoyangExcess);
  assert.equal(
    marched.nextState.battle.units.gen_xuhuang.morale,
    Math.max(1, realmState.cities.city_luoyang.morale - 4),
  );
  // Defender is supplied so exempt from carryover morale penalty.
  assert.equal(marched.nextState.battle.units.gen_yuantan.morale, realmState.cities.city_ye.morale);

  const positioned = {
    ...marched.nextState,
    battle: {
      ...marched.nextState.battle,
      units: {
        ...marched.nextState.battle.units,
        gen_xuhuang: { ...marched.nextState.battle.units.gen_xuhuang, position: { q: 1, r: 2 } },
        gen_yuantan: { ...marched.nextState.battle.units.gen_yuantan, position: { q: 2, r: 2 } },
      },
    },
  };
  const targetPreview = listBattleTargets(positioned, "gen_xuhuang", "attackBattleUnit")[0];
  assert.ok(targetPreview.reasonTags.includes("원정 보급 부담"));
});

test("diminishing returns, recruitment morale burden, expedition food cap, and loss of strength gradient work with governor mitigation", () => {
  const initial = createInitialState(scenario, "fac_cao");
  const baseCity = { ...initial.cities.city_xuchang, actionPoints: 5, actionHistoryThisTurn: [] };
  assert.ok(diminishingImprovementGain(baseCity, 20) > diminishingImprovementGain(baseCity, 60));
  assert.equal(diminishingImprovementGain(baseCity, 95), 1);

  assert.equal(recruitMoraleCost(1_000), 3);
  assert.equal(recruitMoraleCost(5_000), 6);
  const richState = {
    ...initial,
    factions: { ...initial.factions, fac_cao: { ...initial.factions.fac_cao, gold: 10_000, food: 20_000 } },
  };
  const recruited = stepGame(richState, { type: "recruitTroops", cityId: "city_xuchang", count: 5_000 }, createRng(3));
  assert.equal(recruited.ok, true);
  assert.equal(recruited.nextState.cities.city_xuchang.morale, initial.cities.city_xuchang.morale - 6);

  // Build a 6-city chain owned by fac_cao: c0 (capital) -> c1 -> c2 -> c3 -> c4 -> c5 -> c6 (target hostile)
  const chainCities = {};
  const ids = ["c0", "c1", "c2", "c3", "c4", "c5"];
  for (let i = 0; i < ids.length; i += 1) {
    const adjacentCityIds = [
      ...(i > 0 ? [ids[i - 1]] : []),
      ...(i < ids.length - 1 ? [ids[i + 1]] : ["c6"]),
    ];
    chainCities[ids[i]] = {
      ...initial.cities.city_xuchang,
      id: ids[i],
      name: ids[i],
      factionId: "fac_cao",
      adjacentCityIds,
      isSupplied: true,
      commerce: 100,
      irrigation: 100,
      development: 100,
      governorGeneralId: null,
    };
  }
  chainCities.c6 = {
    ...initial.cities.city_ye,
    id: "c6",
    name: "c6",
    factionId: "fac_yuan",
    adjacentCityIds: ["c5"],
  };
  const chainState = {
    ...initial,
    campaignRules: { ...initial.campaignRules, strategy: "realm" },
    factions: {
      ...initial.factions,
      fac_cao: { ...initial.factions.fac_cao, capitalCityId: "c0", food: 100_000, keyRetainerIds: [] },
    },
    cities: chainCities,
    generals: {
      ...initial.generals,
      gen_xuhuang: { ...initial.generals.gen_xuhuang, cityId: "c5", factionId: "fac_cao" },
    },
  };

  assert.equal(cityCapitalDistance(chainState, chainState.cities.c2), 2);
  assert.equal(cityAdministrativeEfficiency(chainState, chainState.cities.c2), 1);
  assert.equal(cityCapitalDistance(chainState, chainState.cities.c5), 5);
  // 5 - 2 = 3 excess hops -> 1 - 0.15 = 0.85 without mitigation.
  assert.ok(Math.abs(cityAdministrativeEfficiency(chainState, chainState.cities.c5) - 0.85) < 1e-9);
  assert.ok(cityEconomicReasonTags(chainState, "c5").includes("administrative-distance"));
  assert.ok(cityEconomicReasonTags(chainState, "c2").includes("diminishing-returns"));

  // Governor stationed at c5 halves penalty (-2.5%/hop -> 0.925).
  const withGovernor = {
    ...chainState,
    cities: {
      ...chainState.cities,
      c5: { ...chainState.cities.c5, governorGeneralId: "gen_xuhuang" },
    },
  };
  assert.ok(Math.abs(cityAdministrativeEfficiency(withGovernor, withGovernor.cities.c5) - 0.925) < 1e-9);
  assert.ok(
    monthlyIncomeForCity(withGovernor.cities.c5, true, 0.925).gold
      > monthlyIncomeForCity(chainState.cities.c5, true, 0.85).gold,
  );

  // Expedition march food is capped at 2.2x of base food even at max excess hops.
  const marchCost = estimateMarchFoodCost(chainState, "c5", "c6", 5_000);
  assert.equal(marchCost, Math.ceil(1_000 * 2.2));
});

test("balance of threat identifies hegemons, boosts anti-hegemon alliances, and tracks quarterly-regressing reputation", () => {
  const initial = createInitialState(scenario, "fac_cao");
  const allCities = Object.values(initial.cities);
  // Create a 3-faction realm scenario: fac_hegemon (5 cities, large troops), fac_cao (2 cities), fac_ally (1 city)
  const cityList = allCities.map((c, idx) => ({
    ...c,
    factionId: idx < 5 ? "fac_yuan" : idx < 7 ? "fac_cao" : "fac_liu",
    troops: idx < 5 ? 18_000 : 8_000,
    adjacentCityIds: idx === 5 ? [allCities[4].id, allCities[6].id, allCities[7].id]
      : idx === 7 ? [allCities[4].id, allCities[5].id]
      : idx === 4 ? [allCities[5].id, allCities[7].id, allCities[3].id]
      : c.adjacentCityIds,
  }));
  const liuRuler = { ...initial.generals.gen_xuhuang, id: "gen_liu", name: "유비", factionId: "fac_liu", cityId: allCities[7].id };
  const realmState = {
    ...initial,
    campaignRules: { ...initial.campaignRules, strategy: "realm" },
    factions: {
      fac_cao: { ...initial.factions.fac_cao, capitalCityId: allCities[5].id, gold: 5_000 },
      fac_yuan: { ...initial.factions.fac_yuan, capitalCityId: allCities[0].id, recentAggression: 3 },
      fac_liu: {
        ...initial.factions.fac_cao,
        id: "fac_liu",
        name: "유비군",
        rulerGeneralId: "gen_liu",
        capitalCityId: allCities[7].id,
        gold: 3_000,
      },
    },
    cities: Object.fromEntries(cityList.map((c) => [c.id, c])),
    generals: { ...initial.generals, gen_liu: liuRuler },
    diplomacy: [
      { factionA: "fac_cao", factionB: "fac_yuan", status: "hostile", expiresAtMonth: null },
      { factionA: "fac_liu", factionB: "fac_yuan", status: "hostile", expiresAtMonth: null },
    ],
  };

  const threatFromCao = evaluateFactionThreat(realmState, "fac_cao", "fac_yuan");
  assert.ok(threatFromCao.score >= 65 && threatFromCao.isHegemon, `expected hegemon >= 65, got ${threatFromCao.score}`);
  assert.equal(identifyHegemon(realmState, "fac_cao")?.targetFactionId, "fac_yuan");

  // Alliance with third party facing the same hegemon gets +20%p; alliance with hegemon gets -20%p.
  const coalitionChance = estimateDiplomacySuccessChance(realmState, "fac_liu", "alliance");
  const hegemonChance = estimateDiplomacySuccessChance(realmState, "fac_yuan", "alliance");
  assert.ok(coalitionChance > hegemonChance + 30);
  assert.ok(diplomacyReasonTags(realmState, "fac_cao", "fac_liu").includes("패권 경계(동맹 성향 ↑)"));
  assert.ok(diplomacyReasonTags(realmState, "fac_cao", "fac_yuan").includes("패권 경계"));
  assert.ok(strategyBriefingReasonTags(realmState, "fac_cao").includes("패권 경계(동맹 성향 ↑)"));

  // Breaking an alliance drops reputation by 25 (60 -> 35), exposes low-reputation tag, and lowers future acceptance.
  const alliedState = {
    ...realmState,
    diplomacy: [
      ...realmState.diplomacy,
      { factionA: "fac_cao", factionB: "fac_liu", status: "allied", expiresAtMonth: null },
    ],
  };
  assert.equal(factionReputation(alliedState.factions.fac_cao), 60);
  const betrayed = stepGame(alliedState, { type: "breakAlliance", targetFactionId: "fac_liu" }, createRng(7));
  assert.equal(betrayed.ok, true);
  assert.equal(factionReputation(betrayed.nextState.factions.fac_cao), 35);
  assert.ok(diplomacyReasonTags(betrayed.nextState, "fac_cao", "fac_liu").includes("신뢰도 저하"));
  const postBetrayalChance = estimateDiplomacySuccessChance(
    { ...betrayed.nextState, factions: { ...betrayed.nextState.factions, fac_cao: { ...betrayed.nextState.factions.fac_cao, diplomacyUsedThisTurn: false } } },
    "fac_liu",
    "truce",
  );
  const neutralChance = estimateDiplomacySuccessChance(realmState, "fac_liu", "truce");
  assert.ok(postBetrayalChance < neutralChance);

  // Releasing a prisoner increases reputation (+3), and quarterly turn regresses low reputation (+1 toward 60).
  const withPrisoner = {
    ...betrayed.nextState,
    month: 3,
    generals: {
      ...betrayed.nextState.generals,
      gen_yuantan: {
        ...betrayed.nextState.generals.gen_yuantan,
        status: "captured",
        factionId: null,
        capturedByFactionId: "fac_cao",
        originFactionId: "fac_yuan",
      },
    },
  };
  const released = stepGame(withPrisoner, { type: "resolvePrisoner", generalId: "gen_yuantan", disposition: "release" }, createRng(7));
  assert.equal(factionReputation(released.nextState.factions.fac_cao), 38);
  const quarterly = stepGame(released.nextState, { type: "endTurn" }, createRng(7));
  assert.equal(quarterly.nextState.month, 4);
  assert.equal(factionReputation(quarterly.nextState.factions.fac_cao), 39);
});

test("command validation and execution agree for enumerated orders and rejected city commands", () => {
  const state = createInitialState(scenario, "fac_cao");
  const rng = createRng(809);
  for (const command of listLegalCommands(state, state.playerFactionId)) {
    assert.equal(validateCommand(state, command), null, JSON.stringify(command));
    assert.equal(stepGame(state, command, rng).ok, true, JSON.stringify(command));
  }
  const depleted = { ...state, factions: { ...state.factions, fac_cao: { ...state.factions.fac_cao, gold: 0 } } };
  const command = { type: "developCity", cityId: "city_xuchang" };
  const result = stepGame(depleted, command, rng);
  assert.equal(result.ok, false);
  assert.deepEqual(validateCommand(depleted, command), result.error);
});
