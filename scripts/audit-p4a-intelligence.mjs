import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { parseArgs } from "node:util";
import { gzipSync } from "node:zlib";
import { beginMonthClose, nextMonthCommand } from "../dist/packages/core/src/automation.js";
import { ADVISOR_BALANCE_CONFIG } from "../dist/packages/core/src/advisor-balance-config.js";
import { listLegalCommands, stepGame } from "../dist/packages/core/src/game.js";
import { createRng } from "../dist/packages/core/src/rng.js";
import { replayStepOptions } from "../dist/packages/core/src/replay.js";
import { createInitialState } from "../dist/packages/core/src/state.js";
import { readCampaignCatalog } from "../dist/packages/data/src/catalog-node.js";

const { values } = parseArgs({ options: {
  output: { type: "string", default: "artifacts/simulation-audit/p4a-intelligence" },
  "seed-start": { type: "string", default: "7300" },
  "seed-count": { type: "string", default: "3" },
  months: { type: "string", default: "12" },
  "verify-replay": { type: "boolean", default: false },
} });
const seedStart = Number(values["seed-start"]);
const seedCount = Number(values["seed-count"]);
const monthCount = Number(values.months);
assert.ok(Number.isInteger(seedStart) && seedStart >= 0 && seedStart + seedCount <= 0x1_0000_0000);
assert.ok(Number.isInteger(seedCount) && seedCount > 0 && seedCount <= 20);
assert.ok(Number.isInteger(monthCount) && monthCount >= 4 && monthCount <= 36);
const catalog = await readCampaignCatalog();
const cases = [
  { id: "guandu", scenarioId: "scen_guandu_realm_200", playerFactionId: "fac_cao" },
  { id: "coalition", scenarioId: "scen_coalition_realm_190", playerFactionId: "fac_cao" },
  { id: "red-cliffs", scenarioId: "scen_red_cliffs_realm_208", playerFactionId: "fac_cao" },
];
const output = values.output;
await mkdir(`${output}/replays`, { recursive: true });

const runs = [];
for (const auditCase of cases) {
  const asset = catalog.get(auditCase.scenarioId);
  assert.ok(asset, `Missing scenario ${auditCase.scenarioId}`);
  assert.equal(asset.scenario.campaignRules.strategy, "realm");
  for (let offset = 0; offset < seedCount; offset += 1) {
    const seed = seedStart + offset;
    const run = simulate(asset, auditCase, seed, monthCount);
    const replayFile = `${auditCase.id}-seed-${seed}.replay.json.gz`;
    await writeFile(`${output}/replays/${replayFile}`, gzipSync(Buffer.from(JSON.stringify(run.replay), "utf8")));
    const scored = scoreRun(run, auditCase, monthCount);
    runs.push({
      caseId: auditCase.id,
      scenarioId: auditCase.scenarioId,
      scenarioDigest: asset.digest,
      playerFactionId: auditCase.playerFactionId,
      seed,
      monthsCompleted: run.monthsCompleted,
      commandCount: run.commands.length,
      replaySha256: hashJson(run.replay),
      replayFile: `replays/${replayFile}`,
      metrics: scored,
    });
    process.stdout.write(`${auditCase.id} seed ${seed}: ${scored.intelligenceReports} reports, ${scored.forecastConfusionMatrix.samples} city-windows, replay ok\n`);
  }
}

let deterministicRepeat = null;
if (values["verify-replay"]) {
  const first = runs[0];
  const auditCase = cases.find((item) => item.id === first.caseId);
  const repeated = simulate(catalog.get(auditCase.scenarioId), auditCase, first.seed, monthCount);
  assert.equal(hashJson(repeated.replay), first.replaySha256, "Same scenario and seed produced a different replay.");
  deterministicRepeat = { caseId: first.caseId, seed: first.seed, replaySha256: first.replaySha256, matches: true };
}

