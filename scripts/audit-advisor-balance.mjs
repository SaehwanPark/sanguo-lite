import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import { performance } from "node:perf_hooks";
import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { fileURLToPath } from "node:url";
import { Worker, isMainThread, parentPort, workerData } from "node:worker_threads";
import {
  ADVISOR_BALANCE_BOUNDS,
  ADVISOR_BALANCE_CONFIG,
  withAuditAdvisor,
} from "../dist/packages/core/src/advisor-balance-config.js";
import {
  beginMonthClose,
  nextMonthCommand,
} from "../dist/packages/core/src/automation.js";
import {
  listLegalCommands,
  stepGame,
} from "../dist/packages/core/src/game.js";
import { createRng } from "../dist/packages/core/src/rng.js";
import { createInitialState } from "../dist/packages/core/src/state.js";
import { readCampaignCatalog } from "../dist/packages/data/src/catalog-node.js";
import { McpAuditClient, runCampaignViaMcp } from "./lib/mcp-audit-client.mjs";
import {
  buildSimulationSnapshot,
  longestTerritorialStagnation,
  resolveFinalSnapshotTurn,
  selectComparisonSnapshot,
  upsertSimulationSnapshot,
} from "./lib/audit-snapshot.mjs";

const SCENARIO_ID = "scen_guandu_realm_200";
const REPO_ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));
const POWER_TIERS = [
  { id: "major", label: "강국 (조조)", factionId: "fac_cao" },
  { id: "mid", label: "중견 (유표)", factionId: "fac_liu_biao" },
  { id: "weak", label: "약소 (유비)", factionId: "fac_liu_bei" },
];
/** Mid-tier stand-ins used to pick the most representative medium power for the audit grid. */
const MID_FACTION_OVERRIDES = {
  liu_biao: { label: "중견 (유표)", factionId: "fac_liu_biao" },
  sun_ce: { label: "중견 (손책)", factionId: "fac_sun_ce" },
};
/** Replaces only the mid-tier cell so the major/weak bands stay comparable across runs. */
function powerTiersFor(midFaction) {
  const override = MID_FACTION_OVERRIDES[midFaction] ?? MID_FACTION_OVERRIDES.liu_biao;
  return POWER_TIERS.map((tier) => tier.id === "mid" ? { ...tier, ...override } : tier);
}


const INTELLECT_TIERS = [
  { id: "low", label: "<80 (75)", intellect: 75 },
  { id: "mid", label: "85~92 (88)", intellect: 88 },
  { id: "high", label: "95+ (97)", intellect: 97 },
];
const DIFFICULTIES = ["easy", "normal", "hard"];

const TUNING_SEED_START = 5100;
const HOLDOUT_SEED_START = 17100;
const INTERVENTION_SEED_START = 17200;
const LONG_HORIZON_SEED_START = 17300;
const STYLE_PROBE_SEED_START = 17500;
const COMPARISON_HORIZON = 96;
const ADVISOR_STYLES = ["offensive", "domestic", "defensive", "diplomatic", "balanced"];

/**
 * Target outcome ranges use 10-seed samples where one run is 10%p.
 */
const TARGET_BANDS = {
  "normal:major:low": { unificationRate: [0.20, 0.50] },
  "normal:major:mid": { unificationRate: [0.55, 0.80] },
  "normal:major:high": { unificationRate: [0.80, 1.00] },
  "normal:mid:low": { survivalRate: [0.40, 0.80], unificationRate: [0.00, 0.45] },
  "normal:mid:mid": { survivalRate: [0.75, 1.00], unificationRate: [0.40, 0.75] },
  "normal:mid:high": { survivalRate: [0.85, 1.00], unificationRate: [0.65, 1.00] },
  "normal:weak:low": { meanGrowthMultiple: [0.00, 0.99] },
  "normal:weak:mid": { survivalRate: [0.25, 0.60], unificationRate: [0.00, 0.15] },
  "normal:weak:high": { survivalRate: [0.50, 1.00], meanGrowthMultiple: [2.00, null], unificationRate: [0.10, null] },
  "easy:major:mid": { unificationRate: [0.80, 1.00] },
  "easy:mid:mid": { unificationRate: [0.60, 1.00], survivalRate: [0.85, 1.00] },
  "easy:weak:mid": { survivalRate: [0.60, 1.00], meanGrowthMultiple: [3.00, null], unificationRate: [0.10, 1.00] },
  "hard:major:mid": { unificationRate: [0.20, 0.55], survivalRate: [0.35, 1.00] },
  "hard:mid:mid": { unificationRate: [0.10, 0.45], survivalRate: [0.50, 1.00] },
  "hard:weak:mid": { unificationRate: [0.00, 0.10] },
  "easy:major:low": { survivalRate: [0.75, 1.00], unificationRate: [0.60, 1.00] },
  "easy:major:high": { survivalRate: [0.75, 1.00], unificationRate: [0.85, 1.00] },
  "easy:mid:low": { survivalRate: [0.75, 1.00], unificationRate: [0.25, 0.75] },
  "easy:mid:high": { survivalRate: [0.90, 1.00], unificationRate: [0.70, 1.00] },
  "easy:weak:low": { survivalRate: [0.40, 1.00], meanGrowthMultiple: [0.80, null], unificationRate: [0.00, 0.25] },
  "easy:weak:high": { survivalRate: [0.70, 1.00], meanGrowthMultiple: [1.50, null], unificationRate: [0.20, null] },
  "hard:major:low": { survivalRate: [0.25, 1.00], unificationRate: [0.00, 0.35] },
  "hard:major:high": { survivalRate: [0.55, 1.00], unificationRate: [0.35, 1.00] },
  "hard:mid:low": { survivalRate: [0.25, 1.00], unificationRate: [0.00, 0.25] },
  "hard:mid:high": { survivalRate: [0.60, 1.00], unificationRate: [0.20, 0.80] },
  "hard:weak:low": { survivalRate: [0.00, 0.40], meanGrowthMultiple: [0.00, 1.20], unificationRate: [0.00, 0.10] },
  "hard:weak:high": { survivalRate: [0.20, 0.80], meanGrowthMultiple: [0.80, 2.50], unificationRate: [0.00, 0.20] },
};
assert.equal(Object.keys(TARGET_BANDS).length, 27, "P5 preregistration must cover all 27 scenario/power/intellect cells.");
for (const [cell, targets] of Object.entries(TARGET_BANDS)) {
  assert.match(cell, /^(easy|normal|hard):(major|mid|weak):(low|mid|high)$/);
  for (const metric of Object.keys(targets)) {
    assert.ok(["unificationRate", "survivalRate", "meanGrowthMultiple"].includes(metric), `Unsupported target metric '${metric}' in ${cell}.`);
  }
}

const isDirectRun = process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (!isMainThread) {
  await runWorker();
} else if (isDirectRun) {
  await runMain();
}

