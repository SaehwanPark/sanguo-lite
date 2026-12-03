import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import { resolve } from "node:path";
import { parseArgs } from "node:util";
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

const SCENARIO_ID = "scen_guandu_realm_200";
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
const HOLDOUT_SEED_START = 6100;

/**
 * Target convergence bands, calibrated for 10-seed samples where one run is 10%p.
 * Widened from the original tight bands after Issue #97 measured that Guandu's geography and
 * the 96-month no-cheat ceiling make the old bands unattainable without breaking real balance.
 */
const TARGET_BANDS = {
  "normal:major:low": { unificationRate: [0.20, 0.50] },
  "normal:major:mid": { unificationRate: [0.55, 0.80] },
  "normal:major:high": { unificationRate: [0.80, 1.00] },
  "normal:mid:low": { survivalRate: [0.40, 0.80], unificationRate: [0.00, 0.45] },
  "normal:mid:mid": { survivalRate: [0.75, 1.00], unificationRate: [0.40, 0.75] },
  "normal:mid:high": { survivalRate: [0.85, 1.00], unificationRate: [0.65, 1.00] },
  "normal:weak:low": { growthMultiple: [0.00, 0.99] },
  "normal:weak:mid": { survivalRate: [0.25, 0.60], unificationRate: [0.00, 0.15] },
  "normal:weak:high": { survivalRate: [0.50, 1.00], growthMultiple: [2.00, null], unificationRate: [0.10, null] },
  "easy:major:mid": { unificationRate: [0.80, 1.00] },
  "easy:mid:mid": { unificationRate: [0.60, 1.00], survivalRate: [0.85, 1.00] },
  "easy:weak:mid": { survivalRate: [0.60, 1.00], growthMultiple: [3.00, null], unificationRate: [0.10, 1.00] },
  "hard:major:mid": { unificationRate: [0.20, 0.55], survivalRate: [0.35, 1.00] },
  "hard:mid:mid": { unificationRate: [0.10, 0.45], survivalRate: [0.50, 1.00] },
  "hard:weak:mid": { unificationRate: [0.00, 0.10] },
};

if (isMainThread) {
  await runMain();
} else {
  await runWorker();
}

