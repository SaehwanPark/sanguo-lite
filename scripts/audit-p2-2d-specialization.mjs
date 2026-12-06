import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { trustedMcpAuditEnv } from "./lib/trusted-mcp-audit-env.mjs";

const root = resolve(fileURLToPath(new URL("..", import.meta.url)));
const defaults = { output: "artifacts/simulation-audit/p2-2d-specialization", months: 24, seedStart: 3200, seedCount: 3, scenarioId: undefined };
const options = parseOptions(process.argv.slice(2), defaults);
const outputDirectory = resolve(root, options.output);
const version = await readFile(resolve(root, "VERSION"), "utf8").then((value) => value.trim());
const scenarios = [
  { scenarioId: "scen_coalition_realm_190", playerFactionId: "fac_liu_biao" },
  { scenarioId: "scen_guandu_realm_200", playerFactionId: "fac_liu_bei" },
  { scenarioId: "scen_red_cliffs_realm_208", playerFactionId: "fac_cao" },
];
const seeds = Array.from({ length: options.seedCount }, (_, index) => options.seedStart + index);
const selectedScenarios = options.scenarioId === undefined ? scenarios : scenarios.filter(({ scenarioId }) => scenarioId === options.scenarioId);
assert.ok(selectedScenarios.length > 0, `Unknown scenario ${options.scenarioId}.`);
const objectives = ["build", "expand"];
const monthsPerRun = options.months;
const client = new Client({ name: "sanguo-lite-p2-2d-specialization-audit", version });
const transport = new StdioClientTransport({
  command: process.execPath,
  args: ["dist/packages/mcp/src/server.js"],
  cwd: root,
  env: trustedMcpAuditEnv(),
  stderr: "pipe",
});
transport.stderr?.on("data", (chunk) => process.stderr.write(`MCP server: ${chunk.toString()}`));

await mkdir(resolve(outputDirectory, "replays"), { recursive: true });

const runs = [];
let repeated = null;
let auditError;
try {
  await client.connect(transport);
  const available = await callTool(client, "list_scenarios");
  for (const scenario of selectedScenarios) {
    const found = available.find((candidate) => candidate.id === scenario.scenarioId);
    assert.ok(found, `MCP catalog is missing ${scenario.scenarioId}`);
    for (const objective of objectives) {
      for (const seed of seeds) {
        const run = await simulateSession(client, { ...scenario, objective, seed, writeReplay: true });
        runs.push(run);
        process.stdout.write(`${run.scenarioId} ${run.playerFactionId} seed=${seed} ${objective}: ${run.monthsAdvanced}/${monthsPerRun} months, ${run.replayAudit.matches ? "replay ok" : "replay mismatch"}\n`);
      }
    }
  }

  if (monthsPerRun === 24 && selectedScenarios.length === scenarios.length && seeds.length === 3) {
    const repeatTarget = { ...scenarios[1], objective: "build", seed: seeds[0], writeReplay: false };
    repeated = await simulateSession(client, repeatTarget);
  }
} catch (error) {
  auditError = error;
} finally {
  try {
    await client.close();
  } catch (error) {
    auditError ??= error;
  }
}
if (auditError !== undefined) throw auditError;

const repeatBaseline = repeated === null ? null : runs.find((run) => run.scenarioId === "scen_guandu_realm_200"
  && run.objective === "build" && run.seed === seeds[0]);
const deterministicRepeat = repeated === null ? null : repeatBaseline?.replaySha256 === repeated.replaySha256;
if (repeated !== null) assert.equal(deterministicRepeat, true, "Same-seed MCP campaign changed on repeat.");