async function runMain() {
  const parsed = parseArgs({
    options: {
      mode: { type: "string", default: "coarse" },
      config: { type: "string" },
      output: { type: "string" },
      turns: { type: "string", default: "168" },
      "comparison-horizon": { type: "string", default: String(COMPARISON_HORIZON) },
      "seed-start": { type: "string" },
      "seed-count": { type: "string" },
      cells: { type: "string" },
      workers: { type: "string" },
      "mid-faction": { type: "string", default: "liu_biao" },
      engine: { type: "string", default: "mcp" },
      "verify-replay": { type: "boolean", default: false },
      help: { type: "boolean", default: false },
    },
  });

  if (parsed.values.help) {
    process.stdout.write(
      "Usage: node scripts/audit-advisor-balance.mjs [--mode=coarse|fine|holdout|intervene|style-probe|diagnostic] [--engine=mcp|core] [--config=PATH] [--output=DIR] [--turns=168] [--comparison-horizon=96] [--seed-start=N] [--seed-count=N] [--cells=easy:weak:mid,hard:major:high] [--workers=N] [--mid-faction=liu_biao|sun_ce] [--verify-replay]\n",
    );
    return;
  }

  const mode = parsed.values.mode;
  assert.ok(["coarse", "fine", "holdout", "intervene", "style-probe", "diagnostic"].includes(mode), `Invalid --mode '${mode}'.`);
  const engine = parsed.values.engine;
  assert.ok(engine === "mcp" || engine === "core", `Invalid --engine '${engine}'. Expected 'mcp' or 'core'.`);
  if (engine === "mcp" && parsed.values.config !== undefined) {
    throw new Error("--config overrides cannot run under --engine=mcp; pass --engine=core explicitly for unshipped config tuning.");
  }
  const midFaction = parsed.values["mid-faction"];
  assert.ok(MID_FACTION_OVERRIDES[midFaction] !== undefined, `Invalid --mid-faction '${midFaction}'.`);

  const turns = Number(parsed.values.turns);
  assert.ok(Number.isInteger(turns) && turns >= 1 && turns <= 192, "--turns must be 1..192.");
  const comparisonHorizon = Number(parsed.values["comparison-horizon"]);
  assert.ok(Number.isInteger(comparisonHorizon) && comparisonHorizon >= 1 && comparisonHorizon <= turns, "--comparison-horizon must be 1..--turns.");

  const config = await loadBalanceConfig(parsed.values.config);
  const defaultSeedStart = mode === "holdout" ? HOLDOUT_SEED_START
    : mode === "intervene" ? INTERVENTION_SEED_START
      : mode === "style-probe" ? STYLE_PROBE_SEED_START
        : mode === "diagnostic" ? LONG_HORIZON_SEED_START : TUNING_SEED_START;
  const defaultSeedCount = 10;
  const seedStart = parsed.values["seed-start"] !== undefined ? Number(parsed.values["seed-start"]) : defaultSeedStart;
  const seedCount = parsed.values["seed-count"] !== undefined ? Number(parsed.values["seed-count"]) : defaultSeedCount;
  assert.ok(Number.isInteger(seedStart) && seedStart >= 0, "--seed-start must be a non-negative integer.");
  assert.ok(Number.isInteger(seedCount) && seedCount >= 1 && seedCount <= 100, "--seed-count must be 1..100.");
  const seeds = Array.from({ length: seedCount }, (_, index) => seedStart + index);

  const jobs = buildJobs(mode, seeds, turns, parsed.values["verify-replay"], midFaction, comparisonHorizon, parsed.values.cells);
  const requestedWorkerCount = parsed.values.workers !== undefined
    ? Number(parsed.values.workers)
    : Math.max(1, Math.min(os.cpus().length, jobs.length, 10));
  assert.ok(Number.isInteger(requestedWorkerCount) && requestedWorkerCount > 0, "--workers must be a positive integer.");
  const workerCount = Math.max(1, Math.min(requestedWorkerCount, jobs.length));

  const startedAt = Date.now();
  const results = await executeJobsInPool(jobs, config, workerCount, engine);
  const elapsedMs = Date.now() - startedAt;

  const metadata = await createAuditMetadata(config, {
    mode,
    engine,
    seedStart,
    seedCount,
    workerCount,
    jobCount: jobs.length,
    turns,
    comparisonHorizon,
    midFaction,
    cells: parsed.values.cells ?? null,
  });
  const report = mode === "intervene"
    ? buildInterventionReport({ mode, config, seeds, turns, comparisonHorizon, results, elapsedMs, metadata })
    : mode === "style-probe"
      ? buildStyleReport({ mode, config, seeds, turns, comparisonHorizon, results, elapsedMs, midFaction, metadata })
      : buildMatrixReport({ mode, config, seeds, turns, comparisonHorizon, results, elapsedMs, midFaction, metadata });

  const markdown = formatMarkdownReport(report);
  if (parsed.values.output !== undefined) {
    const outputDir = resolve(parsed.values.output);
    await mkdir(outputDir, { recursive: true });
    await writeFile(resolve(outputDir, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
    await writeFile(resolve(outputDir, "summary.md"), `${markdown}\n`);
  }

  process.stdout.write(`${markdown}\n`);
  if (!report.passed) {
    process.exitCode = 1;
  }
}

function buildJobs(mode, seeds, turns, verifyReplay, midFaction = "liu_biao", comparisonHorizon = COMPARISON_HORIZON, cellsArgument) {
  const powerTiers = powerTiersFor(midFaction);
  if (mode === "intervene") {
    const powers = powerTiers.filter((tier) => tier.id === "weak" || tier.id === "mid");
    const midInt = INTELLECT_TIERS.find((tier) => tier.id === "mid");
    const jobs = [];
    for (const power of powers) {
      for (const policy of ["advisor_auto", "ruler_intervene", "naive_intervene"]) {
        for (const seed of seeds) {
          jobs.push({
            policy,
            powerTier: power.id,
            factionId: power.factionId,
            intellectTier: midInt.id,
            intellect: midInt.intellect,
            advisorStyle: "balanced",
            difficulty: "normal",
            seed,
            turns,
            comparisonHorizon,
            verifyReplay,
          });
        }
      }
    }
    return jobs;
  }

  if (mode === "style-probe") {
    const mid = powerTiers.find((tier) => tier.id === "mid");
    const midInt = INTELLECT_TIERS.find((tier) => tier.id === "mid");
    return ADVISOR_STYLES.flatMap((advisorStyle) => seeds.map((seed) => ({
      policy: "advisor_auto",
      powerTier: mid.id,
      factionId: mid.factionId,
      intellectTier: midInt.id,
      intellect: midInt.intellect,
      advisorStyle,
      difficulty: "normal",
      seed,
      turns,
      comparisonHorizon,
      verifyReplay,
    })));
  }

  if (mode === "diagnostic") {
    assert.ok(typeof cellsArgument === "string" && cellsArgument.length > 0, "--cells is required for --mode=diagnostic.");
    const requestedCells = cellsArgument.split(",").map((cell) => cell.trim());
    const available = new Map();
    for (const difficulty of DIFFICULTIES) {
      for (const power of powerTiers) {
        for (const intellect of INTELLECT_TIERS) {
          const key = `${difficulty}:${power.id}:${intellect.id}`;
          available.set(key, { difficulty, power, intellect });
        }
      }
    }
    const selected = [...new Set(requestedCells)].map((key) => {
      const cell = available.get(key);
      assert.ok(cell !== undefined, `Unknown diagnostic cell '${key}'.`);
      return { key, ...cell };
    });
    return selected.flatMap((cell) => seeds.map((seed) => ({
      policy: "advisor_auto",
      powerTier: cell.power.id,
      factionId: cell.power.factionId,
      intellectTier: cell.intellect.id,
      intellect: cell.intellect.intellect,
      advisorStyle: "balanced",
      difficulty: cell.difficulty,
      seed,
      turns,
      comparisonHorizon,
      verifyReplay,
    })));
  }

  const cells = [];
  if (mode === "coarse") {
    for (const power of powerTiers) {
      for (const intellect of INTELLECT_TIERS) {
        cells.push({ power, intellect, difficulty: "normal" });
      }
    }
    const midInt = INTELLECT_TIERS.find((tier) => tier.id === "mid");
    for (const difficulty of ["easy", "hard"]) {
      for (const power of powerTiers) {
        cells.push({ power, intellect: midInt, difficulty });
      }
    }
  } else {
    for (const difficulty of DIFFICULTIES) {
      for (const power of powerTiers) {
        for (const intellect of INTELLECT_TIERS) {
          cells.push({ power, intellect, difficulty });
        }
      }
    }
  }

  const jobs = [];
  for (const cell of cells) {
    for (const seed of seeds) {
      jobs.push({
        policy: "advisor_auto",
        powerTier: cell.power.id,
        factionId: cell.power.factionId,
        intellectTier: cell.intellect.id,
        intellect: cell.intellect.intellect,
        difficulty: cell.difficulty,
        seed,
        turns,
        comparisonHorizon,
        advisorStyle: "balanced",
        verifyReplay,
      });
    }
  }
  return jobs;
}

async function loadBalanceConfig(configPath) {
  if (configPath === undefined) return ADVISOR_BALANCE_CONFIG;
  const raw = JSON.parse(await readFile(resolve(configPath), "utf8"));
  const merged = {
    ...ADVISOR_BALANCE_CONFIG,
    ...raw,
    anchors: { ...ADVISOR_BALANCE_CONFIG.anchors, ...(raw.anchors ?? {}) },
    levers: {
      low: { ...ADVISOR_BALANCE_CONFIG.levers.low, ...(raw.levers?.low ?? {}) },
      mid: { ...ADVISOR_BALANCE_CONFIG.levers.mid, ...(raw.levers?.mid ?? {}) },
      high: { ...ADVISOR_BALANCE_CONFIG.levers.high, ...(raw.levers?.high ?? {}) },
    },
    aiEffectiveInt: { ...ADVISOR_BALANCE_CONFIG.aiEffectiveInt, ...(raw.aiEffectiveInt ?? {}) },
    aiResourceScale: { ...ADVISOR_BALANCE_CONFIG.aiResourceScale, ...(raw.aiResourceScale ?? {}) },
  };
  validateConfigBounds(merged);
  return merged;
}

function validateConfigBounds(config) {
  for (const tier of ["low", "mid", "high"]) {
    const l = config.levers[tier];
    assert.ok(Number.isInteger(l.lookaheadDepth) && l.lookaheadDepth >= ADVISOR_BALANCE_BOUNDS.lookaheadDepth.min && l.lookaheadDepth <= ADVISOR_BALANCE_BOUNDS.lookaheadDepth.max, `Invalid ${tier}.lookaheadDepth`);
    assert.ok(l.policyTemperature >= ADVISOR_BALANCE_BOUNDS.policyTemperature.min && l.policyTemperature <= ADVISOR_BALANCE_BOUNDS.policyTemperature.max, `Invalid ${tier}.policyTemperature`);
    assert.ok(l.tacticalSkill >= ADVISOR_BALANCE_BOUNDS.tacticalSkill.min && l.tacticalSkill <= ADVISOR_BALANCE_BOUNDS.tacticalSkill.max, `Invalid ${tier}.tacticalSkill`);
    assert.ok(l.attackMarginNoise >= ADVISOR_BALANCE_BOUNDS.attackMarginNoise.min && l.attackMarginNoise <= ADVISOR_BALANCE_BOUNDS.attackMarginNoise.max, `Invalid ${tier}.attackMarginNoise`);
  }
  for (const difficulty of DIFFICULTIES) {
    const effInt = config.aiEffectiveInt[difficulty];
    const scale = config.aiResourceScale[difficulty];
    assert.ok(effInt >= ADVISOR_BALANCE_BOUNDS.aiEffectiveInt.min && effInt <= ADVISOR_BALANCE_BOUNDS.aiEffectiveInt.max, `Invalid aiEffectiveInt.${difficulty}`);
    assert.ok(scale >= ADVISOR_BALANCE_BOUNDS.aiResourceScale.min && scale <= ADVISOR_BALANCE_BOUNDS.aiResourceScale.max, `Invalid aiResourceScale.${difficulty}`);
  }
  assert.ok(config.levers.low.lookaheadDepth <= config.levers.mid.lookaheadDepth && config.levers.mid.lookaheadDepth <= config.levers.high.lookaheadDepth, "lookaheadDepth must be monotonic");
  assert.ok(config.levers.low.policyTemperature >= config.levers.mid.policyTemperature && config.levers.mid.policyTemperature >= config.levers.high.policyTemperature, "policyTemperature must be monotonic");
  assert.ok(config.levers.low.tacticalSkill <= config.levers.mid.tacticalSkill && config.levers.mid.tacticalSkill <= config.levers.high.tacticalSkill, "tacticalSkill must be monotonic");
  assert.ok(config.levers.low.attackMarginNoise >= config.levers.mid.attackMarginNoise && config.levers.mid.attackMarginNoise >= config.levers.high.attackMarginNoise, "attackMarginNoise must be monotonic");
  assert.ok(config.aiEffectiveInt.easy <= config.aiEffectiveInt.normal && config.aiEffectiveInt.normal <= config.aiEffectiveInt.hard, "aiEffectiveInt must be monotonic");
  assert.ok(config.aiResourceScale.easy <= config.aiResourceScale.normal && config.aiResourceScale.normal <= config.aiResourceScale.hard, "aiResourceScale must be monotonic");
}

async function executeJobsInPool(jobs, config, workerCount, engine = "mcp") {
  if (workerCount === 1) {
    if (engine === "mcp") {
      const client = new McpAuditClient();
      try {
        const results = [];
        for (const job of jobs) {
          results.push(await runSingleMcpSimulation(client, job));
        }
        return results;
      } finally {
        await client.close();
      }
    }
    const catalog = await readCampaignCatalog();
    const scenario = catalog.get(SCENARIO_ID).scenario;
    const results = [];
    for (const job of jobs) {
      results.push(await runSingleSimulation(scenario, job, config));
    }
    return results;
  }

  const buckets = Array.from({ length: workerCount }, () => []);
  jobs.forEach((job, index) => buckets[index % workerCount].push({ index, job }));

  const workerOutputs = await Promise.all(buckets.map((bucket) => new Promise((resolvePromise, rejectPromise) => {
    const worker = new Worker(new URL(import.meta.url), {
      workerData: { bucket, config, engine },
    });
    worker.on("message", resolvePromise);
    worker.on("error", rejectPromise);
    worker.on("exit", (code) => {
      if (code !== 0) rejectPromise(new Error(`Worker exited with code ${code}`));
    });
  })));

  const ordered = new Array(jobs.length);
  for (const batch of workerOutputs) {
    for (const entry of batch) {
      ordered[entry.index] = entry.result;
    }
  }
  return ordered;
}

async function runWorker() {
  const { bucket, config, engine = "mcp" } = workerData;
  if (engine === "mcp") {
    const client = new McpAuditClient();
    try {
      const output = [];
      for (const { index, job } of bucket) {
        output.push({ index, result: await runSingleMcpSimulation(client, job) });
      }
      parentPort.postMessage(output);
    } finally {
      await client.close();
    }
    return;
  }
  const catalog = await readCampaignCatalog();
  const scenario = catalog.get(SCENARIO_ID).scenario;
  const output = [];
  for (const { index, job } of bucket) {
    output.push({ index, result: await runSingleSimulation(scenario, job, config) });
  }
  parentPort.postMessage(output);
}

function buildStructuralFailure(job, error) {
  return {
    ...job,
    outcome: "structural-failure",
    unified: false,
    survived: false,
    finalCities: 0,
    finalTroops: 0,
    cityGrowth: 0,
    troopGrowth: 0,
    growthMultiple: 0,
    unificationMonth: null,
    turnsCompleted: 0,
    battlesResolved: 0,
    playerCaptures: 0,
    commandCount: 0,
    replayVerified: false,
    snapshots: [],
    comparison: { turn: 0, outcome: "structural-failure", cityCount: 0, troops: 0, gold: 0, food: 0, unified: false, survived: false, growthMultiple: 0 },
    telemetry: { commandCounts: {}, domainEventCounts: {}, battleResolutions: [], economySettlements: [], diplomacyEvents: [], informationEvents: [], courtEvents: [], performance: {} },
    maxTerritorialStagnationMonths: 0,
    structuralFailure: { name: error?.name ?? "Error", message: error?.message ?? String(error) },
  };
}

async function runSingleMcpSimulation(client, job) {
  try {
    return await runCampaignViaMcp(client, { ...job, scenarioId: SCENARIO_ID }, {
      applyIntervention: async (state, activeJob, apply, getState, sessionId) => {
        const getLegal = (factionId) => client.listLegalCommands(sessionId, factionId);
        if (activeJob.policy === "ruler_intervene") {
          await applyRulerIntervention(state, activeJob.factionId, apply, getState, getLegal);
        } else {
          await applyNaiveIntervention(activeJob.factionId, apply, getState, getLegal);
        }
      },
    });
  } catch (error) {
    return buildStructuralFailure(job, error);
  }
}

async function runSingleSimulation(baseScenario, job, config) {
  try {
    return await executeSingleSimulation(baseScenario, job, config);
  } catch (error) {
    return buildStructuralFailure(job, error);
  }
}

export async function executeSingleSimulation(baseScenario, job, config) {
  const { scenario, advisorId } = withAuditAdvisor(baseScenario, job.factionId, job.intellect, job.advisorStyle ?? "balanced");
  let state = createInitialState(scenario, job.factionId, job.difficulty, config);
  let rng = createRng(job.seed);
  const recordedCommands = [];
  const stepOptions = { advisorBalanceConfig: config };
  const commandCounts = {};
  const domainEventCounts = {};
  const monthEventCounts = {};
  const battleResolutions = [];
  const economySettlements = [];
  const diplomacyEvents = [];
  const informationEvents = [];
  const courtEvents = [];
  const commandLatencyMs = [];
  const candidateSearchLatencyMs = [];
  const turnLatencyMs = [];
  const snapshots = [];
  let completedTurns = 0;
  let safetyCounter = 0;
  let battlesResolved = 0;
  let battlesWon = 0;
  let playerCaptures = 0;
  let recordInterventionCommand = false;
  const interventionCommandCounts = {};

  const startCities = Object.values(state.cities).filter((city) => city.factionId === job.factionId).length;
  const startTroops = Object.values(state.cities)
    .filter((city) => city.factionId === job.factionId)
    .reduce((sum, city) => sum + city.troops, 0);

  const apply = (command) => {
    const commandStarted = performance.now();
    const result = stepGame(state, command, rng, stepOptions);
    commandLatencyMs.push(performance.now() - commandStarted);
    if (!result.ok) {
      throw new Error(`Command ${JSON.stringify(command)} rejected ${JSON.stringify(result.error)} for ${job.powerTier}/${job.intellectTier}/${job.difficulty}/seed=${job.seed}`);
    }
    recordedCommands.push(command);
    commandCounts[command.type] = (commandCounts[command.type] ?? 0) + 1;
    if (recordInterventionCommand) {
      interventionCommandCounts[command.type] = (interventionCommandCounts[command.type] ?? 0) + 1;
    }
    state = result.nextState;
    rng = result.nextRng;
    for (const event of result.events) {
      domainEventCounts[event.type] = (domainEventCounts[event.type] ?? 0) + 1;
      monthEventCounts[event.type] = (monthEventCounts[event.type] ?? 0) + 1;
      if (event.type === "battleResolved") {
        if (event.winnerFactionId === job.factionId) battlesWon += 1;
        battlesResolved += 1;
        battleResolutions.push({ turn: completedTurns, ...event });
      }
      if (event.type === "cityCaptured" && event.newFactionId === job.factionId) playerCaptures += 1;
      if (event.type === "monthlySettlement" && event.factionId === job.factionId) economySettlements.push({ turn: completedTurns, ...event });
      if (/alliance|truce|coercion|annexation|antiHegemony|support|cooperation|hostility|diplomacy|treaty|betrayal/i.test(event.type)) {
        diplomacyEvents.push({ turn: completedTurns, ...event });
      }
      if (event.type === "intelligenceReportRecorded" || event.type.startsWith("infiltration") || event.type.startsWith("intrigue")) {
        informationEvents.push({ turn: completedTurns, ...event });
      }
      if (event.type.startsWith("advisor") || event.type.startsWith("court") || event.type.startsWith("quarterlyBriefed")) {
        courtEvents.push({ turn: completedTurns, ...event });
      }
    }
    return result;
  };

  function appendSnapshot(turn, endedMidMonth = false) {
    upsertSimulationSnapshot(snapshots, buildSimulationSnapshot({
      turn,
      state,
      factionId: job.factionId,
      endedMidMonth,
      playerCaptures,
      battlesResolved,
      battlesWon,
      commandCount: recordedCommands.length,
      interventionCommandCounts,
      monthEventCounts,
      commandCounts,
      domainEventCounts,
    }));
    for (const key of Object.keys(monthEventCounts)) delete monthEventCounts[key];
  }

  if (state.factions[job.factionId]?.activeAdvisorId !== advisorId) {
    apply({ type: "assignAdvisor", generalId: advisorId });
  }

  appendSnapshot(0);

  while (completedTurns < job.turns && state.phase !== "ended") {
    safetyCounter += 1;
    if (safetyCounter > 40_000) {
      throw new Error(`Step limit exceeded in ${job.powerTier}/${job.intellectTier}/${job.difficulty}/seed=${job.seed}`);
    }
    if (state.phase === "event") {
      const event = state.events.find((candidate) => candidate.id === state.pendingEventId);
      assert.ok(event, `Missing pending event ${state.pendingEventId}`);
      const legal = listLegalCommands(state, job.factionId);
      const choice = event.choices.find((candidate) => candidate.costsRequired !== true
        && legal.some((command) => command.type === "chooseEvent" && command.choiceId === candidate.id))
        ?? event.choices.find((candidate) => legal.some((command) => command.type === "chooseEvent" && command.choiceId === candidate.id));
      assert.ok(choice, `No legal event choice for ${event.id}`);
      apply({ type: "chooseEvent", choiceId: choice.id });
      continue;
    }
    if (state.pendingDecision != null) {
      const choice = state.pendingDecision.kind === "prisoners" ? "invite" : "approve";
      apply({ type: "advisorDecision", choice });
      continue;
    }

    if ((job.policy === "ruler_intervene" || job.policy === "naive_intervene") && state.phase === "strategy") {
      recordInterventionCommand = true;
      const getLegal = (factionId) => listLegalCommands(state, factionId);
      if (job.policy === "ruler_intervene") await applyRulerIntervention(state, job.factionId, apply, () => state, getLegal);
      else await applyNaiveIntervention(job.factionId, apply, () => state, getLegal);
      recordInterventionCommand = false;
    }

    const beforeMonthKey = state.year * 12 + state.month;
    const monthStarted = performance.now();
    // Battles stay on the automatic defense AI so the ruler does not micro-manage a worse fight
    // than the advisor's own time-pressure logic; intervention is limited to court, diplomacy and
    // a clearly favorable opportunistic strike.
    const defensePolicy = "automatic";
    let progress = beginMonthClose("auto", defensePolicy);

    while (progress !== null && state.phase !== "ended") {
      if (state.phase === "event" || state.pendingDecision != null) break;

      const candidateSearchStarted = performance.now();
      const next = nextMonthCommand(state, progress, config);
      candidateSearchLatencyMs.push(performance.now() - candidateSearchStarted);
      if (next === null) break;
      apply(next.command);
      progress = state.phase === "ended" ? null : next.progress;
    }

    const afterMonthKey = state.year * 12 + state.month;
    if (afterMonthKey > beforeMonthKey) {
      completedTurns += 1;
      turnLatencyMs.push(performance.now() - monthStarted);
      appendSnapshot(completedTurns);
    } else if (state.phase !== "ended" && state.phase !== "event" && state.pendingDecision == null) {
      throw new Error(`Stalled month at ${state.year}-${state.month}`);
    }
  }

  const finalTurnInfo = resolveFinalSnapshotTurn(completedTurns, state, snapshots, recordedCommands.length);
  const trailing = snapshots.at(-1);
  if (trailing === undefined || trailing.turn !== finalTurnInfo.turn || trailing.commandCount !== recordedCommands.length) {
    appendSnapshot(finalTurnInfo.turn, finalTurnInfo.endedMidMonth);
  }

  let replayVerified = null;
  if (job.verifyReplay) {
    let replayState = createInitialState(scenario, job.factionId, job.difficulty, config);
    let replayRng = createRng(job.seed);
    for (const command of recordedCommands) {
      const replayed = stepGame(replayState, command, replayRng, stepOptions);
      assert.equal(replayed.ok, true);
      replayState = replayed.nextState;
      replayRng = replayed.nextRng;
    }
    replayVerified = JSON.stringify(replayState) === JSON.stringify(state) && JSON.stringify(replayRng) === JSON.stringify(rng);
    assert.equal(replayVerified, true, `Replay determinism mismatch for ${job.seed}`);
  }

  const finalOwnedCities = Object.values(state.cities).filter((city) => city.factionId === job.factionId);
  const finalCities = finalOwnedCities.length;
  const finalTroops = finalOwnedCities.reduce((sum, city) => sum + city.troops, 0);
  const outcome = state.campaignOutcome?.result ?? "ongoing";
  const cityGrowth = finalCities / Math.max(1, startCities);
  const troopGrowth = finalTroops / Math.max(1, startTroops);
  const growthMultiple = outcome === "defeat" ? 0 : (cityGrowth + troopGrowth) / 2;
  const comparison = selectComparisonSnapshot(snapshots, job.comparisonHorizon);
  const comparisonCityGrowth = comparison.cityCount / Math.max(1, startCities);
  const comparisonTroopGrowth = comparison.troops / Math.max(1, startTroops);
  const comparisonGrowthMultiple = comparison.outcome === "defeat" ? 0 : (comparisonCityGrowth + comparisonTroopGrowth) / 2;
  const maxTerritorialStagnationMonths = longestTerritorialStagnation(snapshots.filter((snapshot) => snapshot.turn <= comparison.turn));
  const finalTurn = snapshots.at(-1)?.turn ?? completedTurns;

  return {
    policy: job.policy,
    powerTier: job.powerTier,
    factionId: job.factionId,
    intellectTier: job.intellectTier,
    intellect: job.intellect,
    advisorStyle: job.advisorStyle ?? "balanced",
    difficulty: job.difficulty,
    seed: job.seed,
    turnsCompleted: finalTurn,
    outcome,
    unified: outcome === "victory",
    survived: outcome !== "defeat",
    unificationMonth: outcome === "victory" ? finalTurn : null,
    startCities,
    finalCities,
    startTroops,
    finalTroops,
    cityGrowth: Number(cityGrowth.toFixed(3)),
    troopGrowth: Number(troopGrowth.toFixed(3)),
    growthMultiple: Number(growthMultiple.toFixed(3)),
    comparison: {
      turn: comparison.turn,
      year: comparison.year,
      month: comparison.month,
      outcome: comparison.outcome,
      unified: comparison.outcome === "victory",
      survived: comparison.cityCount > 0 && comparison.outcome !== "defeat",
      startCities,
      cityCount: comparison.cityCount,
      troops: comparison.troops,
      gold: comparison.gold,
      food: comparison.food,
      cityGrowth: Number(comparisonCityGrowth.toFixed(3)),
      troopGrowth: Number(comparisonTroopGrowth.toFixed(3)),
      growthMultiple: Number(comparisonGrowthMultiple.toFixed(3)),
      playerCaptures: comparison.playerCaptures,
      battlesResolved: comparison.battlesResolved,
      battlesWon: comparison.battlesWon,
      commandCount: comparison.commandCount,
      commandCounts: comparison.commandCounts,
      domainEventCounts: comparison.domainEventCounts,
      interventionCommandCounts: comparison.interventionCommandCounts,
      averageMorale: comparison.averageMorale,
    },
    maxTerritorialStagnationMonths,
    battlesResolved,
    battlesWon,
    playerCaptures,
    commandCount: recordedCommands.length,
    replayVerified,
    snapshots,
    telemetry: {
      commandCounts,
      interventionCommandCounts,
      domainEventCounts,
      battleResolutions,
      economySettlements,
      diplomacyEvents,
      informationEvents,
      courtEvents,
      performance: {
        command: summarizeLatency(commandLatencyMs),
        candidateSearch: summarizeLatency(candidateSearchLatencyMs),
        turn: summarizeLatency(turnLatencyMs),
      },
    },
  };
}

async function applyRulerIntervention(state, factionId, apply, getState, getLegalCommands = (fid) => listLegalCommands(getState(), fid)) {
  let current = getState();
  const faction = current.factions[factionId];
  if (faction === undefined) return;

  // 1. Upgrade strategist whenever a stronger officer (intellect >= 90 or +4 above current) joins.
  const currentAdvisor = faction.activeAdvisorId != null ? current.generals[faction.activeAdvisorId] : undefined;
  if ((faction.advisorCooldownTurns ?? 0) === 0) {
    const betterAdvisor = Object.values(current.generals)
      .filter((g) => g.factionId === factionId && g.id !== faction.rulerGeneralId
        && g.status !== "captured" && g.status !== "dead"
        && g.stats.intellect >= Math.max(90, (currentAdvisor?.stats.intellect ?? 0) + 4))
      .sort((a, b) => b.stats.intellect - a.stats.intellect || a.id.localeCompare(b.id))[0];
    if (betterAdvisor !== undefined && betterAdvisor.id !== faction.activeAdvisorId) {
      await apply({ type: "assignAdvisor", generalId: betterAdvisor.id });
      current = getState();
    }
  }

  // 2. Acute-threat diplomacy only: a small faction facing a hostile neighbor that is about to be
  // overrun seeks a truce. Proactive alliance/truce spending was measured to drain gold the advisor
  // would otherwise use for growth, so it is intentionally not attempted.
  const ownCities = Object.values(current.cities).filter((city) => city.factionId === factionId);
  const ownTroops = ownCities.reduce((sum, c) => sum + c.troops, 0);
  const acuteThreat = ownCities.length <= 4
    && Object.values(current.cities).some((city) => city.factionId !== factionId
      && current.diplomacy.some(({ factionA, factionB, status }) => status === "hostile"
        && ((factionA === factionId && factionB === city.factionId) || (factionB === factionId && factionA === city.factionId)))
      && city.adjacentCityIds.some((id) => current.cities[id]?.factionId === factionId));
  if (acuteThreat && !current.factions[factionId].diplomacyUsedThisTurn) {
    const legalDip = (await getLegalCommands(factionId)).filter((c) => c.type === "negotiate");
    const hostileTruces = legalDip
      .filter((c) => c.objective === "truce")
      .map((c) => {
        const rivalTroops = Object.values(current.cities).filter((x) => x.factionId === c.targetFactionId).reduce((s, x) => s + x.troops, 0);
        return { cmd: c, rivalTroops };
      })
      .filter((x) => x.rivalTroops >= ownTroops * 2.0)
      .sort((a, b) => b.rivalTroops - a.rivalTroops);
    if (hostileTruces[0] !== undefined) {
      await apply(hostileTruces[0].cmd);
      current = getState();
    } else {
      const alliance = legalDip
        .filter((c) => c.objective === "alliance")
        .sort((a, b) => a.targetFactionId.localeCompare(b.targetFactionId))[0];
      if (alliance !== undefined && current.factions[factionId].gold >= 1_200) {
        await apply(alliance);
        current = getState();
      }
    }
  }

  // 3. Opportunistic manual frontline strike only when keeping safe reserve and clear local superiority.
  // The city keeps its advisor delegation afterwards: the ruler borrows the city for one decisive
  // march at a clearly favorable ratio, then hands it straight back so the advisor keeps developing.
  const hostileSet = new Set(current.diplomacy.flatMap(({ factionA, factionB, status }) =>
    status !== "hostile" ? [] : factionA === factionId ? [factionB] : factionB === factionId ? [factionA] : []));
  for (const city of ownCities.filter((c) => !c.actedThisTurn).sort((a, b) => b.troops - a.troops)) {
    if (current.phase !== "strategy") break;
    if (!city.isSupplied) continue;
    const neighbors = city.adjacentCityIds.map((id) => current.cities[id]).filter((n) => n !== undefined && hostileSet.has(n.factionId));
    const weakEnemy = [...neighbors].sort((a, b) => a.troops - b.troops)[0];
    if (weakEnemy === undefined) continue;
    const otherThreat = neighbors.filter((n) => n.id !== weakEnemy.id).reduce((s, n) => s + n.troops, 0);
    const reserve = Math.max(2_000, Math.ceil(otherThreat * 0.6 / 1_000) * 1_000);
    // Only strike when the local edge is decisive (>= 1.6x) so the ruler does not trade bodies for ground.
    const needed = Math.max(5_000, Math.ceil(weakEnemy.troops * 1.60 / 1_000) * 1_000);
    if (city.troops - needed < reserve) continue;
    const hadDelegation = city.delegationPolicy;
    if (city.delegationPolicy !== null) {
      await apply({ type: "setCityDelegation", cityId: city.id, policy: null });
      current = getState();
    }
    const legal = await getLegalCommands(factionId);
    const marchTroops = Math.min(30_000, Math.floor((city.troops - reserve) / 1_000) * 1_000);
    const marchCmd = legal.filter((cmd) => cmd.type === "march" && cmd.sourceCityId === city.id
      && cmd.targetCityId === weakEnemy.id && cmd.troops === marchTroops)
      .sort((a, b) => current.generals[b.generalId].stats.might - current.generals[a.generalId].stats.might)[0];
    if (marchCmd !== undefined) {
      const officers = Object.values(current.generals).filter((g) => g.id !== marchCmd.generalId
        && g.cityId === city.id && g.factionId === factionId && g.status !== "captured" && g.status !== "dead" && !g.actedThisTurn)
        .sort((a, b) => b.stats.might - a.stats.might).slice(0, marchCmd.troops >= 9_000 ? 2 : 1);
      const share = Math.floor(marchCmd.troops / (officers.length + 1) / 1_000) * 1_000;
      const winged = officers.length === 0 ? marchCmd : { ...marchCmd, wings: officers.map(({ id }) => ({ generalId: id, troops: share })) };
      await apply(winged);
      current = getState();
    }
    if (hadDelegation !== null && current.phase === "strategy" && current.cities[city.id]?.factionId === factionId
      && current.cities[city.id]?.delegationPolicy === null) {
      await apply({ type: "setCityDelegation", cityId: city.id, policy: hadDelegation });
      current = getState();
    }
    break;
  }
}

async function applyNaiveIntervention(factionId, apply, getState, getLegalCommands = (fid) => listLegalCommands(getState(), fid)) {
  const cityIds = Object.values(getState().cities)
    .filter((city) => city.factionId === factionId)
    .map((city) => city.id)
    .sort((left, right) => left.localeCompare(right));
  for (const cityId of cityIds) {
    let current = getState();
    const city = current.cities[cityId];
    if (city === undefined) continue;
    const previousDelegation = city.delegationPolicy;
    if (previousDelegation !== null) {
      await apply({ type: "setCityDelegation", cityId, policy: null });
      current = getState();
    }
    const legalMarch = (await getLegalCommands(factionId))
      .filter((command) => command.type === "march" && command.sourceCityId === cityId)
      .sort((left, right) => left.targetCityId.localeCompare(right.targetCityId)
        || left.troops - right.troops
        || left.generalId.localeCompare(right.generalId))[0];
    if (legalMarch !== undefined) {
      await apply(legalMarch);
      current = getState();
      if (previousDelegation !== null && current.phase === "strategy"
        && current.cities[cityId]?.factionId === factionId
        && current.cities[cityId]?.delegationPolicy === null) {
        await apply({ type: "setCityDelegation", cityId, policy: previousDelegation });
      }
      return;
    }
    if (previousDelegation !== null && current.phase === "strategy"
      && current.cities[cityId]?.factionId === factionId
      && current.cities[cityId]?.delegationPolicy === null) {
      await apply({ type: "setCityDelegation", cityId, policy: previousDelegation });
    }
  }
}

function summarizeLatency(values) {
  if (values.length === 0) return { samples: 0, meanMs: 0, medianMs: 0, p95Ms: 0, maxMs: 0 };
  const sorted = [...values].sort((left, right) => left - right);
  const at = (quantile) => sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * quantile) - 1)];
  return {
    samples: values.length,
    meanMs: Number((values.reduce((sum, value) => sum + value, 0) / values.length).toFixed(3)),
    medianMs: Number(at(0.5).toFixed(3)),
    p95Ms: Number(at(0.95).toFixed(3)),
    maxMs: Number(sorted.at(-1).toFixed(3)),
  };
}