const summary = combineMetrics(runs.map((run) => run.metrics));
const report = {
  formatVersion: 1,
  title: "P4-4A observation-based intelligence audit",
  applicationVersion: await (await import("node:fs/promises")).readFile("VERSION", "utf8").then((version) => version.trim()),
  cli: `node scripts/audit-p4a-intelligence.mjs --seed-start=${seedStart} --seed-count=${seedCount} --months=${monthCount}${values["verify-replay"] ? " --verify-replay" : ""}`,
  cases: cases.map(({ id, scenarioId, playerFactionId }) => ({ id, scenarioId, playerFactionId })),
  seeds: Array.from({ length: seedCount }, (_, index) => seedStart + index),
  predictionHorizonMonths: 3,
  ruleContract: {
    observationRangeHops: 2,
    maximumForecastConfidence: 88,
    signalEvents: ["troopsRecruited", "troopsTransported"],
    publicSupplyEvidence: "A supportFulfilled event with a positive food transfer is recorded as an observed public contract delivery, without inferring a city route.",
    actualOutcome: "AI battleStarted events against a city owned by the player at battle start.",
    confusionMatrixUnit: "One AI subject-month with at least one military signal × each player-owned city at the first signal. Multiple signals collapse into one window. Prediction is whether an active report names that city before any attack; outcome is a matching attack after the first signal and within three months.",
  },
  summary,
  deterministicRepeat,
  runs,
  limitations: [
    "This controlled audit runs the production monthly advisor automation for 12 months in three realm scenarios; it measures the information contract, not long-horizon campaign balance.",
    "City-window samples from the same campaign can overlap in their three-month outcomes. The matrix reports exact sample denominators and is descriptive, not an independent-sample significance test.",
    "The game has no independent food-shipment command or event. Positive food transfers through supportFulfilled contracts are recorded directly; the audit does not invent a city route or cargo movement beyond that contract.",
    "Directly observed marches are counted separately from forecasts; they do not receive forecast credit. Missed-attack counts include attacks without an earlier active forecast for that subject and target.",
  ],
};
await writeFile(`${output}/report.json`, `${JSON.stringify(report, null, 2)}\n`);
await writeFile(`${output}/README.md`, renderReadme(report));
process.stdout.write(JSON.stringify({ output: `${output}/report.json`, runs: runs.length, summary, deterministicRepeat }, null, 2) + "\n");