async function runMain() {
  const parsed = parseArgs({
    options: {
      mode: { type: "string", default: "coarse" },
      config: { type: "string" },
      output: { type: "string" },
      turns: { type: "string", default: "96" },
      "seed-start": { type: "string" },
      "seed-count": { type: "string" },
      workers: { type: "string" },
      "mid-faction": { type: "string", default: "liu_biao" },
      "verify-replay": { type: "boolean", default: false },
      help: { type: "boolean", default: false },
    },
  });

  if (parsed.values.help) {
    process.stdout.write(
      "Usage: node scripts/audit-advisor-balance.mjs [--mode=coarse|fine|holdout|intervene] [--config=PATH] [--output=DIR] [--turns=96] [--seed-start=N] [--seed-count=N] [--workers=N] [--mid-faction=liu_biao|sun_ce] [--verify-replay]\n",
    );
    return;
  }

  const mode = parsed.values.mode;
  assert.ok(["coarse", "fine", "holdout", "intervene"].includes(mode), `Invalid --mode '${mode}'.`);
  const midFaction = parsed.values["mid-faction"];
  assert.ok(MID_FACTION_OVERRIDES[midFaction] !== undefined, `Invalid --mid-faction '${midFaction}'.`);

  const turns = Number(parsed.values.turns);
  assert.ok(Number.isInteger(turns) && turns >= 1 && turns <= 120, "--turns must be 1..120.");

  const config = await loadBalanceConfig(parsed.values.config);
  const defaultSeedStart = mode === "holdout" ? HOLDOUT_SEED_START : TUNING_SEED_START;
  const defaultSeedCount = 10;
  const seedStart = parsed.values["seed-start"] !== undefined ? Number(parsed.values["seed-start"]) : defaultSeedStart;
  const seedCount = parsed.values["seed-count"] !== undefined ? Number(parsed.values["seed-count"]) : defaultSeedCount;
  assert.ok(Number.isInteger(seedStart) && seedStart >= 0, "--seed-start must be a non-negative integer.");
  assert.ok(Number.isInteger(seedCount) && seedCount >= 1 && seedCount <= 100, "--seed-count must be 1..100.");
  const seeds = Array.from({ length: seedCount }, (_, index) => seedStart + index);

  const jobs = buildJobs(mode, seeds, turns, parsed.values["verify-replay"], midFaction);
  const requestedWorkers = parsed.values.workers !== undefined
    ? Number(parsed.values.workers)
    : Math.max(1, Math.min(os.cpus().length, jobs.length, 10));
  const workerCount = Math.max(1, Math.min(requestedWorkers, jobs.length));

  const startedAt = Date.now();
  const results = await executeJobsInPool(jobs, config, workerCount);
  const elapsedMs = Date.now() - startedAt;

  const report = mode === "intervene"
    ? buildInterventionReport({ mode, config, seeds, turns, results, elapsedMs })
    : buildMatrixReport({ mode, config, seeds, turns, results, elapsedMs, midFaction });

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

function buildJobs(mode, seeds, turns, verifyReplay, midFaction = "liu_biao") {
  const powerTiers = powerTiersFor(midFaction);
  if (mode === "intervene") {
    const weak = powerTiers.find((tier) => tier.id === "weak");
    const midInt = INTELLECT_TIERS.find((tier) => tier.id === "mid");
    const jobs = [];
    for (const policy of ["advisor_auto", "ruler_intervene"]) {
      for (const seed of seeds) {
        jobs.push({
          policy,
          powerTier: weak.id,
          factionId: weak.factionId,
          intellectTier: midInt.id,
          intellect: midInt.intellect,
          difficulty: "normal",
          seed,
          turns,
          verifyReplay,
        });
      }
    }
    return jobs;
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

async function executeJobsInPool(jobs, config, workerCount) {
  if (workerCount === 1) {
    const catalog = await readCampaignCatalog();
    const scenario = catalog.get(SCENARIO_ID).scenario;
    return jobs.map((job) => runSingleSimulation(scenario, job, config));
  }

  const buckets = Array.from({ length: workerCount }, () => []);
  jobs.forEach((job, index) => buckets[index % workerCount].push({ index, job }));

  const workerOutputs = await Promise.all(buckets.map((bucket) => new Promise((resolvePromise, rejectPromise) => {
    const worker = new Worker(new URL(import.meta.url), {
      workerData: { bucket, config },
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
  const { bucket, config } = workerData;
  const catalog = await readCampaignCatalog();
  const scenario = catalog.get(SCENARIO_ID).scenario;
  const output = bucket.map(({ index, job }) => ({
    index,
    result: runSingleSimulation(scenario, job, config),
  }));
  parentPort.postMessage(output);
}

function runSingleSimulation(baseScenario, job, config) {
  const { scenario, advisorId } = withAuditAdvisor(baseScenario, job.factionId, job.intellect);
  let state = createInitialState(scenario, job.factionId, job.difficulty, config);
  let rng = createRng(job.seed);
  const recordedCommands = [];
  const stepOptions = { advisorBalanceConfig: config };

  const startCities = Object.values(state.cities).filter((city) => city.factionId === job.factionId).length;
  const startTroops = Object.values(state.cities)
    .filter((city) => city.factionId === job.factionId)
    .reduce((sum, city) => sum + city.troops, 0);

  const apply = (command) => {
    const result = stepGame(state, command, rng, stepOptions);
    if (!result.ok) {
      throw new Error(`Command ${command.type} rejected (${result.error.code}) for ${job.powerTier}/${job.intellectTier}/${job.difficulty}/seed=${job.seed}`);
    }
    recordedCommands.push(command);
    state = result.nextState;
    rng = result.nextRng;
    return result;
  };

  if (state.factions[job.factionId]?.activeAdvisorId !== advisorId) {
    apply({ type: "assignAdvisor", generalId: advisorId });
  }

  let completedTurns = 0;
  let safetyCounter = 0;
  let battlesResolved = 0;
  let playerCaptures = 0;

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

    if (job.policy === "ruler_intervene" && state.phase === "strategy") {
      applyRulerIntervention(state, job.factionId, apply, () => state);
    }

    const beforeMonthKey = state.year * 12 + state.month;
    // Battles stay on the automatic defense AI so the ruler does not micro-manage a worse fight
    // than the advisor's own time-pressure logic; intervention is limited to court, diplomacy and
    // a clearly favorable opportunistic strike.
    const defensePolicy = "automatic";
    let progress = beginMonthClose("auto", defensePolicy);

    while (progress !== null && state.phase !== "ended") {
      if (state.phase === "event" || state.pendingDecision != null) break;

      const next = nextMonthCommand(state, progress, config);
      if (next === null) break;
      const result = apply(next.command);
      for (const event of result.events) {
        if (event.type === "battleResolved") battlesResolved += 1;
        if (event.type === "cityCaptured" && event.newFactionId === job.factionId) playerCaptures += 1;
      }
      progress = state.phase === "ended" ? null : next.progress;
    }

    const afterMonthKey = state.year * 12 + state.month;
    if (afterMonthKey > beforeMonthKey) {
      completedTurns += 1;
    } else if (state.phase !== "ended" && state.phase !== "event" && state.pendingDecision == null) {
      throw new Error(`Stalled month at ${state.year}-${state.month}`);
    }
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

  return {
    policy: job.policy,
    powerTier: job.powerTier,
    factionId: job.factionId,
    intellectTier: job.intellectTier,
    intellect: job.intellect,
    difficulty: job.difficulty,
    seed: job.seed,
    turnsCompleted: completedTurns,
    outcome,
    unified: outcome === "victory",
    survived: outcome !== "defeat",
    unificationMonth: outcome === "victory" ? completedTurns : null,
    startCities,
    finalCities,
    startTroops,
    finalTroops,
    cityGrowth: Number(cityGrowth.toFixed(3)),
    troopGrowth: Number(troopGrowth.toFixed(3)),
    growthMultiple: Number(growthMultiple.toFixed(3)),
    battlesResolved,
    playerCaptures,
    commandCount: recordedCommands.length,
    replayVerified,
  };
}

function applyRulerIntervention(state, factionId, apply, getState) {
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
      apply({ type: "assignAdvisor", generalId: betterAdvisor.id });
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
    const legalDip = listLegalCommands(current, factionId).filter((c) => c.type === "negotiate");
    const hostileTruces = legalDip
      .filter((c) => c.objective === "truce")
      .map((c) => {
        const rivalTroops = Object.values(current.cities).filter((x) => x.factionId === c.targetFactionId).reduce((s, x) => s + x.troops, 0);
        return { cmd: c, rivalTroops };
      })
      .filter((x) => x.rivalTroops >= ownTroops * 2.0)
      .sort((a, b) => b.rivalTroops - a.rivalTroops);
    if (hostileTruces[0] !== undefined) {
      apply(hostileTruces[0].cmd);
      current = getState();
    } else {
      const alliance = legalDip
        .filter((c) => c.objective === "alliance")
        .sort((a, b) => a.targetFactionId.localeCompare(b.targetFactionId))[0];
      if (alliance !== undefined && current.factions[factionId].gold >= 1_200) {
        apply(alliance);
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
      apply({ type: "setCityDelegation", cityId: city.id, policy: null });
      current = getState();
    }
    const legal = listLegalCommands(current, factionId);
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
      apply(winged);
      current = getState();
    }
    if (hadDelegation !== null && current.phase === "strategy" && current.cities[city.id]?.factionId === factionId
      && current.cities[city.id]?.delegationPolicy === null) {
      apply({ type: "setCityDelegation", cityId: city.id, policy: hadDelegation });
      current = getState();
    }
    break;
  }
}

function summarizeCell(samples) {
  const count = samples.length;
  const unifiedCount = samples.filter((s) => s.unified).length;
  const survivedCount = samples.filter((s) => s.survived).length;
  const unificationMonths = samples.filter((s) => s.unificationMonth !== null).map((s) => s.unificationMonth);
  const mean = (values) => values.length === 0 ? null : Number((values.reduce((a, b) => a + b, 0) / values.length).toFixed(3));
  const first = samples[0];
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
    meanFinalCities: mean(samples.map((s) => s.finalCities)),
    meanGrowthMultiple: mean(samples.map((s) => s.growthMultiple)),
    meanBattlesResolved: mean(samples.map((s) => s.battlesResolved)),
    meanPlayerCaptures: mean(samples.map((s) => s.playerCaptures)),
    replayVerifiedCount: samples.filter((s) => s.replayVerified === true).length,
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

function compositeScore(cell) {
  // Unification speed breaks ties between two fully-unified cells so a faster 100% run outranks a
  // slower one (a 96-month cap means speed, not just the end state, is the real skill signal).
  const speed = cell.unificationRate >= 1 && cell.meanUnificationMonth !== null
    ? Math.max(0, 96 - cell.meanUnificationMonth) * 0.5 : 0;
  return cell.unificationRate * 100 + cell.survivalRate * 25 + cell.meanGrowthMultiple * 5 + speed;
}

/**
 * Two-tier monotonicity judgement.
 * - Hard invariants (must be zero violations): high(97) > low(75) for every power×difficulty group,
 *   easy > hard for every power×intellect group, and no adjacent band reverses by 2+ runs (20%p).
 * - Soft tolerance: adjacent reversals within one run (10%p) are tolerated, capped at 2 total,
 *   except normal:major where low < mid < high must hold strictly.
 */
function checkMonotonicity(cells, seedCount) {
  const byKey = new Map(cells.map((c) => [c.key, c]));
  const hard = [];
  const soft = [];
  const runSize = 1 / Math.max(1, seedCount);
  // A reversal is when the *weaker* band scores higher than the *stronger* one. Every pair below is
  // passed as (weaker, stronger), so a reversal is left > right.
  const reverse = (left, right) => left !== undefined && right !== undefined
    && left.unificationRate > right.unificationRate + 1e-6
    ? left.unificationRate - right.unificationRate : 0;

  for (const difficulty of DIFFICULTIES) {
    for (const power of POWER_TIERS) {
      const low = byKey.get(`${difficulty}:${power.id}:low`);
      const mid = byKey.get(`${difficulty}:${power.id}:mid`);
      const high = byKey.get(`${difficulty}:${power.id}:high`);
      // Hard: the top band must clearly beat the bottom band.
      if (low && high && compositeScore(low) > compositeScore(high) + 1e-6) {
        hard.push({ type: "intellect", scope: `${difficulty}:${power.id}`, detail: `low(${compositeScore(low).toFixed(1)}) > high(${compositeScore(high).toFixed(1)})` });
      }
      const strict = difficulty === "normal" && power.id === "major";
      for (const [a, b, label] of [[low, mid, "low↔mid"], [mid, high, "mid↔high"]]) {
        const gap = reverse(a, b);
        if (gap <= 1e-6) continue;
        const entry = { type: "intellect", scope: `${difficulty}:${power.id}`, detail: `${label} reversed by ${(gap * 100).toFixed(0)}%p` };
        if (strict || gap >= 2 * runSize - 1e-6) hard.push(entry);
        else soft.push(entry);
      }
    }
  }

  for (const power of POWER_TIERS) {
    for (const intellect of INTELLECT_TIERS) {
      const easy = byKey.get(`easy:${power.id}:${intellect.id}`);
      const normal = byKey.get(`normal:${power.id}:${intellect.id}`);
      const hardCell = byKey.get(`hard:${power.id}:${intellect.id}`);
      if (easy && hardCell && compositeScore(hardCell) > compositeScore(easy) + 1e-6) {
        hard.push({ type: "difficulty", scope: `${power.id}:${intellect.id}`, detail: `hard(${compositeScore(hardCell).toFixed(1)}) > easy(${compositeScore(easy).toFixed(1)})` });
      }
      for (const [a, b, label] of [[hardCell, normal, "hard↔normal"], [normal, easy, "normal↔easy"]]) {
        const gap = reverse(a, b);
        if (gap <= 1e-6) continue;
        const entry = { type: "difficulty", scope: `${power.id}:${intellect.id}`, detail: `${label} reversed by ${(gap * 100).toFixed(0)}%p` };
        if (gap >= 2 * runSize - 1e-6) hard.push(entry);
        else soft.push(entry);
      }
    }
  }

  return {
    hardViolations: hard,
    softViolations: soft,
    // Kept for callers that only look at one list.
    violations: [...hard, ...soft],
  };
}

function buildMatrixReport({ mode, config, seeds, turns, results, elapsedMs, midFaction = "liu_biao" }) {
  const grouped = new Map();
  for (const result of results) {
    const key = `${result.difficulty}:${result.powerTier}:${result.intellectTier}`;
    if (!grouped.has(key)) grouped.set(key, []);
    grouped.get(key).push(result);
  }
  const cells = [...grouped.values()].map((samples) => {
    const summary = summarizeCell(samples);
    const evaluation = evaluateBand(summary);
    return { ...summary, evaluation };
  });

  const monotonicity = checkMonotonicity(cells, seeds.length);
  const monotonicityViolations = monotonicity.violations;
  const totalBandLoss = Number(cells.reduce((sum, cell) => sum + cell.evaluation.loss, 0).toFixed(4));
  const targetFailures = cells.filter((cell) => cell.evaluation.hasTarget && !cell.evaluation.passed);

  // Final Stop Rule (Issue #97 §3-3). Applies to the full 27-cell holdout matrix.
  const hardMajorMid = cells.find((cell) => cell.key === "hard:major:mid");
  const stopRule = [];
  if (!(totalBandLoss <= 0.45)) stopRule.push(`Loss ${totalBandLoss} > 0.45`);
  if (monotonicity.hardViolations.length > 0) stopRule.push(`${monotonicity.hardViolations.length} hard monotonicity violations`);
  if (monotonicity.softViolations.length > 2) stopRule.push(`${monotonicity.softViolations.length} soft reversals > 2`);
  if (hardMajorMid !== undefined) {
    if (hardMajorMid.unificationRate < 0.20) stopRule.push(`hard:major:mid unification ${(hardMajorMid.unificationRate * 100).toFixed(0)}% < 20%`);
    if (hardMajorMid.survivalRate < 0.35) stopRule.push(`hard:major:mid survival ${(hardMajorMid.survivalRate * 100).toFixed(0)}% < 35%`);
  }
  const passed = stopRule.length === 0;
  return {
    formatVersion: 1,
    mode,
    scenarioId: SCENARIO_ID,
    midFaction,
    turns,
    seeds,
    sessionCount: results.length,
    elapsedMs,
    config,
    totalBandLoss,
    targetCellCount: cells.filter((cell) => cell.evaluation.hasTarget).length,
    targetPassedCount: cells.filter((cell) => cell.evaluation.hasTarget && cell.evaluation.passed).length,
    targetFailures: targetFailures.length,
    monotonicityViolations,
    hardViolations: monotonicity.hardViolations,
    softViolations: monotonicity.softViolations,
    stopRule,
    passed,
    cells,
    sessions: results,
  };
}

function buildInterventionReport({ mode, config, seeds, turns, results, elapsedMs }) {
  const autoSamples = results.filter((r) => r.policy === "advisor_auto");
  const interveneSamples = results.filter((r) => r.policy === "ruler_intervene");
  const summarize = (list) => ({
    samples: list.length,
    unificationRate: Number((list.filter((s) => s.unified).length / list.length).toFixed(3)),
    survivalRate: Number((list.filter((s) => s.survived).length / list.length).toFixed(3)),
    meanFinalCities: Number((list.reduce((a, s) => a + s.finalCities, 0) / list.length).toFixed(2)),
    meanGrowthMultiple: Number((list.reduce((a, s) => a + s.growthMultiple, 0) / list.length).toFixed(3)),
  });
  const advisorAuto = summarize(autoSamples);
  const rulerIntervene = summarize(interveneSamples);
  const survivalGain = Number((rulerIntervene.survivalRate - advisorAuto.survivalRate).toFixed(3));
  const unificationGain = Number((rulerIntervene.unificationRate - advisorAuto.unificationRate).toFixed(3));
  const growthGain = Number((rulerIntervene.meanGrowthMultiple - advisorAuto.meanGrowthMultiple).toFixed(3));
  const passed = survivalGain > 0 || unificationGain > 0 || growthGain >= 0.25;
  return {
    formatVersion: 1,
    mode,
    scenarioId: SCENARIO_ID,
    turns,
    seeds,
    sessionCount: results.length,
    elapsedMs,
    config,
    advisorAuto,
    rulerIntervene,
    delta: { survivalGain, unificationGain, growthGain },
    passed,
    sessions: results,
  };
}

function formatMarkdownReport(report) {
  if (report.mode === "intervene") {
    return [
      `# 군주 개입 교차 검증 리포트 (${report.mode})`,
      ``,
      `- 시나리오: \`${report.scenarioId}\`, ${report.turns}개월, 시드 ${report.seeds[0]}..${report.seeds.at(-1)} (${report.seeds.length}판/정책), 소요 ${(report.elapsedMs / 1000).toFixed(1)}s`,
      `- 판정: **${report.passed ? "PASS" : "FAIL"}**`,
      ``,
      `| 정책 | 생존률 | 통일률 | 평균 최종 도시 | 평균 성장 배수 |`,
      `| --- | ---: | ---: | ---: | ---: |`,
      `| 책사 단독 위임 (지력 88) | ${(report.advisorAuto.survivalRate * 100).toFixed(1)}% | ${(report.advisorAuto.unificationRate * 100).toFixed(1)}% | ${report.advisorAuto.meanFinalCities} | ${report.advisorAuto.meanGrowthMultiple.toFixed(2)}x |`,
      `| 군주 스티어링 + 책사 교체 | ${(report.rulerIntervene.survivalRate * 100).toFixed(1)}% | ${(report.rulerIntervene.unificationRate * 100).toFixed(1)}% | ${report.rulerIntervene.meanFinalCities} | ${report.rulerIntervene.meanGrowthMultiple.toFixed(2)}x |`,
      ``,
      `- 개선 폭: 생존률 \`${report.delta.survivalGain >= 0 ? "+" : ""}${(report.delta.survivalGain * 100).toFixed(1)}%p\`, 통일률 \`${report.delta.unificationGain >= 0 ? "+" : ""}${(report.delta.unificationGain * 100).toFixed(1)}%p\`, 성장 배수 \`${report.delta.growthGain >= 0 ? "+" : ""}${report.delta.growthGain.toFixed(2)}x\``,
    ].join("\n");
  }

  const rows = report.cells.map((cell) => {
    const status = !cell.evaluation.hasTarget ? "—" : cell.evaluation.passed ? "PASS" : `FAIL (${cell.evaluation.violations.map((v) => `${v.metric}=${v.value}`).join(", ")})`;
    const uniMo = cell.meanUnificationMonth === null ? "—" : `${cell.meanUnificationMonth.toFixed(1)}m`;
    return `| ${cell.difficulty} | ${cell.powerTier} | ${cell.intellectTier} (${cell.intellect}) | ${(cell.unificationRate * 100).toFixed(0)}% | ${(cell.survivalRate * 100).toFixed(0)}% | ${uniMo} | ${cell.meanFinalCities.toFixed(1)} | ${cell.meanGrowthMultiple.toFixed(2)}x | ${status} |`;
  });

  const monoSection = [
    `- 필수 단조성(하드): **${report.hardViolations.length === 0 ? "PASS" : "FAIL"}** (위반 ${report.hardViolations.length}건)`,
    ...report.hardViolations.map((v) => `  - [${v.type}] ${v.scope}: ${v.detail}`),
    `- 미세 역전(소프트): **${report.softViolations.length <= 2 ? "허용" : "초과"}** (${report.softViolations.length}건, 최대 2건)`,
    ...report.softViolations.map((v) => `  - [${v.type}] ${v.scope}: ${v.detail}`),
    `- 대상 셀 밴드 미적합: ${report.targetFailures}건`,
  ].join("\n");

  const stopSection = report.stopRule.length === 0
    ? `- Final Stop Rule: **PASS**`
    : `- Final Stop Rule: **FAIL**\n${report.stopRule.map((line) => `  - ${line}`).join("\n")}`;

  return [
    `# 책사 지력·난이도 밸런스 감사 리포트 (${report.mode})`,
    ``,
    `- 시나리오: \`${report.scenarioId}\`, ${report.turns}개월, 시드 ${report.seeds[0]}..${report.seeds.at(-1)} (${report.seeds.length}판/셀, 총 ${report.sessionCount}판), 소요 ${(report.elapsedMs / 1000).toFixed(1)}s`,
    `- 목표 밴드 적합: **${report.targetPassedCount}/${report.targetCellCount}**, 총 이탈 오차(Loss): \`${report.totalBandLoss}\`, 최종 판정: **${report.passed ? "PASS" : "FAIL"}**`,
    stopSection,
    monoSection,
    ``,
    `| 난이도 | 국력 | 지력 | 통일률 | 생존률 | 평균 통일 | 평균 도시 | 성장 배수 | 목표 판정 |`,
    `| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | --- |`,
    ...rows,
  ].join("\n");
}