const report = {
  formatVersion: 1,
  title: "P2-2D city specialization campaign audit",
  applicationVersion: version,
  scenarios: selectedScenarios.map(({ scenarioId, playerFactionId }) => ({ scenarioId, playerFactionId })),
  seeds,
  objectives,
  monthsPerRun,
  sessionCount: runs.length,
  method: `MCP campaign sessions run with the current v4 realm rules. Each selected scenario/faction pair uses the same ${seeds.length} seeds for build and expand court directives and advances up to ${monthsPerRun} months. Player decisions, events, and battles are resolved deterministically. Each session exports a compact replay with periodic and final snapshots, audits every replay against those recorded snapshots, and collects monthly resource and specialization summaries from MCP month results. ${repeated === null ? "" : "One Guandu build holdout is run a second time to compare the replay hash."}`.trim(),
  deterministicRepeat,
  repeatComparison: repeatBaseline === null || repeated === null ? null : {
    scenarioId: repeatBaseline.scenarioId,
    playerFactionId: repeatBaseline.playerFactionId,
    objective: repeatBaseline.objective,
    seed: repeatBaseline.seed,
    originalReplaySha256: repeatBaseline.replaySha256,
    repeatedReplaySha256: repeated.replaySha256,
  },
  summary: summarize(runs),
  runs,
  limitations: [
    "The report records outcomes from the selected scenario/faction pairs and seeds; it does not prove global strategy balance across every campaign or seed.",
    "Build and expand use the same deterministic monthly policy runner; human campaign choices and manual specialization changes are covered by command and UI checks rather than these autonomous runs.",
  ],
};
const reportPath = resolve(outputDirectory, "report.json");
await writeFile(reportPath, `${JSON.stringify(report, null, 2)}\n`);
process.stdout.write(`${JSON.stringify({ report: reportPath, ...report.summary }, null, 2)}\n`);