function simulate(asset, auditCase, seed, targetMonths) {
  const { scenario } = asset;
  const difficulty = "normal";
  let state = createInitialState(scenario, auditCase.playerFactionId, difficulty, ADVISOR_BALANCE_CONFIG,
    true, 4, 1, 1, 1, 1, 1, 1);
  let rng = createRng(seed);
  const replay = {
    formatVersion: 1,
    scenarioId: scenario.id,
    scenarioDigest: asset.digest,
    seed,
    activeFactionId: auditCase.playerFactionId,
    difficulty,
    diplomacyRetryRulesVersion: 1,
    prisonerLoyaltyRulesVersion: 1,
    battleObjectiveRulesVersion: 1,
    simulationModelingRulesVersion: 2,
    advisorBalanceRulesVersion: 4,
    nestedCommandRulesVersion: 1,
    supplyEconomyRulesVersion: 1,
    supportContractsRulesVersion: 1,
    cooperationRulesVersion: 1,
    coercionRulesVersion: 1,
    annexationRulesVersion: 1,
    antiHegemonyRulesVersion: 1,
    intelligenceRulesVersion: 1,
    realmEconomyRulesVersion: 4,
    strategicDecisionsRulesVersion: 1,
    recaptureMemoryRulesVersion: 1,
    battlefieldRulesVersion: 3,
    commands: [],
    domainEvents: [],
    snapshots: [{ afterCommandCount: 0, state, rng }],
  };
  const rules = replayStepOptions(replay);
  let progress = null;
  let monthsCompleted = 0;
  let safety = 0;
  const apply = (command) => {
    const result = stepGame(state, command, rng, rules);
    assert.equal(result.ok, true, JSON.stringify({ command, error: result.error }));
    const commandIndex = replay.commands.length;
    replay.commands.push({ index: commandIndex, command, outcome: { ok: true } });
    replay.domainEvents.push(...result.events.map((event) => ({ commandIndex, event })));
    state = result.nextState;
    rng = result.nextRng;
    replay.snapshots.push({ afterCommandCount: commandIndex + 1, state, rng });
    return result;
  };

  while (monthsCompleted < targetMonths && state.phase !== "ended") {
    safety += 1;
    assert.ok(safety <= 30_000, `Simulation stalled at ${state.year}-${state.month}`);
    if (state.pendingDecision != null) {
      apply({ type: "advisorDecision", choice: state.pendingDecision.kind === "prisoners" ? "invite" : "approve" });
      continue;
    }
    if (state.phase === "event") {
      const choice = listLegalCommands(state, auditCase.playerFactionId).find((command) => command.type === "chooseEvent");
      assert.ok(choice, `No legal choice for event ${state.pendingEventId}`);
      apply(choice);
      continue;
    }
    progress ??= beginMonthClose("auto", "automatic");
    const next = nextMonthCommand(state, progress, ADVISOR_BALANCE_CONFIG);
    if (next === null) {
      progress = null;
      continue;
    }
    const previousMonth = absoluteMonth(state);
    apply(next.command);
    if (absoluteMonth(state) > previousMonth) {
      monthsCompleted += 1;
      progress = null;
    } else {
      progress = next.progress;
    }
  }

  const replayState = createInitialState(scenario, auditCase.playerFactionId, difficulty, ADVISOR_BALANCE_CONFIG,
    true, 4, 1, 1, 1, 1, 1, 1);
  let checkedState = replayState;
  let checkedRng = createRng(seed);
  for (let index = 0; index < replay.commands.length; index += 1) {
    const entry = replay.commands[index];
    const checked = stepGame(checkedState, entry.command, checkedRng, rules);
    assert.equal(checked.ok, true, `Replay command ${index} failed: ${JSON.stringify(checked.error)}`);
    assert.deepEqual(checked.events, replay.domainEvents.filter((event) => event.commandIndex === index).map(({ event }) => event),
      `Replay events differ at command ${index}`);
    checkedState = checked.nextState;
    checkedRng = checked.nextRng;
    assert.deepEqual(checkedState, replay.snapshots[index + 1].state, `Replay state differs at command ${index}`);
    assert.deepEqual(checkedRng, replay.snapshots[index + 1].rng, `Replay RNG differs at command ${index}`);
  }
  assert.deepEqual(checkedState, state);
  assert.deepEqual(checkedRng, rng);
  return { replay, monthsCompleted, commands: replay.commands, finalState: state };
}