async function createAuditMetadata(config, execution = {}) {
  const applicationVersion = (await readFile(resolve(REPO_ROOT, "VERSION"), "utf8")).trim();
  const gitCommit = execFileSync("git", ["rev-parse", "HEAD"], { cwd: REPO_ROOT, encoding: "utf8" }).trim();
  const sourceDiff = execFileSync("git", ["diff", "HEAD", "--binary"], { cwd: REPO_ROOT, maxBuffer: 50 * 1024 * 1024 });
  const sha256 = (value) => createHash("sha256").update(value).digest("hex");
  return {
    applicationVersion,
    nodeVersion: process.version,
    gitCommit,
    sourceDiffSha256: sha256(sourceDiff),
    sourceTreeDirty: sourceDiff.length > 0,
    configSha256: sha256(JSON.stringify(config)),
    cli: `${process.execPath} ${process.argv.slice(1).join(" ")}`,
    cliArgs: process.argv.slice(1),
    execution,
    generatedAt: new Date().toISOString(),
  };
}

function sumCountMaps(maps) {
  const totals = {};
  for (const counts of maps) {
    for (const [key, value] of Object.entries(counts ?? {})) totals[key] = (totals[key] ?? 0) + value;
  }
  return Object.fromEntries(Object.entries(totals).sort(([left], [right]) => left.localeCompare(right)));
}

