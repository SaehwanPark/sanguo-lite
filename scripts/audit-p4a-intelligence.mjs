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
import { advisorStyles } from "../dist/packages/core/src/model.js";
import { observeAiActionForFaction } from "../dist/packages/core/src/intelligence.js";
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
const simulationRuns = [];
for (const auditCase of cases) {
  const asset = catalog.get(auditCase.scenarioId);
  assert.ok(asset, `Missing scenario ${auditCase.scenarioId}`);
  assert.equal(asset.scenario.campaignRules.strategy, "realm");
  for (let offset = 0; offset < seedCount; offset += 1) {
    const seed = seedStart + offset;
    const run = simulate(asset, auditCase, seed, monthCount);
    assert.deepEqual(projectReports(run, auditCase),
      run.replay.domainEvents.filter(({ event }) => event.type === "intelligenceReportRecorded"),
      `Baseline observation projection differs from recorded reports for ${auditCase.id} seed ${seed}.`);
    simulationRuns.push({ auditCase, seed, run });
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

const observerIntellectBands = [
  { intellectBand: "<80", intellect: 79 },
  { intellectBand: "80-84", intellect: 84 },
  { intellectBand: "85-92", intellect: 92 },
  { intellectBand: "93+", intellect: 95 },
];
const profileCalibration = observerIntellectBands.flatMap((intellectProfile) => advisorStyles.map((advisorStyle) =>
  calibrateObserverProfile(simulationRuns, monthCount, { ...intellectProfile, advisorStyle })));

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
  cli: `npm run audit:p4a-intelligence -- --seed-start=${seedStart} --seed-count=${seedCount} --months=${monthCount}${values["verify-replay"] ? " --verify-replay" : ""} --output=${output}`,
  cases: cases.map(({ id, scenarioId, playerFactionId }) => ({ id, scenarioId, playerFactionId })),
  seeds: Array.from({ length: seedCount }, (_, index) => seedStart + index),
  predictionHorizonMonths: 3,
  ruleContract: {
    observationRangeHops: 2,
    maximumForecastConfidence: 88,
    signalEvents: ["troopsRecruited", "troopsTransported"],
    publicSupplyEvidence: "A supportFulfilled event with a positive food transfer is recorded as an observed public contract delivery, without inferring a city route.",
    actualOutcome: "AI battleStarted events against a city owned by the player at battle start.",
    confusionMatrixUnit: "One AI subject-month with at least one military signal × each player-owned city at the first signal. Multiple signals collapse into one window. Prediction is whether an active report names that city before any attack; outcome is a matching attack after the first signal and within three months. Each opportunity is grouped by the player's active adviser's intellect band and style at the first signal.",
  },
  summary,
  profileCalibrationBasis: "실제 기록한 AI 행동과 결과는 고정한 채 관찰자의 지력·성향만 바꾸어 보고 생성을 다시 채점했다. 프로필마다 별도 캠페인이나 전투 결과를 만들지 않았다.",
  profileCalibration,
  deterministicRepeat,
  runs,
  limitations: [
    "이 통제 감사는 세 realm 전역에서 실제 월간 책사 자동 진행을 12개월 실행해 정보 계약을 확인한다. 장기 캠페인 균형은 측정하지 않는다.",
    "같은 캠페인의 도시 표본은 3개월 결과 창이 겹칠 수 있다. 혼동 행렬은 정확한 분모를 포함한 기술 통계이며 독립 표본 유의성 검정이 아니다.",
    "지력·책사 성향 그룹은 세력·월 창의 첫 증거 시점에 관찰자가 사용하던 프로필을 가리킨다. 이 기술 통계는 인과 효과를 추정하지 않는다.",
    "독립 군량 운송 명령이나 사건은 없다. 양수 군량을 실제 이전한 supportFulfilled만 관측하며 계약에 없는 도시 경로나 화물 이동을 만들지 않는다.",
    "실제 출진 관측은 예측과 따로 집계하며 예측 적중으로 계산하지 않는다. 미탐 출진은 해당 세력·대상에 대한 유효한 사전 예측이 없는 경우다.",
  ],
};
await writeFile(`${output}/report.json`, `${JSON.stringify(report, null, 2)}\n`);
await writeFile(`${output}/README.md`, renderReadme(report));
process.stdout.write(JSON.stringify({ output: `${output}/report.json`, runs: runs.length, summary, deterministicRepeat }, null, 2) + "\n");

function simulate(asset, auditCase, seed, targetMonths) {
  const { scenario } = asset;
  const difficulty = "normal";
  let state = createInitialState(scenario, auditCase.playerFactionId, difficulty, ADVISOR_BALANCE_CONFIG,
    true, 4, 1, 1, 1, 1, 1, 1, 1);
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
    councilRulesVersion: 1,
    intrigueRulesVersion: 1,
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
    true, 4, 1, 1, 1, 1, 1, 1, 1);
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

function scoreRun(run, auditCase, requestedMonths, options = {}) {
  const horizon = 3;
  const reports = options.observerProfile === undefined
    ? run.replay.domainEvents.filter(({ event }) => event.type === "intelligenceReportRecorded")
    : projectReports(run, auditCase, options.observerProfile);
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
  const profileMatrices = new Map();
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
    const observerProfile = options.observerProfile ?? intelligenceProfile(before, auditCase.playerFactionId);
    const profileMatrix = ensureProfileMatrix(profileMatrices, observerProfile);
    profileMatrix.completeSignalWindows += 1;
    const activeReports = reports.filter(({ commandIndex: reportIndex, event }) => event.report.assessmentKind === "possible-march"
      && event.report.subjectFactionId === subjectFactionId
      && event.report.observedAtMonth <= observedAtMonth
      && (event.report.expiresAtMonth ?? event.report.observedAtMonth) >= observedAtMonth
      && reportIndex <= lastCommandIndex);
    if (activeReports.length > 0) {
      scoredReportedWindows += 1;
      profileMatrix.scoredReportedWindows += 1;
    }
    const playerCities = Object.values(before.cities).filter((city) => city.factionId === auditCase.playerFactionId);
    for (const city of playerCities) {
      const matchingAttacks = (attacksBySignalSubject.get(subjectFactionId) ?? []).filter(({ commandIndex: attackIndex, event, eventMonth }) =>
        attackIndex > firstCommandIndex && event.targetCityId === city.id && eventMonth <= observedAtMonth + horizon);
      const attacked = matchingAttacks.length > 0;
      const eligibleReports = activeReports.filter(({ commandIndex: reportIndex, event }) => event.report.predictedTargetCityIds.includes(city.id)
        && (!attacked || reportIndex < matchingAttacks[0].commandIndex));
      const reportEntry = eligibleReports.at(-1);
      const predicted = reportEntry !== undefined;
      const outcome = predicted ? attacked ? "truePositive" : "falsePositive" : attacked ? "falseNegative" : "trueNegative";
      matrix[outcome] += 1;
      profileMatrix[outcome] += 1;
      profileMatrix.samples += 1;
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
    forecastConfusionByIntellectAndStyle: [...profileMatrices.values()].map((group) => ({
      intellectBand: group.intellectBand,
      advisorStyle: group.advisorStyle,
      observerIntellectValues: [...group.observerIntellectValues].sort((left, right) => left - right),
      completeSignalWindows: group.completeSignalWindows,
      scoredReportedWindows: group.scoredReportedWindows,
      truePositive: group.truePositive,
      falsePositive: group.falsePositive,
      falseNegative: group.falseNegative,
      trueNegative: group.trueNegative,
      samples: group.samples,
      predictedPositive: group.truePositive + group.falsePositive,
      actualPositive: group.truePositive + group.falseNegative,
      precision: group.truePositive + group.falsePositive === 0 ? null : group.truePositive / (group.truePositive + group.falsePositive),
      recall: group.truePositive + group.falseNegative === 0 ? null : group.truePositive / (group.truePositive + group.falseNegative),
    })).sort(compareProfileGroups),
    predictedTargetCalibration: [...confidence.entries()].map(([band, bucket]) => ({
      band, predictions: bucket.count, hits: bucket.hits,
      hitRate: bucket.count === 0 ? null : bucket.hits / bucket.count,
      meanConfidence: bucket.count === 0 ? null : bucket.meanConfidenceTotal / bucket.count,
    })),
    brierScore: scoredTargets === 0 ? null : brierTotal / scoredTargets,
    actualAttackCoverage: attackCoverage,
    missedAttacks,
    ...(options.includeReports === false ? {} : { reports: reportPayload }),
  };
}

function projectReports(run, auditCase, observerProfile) {
  const eventsByCommand = new Map();
  for (const { commandIndex, event } of run.replay.domainEvents) {
    const entries = eventsByCommand.get(commandIndex) ?? [];
    entries.push(event);
    eventsByCommand.set(commandIndex, entries);
  }
  const reports = [];
  for (const { index, command } of run.commands) {
    if (command.type !== "aiAction" || command.factionId === auditCase.playerFactionId) continue;
    const commandEvents = eventsByCommand.get(index) ?? [];
    const firstRecordedReport = commandEvents.findIndex((event) => event.type === "intelligenceReportRecorded");
    const sourceEvents = firstRecordedReport < 0 ? [] : commandEvents.slice(0, firstRecordedReport);
    const before = run.replay.snapshots[index].state;
    const reportState = observerProfile === undefined ? before
      : withObserverProfile(before, auditCase.playerFactionId, observerProfile);
    reports.push(...observeAiActionForFaction(reportState, command.factionId, auditCase.playerFactionId, sourceEvents)
      .map((report) => ({ commandIndex: index, event: { type: "intelligenceReportRecorded", report } })));
  }
  return reports;
}

function withObserverProfile(state, factionId, observerProfile) {
  const faction = state.factions[factionId];
  const observerId = faction.activeAdvisorId ?? faction.rulerGeneralId;
  const observer = state.generals[observerId];
  return {
    ...state,
    factions: { ...state.factions, [factionId]: { ...faction, activeAdvisorId: observerId } },
    generals: { ...state.generals, [observerId]: {
      ...observer,
      advisorStyle: observerProfile.advisorStyle,
      stats: { ...observer.stats, intellect: observerProfile.intellect },
    } },
  };
}

function calibrateObserverProfile(simulationRuns, requestedMonths, observerProfile) {
  const perRun = simulationRuns.map(({ auditCase, seed, run }) => {
    const metrics = scoreRun(run, auditCase, requestedMonths, { observerProfile, includeReports: false });
    return {
      caseId: auditCase.id,
      scenarioId: auditCase.scenarioId,
      seed,
      monthsCompleted: metrics.observedMonths,
      forecastConfusionMatrix: metrics.forecastConfusionMatrix,
      predictedTargetCalibration: metrics.predictedTargetCalibration,
      brierScore: metrics.brierScore,
    };
  });
  const matrix = perRun.reduce((total, run) => {
    for (const field of ["truePositive", "falsePositive", "falseNegative", "trueNegative", "samples", "predictedPositive", "actualPositive", "completeSignalWindows", "scoredReportedWindows"]) {
      total[field] += run.forecastConfusionMatrix[field];
    }
    return total;
  }, { truePositive: 0, falsePositive: 0, falseNegative: 0, trueNegative: 0, samples: 0, predictedPositive: 0,
    actualPositive: 0, completeSignalWindows: 0, scoredReportedWindows: 0 });
  const confidence = new Map([["<80", emptyConfidenceBucket()], ["80-84", emptyConfidenceBucket()], ["85-92", emptyConfidenceBucket()], ["93+", emptyConfidenceBucket()]]);
  for (const run of perRun) {
    for (const bucket of run.predictedTargetCalibration) {
      const target = confidence.get(bucket.band);
      target.count += bucket.predictions;
      target.hits += bucket.hits;
      target.meanConfidenceTotal += bucket.meanConfidence == null ? 0 : bucket.meanConfidence * bucket.predictions;
    }
  }
  const brierSamples = perRun.reduce((sum, run) => sum + run.forecastConfusionMatrix.samples, 0);
  const brierTotal = perRun.reduce((sum, run) => sum + (run.brierScore ?? 0) * run.forecastConfusionMatrix.samples, 0);
  return {
    ...observerProfile,
    runs: perRun,
    forecastConfusionMatrix: matrix,
    precision: matrix.predictedPositive === 0 ? null : matrix.truePositive / matrix.predictedPositive,
    recall: matrix.actualPositive === 0 ? null : matrix.truePositive / matrix.actualPositive,
    predictedTargetCalibration: [...confidence.entries()].map(([band, bucket]) => ({
      band,
      predictions: bucket.count,
      hits: bucket.hits,
      hitRate: bucket.count === 0 ? null : bucket.hits / bucket.count,
      meanConfidence: bucket.count === 0 ? null : bucket.meanConfidenceTotal / bucket.count,
    })),
    brierScore: brierSamples === 0 ? null : brierTotal / brierSamples,
  };
}

function emptyConfidenceBucket() {
  return { count: 0, hits: 0, meanConfidenceTotal: 0 };
}

function intelligenceProfile(state, factionId) {
  const faction = state.factions[factionId];
  const adviser = faction?.activeAdvisorId == null ? undefined : state.generals[faction.activeAdvisorId];
  const ruler = faction === undefined ? undefined : state.generals[faction.rulerGeneralId];
  const intellect = adviser?.stats.intellect ?? ruler?.stats.intellect ?? 70;
  return {
    intellect,
    intellectBand: intellect < 80 ? "<80" : intellect < 85 ? "80-84" : intellect <= 92 ? "85-92" : "93+",
    advisorStyle: adviser?.advisorStyle ?? "none",
  };
}

function ensureProfileMatrix(groups, profile) {
  const key = `${profile.intellectBand}:${profile.advisorStyle}`;
  let group = groups.get(key);
  if (group === undefined) {
    group = {
      intellectBand: profile.intellectBand,
      advisorStyle: profile.advisorStyle,
      observerIntellectValues: new Set(),
      completeSignalWindows: 0,
      scoredReportedWindows: 0,
      truePositive: 0,
      falsePositive: 0,
      falseNegative: 0,
      trueNegative: 0,
      samples: 0,
    };
    groups.set(key, group);
  }
  group.observerIntellectValues.add(profile.intellect);
  return group;
}

function compareProfileGroups(left, right) {
  const bandOrder = ["<80", "80-84", "85-92", "93+"];
  return bandOrder.indexOf(left.intellectBand) - bandOrder.indexOf(right.intellectBand)
    || left.advisorStyle.localeCompare(right.advisorStyle);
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
  const profileGroups = new Map();
  for (const item of metrics) {
    for (const group of item.forecastConfusionByIntellectAndStyle) {
      const key = `${group.intellectBand}:${group.advisorStyle}`;
      const total = profileGroups.get(key) ?? {
        intellectBand: group.intellectBand,
        advisorStyle: group.advisorStyle,
        observerIntellectValues: new Set(),
        completeSignalWindows: 0,
        scoredReportedWindows: 0,
        truePositive: 0,
        falsePositive: 0,
        falseNegative: 0,
        trueNegative: 0,
        samples: 0,
      };
      for (const intellect of group.observerIntellectValues) total.observerIntellectValues.add(intellect);
      for (const field of ["completeSignalWindows", "scoredReportedWindows", "truePositive", "falsePositive", "falseNegative", "trueNegative", "samples"]) {
        total[field] += group[field];
      }
      profileGroups.set(key, total);
    }
  }
  return {
    runs: metrics.length,
    intelligenceReports: reports,
    forecastConfusionMatrix: matrix,
    forecastConfusionByIntellectAndStyle: [...profileGroups.values()].map((group) => ({
      intellectBand: group.intellectBand,
      advisorStyle: group.advisorStyle,
      observerIntellectValues: [...group.observerIntellectValues].sort((left, right) => left - right),
      completeSignalWindows: group.completeSignalWindows,
      scoredReportedWindows: group.scoredReportedWindows,
      truePositive: group.truePositive,
      falsePositive: group.falsePositive,
      falseNegative: group.falseNegative,
      trueNegative: group.trueNegative,
      samples: group.samples,
      predictedPositive: group.truePositive + group.falsePositive,
      actualPositive: group.truePositive + group.falseNegative,
      precision: group.truePositive + group.falsePositive === 0 ? null : group.truePositive / (group.truePositive + group.falsePositive),
      recall: group.truePositive + group.falseNegative === 0 ? null : group.truePositive / (group.truePositive + group.falseNegative),
    })).sort(compareProfileGroups),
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
  const profileRows = report.profileCalibration.map((group) =>
    `| ${group.intellectBand} | ${group.intellect} | ${group.advisorStyle} | ${group.forecastConfusionMatrix.samples} | ${group.forecastConfusionMatrix.truePositive} | ${group.forecastConfusionMatrix.falsePositive} | ${group.forecastConfusionMatrix.falseNegative} | ${group.forecastConfusionMatrix.trueNegative} | ${group.precision == null ? "—" : (group.precision * 100).toFixed(3) + "%"} | ${group.recall == null ? "—" : (group.recall * 100).toFixed(1) + "%"} | ${group.brierScore == null ? "—" : group.brierScore.toFixed(3)} |`).join("\n");
  return `# P4-4A 관찰 기반 첩보 감사\n\n`
    + `실행: \`${report.cli}\`\n\n`
    + `## 결과\n\n`
    + `- 실행: ${summary.runs}판, ${summary.intelligenceReports}개 첩보 보고\n`
    + `- 예측 표본: ${summary.forecastConfusionMatrix.samples}개 세력 월×플레이어 도시 기회\n`
    + `- 혼동 행렬: TP ${summary.forecastConfusionMatrix.truePositive}, FP ${summary.forecastConfusionMatrix.falsePositive}, `
    + `FN ${summary.forecastConfusionMatrix.falseNegative}, TN ${summary.forecastConfusionMatrix.trueNegative}\n`
    + `- 예측 정밀도: ${summary.precision == null ? "표본 없음" : (summary.precision * 100).toFixed(3) + "%"}; `
    + `재현율: ${summary.recall == null ? "표본 없음" : (summary.recall * 100).toFixed(1) + "%"}\n`
    + `- 실제 출진 사전 포착: ${summary.actualAttackCoverage.caught}/${summary.actualAttackCoverage.total}\n\n`
    + `## 지력·책사 성향별 혼동 행렬\n\n`
    + `표의 각 프로필은 같은 ${report.runs.length}개 재현 실행의 실제 행동·결과를 유지하고 관찰자 지력과 성향만 바꾸어 재채점한 것이다. 프로필별 ${report.profileCalibration[0]?.forecastConfusionMatrix.samples ?? 0} 표본은 서로 다른 독립 전역이 아니라 같은 결과의 paired 비교다. 관찰 범위·증거·표적 생성은 프로필에 따라 바뀌지 않으므로 혼동 행렬은 같고, 신뢰도 구간과 Brier가 지력·성향의 보정 차이를 드러낸다. 신뢰도 구간별 적중 수·평균 신뢰도와 Brier 원자료는 report.json의 profileCalibration에 있다.\n\n`
    + `| 지력 구간 | 지력 | 성향 | 표본 | TP | FP | FN | TN | 정밀도 | 재현율 | Brier |\n| --- | ---: | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |\n${profileRows}\n\n`
    + `각 실행의 표본 수, 신뢰도 구간, 오보·미탐, 프로필별 혼동 행렬, 리플레이 SHA-256은 [report.json](report.json)에 있다. 리플레이는 gzip JSON으로 저장했다.\n\n`
    + `## 해석 범위\n\n`
    + report.limitations.map((item) => `- ${item}`).join("\n") + "\n";
}
