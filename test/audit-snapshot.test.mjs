import assert from "node:assert/strict";
import test from "node:test";
import { ADVISOR_BALANCE_CONFIG } from "../dist/packages/core/src/advisor-balance-config.js";
import { readCampaignCatalog } from "../dist/packages/data/src/catalog-node.js";
import { executeSingleSimulation } from "../scripts/audit-advisor-balance.mjs";
import {
  buildSimulationSnapshot,
  longestTerritorialStagnation,
  resolveFinalSnapshotTurn,
  selectComparisonSnapshot,
  upsertSimulationSnapshot,
} from "../scripts/lib/audit-snapshot.mjs";

function makeFakeState({ year = 200, month = 1, phase = "strategy", outcome = null, cities = 3, troops = 3000, gold = 500, food = 800 } = {}) {
  return {
    year,
    month,
    phase,
    campaignOutcome: outcome === null ? undefined : { result: outcome },
    factions: {
      fac_test: { gold, food },
    },
    cities: Object.fromEntries(
      Array.from({ length: cities }, (_, idx) => [
        `city_${idx}`,
        { factionId: "fac_test", troops: Math.floor(troops / Math.max(1, cities)), morale: 80, actionPoints: 2, delegationPolicy: "balanced" },
      ]),
    ),
    diplomacy: [],
  };
}

test("mid-month victory and defeat record terminal snapshots at completedTurns + 1 without overwriting prior month", () => {
  for (const outcome of ["victory", "defeat"]) {
    const snapshots = [];
    // Simulate completed turn 96 ongoing.
    upsertSimulationSnapshot(snapshots, buildSimulationSnapshot({
      turn: 96,
      state: makeFakeState({ year: 208, month: 1, phase: "strategy", outcome: null, cities: 10, troops: 10000 }),
      factionId: "fac_test",
      playerCaptures: 5,
      battlesResolved: 12,
      battlesWon: 9,
      commandCount: 200,
      interventionCommandCounts: {},
      monthEventCounts: { monthlySettlement: 1 },
      commandCounts: { endTurn: 96 },
      domainEventCounts: { monthlySettlement: 96 },
    }));

    // End mid-month in turn 97 (completedTurns stays 96).
    const terminalState = makeFakeState({
      year: 208,
      month: 1,
      phase: "ended",
      outcome,
      cities: outcome === "victory" ? 40 : 0,
      troops: outcome === "victory" ? 50000 : 0,
    });
    const turnInfo = resolveFinalSnapshotTurn(96, terminalState, snapshots, 205);
    assert.deepEqual(turnInfo, { turn: 97, endedMidMonth: true });

    upsertSimulationSnapshot(snapshots, buildSimulationSnapshot({
      turn: turnInfo.turn,
      state: terminalState,
      factionId: "fac_test",
      endedMidMonth: turnInfo.endedMidMonth,
      playerCaptures: outcome === "victory" ? 35 : 5,
      battlesResolved: 13,
      battlesWon: outcome === "victory" ? 10 : 9,
      commandCount: 205,
      interventionCommandCounts: {},
      monthEventCounts: { battleResolved: 1 },
      commandCounts: { endTurn: 96, march: 5 },
      domainEventCounts: { monthlySettlement: 96, battleResolved: 1 },
    }));

    // Horizon 96 must still see ongoing at turn 96, while final snapshot matches terminal state 100%.
    const comparisonAt96 = selectComparisonSnapshot(snapshots, 96);
    assert.equal(comparisonAt96.turn, 96);
    assert.equal(comparisonAt96.outcome, "ongoing");
    assert.equal(comparisonAt96.cityCount, 10);

    const finalSnap = snapshots.at(-1);
    assert.equal(finalSnap.turn, 97);
    assert.equal(finalSnap.outcome, outcome);
    assert.equal(finalSnap.endedMidMonth, true);
    assert.equal(finalSnap.commandCount, 205);
    assert.equal(finalSnap.cityCount, outcome === "victory" ? 40 : 0);
  }
});

test("mid-month and month-end endings at or before turn 96 are absorbed at comparisonHorizon=96", () => {
  for (const [label, completedTurns, endedMidMonth] of [
    ["turn 95 mid-month (turn 96)", 95, true],
    ["turn 96 month-end (turn 96)", 96, false],
    ["turn 95 month-end (turn 95)", 95, false],
  ]) {
    const snapshots = [];
    if (endedMidMonth) {
      upsertSimulationSnapshot(snapshots, buildSimulationSnapshot({
        turn: completedTurns,
        state: makeFakeState({ phase: "strategy", outcome: null, cities: 15 }),
        factionId: "fac_test",
        playerCaptures: 10,
        battlesResolved: 20,
        battlesWon: 15,
        commandCount: 180,
        interventionCommandCounts: {},
        monthEventCounts: {},
        commandCounts: {},
        domainEventCounts: {},
      }));
    }

    const terminalState = makeFakeState({ phase: "ended", outcome: "victory", cities: 40 });
    if (!endedMidMonth) {
      upsertSimulationSnapshot(snapshots, buildSimulationSnapshot({
        turn: completedTurns,
        state: terminalState,
        factionId: "fac_test",
        endedMidMonth: false,
        playerCaptures: 35,
        battlesResolved: 21,
        battlesWon: 16,
        commandCount: 185,
        interventionCommandCounts: {},
        monthEventCounts: {},
        commandCounts: {},
        domainEventCounts: {},
      }));
    }

    const info = resolveFinalSnapshotTurn(completedTurns, terminalState, snapshots, 185);
    if (snapshots.at(-1)?.commandCount !== 185) {
      upsertSimulationSnapshot(snapshots, buildSimulationSnapshot({
        turn: info.turn,
        state: terminalState,
        factionId: "fac_test",
        endedMidMonth: info.endedMidMonth,
        playerCaptures: 35,
        battlesResolved: 21,
        battlesWon: 16,
        commandCount: 185,
        interventionCommandCounts: {},
        monthEventCounts: {},
        commandCounts: {},
        domainEventCounts: {},
      }));
    }

    const comparison = selectComparisonSnapshot(snapshots, 96);
    assert.equal(comparison.outcome, "victory", label);
    assert.equal(comparison.cityCount, 40, label);
    assert.equal(comparison.turn <= 96, true, label);
  }
});