function scoreRun(run, auditCase, requestedMonths) {
  const horizon = 3;
  const reports = run.replay.domainEvents.filter(({ event }) => event.type === "intelligenceReportRecorded");
  const battles = run.replay.domainEvents.filter(({ event }) => event.type === "battleStarted"
    && event.defenderFactionId === auditCase.playerFactionId);
  const signals = run.replay.domainEvents.filter(({ event, commandIndex }) => {
    const command = run.commands[commandIndex]?.command;
    return command?.type === "aiAction" && command.factionId === event.factionId
      && (event.type === "troopsRecruited" || event.type === "troopsTransported")
      && event.factionId !== auditCase.playerFactionId;
  });
  const windows = new Map();
  for (const signalEntry of signals) {
    const before = run.replay.snapshots[signalEntry.commandIndex].state;
    const month = absoluteMonth(before);
    const key = `${signalEntry.event.factionId}:${month}`;
    const window = windows.get(key) ?? {
      subjectFactionId: signalEntry.event.factionId, observedAtMonth: month,
      firstCommandIndex: signalEntry.commandIndex, lastCommandIndex: signalEntry.commandIndex,
      state: before,
    };
    window.firstCommandIndex = Math.min(window.firstCommandIndex, signalEntry.commandIndex);
    window.lastCommandIndex = Math.max(window.lastCommandIndex, signalEntry.commandIndex);
    windows.set(key, window);
  }
  const matrix = { truePositive: 0, falsePositive: 0, falseNegative: 0, trueNegative: 0 };
  const confidence = new Map([["<80", emptyConfidenceBucket()], ["80-84", emptyConfidenceBucket()], ["85-92", emptyConfidenceBucket()], ["93+", emptyConfidenceBucket()]]);
  let scoredReportedWindows = 0;
  let scoredTargets = 0;
  let brierTotal = 0;
  const missedAttacks = [];
  const attackCoverage = { caught: 0, missed: 0, total: battles.length };
  const finalMonth = absoluteMonth(run.finalState);
  const attacksBySignalSubject = new Map();
  for (const entry of battles) {
    const { commandIndex, event } = entry;
    const eventMonth = absoluteMonth(run.replay.snapshots[commandIndex].state);
    const list = attacksBySignalSubject.get(event.attackerFactionId) ?? [];
    list.push({ ...entry, eventMonth });
    attacksBySignalSubject.set(event.attackerFactionId, list);
  }

  let completeSignalWindows = 0;
  for (const window of windows.values()) {
    const { subjectFactionId, observedAtMonth, firstCommandIndex, lastCommandIndex, state: before } = window;
    if (observedAtMonth + horizon > finalMonth && run.finalState.phase !== "ended") continue;
    completeSignalWindows += 1;
    const activeReports = reports.filter(({ commandIndex: reportIndex, event }) => event.report.assessmentKind === "possible-march"
      && event.report.subjectFactionId === subjectFactionId
      && event.report.observedAtMonth <= observedAtMonth
      && (event.report.expiresAtMonth ?? event.report.observedAtMonth) >= observedAtMonth
      && reportIndex <= lastCommandIndex);
    if (activeReports.length > 0) scoredReportedWindows += 1;
    const playerCities = Object.values(before.cities).filter((city) => city.factionId === auditCase.playerFactionId);
    for (const city of playerCities) {
      const matchingAttacks = (attacksBySignalSubject.get(subjectFactionId) ?? []).filter(({ commandIndex: attackIndex, event, eventMonth }) =>
        attackIndex > firstCommandIndex && event.targetCityId === city.id && eventMonth <= observedAtMonth + horizon);
      const attacked = matchingAttacks.length > 0;
      const eligibleReports = activeReports.filter(({ commandIndex: reportIndex, event }) => event.report.predictedTargetCityIds.includes(city.id)
        && (!attacked || reportIndex < matchingAttacks[0].commandIndex));
      const reportEntry = eligibleReports.at(-1);
      const predicted = reportEntry !== undefined;
      matrix[predicted ? attacked ? "truePositive" : "falsePositive" : attacked ? "falseNegative" : "trueNegative"] += 1;
      scoredTargets += 1;
      const predictedProbability = predicted && reportEntry !== undefined ? reportEntry.event.report.confidence / 100 : 0;
      brierTotal += (predictedProbability - Number(attacked)) ** 2;
      if (predicted && reportEntry !== undefined) {
        const bin = confidenceBucket(reportEntry.event.report.confidence);
        const bucket = confidence.get(bin);
        bucket.count += 1;
        bucket.hits += Number(attacked);
        bucket.meanConfidenceTotal += reportEntry.event.report.confidence;
      }
    }
  }

  for (const attack of battles) {
    const { commandIndex, event } = attack;
    const eventMonth = absoluteMonth(run.replay.snapshots[commandIndex].state);
    const caught = reports.some(({ commandIndex: reportIndex, event: reportEvent }) => reportIndex < commandIndex
      && reportEvent.report.assessmentKind === "possible-march"
      && reportEvent.report.subjectFactionId === event.attackerFactionId
      && reportEvent.report.predictedTargetCityIds.includes(event.targetCityId)
      && reportEvent.report.observedAtMonth <= eventMonth
      && (reportEvent.report.expiresAtMonth ?? reportEvent.report.observedAtMonth) >= eventMonth);
    attackCoverage[caught ? "caught" : "missed"] += 1;
    if (!caught) missedAttacks.push({ commandIndex, factionId: event.attackerFactionId, targetCityId: event.targetCityId, eventMonth });
  }

  const reportPayload = reports.map(({ commandIndex, event }) => ({ commandIndex, ...event.report }));
  return {
    requestedMonths,
    observedMonths: run.monthsCompleted,
    intelligenceReports: reports.length,
    militarySignalEvents: signals.length,
    subjectMonthSignalWindows: windows.size,
    publicDiplomacyReports: reports.filter(({ event }) => event.report.evidenceKind === "public-diplomacy").length,
    foodSupportTransfers: reports.filter(({ event }) => event.report.evidenceKind === "food-support-delivery").length,
    directMarchObservations: reports.filter(({ event }) => event.report.assessmentKind === "march-observed").length,
    forecastConfusionMatrix: { ...matrix, samples: scoredTargets,
      predictedPositive: matrix.truePositive + matrix.falsePositive,
      actualPositive: matrix.truePositive + matrix.falseNegative,
      completeSignalWindows,
      scoredReportedWindows,
    },
    predictedTargetCalibration: [...confidence.entries()].map(([band, bucket]) => ({
      band, predictions: bucket.count, hits: bucket.hits,
      hitRate: bucket.count === 0 ? null : bucket.hits / bucket.count,
      meanConfidence: bucket.count === 0 ? null : bucket.meanConfidenceTotal / bucket.count,
    })),
    brierScore: scoredTargets === 0 ? null : brierTotal / scoredTargets,
    actualAttackCoverage: attackCoverage,
    missedAttacks,
    reports: reportPayload,
  };
}