async function simulateSession(mcpClient, { scenarioId, playerFactionId, objective, seed, writeReplay }) {
  const created = await callTool(mcpClient, "create_session", { scenarioId, seed, activeFactionId: playerFactionId });
  const sessionId = created.sessionId;
  let state = created.state;
  assert.equal(state.campaignRules.strategy, "realm", `${scenarioId} must use realm rules.`);
  assert.equal(state.realmEconomyRulesVersion, 4, `${scenarioId} must start with realm rules v4.`);
  assert.ok(Object.values(state.cities).filter((city) => city.factionId === playerFactionId)
    .every((city) => typeof city.specialization === "string"), `${scenarioId} must initialize city specializations.`);
  const rivalFactionId = Object.values(state.factions)
    .filter((faction) => faction.id !== playerFactionId)
    .map((faction) => ({ factionId: faction.id, cities: Object.values(state.cities).filter((city) => city.factionId === faction.id).length }))
    .sort((left, right) => right.cities - left.cities || left.factionId.localeCompare(right.factionId))[0]?.factionId;
  assert.ok(rivalFactionId, `No rival faction is available in ${scenarioId}.`);
  const directive = {
    version: 1,
    objective,
    risk: objective === "build" ? "cautious" : "bold",
    rivalFactionId,
  };
  const directiveResult = await callTool(mcpClient, "apply_command", {
    sessionId,
    command: { type: "setCourtDirective", directive },
  });
  assert.equal(directiveResult.outcome.ok, true, `Could not set ${objective} directive in ${scenarioId}: ${JSON.stringify(directiveResult.outcome.error)}`);
  state = directiveResult.state;

  let monthsAdvanced = 0;
  let actionCount = 0;
  const monthlyStateMetrics = [];
  while (monthsAdvanced < monthsPerRun && state.phase !== "ended") {
    if (state.pendingDecision !== null) {
      const choice = state.pendingDecision.kind === "prisoners" ? "release" : "approve";
      const result = await callTool(mcpClient, "apply_command", { sessionId, command: { type: "advisorDecision", choice } });
      assert.equal(result.outcome.ok, true, `Could not resolve ${state.pendingDecision.kind} decision in seed ${seed}.`);
      state = result.state;
    } else if (state.phase === "event") {
      const event = state.events.find((candidate) => candidate.id === state.pendingEventId);
      assert.ok(event?.choices[0], `No legal event choice in ${scenarioId}, seed ${seed}.`);
      const result = await callTool(mcpClient, "apply_command", { sessionId, command: { type: "chooseEvent", choiceId: event.choices[0].id } });
      assert.equal(result.outcome.ok, true, `Could not resolve event ${event.id} in seed ${seed}.`);
      state = result.state;
    } else if (state.phase === "battle") {
      state = await finishBattle(mcpClient, sessionId, seed);
    } else {
      const previousYear = state.year;
      const previousMonth = state.month;
      const advanced = await callTool(mcpClient, "advance_turns", { sessionId, turns: 1, aiPolicy: "auto" });
      state = advanced.state;
      monthsAdvanced += advanced.turnsAdvanced;
      if (advanced.turnsAdvanced > 0) {
        monthlyStateMetrics.push({ year: previousYear, month: previousMonth, ...summarizeFaction(state, playerFactionId) });
      }
      if (advanced.turnsAdvanced === 0 && state.phase === "strategy" && state.pendingDecision === null) {
        throw new Error(`${scenarioId}, seed ${seed}, ${objective}: MCP made no progress at ${state.year}-${state.month}.`);
      }
    }
    actionCount += 1;
    if (actionCount > 8_000) throw new Error(`${scenarioId}, seed ${seed}, ${objective} exceeded the 8,000 action audit limit.`);
  }

  const exported = await callTool(mcpClient, "export_replay", { sessionId, compression: "gzip-base64", format: "compact" });
  const compressed = Buffer.from(exported.gzipBase64, "base64");
  const replayJson = gunzipSync(compressed, { maxOutputLength: 50_000_000 }).toString("utf8");
  const replay = JSON.parse(replayJson);
  const replayAudit = await callTool(mcpClient, "audit_replay", { replayGzipBase64: exported.gzipBase64 });
  assert.equal(replayAudit.matches, true, `Replay mismatch for ${scenarioId}, seed ${seed}, ${objective}: ${JSON.stringify(replayAudit.mismatch)}`);
  assert.equal(replay.snapshots[0]?.afterCommandCount, 0, `Initial replay snapshot is missing for ${scenarioId}, seed ${seed}, ${objective}.`);
  assert.equal(replay.snapshots.at(-1)?.afterCommandCount, replay.commands.length, `Final replay snapshot is missing for ${scenarioId}, seed ${seed}, ${objective}.`);

  const violations = replay.snapshots.flatMap(({ state: snapshotState }, snapshotIndex) => {
    const violation = findInvariantViolation(snapshotState, playerFactionId);
    return violation === null ? [] : [{ snapshotIndex, ...violation }];
  });
  assert.deepEqual(violations, [], `Invalid state found in ${scenarioId}, seed ${seed}, ${objective}.`);
  const monthlySettlements = extractMonthlySettlements(replay, playerFactionId, monthlyStateMetrics);
  const playerStart = summarizeFaction(replay.snapshots[0].state, playerFactionId);
  const finalState = replay.snapshots.at(-1).state;
  const playerEnd = summarizeFaction(finalState, playerFactionId);
  const events = replay.domainEvents.map(({ event }) => event);
  const replayFile = `replays/${scenarioId}-${playerFactionId}-${seed}-${objective}.json.gz`;
  if (writeReplay) await writeFile(resolve(outputDirectory, replayFile), compressed);
  return {
    scenarioId,
    scenarioDigest: replay.scenarioDigest,
    playerFactionId,
    objective,
    risk: directive.risk,
    rivalFactionId,
    seed,
    rulesVersion: replay.realmEconomyRulesVersion,
    requestedMonths: monthsPerRun,
    monthsAdvanced,
    finalMonth: { year: finalState.year, month: finalState.month, phase: finalState.phase },
    campaignResult: finalState.campaignOutcome,
    start: playerStart,
    end: playerEnd,
    cityDelta: playerEnd.cities - playerStart.cities,
    specializationMonths: monthlySettlements,
    battleCount: replay.domainEvents.filter(({ event }) => event.type === "battleResolved").length,
    playerCaptureCount: replay.domainEvents.filter(({ event }) => event.type === "cityCaptured" && event.newFactionId === playerFactionId).length,
    replay: writeReplay ? replayFile : null,
    replaySha256: sha256(replayJson),
    replayGzipSha256: sha256(compressed),
    replayAudit: { matches: replayAudit.matches, commandsReplayed: replayAudit.commandsReplayed },
    commandCount: replay.commands.length,
    eventCount: replay.domainEvents.length,
  };
}