test("same-turn replacement preserves merged monthEventCounts and keeps higher commandCount", () => {
  const snapshots = [];
  upsertSimulationSnapshot(snapshots, buildSimulationSnapshot({
    turn: 12,
    state: makeFakeState({ phase: "strategy", outcome: null, cities: 4 }),
    factionId: "fac_test",
    playerCaptures: 1,
    battlesResolved: 2,
    battlesWon: 1,
    commandCount: 30,
    interventionCommandCounts: {},
    monthEventCounts: { monthlySettlement: 1 },
    commandCounts: {},
    domainEventCounts: {},
  }));

  upsertSimulationSnapshot(snapshots, buildSimulationSnapshot({
    turn: 12,
    state: makeFakeState({ phase: "ended", outcome: "victory", cities: 40 }),
    factionId: "fac_test",
    endedMidMonth: true,
    playerCaptures: 37,
    battlesResolved: 3,
    battlesWon: 2,
    commandCount: 32,
    interventionCommandCounts: {},
    monthEventCounts: { battleResolved: 1 },
    commandCounts: {},
    domainEventCounts: {},
  }));

  assert.equal(snapshots.length, 1);
  assert.equal(snapshots[0].outcome, "victory");
  assert.equal(snapshots[0].commandCount, 32);
  assert.deepEqual(snapshots[0].monthEventCounts, { monthlySettlement: 1, battleResolved: 1 });
});

test("longestTerritorialStagnation stops at terminal outcome and never extends past game end", () => {
  const snapshots = [
    { turn: 0, cityCount: 5, outcome: "ongoing" },
    { turn: 10, cityCount: 5, outcome: "ongoing" },
    { turn: 20, cityCount: 5, outcome: "defeat" },
    { turn: 40, cityCount: 5, outcome: "defeat" },
  ];
  assert.equal(longestTerritorialStagnation(snapshots), 20);
});

test("event or pendingDecision interruption before mid-month ending still resolves terminal turn accurately", () => {
  const snapshots = [];
  upsertSimulationSnapshot(snapshots, buildSimulationSnapshot({
    turn: 10,
    state: makeFakeState({ phase: "strategy", outcome: null, cities: 2 }),
    factionId: "fac_test",
    playerCaptures: 0,
    battlesResolved: 1,
    battlesWon: 0,
    commandCount: 25,
    interventionCommandCounts: {},
    monthEventCounts: {},
    commandCounts: {},
    domainEventCounts: {},
  }));

  // Simulation interrupted for event/decision, then ended via chooseEvent on command 27.
  const endedByEvent = makeFakeState({ phase: "ended", outcome: "defeat", cities: 0, troops: 0 });
  const turnInfo = resolveFinalSnapshotTurn(10, endedByEvent, snapshots, 27);
  assert.deepEqual(turnInfo, { turn: 11, endedMidMonth: true });

  upsertSimulationSnapshot(snapshots, buildSimulationSnapshot({
    turn: turnInfo.turn,
    state: endedByEvent,
    factionId: "fac_test",
    endedMidMonth: turnInfo.endedMidMonth,
    playerCaptures: 0,
    battlesResolved: 1,
    battlesWon: 0,
    commandCount: 27,
    interventionCommandCounts: {},
    monthEventCounts: { campaignEnded: 1 },
    commandCounts: {},
    domainEventCounts: {},
  }));

  assert.equal(snapshots.length, 2);
  assert.equal(snapshots[0].turn, 10);
  assert.equal(snapshots[0].outcome, "ongoing");
  assert.equal(snapshots[1].turn, 11);
  assert.equal(snapshots[1].outcome, "defeat");
  assert.equal(snapshots[1].commandCount, 27);
});

test("executeSingleSimulation maintains 100% parity between final state, snapshots, and replay verification", async () => {
  const catalog = await readCampaignCatalog();
  const baseScenario = catalog.get("scen_guandu_realm_200")?.scenario;
  assert.ok(baseScenario, "Guandu scenario must exist");

  const result = await executeSingleSimulation(baseScenario, {
    policy: "auto",
    powerTier: "weak",
    factionId: "fac_liu_bei",
    intellectTier: "mid",
    intellect: 88,
    advisorStyle: "balanced",
    difficulty: "normal",
    seed: 5100,
    turns: 24,
    comparisonHorizon: 12,
    verifyReplay: true,
  }, ADVISOR_BALANCE_CONFIG);

  assert.equal(result.replayVerified, true);
  const lastSnapshot = result.snapshots.at(-1);
  assert.ok(lastSnapshot);
  assert.equal(lastSnapshot.outcome, result.outcome);
  assert.equal(lastSnapshot.cityCount, result.finalCities);
  assert.equal(lastSnapshot.troops, result.finalTroops);
  assert.equal(result.turnsCompleted, lastSnapshot.turn);
  assert.equal(result.comparison.turn <= 12, true);
});
