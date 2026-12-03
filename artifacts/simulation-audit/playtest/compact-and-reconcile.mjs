import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { gunzipSync, gzipSync } from "node:zlib";
import { compactReplay } from "../../../dist/packages/core/src/replay.js";
import { GameSessionManager, loadScenarioCatalog } from "../../../dist/packages/mcp/src/session-manager.js";

const directory = resolve("artifacts/simulation-audit/playtest");
const reportPath = resolve(directory, "report.json");
const report = JSON.parse(await readFile(reportPath, "utf8"));
const manager = new GameSessionManager(await loadScenarioCatalog());
const tacticalTypes = new Set([
  "moveBattleUnit", "waitBattleUnit", "attackBattleUnit", "shootBattleUnit", "useBattleTactic", "endBattleTurn",
]);

for (const session of report.sessions) {
  const replayPath = resolve(directory, session.replay);
  const compressed = await readFile(replayPath);
  const replay = JSON.parse(gunzipSync(compressed).toString("utf8"));
  assert.ok(replay.formatVersion === 1 || replay.formatVersion === 2, `Unexpected replay version: ${session.replay}`);

  if (replay.formatVersion === 1) {
    for (const type of tacticalTypes) delete session.inputCounts[type];
    for (const [index, entry] of replay.commands.entries()) {
      if (!tacticalTypes.has(entry.command.type)) continue;
      const before = replay.snapshots[index]?.state;
      if (before?.phase !== "battle" || before.battle?.formation?.control !== "manual"
        || before.battle.activeFactionId !== session.activeFactionId) continue;
      session.inputCounts[entry.command.type] = (session.inputCounts[entry.command.type] ?? 0) + 1;
    }
    for (const [type, count] of Object.entries(session.inputCounts)) if (count === 0) delete session.inputCounts[type];
    session.playerInputCount = Object.values(session.inputCounts).reduce((total, count) => total + count, 0);
    session.playerCommandsPerTurn = Number((session.playerInputCount / Math.max(1, session.turnsAdvanced)).toFixed(1));
  }

  const compact = replay.formatVersion === 1 ? compactReplay(replay, 200) : replay;
  const startedById = new Map(compact.domainEvents.filter(({ event }) => event.type === "battleStarted")
    .map(({ event }) => [event.battleId, event.attackerFactionId]));
  const playerAttacks = new Set([...startedById].filter(([, attackerFactionId]) => attackerFactionId === session.activeFactionId)
    .map(([battleId]) => battleId));
  const attackResults = compact.domainEvents.filter(({ event }) => event.type === "battleResolved" && playerAttacks.has(event.battleId));
  session.playerAttacksResolved = attackResults.length;
  session.playerAttackWins = attackResults.filter(({ event }) => event.winnerFactionId === session.activeFactionId).length;
  session.playerAttackLosses = attackResults.length - session.playerAttackWins;
  session.playerAttackCauses = Object.fromEntries([...new Set(attackResults.map(({ event }) => event.cause))]
    .map((cause) => [cause, attackResults.filter(({ event }) => event.cause === cause).length]));
  session.playerAttackWinCauses = aggregateCauses(attackResults.filter(({ event }) => event.winnerFactionId === session.activeFactionId));
  session.playerAttackLossCauses = aggregateCauses(attackResults.filter(({ event }) => event.winnerFactionId !== session.activeFactionId));
  session.minimumMonthlyGold = Math.min(...session.monthly.map(({ gold }) => gold));
  session.minimumMonthlyFood = Math.min(...session.monthly.map(({ food }) => food));
  session.goldBelow5000Months = session.monthly.filter(({ gold }) => gold < 5_000).length;
  session.unsuppliedCityMonths = session.monthly.reduce((total, month) => total + month.supplyBlockedCities, 0);
  session.maximumUnsuppliedCities = Math.max(...session.monthly.map(({ supplyBlockedCities }) => supplyBlockedCities));
  const json = JSON.stringify(compact);
  const audit = manager.auditReplay(json);
  assert.ok(audit.ok && audit.value.matches,
    `Compact replay audit failed for ${session.replay}: ${JSON.stringify(audit.ok ? audit.value.mismatch : audit.error)}`);
  const compactBytes = Buffer.from(json);
  const compactGzip = gzipSync(compactBytes, { level: 9 });
  await writeFile(replayPath, compactGzip);
  session.replaySha256 = createHash("sha256").update(compactBytes).digest("hex");
  session.replayGzipSha256 = createHash("sha256").update(compactGzip).digest("hex");
  session.replaySizeBytes = compactGzip.length;
  session.replaySnapshotInterval = 200;
  session.replayAudit = audit.value;
}