async function finishBattle(mcpClient, sessionId, seed) {
  for (let index = 0; index < 200; index += 1) {
    const state = await callTool(mcpClient, "get_game_state", { sessionId });
    if (state.phase !== "battle") return state;
    const factionId = state.battle.activeFactionId;
    const legal = await callTool(mcpClient, "list_legal_commands", { sessionId, factionId });
    const unit = Object.values(state.battle.units).find((candidate) => candidate.factionId === factionId);
    const target = Object.values(state.battle.units).find((candidate) => candidate.factionId !== factionId);
    assert.ok(unit && target, `Seed ${seed} has a battle without opposing units.`);
    const distance = hexDistance(unit.position, target.position);
    let command;
    if (factionId === state.battle.attackerFactionId && unit.troops < target.troops * 0.25) {
      command = legal.find((candidate) => candidate.type === "retreatBattle") ?? { type: "endBattleTurn" };
    } else if (distance <= 1) {
      command = legal.find((candidate) => candidate.type === "attackBattleUnit"
        && candidate.attackerGeneralId === unit.generalId && candidate.targetGeneralId === target.generalId);
    } else {
      command = legal.filter((candidate) => candidate.type === "moveBattleUnit" && candidate.generalId === unit.generalId)
        .sort((left, right) => hexDistance(left.destination, target.position) - hexDistance(right.destination, target.position))[0];
      command ??= legal.find((candidate) => candidate.type === "useBattleTactic" && candidate.tactic === "fire" && candidate.targetGeneralId === target.generalId);
    }
    command ??= legal.find((candidate) => candidate.type === "endBattleTurn") ?? { type: "endBattleTurn" };
    const applied = await callTool(mcpClient, "apply_command", { sessionId, command });
    assert.equal(applied.outcome.ok, true, `Seed ${seed} battle command failed: ${JSON.stringify(applied.outcome.error)}`);
  }
  throw new Error(`Seed ${seed} battle exceeded the 200 command audit limit.`);
}

function extractMonthlySettlements(replay, factionId, monthlyStateMetrics) {
  const settlementEvents = replay.domainEvents.flatMap(({ event }) => {
    if (event.type !== "monthlySettlement" || event.factionId !== factionId) return [];
    return [event];
  });
  assert.equal(settlementEvents.length, monthlyStateMetrics.length, "Player settlement count differs from MCP month results.");
  return settlementEvents.map((event, index) => {
    const metrics = monthlyStateMetrics[index];
    return {
      year: metrics.year,
      month: metrics.month,
      goldIncome: event.goldIncome,
      tradeGoldIncome: event.tradeGoldIncome ?? 0,
      tradeRouteCount: event.tradeRouteCount ?? 0,
      foodIncome: event.foodIncome,
      maintenance: event.maintenance,
      foodShortage: event.foodShortage,
      troopAttrition: event.troopAttrition,
      spoiledFood: event.spoiledFood ?? 0,
      gold: metrics.gold,
      food: metrics.food,
      cities: metrics.cities,
      specializations: metrics.specializations,
    };
  });
}

function summarizeFaction(state, factionId) {
  const faction = state.factions[factionId];
  const cities = Object.values(state.cities).filter((city) => city.factionId === factionId);
  return {
    cities: cities.length,
    cityTroops: cities.reduce((total, city) => total + city.troops, 0),
    gold: faction.gold,
    food: faction.food,
    meanMorale: cities.length === 0 ? null : cities.reduce((total, city) => total + city.morale, 0) / cities.length,
    specializations: Object.fromEntries(["farmingLogistics", "commercialTrade", "militaryFortress", "royalGovernance"]
      .map((specialization) => [specialization, cities.filter((city) => city.specialization === specialization).length])),
  };
}

function findInvariantViolation(state, playerFactionId) {
  if ((state.phase === "battle") !== (state.battle !== null)) return { kind: "phase-battle-consistency" };
  if ((state.phase === "event") !== (state.pendingEventId !== null)) return { kind: "phase-event-consistency" };
  for (const faction of Object.values(state.factions)) {
    if (!Number.isSafeInteger(faction.gold) || faction.gold < 0 || !Number.isSafeInteger(faction.food) || faction.food < 0) {
      return { kind: "invalid-faction-resources", factionId: faction.id, gold: faction.gold, food: faction.food };
    }
  }
  for (const city of Object.values(state.cities)) {
    if (state.factions[city.factionId] === undefined || !Number.isSafeInteger(city.troops) || city.troops < 0) {
      return { kind: "invalid-city", cityId: city.id, factionId: city.factionId, troops: city.troops };
    }
    if (state.realmEconomyRulesVersion === 4 && typeof city.specialization !== "string") {
      return { kind: "missing-specialization", cityId: city.id, factionId: city.factionId };
    }
  }
  if (state.factions[playerFactionId] === undefined) return { kind: "player-faction-missing", playerFactionId };
  return null;
}

