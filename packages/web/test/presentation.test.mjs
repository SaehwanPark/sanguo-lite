import assert from "node:assert/strict";
import test from "node:test";
import { loadScenarioCatalog } from "../../../dist/packages/mcp/src/session-manager.js";
import { createInitialState } from "../../../dist/packages/core/src/state.js";
import { stepGame } from "../../../dist/packages/core/src/game.js";
import { createRng } from "../../../dist/packages/core/src/rng.js";
import { presentBattleSummary } from "../../../dist/packages/web/src/BattleSummaryModal.js";
import {
  automaticTurnInterval,
  canPlaySound,
  combatAnimationDurationMs,
  DEFAULT_TURN_SPEED,
  deriveGameControlMode,
  extractCombatAnimation,
  parseTurnSpeed,
  SFX_THROTTLE_MS,
  stepTurnSpeed,
  TURN_SPEED_PRESETS,
  turnSpeedScale,
} from "../../../dist/packages/web/src/presentation.js";

test("speed presets map legacy standard to x4, default to x2, and scale proportionally", () => {
  assert.deepEqual(TURN_SPEED_PRESETS, ["x1", "x2", "x4", "x8"]);
  assert.equal(DEFAULT_TURN_SPEED, "x2");

  assert.equal(automaticTurnInterval.x4, 4_000);
  assert.equal(automaticTurnInterval.x2, 8_000);
  assert.equal(automaticTurnInterval.x1, 16_000);
  assert.equal(automaticTurnInterval.x8, 2_000);

  assert.equal(turnSpeedScale("x1"), 4);
  assert.equal(turnSpeedScale("x2"), 2);
  assert.equal(turnSpeedScale("x4"), 1);
  assert.equal(turnSpeedScale("x8"), 0.5);
  assert.equal(turnSpeedScale("x2", true), 0.5);
});

test("legacy speed settings migrate cleanly and stepping clamps to x1..x8", () => {
  assert.equal(parseTurnSpeed("standard"), "x4");
  assert.equal(parseTurnSpeed("fast"), "x8");
  assert.equal(parseTurnSpeed("instant"), "x8");
  assert.equal(parseTurnSpeed("unknown"), "x2");
  assert.equal(parseTurnSpeed(undefined), "x2");

  assert.equal(stepTurnSpeed("x1", -1), "x1");
  assert.equal(stepTurnSpeed("x1", 1), "x2");
  assert.equal(stepTurnSpeed("x2", 1), "x4");
  assert.equal(stepTurnSpeed("x4", 1), "x8");
  assert.equal(stepTurnSpeed("x8", 1), "x8");
  assert.equal(stepTurnSpeed("x8", -1), "x4");
});

test("sound effects throttle rapid duplicate calls while allowing distinct sounds", () => {
  const lastPlayed = new Map();
  assert.equal(canPlaySound("attack", 1_000, lastPlayed), true);
  lastPlayed.set("attack", 1_000);

  assert.equal(canPlaySound("attack", 1_000 + SFX_THROTTLE_MS.attack - 1, lastPlayed), false);
  assert.equal(canPlaySound("move", 1_050, lastPlayed), true);
  assert.equal(canPlaySound("attack", 1_000 + SFX_THROTTLE_MS.attack, lastPlayed), true);
});