function mean(values) {
  return values.length === 0 ? 0 : Number((values.reduce((sum, value) => sum + value, 0) / values.length).toFixed(3));
}

function wilsonInterval(successes, total, z = 1.96) {
  if (total === 0) return null;
  const p = successes / total;
  const denominator = 1 + z ** 2 / total;
  const center = (p + z ** 2 / (2 * total)) / denominator;
  const margin = z * Math.sqrt((p * (1 - p) / total) + (z ** 2 / (4 * total ** 2))) / denominator;
  return [Number(Math.max(0, center - margin).toFixed(3)), Number(Math.min(1, center + margin).toFixed(3))];
}

function summarizePaired(pairs, metric) {
  const values = pairs.map((pair) => pair[metric]);
  if (values.length === 0) return { mean: null, interval95: null, samples: 0 };
  let seed = metric.split("").reduce((value, character) => (Math.imul(value, 31) + character.charCodeAt(0)) >>> 0, 17200);
  const random = () => {
    seed = (Math.imul(seed, 1_664_525) + 1_013_904_223) >>> 0;
    return seed / 0x1_0000_0000;
  };
  const bootstrapped = [];
  for (let iteration = 0; iteration < 10_000; iteration += 1) {
    let total = 0;
    for (let sample = 0; sample < values.length; sample += 1) total += values[Math.floor(random() * values.length)];
    bootstrapped.push(total / values.length);
  }
  bootstrapped.sort((left, right) => left - right);
  return {
    mean: Number((values.reduce((sum, value) => sum + value, 0) / values.length).toFixed(3)),
    interval95: [Number(bootstrapped[Math.floor(bootstrapped.length * 0.025)].toFixed(3)), Number(bootstrapped[Math.ceil(bootstrapped.length * 0.975) - 1].toFixed(3))],
    samples: values.length,
  };
}