report.groups = [];
for (const scenarioId of report.method.scenarioIds) {
  for (const difficulty of report.method.difficulties) {
    for (const skill of report.method.skillLevels) {
      report.groups.push(summarize(report.sessions.filter((session) => session.scenarioId === scenarioId
        && session.difficulty === difficulty && session.skill === skill)));
    }
  }
}
report.overall = summarize(report.sessions);
report.method.replayStorage = "Saved replays preserve every command and domain event with snapshots every 200 commands plus the final snapshot; all 81 compact replays passed audit. Full snapshots were audited during the original run before compaction.";
const inputNote = "Player-input counts exclude NPC tactical responses and all automatically resolved battle commands. Manual battle actions are counted only when the player faction controls a manually deployed battle.";
if (!report.method.notes.includes(inputNote)) report.method.notes.push(inputNote);
await writeFile(reportPath, `${JSON.stringify(report, null, 2)}\n`);
console.log(JSON.stringify({ sessions: report.sessions.length, audited: report.sessions.filter(({ replayAudit }) => replayAudit.matches).length,
  compressedBytes: report.sessions.reduce((total, session) => total + session.replaySizeBytes, 0), overall: report.overall }, null, 2));

function summarize(samples) {
  const mean = (key) => Number((samples.reduce((total, sample) => total + sample[key], 0) / Math.max(1, samples.length)).toFixed(2));
  const unique = (key) => new Set(samples.map((sample) => sample[key])).size === 1 ? samples[0]?.[key] ?? null : null;
  const outcomes = Object.fromEntries(["victory", "defeat", "ongoing"].map((outcome) => [outcome, samples.filter((sample) => sample.outcome === outcome).length]));
  const totalAttacks = samples.reduce((total, sample) => total + sample.playerBattlesStarted, 0);
  const totalCaptures = samples.reduce((total, sample) => total + sample.playerCitiesCaptured, 0);
  return {
    scenarioId: unique("scenarioId"), difficulty: unique("difficulty"), skill: unique("skill"),
    sampleCount: samples.length, outcomes, meanTurnsAdvanced: mean("turnsAdvanced"),
    meanFinalCityCount: mean("finalCityCount"), meanCityChange: mean("cityChange"),
    meanFinalCityShare: mean("finalCityShare"), meanFinalTroops: mean("finalTroops"),
    meanFinalGold: mean("finalGold"), meanFinalFood: mean("finalFood"),
    meanPlayerBattlesStarted: mean("playerBattlesStarted"), meanPlayerBattlesResolved: mean("playerBattlesResolved"),
    meanPlayerBattleWins: mean("playerBattleWins"), meanCitiesCaptured: mean("playerCitiesCaptured"),
    meanCapturesPerPlayerAttack: Number((totalCaptures / Math.max(1, totalAttacks)).toFixed(2)),
    meanPlayerAttacksResolved: mean("playerAttacksResolved"), meanPlayerAttackWins: mean("playerAttackWins"),
    playerAttackWinRate: Number((samples.reduce((total, sample) => total + sample.playerAttackWins, 0)
      / Math.max(1, samples.reduce((total, sample) => total + sample.playerAttacksResolved, 0))).toFixed(3)),
    playerAttackCauses: aggregateAttackCauses(samples),
    playerAttackWinCauses: aggregateAttackOutcomeCauses(samples, "playerAttackWinCauses"),
    playerAttackLossCauses: aggregateAttackOutcomeCauses(samples, "playerAttackLossCauses"),
    meanCitiesLost: mean("playerCitiesLost"), meanGoldZeroMonths: mean("goldZeroMonths"),
    meanFoodZeroMonths: mean("foodZeroMonths"), meanPlayerCommandsPerTurn: mean("playerCommandsPerTurn"),
    meanGoldBelow5000Months: mean("goldBelow5000Months"),
    meanUnsuppliedCityMonths: mean("unsuppliedCityMonths"),
    samplesWithUnsuppliedCities: samples.filter((sample) => sample.unsuppliedCityMonths > 0).length,
    maximumUnsuppliedCities: Math.max(0, ...samples.map((sample) => sample.maximumUnsuppliedCities)),
    minimumMonthlyGold: Math.min(...samples.map((sample) => sample.minimumMonthlyGold)),
    minimumMonthlyFood: Math.min(...samples.map((sample) => sample.minimumMonthlyFood)),
    replayAuditsPassed: samples.filter((sample) => sample.replayAudit.matches).length,
    meanCommandCount: mean("commandCount"),
  };
}

function aggregateAttackCauses(samples) {
  const totals = {};
  for (const sample of samples) {
    for (const [cause, count] of Object.entries(sample.playerAttackCauses)) totals[cause] = (totals[cause] ?? 0) + count;
  }
  return totals;
}

function aggregateCauses(results) {
  const totals = {};
  for (const { event } of results) totals[event.cause] = (totals[event.cause] ?? 0) + 1;
  return totals;
}

function aggregateAttackOutcomeCauses(samples, key) {
  const totals = {};
  for (const sample of samples) {
    for (const [cause, count] of Object.entries(sample[key])) totals[cause] = (totals[cause] ?? 0) + count;
  }
  return totals;
}
