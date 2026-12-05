import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { Worker, isMainThread, parentPort, workerData } from "node:worker_threads";
import { ADVISOR_BALANCE_CONFIG, withAuditAdvisor } from "../dist/packages/core/src/advisor-balance-config.js";
import { beginMonthClose, nextMonthCommand, nextRequestedAutoBattleCommand } from "../dist/packages/core/src/automation.js";
import { coordinateKey, findVictoryObjective } from "../dist/packages/core/src/battle-map.js";
import { listLegalCommands, stepGame } from "../dist/packages/core/src/game.js";
import { createRng } from "../dist/packages/core/src/rng.js";
import { createInitialState } from "../dist/packages/core/src/state.js";
import { readCampaignCatalog } from "../dist/packages/data/src/catalog-node.js";

const BATTLEFIELD_KINDS = ["plain", "mountain", "crossing", "fortress"];
const FORCE_TIERS = [
  { id: "disadvantaged", label: "열세 (8k vs 10k)", attackerTroops: 8_000, defenderTroops: 10_000 },
  { id: "balanced", label: "균형 (10k vs 10k)", attackerTroops: 10_000, defenderTroops: 10_000 },
  { id: "advantaged", label: "우세 (18k vs 10k)", attackerTroops: 18_000, defenderTroops: 10_000 },
  { id: "overwhelming", label: "압도 (24k vs 10k)", attackerTroops: 24_000, defenderTroops: 10_000 },
];
const INTELLECT_TIERS = [
  { id: "low", label: "저지력 (75)", intellect: 75 },
  { id: "mid", label: "중지력 (88)", intellect: 88 },
  { id: "high", label: "고지력 (97)", intellect: 97 },
];
const CAMPAIGN_PROFILES = [
  { scenarioId: "scen_guandu_realm_200", factionId: "fac_cao", role: "major", label: "관도·조조" },
  { scenarioId: "scen_guandu_realm_200", factionId: "fac_liu_bei", role: "weak", label: "관도·유비" },
  { scenarioId: "scen_guandu_realm_200", factionId: "fac_zhang_lu", role: "chokepoint", label: "관도·장로(한중)" },
  { scenarioId: "scen_coalition_realm_190", factionId: "fac_dong", role: "major", label: "반동탁·동탁" },
  { scenarioId: "scen_coalition_realm_190", factionId: "fac_liu_yan", role: "chokepoint", label: "반동탁·유언(파촉)" },
  { scenarioId: "scen_red_cliffs_realm_208", factionId: "fac_cao", role: "major", label: "적벽·조조" },
  { scenarioId: "scen_red_cliffs_realm_208", factionId: "fac_sun_quan", role: "crossing", label: "적벽·손권(강동)" },
  { scenarioId: "scen_red_cliffs_realm_208", factionId: "fac_zhang_lu", role: "chokepoint", label: "적벽·장로(한중)" },
];
const KEY_CHOKEPOINT_CITIES = [
  "city_hanzhong",
  "city_changan",
  "city_xiangyang",
  "city_hefei",
  "city_moling",
  "city_jiangxia",
  "city_chengdu",
];

if (isMainThread) {
  await runMain();
} else {
  await runWorker();
}

