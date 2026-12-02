import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  ADVISOR_BALANCE_BOUNDS,
  ADVISOR_BALANCE_CONFIG,
  ADVISOR_BALANCE_CONFIG_V1,
  ADVISOR_BALANCE_CONFIG_V2,
  advisorBalanceConfigForReplay,
  resolveDecisionProfile,
  withAuditAdvisor,
} from "../../../dist/packages/core/src/advisor-balance-config.js";
import { beginMonthClose, nextMonthCommand } from "../../../dist/packages/core/src/automation.js";
import { settleMonthlyEconomy } from "../../../dist/packages/core/src/economy.js";
import { stepGame } from "../../../dist/packages/core/src/game.js";
import { createRng } from "../../../dist/packages/core/src/rng.js";
import { parseScenario } from "../../../dist/packages/core/src/scenario.js";
import { createInitialState } from "../../../dist/packages/core/src/state.js";

const fixture = JSON.parse(readFileSync(new URL("../../data/scenarios/guandu-200.json", import.meta.url), "utf8"));
const parsed = parseScenario(fixture);
assert.equal(parsed.ok, true);
const baseScenario = parsed.value;
const lookaheadScenario = {
  ...baseScenario,
  campaignRules: { ...baseScenario.campaignRules, strategyBriefing: "lookahead", advisorCourt: "court-v1", advisorStyles: "styles-v1" },
};

test("resolveDecisionProfile keeps all 4 levers monotonic across intellect and within bounds", () => {
  const profiles = [];
  for (let intelligence = 40; intelligence <= 100; intelligence += 1) {
    const profile = resolveDecisionProfile({ role: "player_advisor", intelligence, difficulty: "normal" });
    assert.ok(profile.lookaheadDepth >= ADVISOR_BALANCE_BOUNDS.lookaheadDepth.min && profile.lookaheadDepth <= ADVISOR_BALANCE_BOUNDS.lookaheadDepth.max);
    assert.ok(profile.policyTemperature >= ADVISOR_BALANCE_BOUNDS.policyTemperature.min && profile.policyTemperature <= ADVISOR_BALANCE_BOUNDS.policyTemperature.max);
    assert.ok(profile.tacticalSkill >= ADVISOR_BALANCE_BOUNDS.tacticalSkill.min && profile.tacticalSkill <= ADVISOR_BALANCE_BOUNDS.tacticalSkill.max);
    assert.ok(profile.attackMarginNoise >= ADVISOR_BALANCE_BOUNDS.attackMarginNoise.min && profile.attackMarginNoise <= ADVISOR_BALANCE_BOUNDS.attackMarginNoise.max);
    assert.equal(profile.aiResourceScale, 1);
    profiles.push(profile);
  }
  for (let index = 1; index < profiles.length; index += 1) {
    const prev = profiles[index - 1];
    const curr = profiles[index];
    assert.ok(curr.lookaheadDepth >= prev.lookaheadDepth);
    assert.ok(curr.policyTemperature <= prev.policyTemperature);
    assert.ok(curr.tacticalSkill >= prev.tacticalSkill);
    assert.ok(curr.attackMarginNoise <= prev.attackMarginNoise);
  }
});

test("resolveDecisionProfile smoothly interpolates across 80-84 and 93-94 boundary bands", () => {
  const p79 = resolveDecisionProfile({ role: "player_advisor", intelligence: 79, difficulty: "normal" });
  const p82 = resolveDecisionProfile({ role: "player_advisor", intelligence: 82, difficulty: "normal" });
  const p85 = resolveDecisionProfile({ role: "player_advisor", intelligence: 85, difficulty: "normal" });
  assert.ok(p82.policyTemperature < p79.policyTemperature && p82.policyTemperature > p85.policyTemperature);
  assert.ok(p82.tacticalSkill > p79.tacticalSkill && p82.tacticalSkill < p85.tacticalSkill);
  assert.ok(p82.attackMarginNoise < p79.attackMarginNoise && p82.attackMarginNoise > p85.attackMarginNoise);

  const p92 = resolveDecisionProfile({ role: "player_advisor", intelligence: 92, difficulty: "normal" });
  const p93 = resolveDecisionProfile({ role: "player_advisor", intelligence: 93, difficulty: "normal" });
  const p95 = resolveDecisionProfile({ role: "player_advisor", intelligence: 95, difficulty: "normal" });
  assert.ok(p93.policyTemperature < p92.policyTemperature && p93.policyTemperature > p95.policyTemperature);
  assert.ok(p93.tacticalSkill > p92.tacticalSkill && p93.tacticalSkill < p95.tacticalSkill);
  assert.ok(p93.attackMarginNoise < p92.attackMarginNoise && p93.attackMarginNoise > p95.attackMarginNoise);
});