function summarizeCell(samples) {
  const count = samples.length;
  const comparisonSamples = samples.map((sample) => ({
    ...sample,
    unified: sample.comparison?.unified ?? sample.unified,
    survived: sample.comparison?.survived ?? sample.survived,
    unificationMonth: (sample.comparison?.unified ?? sample.unified)
      ? (sample.comparison?.turn ?? sample.unificationMonth) : null,
    finalCities: sample.comparison?.cityCount ?? sample.finalCities,
    growthMultiple: sample.comparison?.growthMultiple ?? sample.growthMultiple,
    battlesResolved: sample.comparison?.battlesResolved ?? sample.battlesResolved,
    playerCaptures: sample.comparison?.playerCaptures ?? sample.playerCaptures,
  }));
  const unifiedCount = comparisonSamples.filter((s) => s.unified).length;
  const survivedCount = comparisonSamples.filter((s) => s.survived).length;
  const unificationMonths = comparisonSamples.filter((s) => s.unificationMonth !== null).map((s) => s.unificationMonth);
  const mean = (values) => values.length === 0 ? null : Number((values.reduce((a, b) => a + b, 0) / values.length).toFixed(3));
  const first = comparisonSamples[0];
  return {
    key: `${first.difficulty}:${first.powerTier}:${first.intellectTier}`,
    difficulty: first.difficulty,
    powerTier: first.powerTier,
    factionId: first.factionId,
    intellectTier: first.intellectTier,
    intellect: first.intellect,
    samples: count,
    unificationRate: Number((unifiedCount / count).toFixed(3)),
    survivalRate: Number((survivedCount / count).toFixed(3)),
    meanUnificationMonth: mean(unificationMonths),
    meanCitiesAtComparison: mean(comparisonSamples.map((s) => s.finalCities)),
    meanGrowthMultiple: mean(comparisonSamples.map((s) => s.growthMultiple)),
    meanBattlesResolved: mean(comparisonSamples.map((s) => s.battlesResolved)),
    meanPlayerCaptures: mean(comparisonSamples.map((s) => s.playerCaptures)),
    meanMaxTerritorialStagnationMonths: mean(samples.map((s) => s.maxTerritorialStagnationMonths ?? 0)),
    replayVerifiedCount: samples.filter((s) => s.replayVerified === true).length,
    structuralFailures: samples.filter((s) => s.structuralFailure !== undefined).length,
  };
}