function summarize(runs) {
  const scenarioIds = [...new Set(runs.map((run) => run.scenarioId))];
  return {
    replayAuditsPassed: runs.filter((run) => run.replayAudit.matches).length,
    requestedMonthCount: runs.length * monthsPerRun,
    advancedMonthCount: runs.reduce((total, run) => total + run.monthsAdvanced, 0),
    totalCommands: runs.reduce((total, run) => total + run.commandCount, 0),
    totalEvents: runs.reduce((total, run) => total + run.eventCount, 0),
    totalBattles: runs.reduce((total, run) => total + run.battleCount, 0),
    totalCaptures: runs.reduce((total, run) => total + run.playerCaptureCount, 0),
    comparisons: scenarioIds.flatMap((scenarioId) => objectives.map((objective) => {
      const group = runs.filter((run) => run.scenarioId === scenarioId && run.objective === objective);
      return {
        scenarioId,
        objective,
        sessions: group.length,
        completedSessions: group.filter((run) => run.monthsAdvanced === monthsPerRun).length,
        meanFinalCities: mean(group.map((run) => run.end.cities)),
        meanCityDelta: mean(group.map((run) => run.cityDelta)),
        meanFinalGold: mean(group.map((run) => run.end.gold)),
        meanFinalFood: mean(group.map((run) => run.end.food)),
        meanFoodShortageMonths: mean(group.map((run) => run.specializationMonths.filter((month) => month.foodShortage > 0).length)),
      };
    })),
  };
}

function mean(values) {
  return values.length === 0 ? null : values.reduce((total, value) => total + value, 0) / values.length;
}

function hexDistance(left, right) {
  return Math.max(Math.abs(left.q - right.q), Math.abs(left.r - right.r), Math.abs(left.q + left.r - right.q - right.r));
}

function sha256(value) {
  return createHash("sha256").update(value).digest("hex");
}

async function callTool(mcpClient, name, args = {}) {
  const result = await mcpClient.callTool({ name, arguments: args });
  const text = result.content.filter((block) => block.type === "text").map((block) => block.text).join("\n");
  const value = text.length === 0 ? null : JSON.parse(text);
  if (result.isError === true || value?.error !== undefined) throw new Error(`MCP tool ${name} failed: ${value?.error ?? text}`);
  return value;
}

function parseOptions(args, defaultsValue) {
  const result = { ...defaultsValue };
  for (let index = 0; index < args.length; index += 1) {
    const argument = args[index];
    if (argument === "--help") {
      process.stdout.write("Usage: node scripts/audit-p2-2d-specialization.mjs [--output PATH] [--months N] [--seed-start N] [--seed-count N] [--scenario-id ID]\n");
      process.exit(0);
    }
    const key = { "--output": "output", "--months": "months", "--seed-start": "seedStart", "--seed-count": "seedCount", "--scenario-id": "scenarioId" }[argument];
    assert.ok(key !== undefined, `Unknown argument ${argument}.`);
    assert.ok(args[index + 1], "Missing value for --output.");
    result[key] = key === "output" || key === "scenarioId" ? args[index + 1] : Number(args[index + 1]);
    index += 1;
  }
  assert.ok(Number.isInteger(result.months) && result.months >= 1 && result.months <= 100, "--months must be between 1 and 100.");
  assert.ok(Number.isInteger(result.seedStart) && result.seedStart >= 0 && result.seedStart + result.seedCount <= 0x1_0000_0000, "Seed range must fit an unsigned 32-bit integer.");
  assert.ok(Number.isInteger(result.seedCount) && result.seedCount >= 1 && result.seedCount <= 100, "--seed-count must be between 1 and 100.");
  return result;
}