function emptyConfidenceBucket() {
  return { count: 0, hits: 0, meanConfidenceTotal: 0 };
}

function confidenceBucket(confidence) {
  if (confidence < 80) return "<80";
  if (confidence < 85) return "80-84";
  if (confidence <= 92) return "85-92";
  return "93+";
}

function combineMetrics(metrics) {
  const matrix = metrics.reduce((total, item) => {
    for (const key of ["truePositive", "falsePositive", "falseNegative", "trueNegative", "samples", "predictedPositive", "actualPositive", "completeSignalWindows", "scoredReportedWindows"]) {
      total[key] += item.forecastConfusionMatrix[key];
    }
    return total;
  }, { truePositive: 0, falsePositive: 0, falseNegative: 0, trueNegative: 0, samples: 0, predictedPositive: 0,
    actualPositive: 0, completeSignalWindows: 0, scoredReportedWindows: 0 });
  const reports = metrics.reduce((sum, item) => sum + item.intelligenceReports, 0);
  const attacks = metrics.reduce((sum, item) => sum + item.actualAttackCoverage.total, 0);
  const caught = metrics.reduce((sum, item) => sum + item.actualAttackCoverage.caught, 0);
  return {
    runs: metrics.length,
    intelligenceReports: reports,
    forecastConfusionMatrix: matrix,
    precision: matrix.predictedPositive === 0 ? null : matrix.truePositive / matrix.predictedPositive,
    recall: matrix.actualPositive === 0 ? null : matrix.truePositive / matrix.actualPositive,
    actualAttackCoverage: { caught, missed: attacks - caught, total: attacks },
  };
}

function absoluteMonth(state) {
  return state.year * 12 + state.month;
}

function hashJson(value) {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

function renderReadme(report) {
  const { summary } = report;
  return `# P4-4A 관찰 기반 첩보 감사\n\n`
    + `실행: \`${report.cli}\`\n\n`
    + `## 결과\n\n`
    + `- 실행: ${summary.runs}판, ${summary.intelligenceReports}개 첩보 보고\n`
    + `- 예측 표본: ${summary.forecastConfusionMatrix.samples}개 세력 월×플레이어 도시 기회\n`
    + `- 혼동 행렬: TP ${summary.forecastConfusionMatrix.truePositive}, FP ${summary.forecastConfusionMatrix.falsePositive}, `
    + `FN ${summary.forecastConfusionMatrix.falseNegative}, TN ${summary.forecastConfusionMatrix.trueNegative}\n`
    + `- 적중 정밀도: ${summary.precision == null ? "표본 없음" : (summary.precision * 100).toFixed(1) + "%"}; `
    + `재현율: ${summary.recall == null ? "표본 없음" : (summary.recall * 100).toFixed(1) + "%"}\n`
    + `- 실제 출진 사전 포착: ${summary.actualAttackCoverage.caught}/${summary.actualAttackCoverage.total}\n\n`
    + `각 실행의 정확한 표본 수, 신뢰도 구간, 오보·미탐, 리플레이 SHA-256은 [report.json](report.json)에 있습니다. 리플레이는 gzip JSON으로 저장했습니다.\n\n`
    + `## 해석 범위\n\n`
    + report.limitations.map((item) => `- ${item}`).join("\n") + "\n";
}