test("resolveDecisionProfile separates player advisor scaling from difficulty-adjusted AI baseline", () => {
  for (const difficulty of ["easy", "normal", "hard"]) {
    const player = resolveDecisionProfile({ role: "player_advisor", intelligence: 88, difficulty });
    assert.equal(player.effectiveIntelligence, 88);
    assert.equal(player.lookaheadDepth, ADVISOR_BALANCE_CONFIG.levers.mid.lookaheadDepth);
    assert.equal(player.aiResourceScale, 1);
  }

  const aiNormalHigh = resolveDecisionProfile({ role: "ai_faction", intelligence: 97, difficulty: "normal" });
  const aiNormalLow = resolveDecisionProfile({ role: "ai_faction", intelligence: 75, difficulty: "normal" });
  assert.ok(aiNormalHigh.effectiveIntelligence >= 88 && aiNormalHigh.effectiveIntelligence <= 91);
  assert.ok(aiNormalLow.effectiveIntelligence >= 86 && aiNormalLow.effectiveIntelligence <= 90);
  assert.ok(aiNormalHigh.effectiveIntelligence > aiNormalLow.effectiveIntelligence);

  const aiEasy = resolveDecisionProfile({ role: "ai_faction", intelligence: 95, difficulty: "easy" });
  const aiNormal = resolveDecisionProfile({ role: "ai_faction", intelligence: 95, difficulty: "normal" });
  const aiHard = resolveDecisionProfile({ role: "ai_faction", intelligence: 95, difficulty: "hard" });
  assert.ok(aiEasy.effectiveIntelligence < aiNormal.effectiveIntelligence);
  assert.ok(aiNormal.effectiveIntelligence < aiHard.effectiveIntelligence);
  assert.ok(aiEasy.tacticalSkill < aiNormal.tacticalSkill && aiNormal.tacticalSkill <= aiHard.tacticalSkill);
  assert.ok(aiEasy.aiResourceScale < aiNormal.aiResourceScale && aiNormal.aiResourceScale < aiHard.aiResourceScale);
});

test("settleMonthlyEconomy scales AI income by difficulty without giving player stat cheats", () => {
  const easy = createInitialState(lookaheadScenario, "fac_cao", "easy");
  const normal = createInitialState(lookaheadScenario, "fac_cao", "normal");
  const hard = createInitialState(lookaheadScenario, "fac_cao", "hard");

  const easySettled = settleMonthlyEconomy(easy);
  const normalSettled = settleMonthlyEconomy(normal);
  const hardSettled = settleMonthlyEconomy(hard);

  const playerEvent = (settled) => settled.events.find((e) => e.type === "monthlySettlement" && e.factionId === "fac_cao");
  assert.equal(playerEvent(easySettled).goldIncome, playerEvent(normalSettled).goldIncome);
  assert.equal(playerEvent(hardSettled).goldIncome, playerEvent(normalSettled).goldIncome);

  const aiEvent = (settled) => settled.events.find((e) => e.type === "monthlySettlement" && e.factionId === "fac_yuan");
  assert.ok(aiEvent(easySettled).goldIncome < aiEvent(normalSettled).goldIncome);
  assert.ok(aiEvent(normalSettled).goldIncome < aiEvent(hardSettled).goldIncome);
});

test("withAuditAdvisor injects virtual advisor without mutating source scenario and preserves replay determinism", () => {
  const before = JSON.stringify(lookaheadScenario);
  const injected = withAuditAdvisor(lookaheadScenario, "fac_cao", 75);
  assert.equal(JSON.stringify(lookaheadScenario), before);

  const run = (seed) => {
    let state = createInitialState(injected.scenario, "fac_cao", "normal");
    let rng = createRng(seed);
    const assigned = stepGame(state, { type: "assignAdvisor", generalId: injected.advisorId }, rng);
    assert.equal(assigned.ok, true);
    state = assigned.nextState;
    rng = assigned.nextRng;
    assert.equal(state.generals[state.factions.fac_cao.activeAdvisorId].stats.intellect, 75);

    const commands = [];
    for (let month = 0; month < 3; month += 1) {
      let progress = beginMonthClose("auto", "automatic");
      while (progress !== null && state.phase !== "ended") {
        const next = nextMonthCommand(state, progress);
        if (next === null) break;
        const step = stepGame(state, next.command, rng);
        assert.equal(step.ok, true);
        commands.push(next.command);
        state = step.nextState;
        rng = step.nextRng;
        progress = state.phase === "ended" ? null : next.progress;
        if (state.phase === "event") {
          const ev = state.events.find((item) => item.id === state.pendingEventId);
          const chosen = stepGame(state, { type: "chooseEvent", choiceId: ev.choices[0].id }, rng);
          assert.equal(chosen.ok, true);
          state = chosen.nextState;
          rng = chosen.nextRng;
        }
      }
    }
    return { state, rng, commands };
  };

  const first = run(5100);
  const second = run(5100);
  assert.deepEqual(first.commands, second.commands);
  assert.deepEqual(first.state, second.state);
  assert.deepEqual(first.rng, second.rng);
});