async function runMain() {
  const parsed = parseArgs({
    options: {
      mode: { type: "string", default: "all" },
      output: { type: "string" },
      turns: { type: "string", default: "48" },
      "battle-seed-start": { type: "string", default: "7100" },
      "battle-seeds": { type: "string", default: "5" },
      "campaign-seed-start": { type: "string", default: "7200" },
      "campaign-seeds": { type: "string", default: "3" },
      difficulty: { type: "string", default: "normal" },
      workers: { type: "string" },
      "verify-replay": { type: "boolean", default: false },
      legacy: { type: "boolean", default: false },
      help: { type: "boolean", default: false },
    },
  });

  if (parsed.values.help) {
    process.stdout.write(
      "Usage: node scripts/audit-battlefields.mjs [--mode=all|battle|campaign] [--output=DIR] [--turns=48] [--battle-seed-start=7100] [--battle-seeds=5] [--campaign-seed-start=7200] [--campaign-seeds=3] [--difficulty=normal] [--workers=N] [--verify-replay] [--legacy]\n",
    );
    return;
  }

  const mode = parsed.values.mode;
  assert.ok(["all", "battle", "campaign"].includes(mode), `Invalid --mode '${mode}'.`);
  const difficulty = parsed.values.difficulty;
  assert.ok(["easy", "normal", "hard"].includes(difficulty), `Invalid --difficulty '${difficulty}'.`);
  const turns = Number(parsed.values.turns);
  const battleSeedStart = Number(parsed.values["battle-seed-start"]);
  const battleSeedCount = Number(parsed.values["battle-seeds"]);
  const campaignSeedStart = Number(parsed.values["campaign-seed-start"]);
  const campaignSeedCount = Number(parsed.values["campaign-seeds"]);
  assert.ok(Number.isInteger(turns) && turns >= 1 && turns <= 192, "--turns must be 1..192.");
  assert.ok(Number.isInteger(battleSeedCount) && battleSeedCount >= 1 && battleSeedCount <= 50, "--battle-seeds must be 1..50.");
  assert.ok(Number.isInteger(campaignSeedCount) && campaignSeedCount >= 1 && campaignSeedCount <= 50, "--campaign-seeds must be 1..50.");

  const battleSeeds = Array.from({ length: battleSeedCount }, (_, index) => battleSeedStart + index);
  const campaignSeeds = Array.from({ length: campaignSeedCount }, (_, index) => campaignSeedStart + index);
  const legacy = parsed.values.legacy;
  const verifyReplay = parsed.values["verify-replay"];

  const version = (await readFile(resolve("VERSION"), "utf8")).trim();
  const gitCommit = execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim();
  const cli = `node scripts/audit-battlefields.mjs ${process.argv.slice(2).join(" ")}`.trim();

  const jobs = [];
  if (mode === "all" || mode === "battle") {
    for (const kind of BATTLEFIELD_KINDS) {
      for (const force of FORCE_TIERS) {
        for (const intellect of INTELLECT_TIERS) {
          for (const seed of battleSeeds) {
            jobs.push({
              jobType: "battle",
              kind,
              force,
              intellect,
              seed,
              legacy,
              verifyReplay,
            });
          }
        }
      }
    }
  }
  if (mode === "all" || mode === "campaign") {
    for (const profile of CAMPAIGN_PROFILES) {
      for (const seed of campaignSeeds) {
        jobs.push({
          jobType: "campaign",
          profile,
          difficulty,
          turns,
          seed,
          legacy,
          verifyReplay,
        });
      }
    }
  }

  const requestedWorkers = parsed.values.workers !== undefined
    ? Number(parsed.values.workers)
    : Math.max(1, Math.min(os.cpus().length, jobs.length, 8));
  const workerCount = Math.max(1, Math.min(requestedWorkers, jobs.length));

  const startedAt = Date.now();
  const outputs = await executeJobsInPool(jobs, workerCount);
  const elapsedMs = Date.now() - startedAt;

  const battleRuns = outputs.filter((entry) => entry.jobType === "battle");
  const campaignRuns = outputs.filter((entry) => entry.jobType === "campaign");
  const battleSummary = summarizeBattleRuns(battleRuns);
  const campaignSummary = summarizeCampaignRuns(campaignRuns);
  const structuralFailures = [
    ...battleRuns.filter((run) => run.replayVerified === false).map((run) => `battle replay mismatch: ${run.kind}/${run.forceId}/${run.intellectId}/${run.seed}`),
    ...campaignRuns.filter((run) => run.replayVerified === false).map((run) => `campaign replay mismatch: ${run.scenarioId}/${run.factionId}/${run.seed}`),
  ];

  const report = {
    formatVersion: 1,
    applicationVersion: version,
    gitCommit,
    cli,
    mode,
    legacy,
    difficulty,
    turns,
    battleSeeds,
    campaignSeeds,
    verifyReplay,
    elapsedMs,
    structuralFailures,
    passed: structuralFailures.length === 0,
    battleSummary,
    campaignSummary,
    battleRuns,
    campaignRuns,
  };

  const markdown = formatMarkdown(report);
  if (parsed.values.output !== undefined) {
    const outDir = resolve(parsed.values.output);
    await mkdir(outDir, { recursive: true });
    await writeFile(resolve(outDir, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
    await writeFile(resolve(outDir, "summary.md"), `${markdown}\n`);
  }
  process.stdout.write(`${markdown}\n`);
  if (!report.passed) process.exitCode = 1;
}

async function executeJobsInPool(jobs, workerCount) {
  if (workerCount === 1) {
    const catalog = await readCampaignCatalog();
    return jobs.map((job) => runJob(catalog, job));
  }
  const buckets = Array.from({ length: workerCount }, () => []);
  jobs.forEach((job, index) => buckets[index % workerCount].push({ index, job }));
  const batches = await Promise.all(buckets.map((bucket) => new Promise((resolvePromise, rejectPromise) => {
    const worker = new Worker(new URL(import.meta.url), { workerData: { bucket } });
    worker.on("message", resolvePromise);
    worker.on("error", rejectPromise);
    worker.on("exit", (code) => {
      if (code !== 0) rejectPromise(new Error(`Worker exited with code ${code}`));
    });
  })));
  const ordered = new Array(jobs.length);
  for (const batch of batches) {
    for (const entry of batch) ordered[entry.index] = entry.result;
  }
  return ordered;
}

async function runWorker() {
  const catalog = await readCampaignCatalog();
  const results = workerData.bucket.map(({ index, job }) => ({
    index,
    result: runJob(catalog, job),
  }));
  parentPort.postMessage(results);
}

function selectScenario(catalog, scenarioId, legacy) {
  const asset = catalog.get(scenarioId);
  assert.ok(asset !== undefined, `Unknown scenario ${scenarioId}`);
  if (!legacy) return asset.scenario;
  const legacyCourt = asset.previousRules?.find(({ scenario }) =>
    scenario.campaignRules.advisorCourt !== undefined && scenario.campaignRules.battlefieldArchetypes === undefined);
  return legacyCourt?.scenario ?? asset.scenario;
}

function runJob(catalog, job) {
  return job.jobType === "battle" ? runControlledBattle(catalog, job) : runCampaignTelemetry(catalog, job);
}

function buildControlledBattleState(baseScenario, kind, force, intellect) {
  const roadKinds = baseScenario.campaignRules.tactics?.roadKinds ?? {};
  const matchingEdge = Object.entries(roadKinds).find(([, terrain]) => terrain === kind);
  assert.ok(matchingEdge !== undefined, `No road of kind ${kind} in scenario`);
  const [cityAId, cityBId] = matchingEdge[0].split(":");
  const baseState = createInitialState(baseScenario, "fac_cao", "normal", ADVISOR_BALANCE_CONFIG);
  const attackerFactionId = "fac_cao";
  const defenderFactionId = "fac_yuan";

  // Normalize two adjacent cities with identical stats and standardized 3-officer rosters so
  // every battlefield archetype is compared under identical troop, stat, morale, and training conditions.
  const attackerGenerals = [
    { id: "gen_bench_atk_1", name: "공격주장", stats: { might: 82, intellect: 74, charisma: 75 } },
    { id: "gen_bench_atk_2", name: "공격좌익", stats: { might: 78, intellect: 72, charisma: 70 } },
    { id: "gen_bench_atk_3", name: "공격우익", stats: { might: 76, intellect: 78, charisma: 70 } },
  ];
  const defenderGenerals = [
    { id: "gen_bench_def_1", name: "수비주장", stats: { might: 82, intellect: 74, charisma: 75 } },
    { id: "gen_bench_def_2", name: "수비좌익", stats: { might: 78, intellect: 72, charisma: 70 } },
    { id: "gen_bench_def_3", name: "수비우익", stats: { might: 76, intellect: 78, charisma: 70 } },
  ];
  const advisorId = "gen_bench_advisor";

  const cities = {
    ...baseState.cities,
    [cityAId]: {
      ...baseState.cities[cityAId],
      factionId: attackerFactionId,
      troops: Math.max(force.attackerTroops, 25_000),
      morale: 85,
      training: 60,
      isSupplied: true,
      delegationPolicy: null,
      actedThisTurn: false,
      actionPoints: 5,
      actionHistoryThisTurn: [],
    },
    [cityBId]: {
      ...baseState.cities[cityBId],
      factionId: defenderFactionId,
      troops: force.defenderTroops,
      morale: 85,
      training: 60,
      isSupplied: true,
      delegationPolicy: null,
      actedThisTurn: false,
      actionPoints: 5,
      actionHistoryThisTurn: [],
    },
  };

  // Move existing officers out of cityA/cityB so the standardized 3-unit rosters always deploy identically.
  const generals = Object.fromEntries(Object.entries(baseState.generals).map(([id, general]) => {
    if (general.cityId === cityAId || general.cityId === cityBId) {
      const fallbackCity = general.factionId === attackerFactionId
        ? "city_xuchang"
        : general.factionId === defenderFactionId ? "city_nanpi" : "city_chengdu";
      return [id, { ...general, cityId: fallbackCity === cityAId || fallbackCity === cityBId ? "city_ji" : fallbackCity }];
    }
    return [id, general];
  }));

  for (const spec of attackerGenerals) {
    generals[spec.id] = {
      id: spec.id,
      name: spec.name,
      stats: spec.stats,
      traitId: null,
      birthYear: 170,
      cityId: cityAId,
      factionId: attackerFactionId,
      loyalty: 95,
      isKnown: true,
      advisorStyle: "balanced",
      actedThisTurn: false,
    };
  }
  for (const spec of defenderGenerals) {
    generals[spec.id] = {
      id: spec.id,
      name: spec.name,
      stats: spec.stats,
      traitId: null,
      birthYear: 170,
      cityId: cityBId,
      factionId: defenderFactionId,
      loyalty: 95,
      isKnown: true,
      advisorStyle: "balanced",
      actedThisTurn: false,
    };
  }
  generals[advisorId] = {
    id: advisorId,
    name: "감사책사",
    stats: { might: 45, intellect, charisma: 75 },
    traitId: null,
    birthYear: 170,
    cityId: "city_xuchang",
    factionId: attackerFactionId,
    loyalty: 100,
    isKnown: true,
    advisorStyle: "balanced",
    actedThisTurn: false,
  };

  const diplomacy = baseState.diplomacy.map((rel) =>
    (rel.factionA === attackerFactionId && rel.factionB === defenderFactionId)
    || (rel.factionA === defenderFactionId && rel.factionB === attackerFactionId)
      ? { ...rel, status: "hostile", expiresAtMonth: null }
      : rel);

  const factions = {
    ...baseState.factions,
    [attackerFactionId]: {
      ...baseState.factions[attackerFactionId],
      gold: 20_000,
      food: 60_000,
      activeAdvisorId: advisorId,
    },
    [defenderFactionId]: {
      ...baseState.factions[defenderFactionId],
      gold: 20_000,
      food: 60_000,
    },
  };

  const state = { ...baseState, cities, generals, diplomacy, factions };
  const share = Math.floor(force.attackerTroops / 3 / 1_000) * 1_000;
  const marchCommand = {
    type: "march",
    sourceCityId: cityAId,
    targetCityId: cityBId,
    generalId: attackerGenerals[0].id,
    troops: force.attackerTroops,
    wings: [
      { generalId: attackerGenerals[1].id, troops: share },
      { generalId: attackerGenerals[2].id, troops: share },
    ],
  };
  return { state, marchCommand, attackerFactionId, defenderFactionId };
}

function runControlledBattle(catalog, job) {
  const baseScenario = selectScenario(catalog, "scen_guandu_realm_200", job.legacy);
  const { state: initialState, marchCommand, attackerFactionId, defenderFactionId } = buildControlledBattleState(
    baseScenario,
    job.kind,
    job.force,
    job.intellect.intellect,
  );
  const stepOptions = {
    advisorBalanceConfig: ADVISOR_BALANCE_CONFIG,
    battlefieldRules: !job.legacy,
  };

  const startedAt = performance.now();
  let state = initialState;
  let rng = createRng(job.seed);
  const commands = [];

  const apply = (command) => {
    const res = stepGame(state, command, rng, stepOptions);
    assert.equal(res.ok, true, `Battle command ${command.type} failed (${res.ok ? "" : res.error.code}) in ${job.kind}/${job.force.id}/${job.intellect.id}/seed=${job.seed}`);
    commands.push(command);
    state = res.nextState;
    rng = res.nextRng;
    return res;
  };

  apply(marchCommand);
  assert.equal(state.phase, "battle");
  assert.equal(state.battle.formation.kind, job.kind);
  const victoryObjective = findVictoryObjective(state.battle.formation);
  const victoryKey = victoryObjective === undefined ? null : coordinateKey(victoryObjective);

  apply({ type: "setBattleControl", control: "automatic" });

  let objectiveReached = false;
  let lastRound = 1;
  let resolvedEvent = null;
  let guard = 0;
  let attackerEndMorale = 0;
  let defenderEndMorale = 0;

  while (state.phase === "battle" && state.battle !== null) {
    guard += 1;
    assert.ok(guard <= 400, `Battle exceeded 400 commands in ${job.kind}/${job.force.id}/${job.seed}`);
    lastRound = state.battle.round;
    if (victoryKey !== null) {
      const attackerOnCastle = Object.values(state.battle.units).some((unit) =>
        unit.factionId === attackerFactionId && unit.troops > 0 && unit.morale > 0
        && coordinateKey(unit.position) === victoryKey);
      if (attackerOnCastle) objectiveReached = true;
    }
    const atkUnits = Object.values(state.battle.units).filter((unit) => unit.factionId === attackerFactionId);
    const defUnits = Object.values(state.battle.units).filter((unit) => unit.factionId === defenderFactionId);
    attackerEndMorale = mean(atkUnits.map((unit) => unit.morale)) ?? 0;
    defenderEndMorale = mean(defUnits.map((unit) => unit.morale)) ?? 0;

    const command = nextRequestedAutoBattleCommand(state, ADVISOR_BALANCE_CONFIG, !job.legacy);
    assert.ok(command !== null, `Auto battle returned null in ${job.kind}/${job.force.id}/${job.seed}`);
    const res = apply(command);
    const resolved = res.events.find((event) => event.type === "battleResolved");
    if (resolved !== undefined) {
      resolvedEvent = resolved;
      break;
    }
  }
  const elapsedMs = Number((performance.now() - startedAt).toFixed(3));
  assert.ok(resolvedEvent !== null, `Missing battleResolved event for ${job.kind}/${job.seed}`);

  let replayVerified = null;
  if (job.verifyReplay) {
    let replayState = initialState;
    let replayRng = createRng(job.seed);
    for (const command of commands) {
      const res = stepGame(replayState, command, replayRng, stepOptions);
      assert.equal(res.ok, true);
      replayState = res.nextState;
      replayRng = res.nextRng;
    }
    replayVerified = JSON.stringify(replayState) === JSON.stringify(state)
      && JSON.stringify(replayRng) === JSON.stringify(rng);
  }

  const attackerWon = resolvedEvent.winnerFactionId === attackerFactionId;
  const attackerSurvivors = resolvedEvent.attackerSurvivors ?? 0;
  const defenderSurvivors = resolvedEvent.defenderSurvivors ?? 0;
  const attackerLossRatio = Number(((job.force.attackerTroops - attackerSurvivors) / job.force.attackerTroops).toFixed(4));
  const defenderLossRatio = Number(((job.force.defenderTroops - defenderSurvivors) / job.force.defenderTroops).toFixed(4));

  return {
    jobType: "battle",
    kind: job.kind,
    forceId: job.force.id,
    intellectId: job.intellect.id,
    intellect: job.intellect.intellect,
    seed: job.seed,
    attackerWon,
    defenderHeld: !attackerWon,
    cause: resolvedEvent.cause,
    rounds: lastRound,
    commands: commands.length,
    objectiveReached: objectiveReached || resolvedEvent.cause === "objective",
    attackerSurvivors,
    defenderSurvivors,
    attackerLossRatio,
    defenderLossRatio,
    attackerEndMorale: Number(attackerEndMorale.toFixed(1)),
    defenderEndMorale: Number(defenderEndMorale.toFixed(1)),
    elapsedMs,
    replayVerified,
  };
}

function runCampaignTelemetry(catalog, job) {
  const baseScenario = selectScenario(catalog, job.profile.scenarioId, job.legacy);
  const stepOptions = {
    advisorBalanceConfig: ADVISOR_BALANCE_CONFIG,
    battlefieldRules: !job.legacy,
  };
  let state = createInitialState(baseScenario, job.profile.factionId, job.difficulty, ADVISOR_BALANCE_CONFIG);
  let rng = createRng(job.seed);
  const commands = [];
  const startedAt = performance.now();

  const byKind = Object.fromEntries(BATTLEFIELD_KINDS.map((kind) => [kind, {
    battles: 0,
    attackerWins: 0,
    defenderHolds: 0,
    routed: 0,
    objective: 0,
    attrition: 0,
    timeLimit: 0,
    retreat: 0,
    totalRounds: 0,
    totalAttackerLossRatio: 0,
    totalDefenderLossRatio: 0,
  }]));
  const chokepointCityHolds = Object.fromEntries(KEY_CHOKEPOINT_CITIES.map((cityId) => [cityId, { battles: 0, holds: 0, captures: 0 }]));

  const apply = (command) => {
    const before = state;
    const res = stepGame(state, command, rng, stepOptions);
    assert.equal(res.ok, true, `Campaign command ${command.type} rejected (${res.ok ? "" : res.error.code}) in ${job.profile.scenarioId}/${job.profile.factionId}/${job.seed}`);
    commands.push(command);
    state = res.nextState;
    rng = res.nextRng;

    for (const event of res.events) {
      if (event.type === "battleResolved" && before.battle !== null) {
        const battle = before.battle;
        const kind = battle.formation?.kind ?? "plain";
        const bucket = byKind[kind];
        if (bucket !== undefined) {
          bucket.battles += 1;
          const attackerWon = event.winnerFactionId === battle.attackerFactionId;
          if (attackerWon) bucket.attackerWins += 1;
          else bucket.defenderHolds += 1;
          if (bucket[event.cause] !== undefined) bucket[event.cause] += 1;
          bucket.totalRounds += battle.round;
          if (battle.initialAttackerTroops > 0 && event.attackerSurvivors !== undefined) {
            bucket.totalAttackerLossRatio += (battle.initialAttackerTroops - event.attackerSurvivors) / battle.initialAttackerTroops;
          }
          if (battle.initialDefenderTroops > 0 && event.defenderSurvivors !== undefined) {
            bucket.totalDefenderLossRatio += (battle.initialDefenderTroops - event.defenderSurvivors) / battle.initialDefenderTroops;
          }
        }
        const cityStat = chokepointCityHolds[battle.targetCityId];
        if (cityStat !== undefined) {
          cityStat.battles += 1;
          if (event.winnerFactionId === battle.attackerFactionId) cityStat.captures += 1;
          else cityStat.holds += 1;
        }
      }
    }
    return res;
  };

  const startCities = Object.values(state.cities).filter((city) => city.factionId === job.profile.factionId).length;
  let completedTurns = 0;
  let safetyCounter = 0;
  let currentStagnation = 0;
  let maxStagnationMonths = 0;
  let totalCaptures = 0;
  const turnDurationsMs = [];

  while (completedTurns < job.turns && state.phase !== "ended") {
    safetyCounter += 1;
    assert.ok(safetyCounter <= 45_000, `Step limit exceeded in ${job.profile.scenarioId}/${job.profile.factionId}/${job.seed}`);
    if (state.phase === "event") {
      const event = state.events.find((candidate) => candidate.id === state.pendingEventId);
      assert.ok(event !== undefined);
      const legal = listLegalCommands(state, job.profile.factionId);
      const choice = event.choices.find((candidate) => candidate.costsRequired !== true
        && legal.some((command) => command.type === "chooseEvent" && command.choiceId === candidate.id))
        ?? event.choices.find((candidate) => legal.some((command) => command.type === "chooseEvent" && command.choiceId === candidate.id));
      assert.ok(choice !== undefined);
      apply({ type: "chooseEvent", choiceId: choice.id });
      continue;
    }
    if (state.pendingDecision != null) {
      const choice = state.pendingDecision.kind === "prisoners" ? "invite" : "approve";
      apply({ type: "advisorDecision", choice });
      continue;
    }

    const turnStart = performance.now();
    const beforeMonthKey = state.year * 12 + state.month;
    let capturesThisMonth = 0;
    let progress = beginMonthClose("auto", "automatic");
    while (progress !== null && state.phase !== "ended") {
      if (state.phase === "event" || state.pendingDecision != null) break;
      const next = nextMonthCommand(state, progress, ADVISOR_BALANCE_CONFIG, true, true, !job.legacy);
      if (next === null) break;
      const res = apply(next.command);
      for (const event of res.events) {
        if (event.type === "cityCaptured") {
          capturesThisMonth += 1;
          totalCaptures += 1;
        }
      }
      progress = state.phase === "ended" ? null : next.progress;
    }
    const afterMonthKey = state.year * 12 + state.month;
    if (afterMonthKey > beforeMonthKey) {
      completedTurns += 1;
      turnDurationsMs.push(performance.now() - turnStart);
      if (capturesThisMonth > 0) {
        currentStagnation = 0;
      } else {
        currentStagnation += 1;
        if (currentStagnation > maxStagnationMonths) maxStagnationMonths = currentStagnation;
      }
    } else if (state.phase !== "ended" && state.phase !== "event" && state.pendingDecision == null) {
      throw new Error(`Stalled month at ${state.year}-${state.month}`);
    }
  }

  const elapsedMs = Number((performance.now() - startedAt).toFixed(2));
  let replayVerified = null;
  if (job.verifyReplay) {
    let replayState = createInitialState(baseScenario, job.profile.factionId, job.difficulty, ADVISOR_BALANCE_CONFIG);
    let replayRng = createRng(job.seed);
    for (const command of commands) {
      const res = stepGame(replayState, command, replayRng, stepOptions);
      assert.equal(res.ok, true);
      replayState = res.nextState;
      replayRng = res.nextRng;
    }
    replayVerified = JSON.stringify(replayState) === JSON.stringify(state)
      && JSON.stringify(replayRng) === JSON.stringify(rng);
  }

  const finalCities = Object.values(state.cities).filter((city) => city.factionId === job.profile.factionId).length;
  return {
    jobType: "campaign",
    scenarioId: job.profile.scenarioId,
    factionId: job.profile.factionId,
    role: job.profile.role,
    label: job.profile.label,
    difficulty: job.difficulty,
    seed: job.seed,
    turnsRequested: job.turns,
    turnsCompleted: completedTurns,
    outcome: state.campaignOutcome?.result ?? "ongoing",
    survived: state.campaignOutcome?.result !== "defeat",
    unified: state.campaignOutcome?.result === "victory",
    startCities,
    finalCities,
    totalCaptures,
    maxStagnationMonths,
    commandCount: commands.length,
    elapsedMs,
    meanTurnMs: Number((mean(turnDurationsMs) ?? 0).toFixed(2)),
    byKind,
    chokepointCityHolds,
    replayVerified,
  };
}

function summarizeBattleRuns(runs) {
  if (runs.length === 0) return null;
  const byKind = Object.fromEntries(BATTLEFIELD_KINDS.map((kind) => {
    const group = runs.filter((run) => run.kind === kind);
    return [kind, aggregateBattleGroup(group)];
  }));
  const byKindAndForce = {};
  for (const kind of BATTLEFIELD_KINDS) {
    byKindAndForce[kind] = Object.fromEntries(FORCE_TIERS.map((force) => {
      const group = runs.filter((run) => run.kind === kind && run.forceId === force.id);
      return [force.id, aggregateBattleGroup(group)];
    }));
  }
  return { totalRuns: runs.length, byKind, byKindAndForce };
}

function aggregateBattleGroup(group) {
  const n = group.length;
  if (n === 0) return { samples: 0 };
  return {
    samples: n,
    defenderHoldRate: round3(group.filter((run) => run.defenderHeld).length / n),
    attackerCaptureRate: round3(group.filter((run) => run.attackerWon).length / n),
    objectiveReachedRate: round3(group.filter((run) => run.objectiveReached).length / n),
    timeoutRate: round3(group.filter((run) => run.cause === "timeLimit").length / n),
    attritionRate: round3(group.filter((run) => run.cause === "attrition").length / n),
    routedRate: round3(group.filter((run) => run.cause === "routed").length / n),
    retreatRate: round3(group.filter((run) => run.cause === "retreat").length / n),
    meanRounds: round2(mean(group.map((run) => run.rounds)) ?? 0),
    meanAttackerLossRatio: round3(mean(group.map((run) => run.attackerLossRatio)) ?? 0),
    meanDefenderLossRatio: round3(mean(group.map((run) => run.defenderLossRatio)) ?? 0),
    meanAttackerEndMorale: round2(mean(group.map((run) => run.attackerEndMorale)) ?? 0),
    meanDefenderEndMorale: round2(mean(group.map((run) => run.defenderEndMorale)) ?? 0),
    meanElapsedMs: round2(mean(group.map((run) => run.elapsedMs)) ?? 0),
  };
}

function summarizeCampaignRuns(runs) {
  if (runs.length === 0) return null;
  const byKind = Object.fromEntries(BATTLEFIELD_KINDS.map((kind) => {
    const totals = runs.reduce((acc, run) => {
      const b = run.byKind[kind];
      acc.battles += b.battles;
      acc.attackerWins += b.attackerWins;
      acc.defenderHolds += b.defenderHolds;
      acc.routed += b.routed;
      acc.objective += b.objective;
      acc.attrition += b.attrition;
      acc.timeLimit += b.timeLimit;
      acc.retreat += b.retreat;
      acc.totalRounds += b.totalRounds;
      acc.totalAttackerLossRatio += b.totalAttackerLossRatio;
      acc.totalDefenderLossRatio += b.totalDefenderLossRatio;
      return acc;
    }, {
      battles: 0, attackerWins: 0, defenderHolds: 0, routed: 0, objective: 0, attrition: 0,
      timeLimit: 0, retreat: 0, totalRounds: 0, totalAttackerLossRatio: 0, totalDefenderLossRatio: 0,
    });
    const d = Math.max(1, totals.battles);
    return [kind, {
      battles: totals.battles,
      defenderHoldRate: totals.battles === 0 ? null : round3(totals.defenderHolds / d),
      attackerCaptureRate: totals.battles === 0 ? null : round3(totals.attackerWins / d),
      timeoutRate: totals.battles === 0 ? null : round3(totals.timeLimit / d),
      attritionRate: totals.battles === 0 ? null : round3(totals.attrition / d),
      meanRounds: totals.battles === 0 ? null : round2(totals.totalRounds / d),
      meanAttackerLossRatio: totals.battles === 0 ? null : round3(totals.totalAttackerLossRatio / d),
      meanDefenderLossRatio: totals.battles === 0 ? null : round3(totals.totalDefenderLossRatio / d),
    }];
  }));

  const chokepointCities = Object.fromEntries(KEY_CHOKEPOINT_CITIES.map((cityId) => {
    const battles = runs.reduce((sum, run) => sum + run.chokepointCityHolds[cityId].battles, 0);
    const holds = runs.reduce((sum, run) => sum + run.chokepointCityHolds[cityId].holds, 0);
    const captures = runs.reduce((sum, run) => sum + run.chokepointCityHolds[cityId].captures, 0);
    return [cityId, { battles, holds, captures, holdRate: battles === 0 ? null : round3(holds / battles) }];
  }));

  const byProfile = CAMPAIGN_PROFILES.map((profile) => {
    const group = runs.filter((run) => run.scenarioId === profile.scenarioId && run.factionId === profile.factionId);
    const n = Math.max(1, group.length);
    return {
      scenarioId: profile.scenarioId,
      factionId: profile.factionId,
      label: profile.label,
      role: profile.role,
      samples: group.length,
      survivalRate: round3(group.filter((run) => run.survived).length / n),
      unificationRate: round3(group.filter((run) => run.unified).length / n),
      meanFinalCities: round2(mean(group.map((run) => run.finalCities)) ?? 0),
      meanMaxStagnationMonths: round2(mean(group.map((run) => run.maxStagnationMonths)) ?? 0),
      meanTotalCaptures: round2(mean(group.map((run) => run.totalCaptures)) ?? 0),
      meanTurnMs: round2(mean(group.map((run) => run.meanTurnMs)) ?? 0),
    };
  });

  return {
    totalRuns: runs.length,
    meanMaxStagnationMonths: round2(mean(runs.map((run) => run.maxStagnationMonths)) ?? 0),
    meanTurnMs: round2(mean(runs.map((run) => run.meanTurnMs)) ?? 0),
    byKind,
    chokepointCities,
    byProfile,
  };
}

function formatMarkdown(report) {
  const lines = [
    `# 전장 아키타입·지정학 감사 리포트 (${report.legacy ? "legacy v1.34.0" : `v${report.applicationVersion}`})`,
    "",
    `- 커밋: \`${report.gitCommit}\``,
    `- 실행: \`${report.cli}\``,
    `- 난이도: \`${report.difficulty}\`, 전역 개월: \`${report.turns}\`, 소요: \`${(report.elapsedMs / 1000).toFixed(2)}s\`, 판정: **${report.passed ? "PASS" : "FAIL"}**`,
  ];

  if (report.battleSummary !== null) {
    lines.push("", "## 통제 전장 비교 (4종 × 4병력비 × 3지력)", "");
    lines.push("| 전장 | 병력비 | 표본 | 방어율 | 점령률 | 목표도달 | 시간초과 | 소모함락 | 평균라운드 | 공손실 | 수손실 | AI(ms) |");
    lines.push("| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |");
    for (const kind of BATTLEFIELD_KINDS) {
      for (const force of FORCE_TIERS) {
        const cell = report.battleSummary.byKindAndForce[kind][force.id];
        lines.push(`| ${kind} | ${force.id} | ${cell.samples} | ${pct(cell.defenderHoldRate)} | ${pct(cell.attackerCaptureRate)} | ${pct(cell.objectiveReachedRate)} | ${pct(cell.timeoutRate)} | ${pct(cell.attritionRate)} | ${cell.meanRounds} | ${pct(cell.meanAttackerLossRatio)} | ${pct(cell.meanDefenderLossRatio)} | ${cell.meanElapsedMs} |`);
      }
    }
  }

  if (report.campaignSummary !== null) {
    lines.push("", "## 3전역 자동 진행 · 전장별 누적 통계", "");
    lines.push("| 전장 | 전투 수 | 방어율 | 점령률 | 시간초과 | 소모함락 | 평균라운드 | 공손실 | 수손실 |");
    lines.push("| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |");
    for (const kind of BATTLEFIELD_KINDS) {
      const row = report.campaignSummary.byKind[kind];
      lines.push(`| ${kind} | ${row.battles} | ${pct(row.defenderHoldRate)} | ${pct(row.attackerCaptureRate)} | ${pct(row.timeoutRate)} | ${pct(row.attritionRate)} | ${row.meanRounds ?? "—"} | ${pct(row.meanAttackerLossRatio)} | ${pct(row.meanDefenderLossRatio)} |`);
    }
    lines.push("", "## 3전역 세력별 진행성·정체", "");
    lines.push("| 전역·세력 | 역할 | 표본 | 생존률 | 통일률 | 평균도시 | 최대정체(월) | 평균점령 | 턴(ms) |");
    lines.push("| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |");
    for (const row of report.campaignSummary.byProfile) {
      lines.push(`| ${row.label} | ${row.role} | ${row.samples} | ${pct(row.survivalRate)} | ${pct(row.unificationRate)} | ${row.meanFinalCities} | ${row.meanMaxStagnationMonths} | ${row.meanTotalCaptures} | ${row.meanTurnMs} |`);
    }
    lines.push("", "## 주요 요충지 수비 통계", "");
    lines.push("| 도시 | 전투 | 수비 | 함락 | 수비율 |");
    lines.push("| --- | ---: | ---: | ---: | ---: |");
    for (const cityId of KEY_CHOKEPOINT_CITIES) {
      const stat = report.campaignSummary.chokepointCities[cityId];
      lines.push(`| \`${cityId}\` | ${stat.battles} | ${stat.holds} | ${stat.captures} | ${pct(stat.holdRate)} |`);
    }
  }

  return lines.join("\n");
}

function pct(value) {
  return value === null || value === undefined ? "—" : `${(value * 100).toFixed(1)}%`;
}

function mean(values) {
  return values.length === 0 ? null : values.reduce((sum, value) => sum + value, 0) / values.length;
}

function round2(value) {
  return Number(value.toFixed(2));
}

function round3(value) {
  return Number(value.toFixed(3));
}