function evaluateBand(cell) {
  const rules = TARGET_BANDS[cell.key];
  if (rules === undefined) return { hasTarget: false, passed: true, loss: 0, violations: [] };
  const violations = [];
  let loss = 0;
  for (const [metric, [min, max]] of Object.entries(rules)) {
    const value = cell[metric];
    if (min !== null && value < min) {
      const diff = min - value;
      loss += diff * diff;
      violations.push({ metric, value, min, max, diff: Number((-diff).toFixed(3)) });
    } else if (max !== null && value > max) {
      const diff = value - max;
      loss += diff * diff;
      violations.push({ metric, value, min, max, diff: Number(diff.toFixed(3)) });
    }
  }
  return {
    hasTarget: true,
    passed: violations.length === 0,
    loss: Number(loss.toFixed(4)),
    violations,
  };
}

/**
 * Marks every 10 percentage-point adjacent unification reversal and makes 20 points hard.
 * The preregistered gate allows at most two local reversals and imposes no strict cell ordering.
 */
function checkMonotonicity(cells, seedCount) {
  const byKey = new Map(cells.map((c) => [c.key, c]));
  const hard = [];
  const soft = [];
  const runSize = 1 / Math.max(1, seedCount);
  const classifyReverse = (weaker, stronger, type, scope) => {
    if (weaker === undefined || stronger === undefined) return;
    const gap = weaker.unificationRate - stronger.unificationRate;
    if (gap < runSize - 1e-6) return;
    const entry = { type, scope, detail: `${(gap * 100).toFixed(0)}%p reversal`, gap: Number(gap.toFixed(3)) };
    if (gap >= 2 * runSize - 1e-6) hard.push(entry);
    else soft.push(entry);
  };

  for (const difficulty of DIFFICULTIES) {
    for (const power of POWER_TIERS) {
      const low = byKey.get(`${difficulty}:${power.id}:low`);
      const mid = byKey.get(`${difficulty}:${power.id}:mid`);
      const high = byKey.get(`${difficulty}:${power.id}:high`);
      classifyReverse(low, mid, "intellect", `${difficulty}:${power.id}:low↔mid`);
      classifyReverse(mid, high, "intellect", `${difficulty}:${power.id}:mid↔high`);
    }
  }

  for (const power of POWER_TIERS) {
    for (const intellect of INTELLECT_TIERS) {
      const easy = byKey.get(`easy:${power.id}:${intellect.id}`);
      const normal = byKey.get(`normal:${power.id}:${intellect.id}`);
      const hardCell = byKey.get(`hard:${power.id}:${intellect.id}`);
      classifyReverse(hardCell, normal, "difficulty", `${power.id}:${intellect.id}:hard↔normal`);
      classifyReverse(normal, easy, "difficulty", `${power.id}:${intellect.id}:normal↔easy`);
    }
  }

  return {
    hardViolations: hard,
    softViolations: soft,
    // Kept for callers that only look at one list.
    violations: [...hard, ...soft],
  };
}