test("combat animation duration scales inversely with speed and extracts melee, ranged, and fire attacks", async () => {
  assert.equal(combatAnimationDurationMs("x1"), 720);
  assert.equal(combatAnimationDurationMs("x2"), 360);
  assert.equal(combatAnimationDurationMs("x4"), 180);
  assert.equal(combatAnimationDurationMs("x8"), 90);
  assert.equal(combatAnimationDurationMs("x1", true), 90);

  const { scenario } = (await loadScenarioCatalog()).get("scen_guandu_realm_200");
  const initial = createInitialState(scenario, "fac_cao");
  const opened = stepGame(initial, {
    type: "march",
    sourceCityId: "city_guandu",
    targetCityId: "city_ye",
    generalId: "gen_caoren",
    troops: 6_000,
  }, createRng(809));
  assert.equal(opened.ok, true);
  const confirmed = stepGame(opened.nextState, { type: "setBattleControl", control: "manual" }, opened.nextRng);
  assert.equal(confirmed.ok, true);
  const { battle } = confirmed.nextState;
  const targetId = battle.defenderGeneralId;
  const meleeState = {
    ...confirmed.nextState,
    battle: {
      ...battle,
      units: {
        ...battle.units,
        gen_caoren: { ...battle.units.gen_caoren, position: { q: 2, r: 3 } },
        [targetId]: { ...battle.units[targetId], position: { q: 3, r: 3 } },
      },
    },
  };
  const meleeFx = extractCombatAnimation("sess-1", meleeState, [{
    type: "battleAttackResolved",
    battleId: battle.id,
    attackerGeneralId: "gen_caoren",
    targetGeneralId: targetId,
    casualties: 420,
    moraleLoss: 8,
    roll: 100,
    counterCasualties: 95,
  }], "x2", false, "fx-1");
  assert.equal(meleeFx?.kind, "melee");
  assert.equal(meleeFx?.casualties, 420);
  assert.equal(meleeFx?.counterCasualties, 95);
  assert.equal(meleeFx?.durationMs, 360);

  const rangedFx = extractCombatAnimation("sess-1", meleeState, [{
    type: "battleAttackResolved",
    battleId: battle.id,
    attackerGeneralId: "gen_caoren",
    targetGeneralId: targetId,
    casualties: 310,
    moraleLoss: 6,
    roll: 100,
    ranged: true,
  }], "x8", false, "fx-2");
  assert.equal(rangedFx?.kind, "ranged");
  assert.equal(rangedFx?.durationMs, 90);

  const fireFx = extractCombatAnimation("sess-1", meleeState, [{
    type: "battleTacticResolved",
    battleId: battle.id,
    generalId: "gen_caoren",
    targetGeneralId: targetId,
    tactic: "fire",
    success: true,
    casualties: 540,
    moraleChange: -12,
    roll: 50,
    powerRoll: 100,
  }], "x4", false, "fx-3");
  assert.equal(fireFx?.kind, "fire");
  assert.equal(fireFx?.durationMs, 180);
});

test("presentBattleSummary maps victory, defense, defeat, and carryover headers for the player", () => {
  const base = {
    battleId: "b1",
    sourceCityId: "city_guandu",
    targetCityId: "city_ye",
    attackerFactionId: "fac_cao",
    defenderFactionId: "fac_yuan",
    winnerFactionId: "fac_cao",
    loserFactionId: "fac_yuan",
    cause: "objective",
    outcomeForAttacker: "capture",
    carriedOver: false,
    initialAttackerTroops: 8000,
    remainingAttackerTroops: 6500,
    initialDefenderTroops: 7000,
    remainingDefenderTroops: 1200,
    initialAttackerMorale: 85,
    attackerMorale: 80,
    initialDefenderMorale: 80,
    defenderMorale: 42,
    capturedCity: true,
    generalFates: [],
  };
  assert.equal(presentBattleSummary(base, "fac_cao").header, "승리 (거점 점령)");
  assert.equal(presentBattleSummary(base, "fac_yuan").header, "패배");
  assert.equal(presentBattleSummary({ ...base, winnerFactionId: "fac_yuan", loserFactionId: "fac_cao", capturedCity: false, cause: "routed" }, "fac_yuan").header, "방어 성공");
  assert.equal(presentBattleSummary({ ...base, winnerFactionId: "fac_yuan", loserFactionId: "fac_cao", capturedCity: false, cause: "timeLimit", carriedOver: true, outcomeForAttacker: "carryover" }, "fac_cao").header, "전투 이월 (다음 달 계속)");
});

