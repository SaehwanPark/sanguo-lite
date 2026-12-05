import assert from "node:assert/strict";
import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { loadScenarioCatalog } from "../../../dist/packages/mcp/src/session-manager.js";
import { createInitialState } from "../../../dist/packages/core/src/state.js";
import { stepGame } from "../../../dist/packages/core/src/game.js";
import { createRng } from "../../../dist/packages/core/src/rng.js";
import { presentBattleSummary } from "../../../dist/packages/web/src/BattleSummaryModal.js";
import {
  automaticTurnInterval,
  BGM_CROSSFADE_SECONDS,
  BGM_SLOTS,
  CampaignAudio,
  canPlayAudioFormat,
  canPlaySound,
  combatAnimationDurationMs,
  commandSound,
  DEFAULT_TURN_SPEED,
  deriveGameControlMode,
  deriveManualDomesticHighlight,
  effectiveSfxThrottleMs,
  extractCombatAnimation,
  extractDomesticTurnSteps,
  extractEventSfxCues,
  nextSfxPitchRate,
  normalizeBgmSlot,
  parseAudioManifest,
  parseCustomAudioManifest,
  parseTurnSpeed,
  resolveBgmCandidates,
  resolveSfxCandidates,
  resolveSfxSlot,
  selectBgmSlot,
  SFX_CATEGORY_POLYPHONY,
  SFX_MAX_POLYPHONY,
  SFX_SLOTS,
  SFX_THROTTLE_MS,
  sfxCategory,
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
  assert.equal(presentBattleSummary(base, "fac_cao").header, "승리 (본성 점령)");
  assert.equal(presentBattleSummary({ ...base, cause: "routed" }, "fac_cao").header, "승리 (적군 전멸)");
  assert.equal(presentBattleSummary(base, "fac_yuan").header, "패배");
  const attritionSnapshot = {
    attackerFactionId: "fac_cao", defenderFactionId: "fac_yuan",
    initialAttackerTroops: 8_000, initialDefenderTroops: 7_000,
    units: {
      attacker: { factionId: "fac_cao", troops: 6_500, morale: 80 },
      defender: { factionId: "fac_yuan", troops: 5_000, morale: 42 },
    },
  };
  const attrition = presentBattleSummary({ ...base, cause: "attrition" }, "fac_yuan", attritionSnapshot);
  assert.equal(attrition.header, "패배 (소모전 함락)");
  assert.match(attrition.territoryStatus, /수비군 손실 28\.57% · 공격군 잔병 1\.3배/);
  assert.equal(presentBattleSummary({ ...base, winnerFactionId: "fac_yuan", loserFactionId: "fac_cao", capturedCity: false, cause: "routed" }, "fac_yuan").header, "방어 성공");
  assert.equal(presentBattleSummary({ ...base, winnerFactionId: "fac_yuan", loserFactionId: "fac_cao", capturedCity: false, cause: "timeLimit", carriedOver: true, outcomeForAttacker: "carryover" }, "fac_cao").header, "12라운드 방어 (다음 달 재교전 가능)");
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

test("extractDomesticTurnSteps and deriveManualDomesticHighlight track manual, advisor, and AI domestic actions", async () => {
  const { scenario } = (await loadScenarioCatalog()).get("scen_guandu_realm_200");
  const initial = createInitialState(scenario, "fac_cao");
  const dismissed = stepGame(initial, { type: "dismissAdvisor" }, createRng(400));
  assert.equal(dismissed.ok, true);

  // Manual commerce action reduces AP and produces manual domestic step + badge summary.
  const commerceResult = stepGame(dismissed.nextState, { type: "improveCityCommerce", cityId: "city_xuchang" }, dismissed.nextRng);
  assert.equal(commerceResult.ok, true);
  const manualSteps = extractDomesticTurnSteps(
    { type: "improveCityCommerce", cityId: "city_xuchang" },
    dismissed.nextState,
    commerceResult.nextState,
    commerceResult.events,
  );
  assert.equal(manualSteps.length, 1);
  assert.equal(manualSteps[0]?.actorMode, "manual");
  assert.equal(manualSteps[0]?.cityId, "city_xuchang");
  assert.match(manualSteps[0]?.actionSummary ?? "", /상업 확충 \+\d+/);
  assert.equal(manualSteps[0]?.remainingAp, 3);
  assert.equal(manualSteps[0]?.maxAp, 5);

  // Recent manual step overrides idle highlight for matching city, while another city falls back cleanly.
  const activeHighlight = deriveManualDomesticHighlight(commerceResult.nextState, "city_xuchang", manualSteps[0]);
  assert.equal(activeHighlight?.actionSummary, manualSteps[0]?.actionSummary);
  const otherHighlight = deriveManualDomesticHighlight(commerceResult.nextState, "city_guandu", manualSteps[0]);
  assert.equal(otherHighlight?.cityId, "city_guandu");
  assert.equal(otherHighlight?.actionSummary, "명령 대기");
  assert.equal(otherHighlight?.badgeSummary, "AP 5/5");

  // Advisor delegation batch computes multi-city batch indices cleanly.
  const delegatedEvents = [
    {
      type: "cityDevelopmentImproved",
      factionId: "fac_cao",
      cityId: "city_xuchang",
      previousDevelopment: 70,
      newDevelopment: 74,
    },
    {
      type: "troopsTrained",
      factionId: "fac_cao",
      cityId: "city_guandu",
      previousTraining: 60,
      newTraining: 68,
    },
  ];
  const advisorSteps = extractDomesticTurnSteps(
    { type: "delegatedAction" },
    initial,
    commerceResult.nextState,
    delegatedEvents,
  );
  assert.deepEqual(advisorSteps.map((step) => ({
    actorMode: step.actorMode,
    cityId: step.cityId,
    index: step.currentIndex,
    total: step.totalCities,
  })), [
    { actorMode: "advisor", cityId: "city_xuchang", index: 1, total: 2 },
    { actorMode: "advisor", cityId: "city_guandu", index: 2, total: 2 },
  ]);
  assert.equal(advisorSteps[0]?.actionSummary, "농업 +4");

  const versionOne = { ...initial, realmEconomyRulesVersion: 1 };
  const historicalSteps = extractDomesticTurnSteps(
    { type: "delegatedAction" },
    versionOne,
    { ...commerceResult.nextState, realmEconomyRulesVersion: 1 },
    delegatedEvents,
  );
  assert.equal(historicalSteps[0]?.actionSummary, "도시 개발 +4");

  // AI domestic action marks actorMode="ai".
  const aiSteps = extractDomesticTurnSteps(
    { type: "aiAction" },
    initial,
    initial,
    [{
      type: "cityIrrigationImproved",
      factionId: "fac_yuan",
      cityId: "city_ye",
      previousIrrigation: 50,
      newIrrigation: 54,
    }],
  );
  assert.equal(aiSteps[0]?.actorMode, "ai");
  assert.equal(aiSteps[0]?.actionSummary, "치수 정비 +4");
});

test("audio engine defines 8 BGM slots, 18 SFX slots, high-speed throttling, polyphony caps, and pitch jitter", () => {
  assert.equal(BGM_SLOTS.length, 8);
  assert.equal(SFX_SLOTS.length, 18);
  assert.equal(normalizeBgmSlot("strategy"), "strategy-peace");
  assert.equal(normalizeBgmSlot("battle"), "battle-field");
  assert.equal(resolveSfxSlot("attack"), "attack-melee");
  assert.equal(resolveSfxSlot("enemy-march"), "move");
  assert.equal(resolveSfxSlot("enemy-start"), "event");
  assert.equal(resolveSfxSlot("enemy-end"), "confirm");

  assert.equal(sfxCategory("select"), "ui");
  assert.equal(sfxCategory("attack-fire"), "combat");
  assert.equal(sfxCategory("diplomacy"), "strategic");

  assert.ok(effectiveSfxThrottleMs("attack-melee", "x8") > effectiveSfxThrottleMs("attack-melee", "x2"));
  const lastPlayed = new Map([["attack-melee", 1_000]]);
  const lastCategory = new Map([["combat", 1_000]]);
  assert.equal(canPlaySound("attack-ranged", 1_100, lastPlayed, { speed: "x8", lastCategoryPlayedAt: lastCategory }), false);
  assert.equal(canPlaySound("attack-ranged", 1_200, lastPlayed, { speed: "x8", lastCategoryPlayedAt: lastCategory }), true);

  assert.equal(canPlaySound("select", 2_000, new Map(), { activeVoices: SFX_MAX_POLYPHONY }), false);
  assert.equal(canPlaySound("attack-melee", 2_000, new Map(), {
    activeVoices: 3,
    activeCategoryVoices: new Map([["combat", SFX_CATEGORY_POLYPHONY.combat]]),
  }), false);
  assert.equal(canPlaySound("select", 2_000, new Map(), {
    activeVoices: 3,
    activeCategoryVoices: new Map([["combat", SFX_CATEGORY_POLYPHONY.combat]]),
  }), true);

  assert.equal(nextSfxPitchRate("select", 0), 1);
  assert.equal(nextSfxPitchRate("diplomacy", 1), 1);
  assert.ok(Math.abs(nextSfxPitchRate("attack-melee", 0) - 0.96) < 1e-6);
  assert.ok(Math.abs(nextSfxPitchRate("attack-melee", 1) - 1.04) < 1e-6);
  assert.ok(Math.abs(nextSfxPitchRate("move", 0.5) - 1) < 1e-6);
});

test("selectBgmSlot distinguishes peace/tension strategy, diplomacy, field/siege battle, and endings", async () => {
  const { scenario } = (await loadScenarioCatalog()).get("scen_guandu_realm_200");
  const initial = createInitialState(scenario, "fac_cao");

  assert.equal(selectBgmSlot({ showTitle: true, pageMode: "game", viewMode: "map", state: initial }), "title");
  assert.equal(selectBgmSlot({ showTitle: false, pageMode: "game", viewMode: "map", state: initial }), "strategy-tension");
  assert.equal(selectBgmSlot({ showTitle: false, pageMode: "game", viewMode: "diplomacy", state: initial }), "diplomacy");

  // Allied neighbors -> peace strategy theme.
  const peacefulState = {
    ...initial,
    diplomacy: initial.diplomacy.map((rel) =>
      rel.factionA === "fac_cao" || rel.factionB === "fac_cao"
        ? { ...rel, status: "allied", expiresAtMonth: null }
        : rel,
    ),
  };
  assert.equal(selectBgmSlot({ showTitle: false, pageMode: "game", viewMode: "map", state: peacefulState }), "strategy-peace");
  assert.equal(
    selectBgmSlot({
      showTitle: false,
      pageMode: "game",
      viewMode: "map",
      state: { ...peacefulState, pendingDecision: { kind: "strategy", order: { type: "approveStrategyPolicy", policy: "stabilize" } } },
    }),
    "strategy-peace",
  );

  // Small field battle vs siege/decisive battle.
  const opened = stepGame(initial, {
    type: "march",
    sourceCityId: "city_guandu",
    targetCityId: "city_ye",
    generalId: "gen_caoren",
    troops: 2_000,
  }, createRng(809));
  assert.equal(opened.ok, true);
  const fieldState = opened.nextState;
  const lowTroopField = {
    ...fieldState,
    factions: {
      ...fieldState.factions,
      [fieldState.battle.defenderFactionId]: {
        ...fieldState.factions[fieldState.battle.defenderFactionId],
        capitalCityId: "city_nanpi",
      },
    },
    battle: {
      ...fieldState.battle,
      formation: { ...fieldState.battle.formation, kind: "plain" },
      units: Object.fromEntries(
        Object.entries(fieldState.battle.units).map(([id, unit]) => [id, { ...unit, troops: 1_500 }]),
      ),
    },
  };
  assert.equal(selectBgmSlot({ showTitle: false, pageMode: "game", viewMode: "map", state: lowTroopField }), "battle-field");
  assert.equal(
    selectBgmSlot({
      showTitle: false,
      pageMode: "game",
      viewMode: "map",
      state: {
        ...lowTroopField,
        battle: { ...lowTroopField.battle, formation: { ...lowTroopField.battle.formation, kind: "fortress" } },
      },
    }),
    "battle-siege",
  );

  assert.equal(
    selectBgmSlot({
      showTitle: false,
      pageMode: "game",
      viewMode: "map",
      state: { ...initial, phase: "ended", campaignOutcome: { result: "victory", winnerFactionId: "fac_cao", endedYear: 205, endedMonth: 1 } },
    }),
    "victory",
  );
  assert.equal(
    selectBgmSlot({
      showTitle: false,
      pageMode: "game",
      viewMode: "map",
      state: { ...initial, phase: "ended", campaignOutcome: { result: "defeat", winnerFactionId: "fac_yuan", endedYear: 202, endedMonth: 6 } },
    }),
    "defeat",
  );
});

test("manifest parser, BYOM overrides, format probe, and safe fallback ordering work reliably", () => {
  const defaultManifest = parseAudioManifest({
    version: 1,
    bgm: {
      "battle-field": { file: "bgm/battle-field.mp3", title: "Field March", author: "Artist", license: "CC-BY-4.0" },
      "strategy-peace": { file: "../escape.mp3", title: "Invalid Path" },
    },
    sfx: {
      "attack-fire": { file: "sfx/attack-fire.mp3", title: "Fire Blast", license: "CC0" },
    },
  });
  assert.equal(defaultManifest?.bgm["battle-field"]?.file, "bgm/battle-field.mp3");
  assert.equal(defaultManifest?.bgm["strategy-peace"], undefined);
  assert.equal(defaultManifest?.sfx["attack-fire"]?.file, "sfx/attack-fire.mp3");

  const customManifest = parseCustomAudioManifest({
    version: 1,
    bgm: {
      "battle-field": { file: "user-battle.ogg", label: "My Ogg Track", format: "ogg" },
      title: { file: "/etc/passwd" },
    },
  });
  assert.equal(customManifest?.bgm["battle-field"]?.file, "user-battle.ogg");
  assert.equal(customManifest?.bgm.title, undefined);

  const safariProbe = { canPlayType: (mime) => (mime.includes("mpeg") || mime.includes("wav") ? "maybe" : "") };
  assert.equal(canPlayAudioFormat("user-battle.ogg", safariProbe), false);
  assert.equal(canPlayAudioFormat("user-battle.mp3", safariProbe), true);

  const skippedOggCandidates = resolveBgmCandidates("battle-field", "/", defaultManifest, customManifest, safariProbe);
  assert.equal(skippedOggCandidates[0]?.source, "default");
  assert.equal(skippedOggCandidates[0]?.url, "/audio/bgm/battle-field.mp3");

  const mp3Probe = { canPlayType: (mime) => (mime.includes("ogg") || mime.includes("mpeg") ? "probably" : "") };
  const customFirstCandidates = resolveBgmCandidates("battle-field", "/sanguo/", defaultManifest, customManifest, mp3Probe);
  assert.equal(customFirstCandidates[0]?.source, "custom");
  assert.equal(customFirstCandidates[0]?.url, "/sanguo/audio/custom/user-battle.ogg");
  assert.equal(customFirstCandidates[1]?.source, "default");
  assert.equal(customFirstCandidates[1]?.url, "/sanguo/audio/bgm/battle-field.mp3");

  const sfxCandidates = resolveSfxCandidates("attack-fire", "/", defaultManifest);
  assert.equal(sfxCandidates[0]?.url, "/audio/sfx/attack-fire.mp3");
  assert.ok(sfxCandidates.some((candidate) => candidate.url === "/audio/attack.mp3"));
});

test("CampaignAudio crossfades BGM, falls back on corrupt custom audio, and handles missing AudioContext safely", async () => {
  // Safe no-op when AudioContext is unavailable in headless/restricted environments.
  const noAudio = new CampaignAudio();
  noAudio.setMode("battle-siege");
  noAudio.play("attack-fire");
  noAudio.stop();

  const originalAudioContext = globalThis.AudioContext;
  const originalFetch = globalThis.fetch;
  const originalDocument = globalThis.document;
  const createdRamps = [];
  const startedSources = [];
  const stoppedSources = [];

  class FakeGainParam {
    constructor(initial = 1) {
      this.value = initial;
    }
    setValueAtTime(value) { this.value = value; }
    linearRampToValueAtTime(value, atTime) {
      this.value = value;
      createdRamps.push({ value, atTime });
    }
    cancelScheduledValues() {}
  }

  class FakeGainNode {
    constructor() { this.gain = new FakeGainParam(1); }
    connect() {}
    disconnect() {}
  }

  class FakeSourceNode {
    constructor() {
      this.buffer = null;
      this.loop = false;
      this.playbackRate = { value: 1 };
      this.onended = null;
    }
    connect() {}
    disconnect() {}
    start(_when, offset = 0) { this.offset = offset; startedSources.push(this); }
    stop(atTime) { stoppedSources.push({ source: this, atTime }); }
  }

  let currentAudioContext;
  class FakeAudioContext {
    constructor() {
      currentAudioContext = this;
      this.state = "running";
      this.currentTime = 10;
      this.destination = {};
    }
    createGain() { return new FakeGainNode(); }
    createBufferSource() { return new FakeSourceNode(); }
    async resume() {}
    async suspend() {}
    async close() { this.state = "closed"; }
    async decodeAudioData(buffer) {
      const text = new TextDecoder().decode(buffer);
      if (text === "CORRUPT") throw new Error("decode error");
      return { decoded: text, duration: 90 };
    }
  }

  globalThis.document = { hidden: false, createElement: () => ({ canPlayType: () => "probably" }) };
  globalThis.AudioContext = FakeAudioContext;
  globalThis.fetch = async (url) => {
    if (url.endsWith("/audio-manifest.json")) {
      return new Response(JSON.stringify({
        version: 1,
        bgm: {
          title: { file: "title.mp3", title: "Title", author: "Composer", license: "CC-BY-4.0" },
          "battle-field": { file: "battle.mp3", title: "Field", author: "Composer", license: "CC-BY-4.0" },
        },
        sfx: {
          "attack-ranged": { file: "attack-ranged.mp3", title: "Bow", license: "CC0" },
        },
      }), { status: 200 });
    }
    if (url.endsWith("/custom-audio-manifest.json")) {
      return new Response(JSON.stringify({
        version: 1,
        bgm: {
          "battle-field": { file: "broken-custom.mp3", label: "Broken Custom" },
        },
      }), { status: 200 });
    }
    if (url.endsWith("broken-custom.mp3")) {
      return new Response(new TextEncoder().encode("CORRUPT"), { status: 200 });
    }
    return new Response(new TextEncoder().encode(`OK:${url}`), { status: 200 });
  };

  try {
    let clock = 1000;
    const engine = new CampaignAudio(() => clock, () => 0.25);
    engine.unlock();
    await new Promise((resolve) => setTimeout(resolve, 25));
    assert.equal(engine.getTrackSnapshot()?.slot, "title");
    assert.equal(engine.getTrackSnapshot()?.source, "default");

    // Switching to battle-field fails on corrupt custom file and cleanly falls back to default track with crossfade.
    engine.setMode("battle-field");
    await new Promise((resolve) => setTimeout(resolve, 25));
    assert.equal(engine.getTrackSnapshot()?.slot, "battle-field");
    assert.equal(engine.getTrackSnapshot()?.source, "default");
    assert.ok(stoppedSources.some((item) => Math.abs(item.atTime - (10 + BGM_CROSSFADE_SECONDS)) < 1e-6));
    assert.ok(createdRamps.some((ramp) => ramp.value === 1 && Math.abs(ramp.atTime - (10 + BGM_CROSSFADE_SECONDS)) < 1e-6));

    engine.setMode("diplomacy");
    await new Promise((resolve) => setTimeout(resolve, 25));
    assert.equal(engine.getTrackSnapshot()?.slot, "battle-field");
    currentAudioContext.currentTime = 31;
    engine.setMode("strategy-peace");
    await new Promise((resolve) => setTimeout(resolve, 25));
    assert.equal(engine.getTrackSnapshot()?.slot, "strategy-peace");
    currentAudioContext.currentTime = 54;
    engine.setMode("battle-field");
    await new Promise((resolve) => setTimeout(resolve, 25));
    assert.equal(engine.getTrackSnapshot()?.slot, "battle-field");
    assert.equal(startedSources.at(-1).offset, 21);

    // Playback applies subtle pitch variation on combat SFX.
    engine.play("attack-ranged");
    await new Promise((resolve) => setTimeout(resolve, 25));
    const sfxSource = startedSources.at(-1);
    assert.ok(Math.abs(sfxSource.playbackRate.value - 0.98) < 1e-6);

    assert.equal(commandSound({ type: "useBattleTactic", generalId: "gen_caoren", tactic: "fire" }), "attack-fire");
    assert.deepEqual(extractEventSfxCues([
      { type: "battleAttackResolved", battleId: "b1", attackerGeneralId: "a", targetGeneralId: "b", casualties: 100, moraleLoss: 2, roll: 50, ranged: true },
      { type: "diplomacySucceeded", factionId: "f1", targetFactionId: "f2", objective: "truce", relationStatus: "neutral", expiresAtMonth: 6, roll: 20, successChance: 80, goldSpent: 200 },
    ]), ["attack-ranged", "diplomacy"]);

    engine.stop();
    assert.equal(engine.getTrackSnapshot(), null);
  } finally {
    globalThis.AudioContext = originalAudioContext;
    globalThis.fetch = originalFetch;
    globalThis.document = originalDocument;
  }
});

test("bundled audio-manifest.json covers all BGM/SFX slots with CC-BY-4.0 or CC0 assets within bundle budget", async () => {
  const audioRoot = path.resolve(process.cwd(), "packages/web/public/audio");
  const raw = JSON.parse(await readFile(path.join(audioRoot, "audio-manifest.json"), "utf8"));
  const manifest = parseAudioManifest(raw);
  assert.ok(manifest !== null);

  const allowedLicenses = new Set(["CC-BY-4.0", "CC0"]);
  let totalBgmBytes = 0;
  for (const slot of BGM_SLOTS) {
    const entry = manifest.bgm[slot];
    assert.ok(entry !== undefined, `Missing BGM manifest entry for '${slot}'`);
    assert.ok(allowedLicenses.has(entry.license ?? ""), `Disallowed license '${entry.license}' for BGM '${slot}'`);
    assert.ok(entry.author && entry.sourceUrl && entry.title, `Incomplete attribution for BGM '${slot}'`);
    const fileStat = await stat(path.join(audioRoot, entry.file));
    assert.ok(fileStat.size > 1_000, `Empty or corrupt BGM file '${entry.file}'`);
    totalBgmBytes += fileStat.size;
  }
  assert.ok(totalBgmBytes <= 20 * 1024 * 1024, `BGM bundle exceeds 20 MB budget: ${totalBgmBytes} bytes`);

  for (const slot of SFX_SLOTS) {
    const entry = manifest.sfx[slot];
    assert.ok(entry !== undefined, `Missing SFX manifest entry for '${slot}'`);
    assert.ok(allowedLicenses.has(entry.license ?? ""), `Disallowed license '${entry.license}' for SFX '${slot}'`);
    assert.ok(entry.author && entry.sourceUrl && entry.title, `Incomplete attribution for SFX '${slot}'`);
    const fileStat = await stat(path.join(audioRoot, entry.file));
    assert.ok(fileStat.size > 500, `Empty or corrupt SFX file '${entry.file}'`);
  }
});

test("committed outcomes and decision requests use distinct cues from input rejection", () => {
  const player = "fac_cao";
  assert.deepEqual(extractEventSfxCues([
    { type: "diplomacyFailed", factionId: player },
    { type: "advisorDecisionProposed", factionId: player },
    { type: "battleResolved", winnerFactionId: "fac_yuan", loserFactionId: player, cause: "objective" },
    { type: "cityCaptured", previousFactionId: player, newFactionId: "fac_yuan" },
  ], player), ["result-negative", "decision-request", "battle-defeat", "city-lost"]);
  assert.deepEqual(extractEventSfxCues([
    { type: "battleResolved", winnerFactionId: player, loserFactionId: "fac_yuan", cause: "attrition" },
    { type: "cityCaptured", previousFactionId: "fac_yuan", newFactionId: player },
    { type: "prisonerResolved", success: true },
    { type: "quarterlyBriefed", factionId: player },
  ], player), ["battle-victory", "city-captured", "result-positive", "event"]);
});