function buildMatrixReport({ mode, config, seeds, turns, comparisonHorizon, results, elapsedMs, midFaction = "liu_biao", metadata }) {
  const grouped = new Map();
  for (const result of results) {
    const key = `${result.difficulty}:${result.powerTier}:${result.intellectTier}`;
    if (!grouped.has(key)) grouped.set(key, []);
    grouped.get(key).push(result);
  }
  const cells = [...grouped.values()].map((samples) => {
    const summary = summarizeCell(samples);
    const evaluation = evaluateBand(summary);
    return {
      ...summary,
      unificationInterval95: wilsonInterval(samples.filter((sample) => sample.comparison?.unified).length, samples.length),
      survivalInterval95: wilsonInterval(samples.filter((sample) => sample.comparison?.survived).length, samples.length),
      evaluation,
    };
  });
  const finalCells = [...grouped.values()].map((samples) => summarizeCell(samples.map((sample) => ({
    ...sample,
    comparison: {
      unified: sample.unified,
      survived: sample.survived,
      turn: sample.turnsCompleted,
      cityCount: sample.finalCities,
      troops: sample.finalTroops,
      growthMultiple: sample.growthMultiple,
      battlesResolved: sample.battlesResolved,
      playerCaptures: sample.playerCaptures,
    },
  }))));

  const monotonicity = checkMonotonicity(cells, seeds.length);
  const monotonicityViolations = monotonicity.violations;
  const totalBandLoss = Number(cells.reduce((sum, cell) => sum + cell.evaluation.loss, 0).toFixed(4));
  const targetFailures = cells.filter((cell) => cell.evaluation.hasTarget && !cell.evaluation.passed);

  const structuralFailures = results.filter((result) => result.structuralFailure !== undefined)
    .map((result) => ({ seed: result.seed, cell: `${result.difficulty}:${result.powerTier}:${result.intellectTier}`, policy: result.policy, ...result.structuralFailure }));
  const hardMajorMid = cells.find((cell) => cell.key === "hard:major:mid");
  const stopRule = [];
  if (structuralFailures.length > 0) stopRule.push(`${structuralFailures.length} structural failures`);
  if (!(totalBandLoss <= 0.45)) stopRule.push(`Loss ${totalBandLoss} > 0.45`);
  if (monotonicity.hardViolations.length > 0) stopRule.push(`${monotonicity.hardViolations.length} reversals at or above 20%p`);
  if (monotonicity.softViolations.length > 2) stopRule.push(`${monotonicity.softViolations.length} local reversals at 10%p or above (maximum 2)`);
  if (hardMajorMid !== undefined) {
    if (hardMajorMid.unificationRate < 0.20) stopRule.push(`hard:major:mid unification ${(hardMajorMid.unificationRate * 100).toFixed(0)}% < 20%`);
    if (hardMajorMid.survivalRate < 0.35) stopRule.push(`hard:major:mid survival ${(hardMajorMid.survivalRate * 100).toFixed(0)}% < 35%`);
  }
  const passed = stopRule.length === 0;
  const commandCounts = sumCountMaps(results.map((result) => result.telemetry?.commandCounts ?? {}));
  const domainEventCounts = sumCountMaps(results.map((result) => result.telemetry?.domainEventCounts ?? {}));
  return {
    formatVersion: 2,
    mode,
    scenarioId: SCENARIO_ID,
    midFaction,
    turns,
    comparisonHorizon,
    seeds,
    sessionCount: results.length,
    elapsedMs,
    metadata,
    config,
    commandCounts,
    domainEventCounts,
    totalBandLoss,
    targetCellCount: cells.filter((cell) => cell.evaluation.hasTarget).length,
    targetPassedCount: cells.filter((cell) => cell.evaluation.hasTarget && cell.evaluation.passed).length,
    targetFailures: targetFailures.length,
    monotonicityViolations,
    hardViolations: monotonicity.hardViolations,
    softViolations: monotonicity.softViolations,
    stopRule,
    structuralFailures,
    passed,
    cells,
    finalCells,
    sessions: results,
  };
}