test("shipped ADVISOR_BALANCE_CONFIG stays inside every declared calibration bound", () => {
  for (const config of [ADVISOR_BALANCE_CONFIG, ADVISOR_BALANCE_CONFIG_V2, ADVISOR_BALANCE_CONFIG_V1]) {
    const { levers } = config;
    for (const tier of ["low", "mid", "high"]) {
      const values = levers[tier];
      assert.ok(Number.isInteger(values.lookaheadDepth)
        && values.lookaheadDepth >= ADVISOR_BALANCE_BOUNDS.lookaheadDepth.min
        && values.lookaheadDepth <= ADVISOR_BALANCE_BOUNDS.lookaheadDepth.max, `${tier}.lookaheadDepth out of bounds`);
      assert.ok(values.policyTemperature >= ADVISOR_BALANCE_BOUNDS.policyTemperature.min
        && values.policyTemperature <= ADVISOR_BALANCE_BOUNDS.policyTemperature.max, `${tier}.policyTemperature out of bounds`);
      assert.ok(values.tacticalSkill >= ADVISOR_BALANCE_BOUNDS.tacticalSkill.min
        && values.tacticalSkill <= ADVISOR_BALANCE_BOUNDS.tacticalSkill.max, `${tier}.tacticalSkill out of bounds`);
      assert.ok(values.attackMarginNoise >= ADVISOR_BALANCE_BOUNDS.attackMarginNoise.min
        && values.attackMarginNoise <= ADVISOR_BALANCE_BOUNDS.attackMarginNoise.max, `${tier}.attackMarginNoise out of bounds`);
    }
    for (const difficulty of ["easy", "normal", "hard"]) {
      assert.ok(config.aiEffectiveInt[difficulty] >= ADVISOR_BALANCE_BOUNDS.aiEffectiveInt.min
        && config.aiEffectiveInt[difficulty] <= ADVISOR_BALANCE_BOUNDS.aiEffectiveInt.max, `aiEffectiveInt.${difficulty} out of bounds`);
      assert.ok(config.aiResourceScale[difficulty] >= ADVISOR_BALANCE_BOUNDS.aiResourceScale.min
        && config.aiResourceScale[difficulty] <= ADVISOR_BALANCE_BOUNDS.aiResourceScale.max, `aiResourceScale.${difficulty} out of bounds`);
    }
    assert.ok(config.levers.low.policyTemperature >= config.levers.mid.policyTemperature
      && config.levers.mid.policyTemperature >= config.levers.high.policyTemperature, "policyTemperature must be monotonic");
    assert.ok(config.levers.low.tacticalSkill <= config.levers.mid.tacticalSkill
      && config.levers.mid.tacticalSkill <= config.levers.high.tacticalSkill, "tacticalSkill must be monotonic");
    assert.ok(config.levers.low.attackMarginNoise >= config.levers.mid.attackMarginNoise
      && config.levers.mid.attackMarginNoise >= config.levers.high.attackMarginNoise, "attackMarginNoise must be monotonic");
  }
});

test("advisorBalanceConfigForReplay keeps historical profiles stable and maps version 3 to the shipped profile", () => {
  // Replays that predate the rules version keep the 1.23.0 profile frozen in place.
  const legacy = advisorBalanceConfigForReplay(undefined);
  assert.equal(legacy, ADVISOR_BALANCE_CONFIG_V1);
  assert.equal(legacy.aiResourceScale.normal, 1);
  assert.equal(legacy.aiResourceScale.hard, 1.2);
  assert.equal(legacy.levers.mid.policyTemperature, 2.0);
  assert.equal(legacy.baseMarchThreshold, 0.56);

  const shipped124 = advisorBalanceConfigForReplay(2);
  assert.equal(shipped124, ADVISOR_BALANCE_CONFIG_V2);
  assert.equal(shipped124.aiResourceScale.normal, 0.9);
  assert.equal(shipped124.aiResourceScale.hard, 1.1);
  assert.equal(shipped124.baseMarchThreshold, 0.56);

  const current = advisorBalanceConfigForReplay(3);
  assert.equal(current, ADVISOR_BALANCE_CONFIG);
  assert.equal(current.baseMarchThreshold, 0.62);
  assert.equal(current.aiEffectiveInt.hard, 93.5);
  assert.equal(current.aiResourceScale.normal, 0.97);
  // The mid tier carries a tighter precision gap than the 1.24.0 profile while the low tier
  // drops tactical skill so a sloppy advisor still fumbles the siege clock.
  assert.ok(current.levers.low.tacticalSkill < ADVISOR_BALANCE_CONFIG_V2.levers.low.tacticalSkill);
  assert.ok(current.levers.mid.attackMarginNoise > ADVISOR_BALANCE_CONFIG_V2.levers.mid.attackMarginNoise);
  assert.ok(current.levers.mid.tacticalSkill > ADVISOR_BALANCE_CONFIG_V2.levers.mid.tacticalSkill);
});