test("deriveGameControlMode unifies owner, flow, phase and blocks manual auto-tick leaks", async () => {
  const { scenario } = (await loadScenarioCatalog()).get("scen_guandu_realm_200");
  const initial = createInitialState(scenario, "fac_cao");
  const baseInput = {
    state: initial,
    advisorDelegated: true,
    autoPlaying: true,
    isApplying: false,
    hasTurnBeat: false,
    monthClosePending: false,
    hasBattleSummary: false,
    uiBlocked: false,
  };

  const advisorRunning = deriveGameControlMode(baseInput);
  assert.equal(advisorRunning.owner, "advisor");
  assert.equal(advisorRunning.flow, "running");
  assert.equal(advisorRunning.systemPhase, "player_turn");
  assert.equal(advisorRunning.canAutoTick, true);
  assert.equal(advisorRunning.dataMode, "advisor-running");
  assert.equal(advisorRunning.badgeLabel, "책사 위임 · 자동 진행 중 ▶");

  const advisorPaused = deriveGameControlMode({ ...baseInput, autoPlaying: false });
  assert.equal(advisorPaused.flow, "paused");
  assert.equal(advisorPaused.canAutoTick, false);
  assert.equal(advisorPaused.dataMode, "advisor-paused");
  assert.equal(advisorPaused.badgeLabel, "책사 위임 · 일시정지 ⏸");

  // Manual mode MUST keep flow paused and canAutoTick false even if autoPlaying flag were stale true.
  const manualLeakGuard = deriveGameControlMode({ ...baseInput, advisorDelegated: false, autoPlaying: true });
  assert.equal(manualLeakGuard.owner, "manual");
  assert.equal(manualLeakGuard.flow, "paused");
  assert.equal(manualLeakGuard.canAutoTick, false);
  assert.equal(manualLeakGuard.dataMode, "manual-waiting");
  assert.equal(manualLeakGuard.badgeLabel, "직접 조종 · 명령 대기");

  // Non-interactive transition intervals.
  const aiTurn = deriveGameControlMode({ ...baseInput, advisorDelegated: false, hasTurnBeat: true });
  assert.equal(aiTurn.systemPhase, "ai_turn");
  assert.equal(aiTurn.canAutoTick, false);
  assert.equal(aiTurn.dataMode, "ai-turn");
  assert.equal(aiTurn.badgeLabel, "타 세력 턴 진행 중");

  const decisionWait = deriveGameControlMode({
    ...baseInput,
    state: { ...initial, pendingDecision: { kind: "strategy", order: { type: "approveStrategyPolicy", policy: "stabilize" } } },
  });
  assert.equal(decisionWait.systemPhase, "decision_wait");
  assert.equal(decisionWait.canAutoTick, false);
  assert.equal(decisionWait.dataMode, "decision-wait");

  const battleSummary = deriveGameControlMode({ ...baseInput, hasBattleSummary: true });
  assert.equal(battleSummary.systemPhase, "battle_summary");
  assert.equal(battleSummary.canAutoTick, false);
  assert.equal(battleSummary.dataMode, "battle-summary");
  assert.equal(battleSummary.badgeLabel, "전투 결산 확인");

  // Manual tactical battle switches effective owner to manual even during an advisor campaign.
  const opened = stepGame(initial, {
    type: "march",
    sourceCityId: "city_guandu",
    targetCityId: "city_ye",
    generalId: "gen_caoren",
    troops: 6_000,
  }, createRng(809));
  const manualBattle = stepGame(opened.nextState, { type: "setBattleControl", control: "manual" }, opened.nextRng);
  const manualBattleMode = deriveGameControlMode({ ...baseInput, state: manualBattle.nextState });
  assert.equal(manualBattleMode.owner, "manual");
  assert.equal(manualBattleMode.flow, "paused");
  assert.equal(manualBattleMode.canAutoTick, false);
  assert.equal(manualBattleMode.badgeLabel, "직접 조종 · 명령 대기");
});