function buildInterventionReport({ mode, config, seeds, turns, comparisonHorizon, results, elapsedMs, metadata }) {
  const groups = new Map();
  for (const result of results) {
    const key = `${result.powerTier}:${result.policy}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(result);
  }
  const summarize = (list) => {
    const valid = list.filter((sample) => sample.structuralFailure === undefined);
    const unified = valid.filter((sample) => sample.comparison.unified).length;
    const survived = valid.filter((sample) => sample.comparison.survived).length;
    const average = (values) => values.length === 0 ? 0 : Number((values.reduce((sum, value) => sum + value, 0) / values.length).toFixed(3));
    return {
      attempts: list.length,
      denominator: valid.length,
      structuralFailures: list.length - valid.length,
      unificationRate: valid.length === 0 ? 0 : Number((unified / valid.length).toFixed(3)),
      unificationInterval95: wilsonInterval(unified, valid.length),
      survivalRate: valid.length === 0 ? 0 : Number((survived / valid.length).toFixed(3)),
      survivalInterval95: wilsonInterval(survived, valid.length),
      meanCitiesAtComparison: average(valid.map((sample) => sample.comparison.cityCount)),
      meanGrowthMultipleAtComparison: average(valid.map((sample) => sample.comparison.growthMultiple)),
      meanGoldChangeAtComparison: average(valid.map((sample) => sample.comparison.gold - (sample.snapshots[0]?.gold ?? 0))),
      meanFoodChangeAtComparison: average(valid.map((sample) => sample.comparison.food - (sample.snapshots[0]?.food ?? 0))),
      meanCommandCount: average(valid.map((sample) => sample.comparison.commandCount)),
      interventionCommandCounts: sumCountMaps(valid.map((sample) => sample.comparison.interventionCommandCounts)),
    };
  };
  const policies = ["advisor_auto", "ruler_intervene", "naive_intervene"];
  const tiers = ["weak", "mid"];
  const policySummaries = Object.fromEntries(tiers.flatMap((tier) => policies.map((policy) => [
    `${tier}:${policy}`,
    summarize(groups.get(`${tier}:${policy}`) ?? []),
  ])));
  const pairedComparisons = [];
  for (const tier of tiers) {
    const baselineBySeed = new Map((groups.get(`${tier}:advisor_auto`) ?? []).map((sample) => [sample.seed, sample]));
    for (const policy of policies.filter((candidate) => candidate !== "advisor_auto")) {
      const candidateBySeed = new Map((groups.get(`${tier}:${policy}`) ?? []).map((sample) => [sample.seed, sample]));
      const pairs = seeds.flatMap((seed) => {
        const baseline = baselineBySeed.get(seed);
        const candidate = candidateBySeed.get(seed);
        if (baseline === undefined || candidate === undefined || baseline.structuralFailure !== undefined || candidate.structuralFailure !== undefined) return [];
        return [{
          seed,
          survivalDelta: Number((Number(candidate.comparison.survived) - Number(baseline.comparison.survived)).toFixed(3)),
          unificationDelta: Number((Number(candidate.comparison.unified) - Number(baseline.comparison.unified)).toFixed(3)),
          growthDelta: Number((candidate.comparison.growthMultiple - baseline.comparison.growthMultiple).toFixed(3)),
          cityDelta: candidate.comparison.cityCount - baseline.comparison.cityCount,
          interventionCommandCounts: candidate.comparison.interventionCommandCounts,
        }];
      });
      pairedComparisons.push({
        powerTier: tier,
        policy,
        pairedSamples: pairs.length,
        survivalDelta: summarizePaired(pairs, "survivalDelta"),
        unificationDelta: summarizePaired(pairs, "unificationDelta"),
        growthDelta: summarizePaired(pairs, "growthDelta"),
        cityDelta: summarizePaired(pairs, "cityDelta"),
        pairs,
      });
    }
  }
  const structuralFailures = results.filter((result) => result.structuralFailure !== undefined)
    .map((result) => ({ seed: result.seed, powerTier: result.powerTier, policy: result.policy, ...result.structuralFailure }));
  const passed = structuralFailures.length === 0;
  return {
    formatVersion: 2,
    mode,
    scenarioId: SCENARIO_ID,
    turns,
    comparisonHorizon,
    seeds,
    sessionCount: results.length,
    elapsedMs,
    metadata,
    config,
    policySummaries,
    pairedComparisons,
    structuralFailures,
    passed,
    sessions: results,
  };
}

function buildStyleReport({ mode, config, seeds, turns, comparisonHorizon, results, elapsedMs, midFaction, metadata }) {
  const groups = new Map();
  for (const result of results) {
    if (!groups.has(result.advisorStyle)) groups.set(result.advisorStyle, []);
    groups.get(result.advisorStyle).push(result);
  }
  const styles = Object.fromEntries(ADVISOR_STYLES.map((style) => {
    const samples = groups.get(style) ?? [];
    const valid = samples.filter((sample) => sample.structuralFailure === undefined);
    const commandsByType = sumCountMaps(valid.map((sample) => sample.comparison.commandCounts));
    return [style, {
      attempts: samples.length,
      denominator: valid.length,
      unificationRate: valid.length === 0 ? 0 : Number((valid.filter((sample) => sample.comparison.unified).length / valid.length).toFixed(3)),
      survivalRate: valid.length === 0 ? 0 : Number((valid.filter((sample) => sample.comparison.survived).length / valid.length).toFixed(3)),
      meanCitiesAtComparison: mean(valid.map((sample) => sample.comparison.cityCount)),
      meanGrowthMultipleAtComparison: mean(valid.map((sample) => sample.comparison.growthMultiple)),
      commandsPerRun: Object.fromEntries(Object.entries(commandsByType).map(([type, count]) => [type, Number((count / Math.max(1, valid.length)).toFixed(2))])),
    }];
  }));
  const balancedBySeed = new Map((groups.get("balanced") ?? []).map((sample) => [sample.seed, sample]));
  const pairedBehavior = ADVISOR_STYLES.filter((style) => style !== "balanced").map((style) => {
    const bySeed = new Map((groups.get(style) ?? []).map((sample) => [sample.seed, sample]));
    const pairs = seeds.flatMap((seed) => {
      const baseline = balancedBySeed.get(seed);
      const candidate = bySeed.get(seed);
      if (baseline === undefined || candidate === undefined || baseline.structuralFailure !== undefined || candidate.structuralFailure !== undefined) return [];
      return [{ seed, cityDelta: candidate.comparison.cityCount - baseline.comparison.cityCount, growthDelta: candidate.comparison.growthMultiple - baseline.comparison.growthMultiple }];
    });
    return { style, pairedSamples: pairs.length, cityDelta: summarizePaired(pairs, "cityDelta"), growthDelta: summarizePaired(pairs, "growthDelta"), pairs };
  });
  const structuralFailures = results.filter((result) => result.structuralFailure !== undefined)
    .map((result) => ({ seed: result.seed, advisorStyle: result.advisorStyle, ...result.structuralFailure }));
  return {
    formatVersion: 2,
    mode,
    scenarioId: SCENARIO_ID,
    comparison: { powerTier: "mid", factionId: midFaction === "sun_ce" ? "fac_sun_ce" : "fac_liu_biao", difficulty: "normal", intellect: 88, turns, comparisonHorizon },
    seeds,
    sessionCount: results.length,
    elapsedMs,
    metadata,
    config,
    styles,
    pairedBehavior,
    structuralFailures,
    passed: structuralFailures.length === 0,
    sessions: results,
  };
}

function formatMarkdownReport(report) {
  const provenance = [
    `- 앱/Node: ${report.metadata.applicationVersion} / ${report.metadata.nodeVersion}, 커밋 ${report.metadata.gitCommit}`,
    `- 작업 diff SHA-256: ${report.metadata.sourceDiffSha256}, 설정 SHA-256: ${report.metadata.configSha256}`,
    `- 실행: ${report.metadata.cli}`,
  ];
  if (report.mode === "intervene") {
    const rows = Object.entries(report.policySummaries).map(([key, value]) => {
      const [powerTier, policy] = key.split(":");
      const interventions = Object.entries(value.interventionCommandCounts).map(([type, count]) => `${type}:${count}`).join(", ") || "—";
      return `| ${powerTier} | ${policy} | ${value.denominator}/${value.attempts} | ${(value.survivalRate * 100).toFixed(0)}% | ${(value.unificationRate * 100).toFixed(0)}% | ${value.meanCitiesAtComparison} | ${value.meanGrowthMultipleAtComparison.toFixed(2)}x | ${value.meanCommandCount.toFixed(1)} | ${interventions} | ${value.meanGoldChangeAtComparison} / ${value.meanFoodChangeAtComparison} |`;
    });
    return [
      `# 군주 개입 교차 검증 리포트 (${report.mode})`,
      ``,
      `- 시나리오: \`${report.scenarioId}\`, 96개월 비교 스냅샷 / 최대 ${report.turns}개월, 시드 ${report.seeds[0]}..${report.seeds.at(-1)} (${report.seeds.length}판/정책/세력), 소요 ${(report.elapsedMs / 1000).toFixed(1)}s`,
      ...provenance,
      `- 구조적 실행: **${report.passed ? "PASS" : "FAIL"}** (${report.structuralFailures.length}건)`,
      ``,
      `| 세력 | 정책 | 분모/시도 | 생존률 | 통일률 | 평균 도시 | 성장 배수 | 명령/판 | 개입 명령 | 금/군량 변화 |`,
      `| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | --- | ---: |`,
      ...rows,
      ``,
      `## 같은 시드의 짝 차이`,
      ``,
      ...report.pairedComparisons.map((pair) => `- ${pair.powerTier}/${pair.policy} 대 위임: 생존 ${formatPaired(pair.survivalDelta)}, 통일 ${formatPaired(pair.unificationDelta)}, 성장 ${formatPaired(pair.growthDelta)}, 도시 ${formatPaired(pair.cityDelta)}; n=${pair.pairedSamples}`),
      ``,
      `95% 재표집 구간을 포함한 짝 차이이며 n=10의 실용 비교다. 자동 PASS는 구조적 실행만 뜻하고 정책 효용은 수치와 개별 시드로 판단한다.`,
    ].join("\n");
  }

  if (report.mode === "style-probe") {
    const rows = Object.entries(report.styles).map(([style, value]) => `| ${style} | ${value.denominator}/${value.attempts} | ${(value.survivalRate * 100).toFixed(0)}% | ${(value.unificationRate * 100).toFixed(0)}% | ${value.meanCitiesAtComparison} | ${value.meanGrowthMultipleAtComparison.toFixed(2)}x | ${Object.entries(value.commandsPerRun).map(([type, count]) => `${type}:${count}`).join(", ")} |`);
    return [
      `# 책사 성향 비교 리포트`,
      ``,
      `- 시나리오: \`${report.scenarioId}\`, 중견/보통/지력 88, 96개월 비교 / 최대 ${report.comparison.turns}개월, 같은 시드 ${report.seeds[0]}..${report.seeds.at(-1)} (${report.seeds.length}회/성향)`,
      ...provenance,
      `- 구조적 실행: **${report.passed ? "PASS" : "FAIL"}** (${report.structuralFailures.length}건)`,
      ``,
      `| 성향 | 분모/시도 | 생존률 | 통일률 | 평균 도시 | 성장 배수 | 명령 분포/판 |`,
      `| --- | ---: | ---: | ---: | ---: | ---: | --- |`,
      ...rows,
      ``,
      ...report.pairedBehavior.map((pair) => `- ${pair.style} 대 balanced (짝 n=${pair.pairedSamples}): 도시 ${formatPaired(pair.cityDelta)}, 성장 ${formatPaired(pair.growthDelta)}`),
      ``,
      `성향별 행동 차이 탐색 결과이며 통계적 유의성이나 승률 최적화 판정으로 해석하지 않는다.`,
    ].join("\n");
  }

  const rows = report.cells.map((cell) => {
    const status = !cell.evaluation.hasTarget ? "—" : cell.evaluation.passed ? "PASS" : `FAIL (${cell.evaluation.violations.map((v) => `${v.metric}=${v.value}`).join(", ")})`;
    const uniMo = cell.meanUnificationMonth === null ? "—" : `${cell.meanUnificationMonth.toFixed(1)}m`;
    return `| ${cell.difficulty} | ${cell.powerTier} | ${cell.intellectTier} (${cell.intellect}) | ${cell.samples} | ${(cell.unificationRate * 100).toFixed(0)}% | ${(cell.survivalRate * 100).toFixed(0)}% | ${uniMo} | ${cell.meanCitiesAtComparison.toFixed(1)} | ${cell.meanGrowthMultiple.toFixed(2)}x | ${cell.meanMaxTerritorialStagnationMonths.toFixed(1)} | ${status} |`;
  });
  const finalRows = report.finalCells.map((cell) => `| ${cell.difficulty} | ${cell.powerTier} | ${cell.intellectTier} | ${cell.unificationRate * 100}% | ${cell.survivalRate * 100}% | ${cell.meanCitiesAtComparison.toFixed(1)} | ${cell.meanGrowthMultiple.toFixed(2)}x |`);

  const monoSection = [
    `- 20%p 이상 역전(하드): **${report.hardViolations.length === 0 ? "PASS" : "FAIL"}** (${report.hardViolations.length}건)`,
    ...report.hardViolations.map((v) => `  - [${v.type}] ${v.scope}: ${v.detail}`),
    `- 10%p 국소 역전: **${report.softViolations.length <= 2 ? "허용" : "초과"}** (${report.softViolations.length}건, 최대 2건)`,
    ...report.softViolations.map((v) => `  - [${v.type}] ${v.scope}: ${v.detail}`),
    `- 대상 셀 밴드 미적합: ${report.targetFailures}건`,
    `- 구조 실패: ${report.structuralFailures.length}건`,
  ].join("\n");

  const stopSection = report.stopRule.length === 0
    ? `- Final Stop Rule: **PASS**`
    : `- Final Stop Rule: **FAIL**\n${report.stopRule.map((line) => `  - ${line}`).join("\n")}`;

  return [
    `# 책사 지력·난이도 밸런스 감사 리포트 (${report.mode})`,
    ``,
    `- 시나리오: \`${report.scenarioId}\`, 96개월 비교 / 최대 ${report.turns}개월, 시드 ${report.seeds[0]}..${report.seeds.at(-1)} (${report.seeds.length}판/셀, 총 ${report.sessionCount}판), 소요 ${(report.elapsedMs / 1000).toFixed(1)}s`,
    ...provenance,
    `- 목표 밴드 적합: **${report.targetPassedCount}/${report.targetCellCount}**, 총 이탈 오차(Loss): \`${report.totalBandLoss}\`, 판정: **${report.passed ? "PASS" : "FAIL"}**`,
    stopSection,
    monoSection,
    ``,
    `| 난이도 | 국력 | 지력 | 분모 | 통일률 | 생존률 | 평균 통일 | 평균 도시 | 성장 배수 | 정체 월 | 목표 판정 |`,
    `| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |`,
    ...rows,
    ``,
    `## 최대 horizon 최종 결과`,
    ``,
    `| 난이도 | 국력 | 지력 | 통일률 | 생존률 | 평균 도시 | 성장 배수 |`,
    `| --- | --- | --- | ---: | ---: | ---: | ---: |`,
    ...finalRows,
  ].join("\n");
}

function formatPaired(summary) {
  return summary.mean === null ? "—" : `${summary.mean >= 0 ? "+" : ""}${summary.mean} [${summary.interval95[0]}, ${summary.interval95[1]}]`;
}
