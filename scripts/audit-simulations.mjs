import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";

const root = resolve(fileURLToPath(new URL("..", import.meta.url)));
const defaults = { seedStart: 1200, seedCount: 8, turns: 12, output: "artifacts/simulation-audit/m5" };
const options = parseOptions(process.argv.slice(2), defaults);
const outputDirectory = resolve(root, options.output);
const packageJson = JSON.parse(await readFile(resolve(root, "package.json"), "utf8"));
const version = await readFile(resolve(root, "VERSION"), "utf8").then((value) => value.trim());
const factions = ["fac_cao", "fac_yuan"];
const anomalies = [];
const sessions = [];
const client = new Client({ name: "sanguo-lite-simulation-audit", version });
const transport = new StdioClientTransport({
  command: process.execPath,
  args: ["dist/packages/mcp/src/server.js"],
  cwd: root,
  stderr: "pipe",
});
transport.stderr?.on("data", (chunk) => process.stderr.write(`MCP server: ${chunk.toString()}`));

await mkdir(resolve(outputDirectory, "replays"), { recursive: true });

try {
  await client.connect(transport);
  const availableScenarios = await callTool(client, "list_scenarios");
  assert.ok(availableScenarios.some(({ id }) => id === "scen_guandu_200"), "Guandu 200 scenario must be available through MCP.");

  for (const activeFactionId of factions) {
    for (let seedOffset = 0; seedOffset < options.seedCount; seedOffset += 1) {
      const seed = options.seedStart + seedOffset;
      sessions.push(await simulateSession(client, { seed, turns: options.turns, activeFactionId }));
    }
  }
} finally {
  await client.close();
}

const activeFactionComparison = Object.fromEntries(factions.map((activeFactionId) => {
  const results = sessions.filter((session) => session.activeFactionId === activeFactionId);
  const opponentFactionId = factions.find((factionId) => factionId !== activeFactionId);
  return [activeFactionId, {
    sessions: results.length,
    playerFaction: summarizeFactionGroup(results, activeFactionId),
    opponentFaction: summarizeFactionGroup(results, opponentFactionId),
  }];
}));
const factionOutcomes = Object.fromEntries(factions.map((factionId) => [factionId, summarizeFactionGroup(sessions, factionId)]));
const totalBattles = sessions.reduce((total, session) => total + session.battles.length, 0);
const balanceSignals = [];
if (totalBattles === 0) {
  balanceSignals.push({
    kind: "no-combat-across-seeds",
    severity: "warning",
    detail: `No battle resolved across ${sessions.length} sessions and ${options.turns} requested turns per session.`,
    reproduction: { scenarioId: "scen_guandu_200", seedStart: options.seedStart, seedCount: options.seedCount, turns: options.turns },
  });
}
const cityCountGap = Math.abs(factionOutcomes[factions[0]].meanCityCount - factionOutcomes[factions[1]].meanCityCount);
if (cityCountGap > 0.5) {
  balanceSignals.push({
    kind: "city-control-asymmetry",
    severity: "warning",
    detail: `Mean final city count differs by ${cityCountGap.toFixed(2)} between factions.`,
    factionMeans: Object.fromEntries(factions.map((factionId) => [factionId, factionOutcomes[factionId].meanCityCount])),
  });
}
const report = {
  formatVersion: 1,
  applicationVersion: version,
  packageName: packageJson.name,
  scenarioId: "scen_guandu_200",
  scenarioDigest: sessions[0]?.scenarioDigest ?? null,
  policy: "balanced delegation for the player faction; automatic policy for opponents",
  requestedTurnsPerSession: options.turns,
  seedStart: options.seedStart,
  seedCountPerPlayerFaction: options.seedCount,
  seeds: sessions.map(({ seed, activeFactionId }) => ({ seed, activeFactionId })),
  sessionCount: sessions.length,
  sessions,
  activeFactionComparison,
  factionOutcomes,
  balanceSignals,
  anomalies,
  summary: {
    replayAuditsPassed: sessions.filter((session) => session.replayAudit.matches).length,
    totalCommands: sessions.reduce((total, session) => total + session.commandCount, 0),
    totalEvents: sessions.reduce((total, session) => total + session.eventCount, 0),
    totalBattles,
    invariantViolations: anomalies.length,
    balanceSignals: balanceSignals.length,
  },
};

const reportPath = resolve(outputDirectory, "report.json");
await writeFile(reportPath, `${JSON.stringify(report, null, 2)}\n`);
process.stdout.write(`${JSON.stringify({ report: reportPath, ...report.summary, factionOutcomes }, null, 2)}\n`);
if (anomalies.length > 0) process.exitCode = 1;

async function simulateSession(mcpClient, { seed, turns, activeFactionId }) {
  const created = await callTool(mcpClient, "create_session", { scenarioId: "scen_guandu_200", seed, activeFactionId });
  const sessionId = created.sessionId;
  const cityIds = Object.values(created.state.cities)
    .filter((city) => city.factionId === activeFactionId)
    .map((city) => city.id)
    .sort();
  for (const cityId of cityIds) {
    const result = await callTool(mcpClient, "apply_command", {
      sessionId,
      command: { type: "setCityDelegation", cityId, policy: "balanced" },
    });
    assert.equal(result.outcome.ok, true, `Could not delegate ${cityId} in seed ${seed}.`);
  }

  let state = await callTool(mcpClient, "get_game_state", { sessionId });
  let advancedTurns = 0;
  let actionCount = 0;
  while (advancedTurns < turns && state.phase !== "ended") {
    if (actionCount > 5_000) throw new Error(`Seed ${seed} exceeded the 5,000 action audit limit.`);
    if (state.pendingDecision != null) {
      const before = state.year * 12 + state.month;
      const result = await callTool(mcpClient, "apply_command", {
        sessionId, command: { type: "advisorDecision", choice: state.pendingDecision.kind === "prisoners" ? "invite" : "approve" },
      });
      assert.equal(result.outcome.ok, true, `Seed ${seed} could not resolve an advisor decision.`);
      state = result.state;
      advancedTurns += Number(state.year * 12 + state.month > before);
      actionCount += 1;
      continue;
    }
    if (state.phase === "event") {
      const event = state.events.find((candidate) => candidate.id === state.pendingEventId);
      assert.ok(event?.choices[0], `Seed ${seed} has a pending event without a choice.`);
      const choice = await callTool(mcpClient, "apply_command", {
        sessionId,
        command: { type: "chooseEvent", choiceId: event.choices[0].id },
      });
      assert.equal(choice.outcome.ok, true, `Seed ${seed} could not resolve event ${event.id}.`);
      state = choice.state;
      actionCount += 1;
      continue;
    }
    if (state.phase === "battle") {
      state = await finishBattle(mcpClient, sessionId, seed);
      actionCount += 1;
      continue;
    }

    const advanced = await callTool(mcpClient, "advance_turns", { sessionId, turns: 1, aiPolicy: "auto" });
    advancedTurns += advanced.turnsAdvanced;
    state = advanced.state;
    actionCount += 1;
  }

  const exported = await callTool(mcpClient, "export_replay", { sessionId, compression: "gzip-base64" });
  const compressed = Buffer.from(exported.gzipBase64, "base64");
  const replayJson = gunzipSync(compressed, { maxOutputLength: 50_000_000 }).toString("utf8");
  const replay = JSON.parse(replayJson);
  const replayAudit = await callTool(mcpClient, "audit_replay", { replayGzipBase64: exported.gzipBase64 });
  const replayFile = `replays/seed-${seed}-${activeFactionId}.json.gz`;
  await writeFile(resolve(outputDirectory, replayFile), compressed);

  const snapshotMetricsByMonth = new Map();
  for (const { afterCommandCount, state: snapshotState } of replay.snapshots) {
    const metrics = {
      afterCommandCount,
      year: snapshotState.year,
      month: snapshotState.month,
      phase: snapshotState.phase,
      factions: factions.map((factionId) => summarizeFaction(snapshotState, factionId)),
    };
    const key = `${metrics.year}-${metrics.month}`;
    const monthMetrics = snapshotMetricsByMonth.get(key);
    if (monthMetrics === undefined) {
      snapshotMetricsByMonth.set(key, { start: { ...metrics, moment: "start" }, end: { ...metrics, moment: "end" } });
    } else {
      monthMetrics.end = { ...metrics, moment: "end" };
    }
  }
  const snapshotMetrics = Array.from(snapshotMetricsByMonth.values()).flatMap(({ start, end }) =>
    start.afterCommandCount === end.afterCommandCount ? [start] : [start, end]);
  for (const [index, snapshot] of replay.snapshots.entries()) {
    const violation = findInvariantViolation(snapshot.state, replay.seed, index);
    if (violation !== null) {
      anomalies.push({ seed, activeFactionId, replay: replayFile, ...violation });
    }
  }
  assert.equal(replayAudit.matches, true, `Replay audit failed for seed ${seed}, faction ${activeFactionId}: ${JSON.stringify(replayAudit.mismatch)}`);
  assert.equal(replay.snapshots.length, replay.commands.length + 1, `Snapshot count mismatch for seed ${seed}.`);

  return {
    seed,
    activeFactionId,
    scenarioDigest: replay.scenarioDigest,
    turnsAdvanced: advancedTurns,
    finalMonth: { year: state.year, month: state.month, phase: state.phase },
    commandCount: replay.commands.length,
    eventCount: replay.domainEvents.length,
    battles: replay.domainEvents.filter(({ event }) => event.type === "battleResolved").map(({ commandIndex, event }) => ({
      commandIndex,
      winnerFactionId: event.winnerFactionId,
      loserFactionId: event.loserFactionId,
      targetCityId: event.targetCityId,
      cause: event.cause,
    })),
    captures: replay.domainEvents.filter(({ event }) => event.type === "cityCaptured").map(({ commandIndex, event }) => ({
      commandIndex,
      cityId: event.cityId,
      previousFactionId: event.previousFactionId,
      newFactionId: event.newFactionId,
      survivingTroops: event.survivingTroops,
    })),
    replay: replayFile,
    replaySha256: sha256(replayJson),
    replayGzipSha256: sha256(compressed),
    replayAudit,
    snapshotMetrics,
    finalFactions: factions.map((factionId) => summarizeFaction(state, factionId)),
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
      command = legal.find((candidate) => candidate.type === "attackBattleUnit" && candidate.attackerGeneralId === unit.generalId && candidate.targetGeneralId === target.generalId);
    } else {
      command = legal.filter((candidate) => candidate.type === "moveBattleUnit" && candidate.generalId === unit.generalId)
        .sort((left, right) => hexDistance(left.destination, target.position) - hexDistance(right.destination, target.position))[0];
      command ??= legal.find((candidate) => candidate.type === "useBattleTactic" && candidate.tactic === "fire" && candidate.targetGeneralId === target.generalId);
      command ??= { type: "endBattleTurn" };
    }
    const applied = await callTool(mcpClient, "apply_command", { sessionId, command });
    assert.equal(applied.outcome.ok, true, `Seed ${seed} battle command failed: ${JSON.stringify(applied.outcome.error)}`);
  }
  throw new Error(`Seed ${seed} battle exceeded the 200 command audit limit.`);
}

function findInvariantViolation(state, seed, snapshotIndex) {
  if ((state.phase === "battle") !== (state.battle !== null)) {
    return { kind: "phase-battle-consistency", snapshotIndex, phase: state.phase, hasBattle: state.battle !== null };
  }
  if ((state.phase === "event") !== (state.pendingEventId !== null)) {
    return { kind: "phase-event-consistency", snapshotIndex, phase: state.phase, pendingEventId: state.pendingEventId };
  }
  for (const faction of Object.values(state.factions)) {
    if (!Number.isSafeInteger(faction.gold) || faction.gold < 0 || !Number.isSafeInteger(faction.food) || faction.food < 0) {
      return { kind: "invalid-faction-resources", snapshotIndex, factionId: faction.id, gold: faction.gold, food: faction.food };
    }
  }
  for (const city of Object.values(state.cities)) {
    if (state.factions[city.factionId] === undefined) {
      return { kind: "missing-city-faction", snapshotIndex, cityId: city.id, factionId: city.factionId };
    }
    if (!Number.isSafeInteger(city.troops) || city.troops < 0) {
      return { kind: "invalid-city-troops", snapshotIndex, cityId: city.id, troops: city.troops };
    }
  }
  for (const general of Object.values(state.generals)) {
    if (state.cities[general.cityId] === undefined || (general.factionId !== null && state.factions[general.factionId] === undefined)) {
      return { kind: "missing-general-reference", snapshotIndex, generalId: general.id, cityId: general.cityId, factionId: general.factionId };
    }
  }
  for (const unit of Object.values(state.battle?.units ?? {})) {
    if (!Number.isSafeInteger(unit.troops) || unit.troops < 0 || !Number.isSafeInteger(unit.morale) || unit.morale < 0 || unit.morale > 100) {
      return { kind: "invalid-battle-unit", snapshotIndex, generalId: unit.generalId, troops: unit.troops, morale: unit.morale };
    }
  }
  return null;
}

function summarizeFaction(state, factionId) {
  const faction = state.factions[factionId];
  const ownedCities = Object.values(state.cities).filter((city) => city.factionId === factionId);
  const generals = Object.values(state.generals).filter((general) => general.factionId === factionId);
  const battleTroops = Object.values(state.battle?.units ?? {}).filter((unit) => unit.factionId === factionId).reduce((total, unit) => total + unit.troops, 0);
  return {
    factionId,
    cities: ownedCities.length,
    cityTroops: ownedCities.reduce((total, city) => total + city.troops, 0),
    battleTroops,
    generals: generals.length,
    gold: faction?.gold ?? null,
    food: faction?.food ?? null,
  };
}

function summarizeFactionGroup(results, factionId) {
  const scores = results.map((session) => {
    const faction = session.finalFactions.find((entry) => entry.factionId === factionId);
    const opponent = session.finalFactions.find((entry) => entry.factionId !== factionId);
    return {
      seed: session.seed,
      activeFactionId: session.activeFactionId,
      cities: faction.cities,
      cityShare: faction.cities / Math.max(1, faction.cities + opponent.cities),
      troops: faction.cityTroops + faction.battleTroops,
      gold: faction.gold,
      food: faction.food,
      battleWins: session.battles.filter((battle) => battle.winnerFactionId === factionId).length,
    };
  });
  return {
    sessions: scores.length,
    meanCityCount: mean(scores.map((score) => score.cities)),
    meanCityShare: mean(scores.map((score) => score.cityShare)),
    meanTroops: mean(scores.map((score) => score.troops)),
    meanGold: mean(scores.map((score) => score.gold)),
    meanFood: mean(scores.map((score) => score.food)),
    totalBattleWins: scores.reduce((total, score) => total + score.battleWins, 0),
    bySeed: scores,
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
  let result;
  try {
    result = await mcpClient.callTool({ name, arguments: args });
  } catch (error) {
    process.stderr.write(`MCP tool ${name} failed: ${error instanceof Error ? error.message : String(error)}\n`);
    throw error;
  }
  const text = result.content.filter((block) => block.type === "text").map((block) => block.text).join("\n");
  const value = text.length === 0 ? null : JSON.parse(text);
  if (result.isError === true || value?.error !== undefined) {
    throw new Error(`MCP tool ${name} failed: ${value?.error ?? text}`);
  }
  return value;
}

function parseOptions(args, defaultsValue) {
  const optionsValue = { ...defaultsValue };
  for (let index = 0; index < args.length; index += 1) {
    const argument = args[index];
    if (argument === "--help") {
      process.stdout.write("Usage: node scripts/audit-simulations.mjs [--seed-start N] [--seed-count N] [--turns N] [--output PATH]\n");
      process.exit(0);
    }
    const key = { "--seed-start": "seedStart", "--seed-count": "seedCount", "--turns": "turns", "--output": "output" }[argument];
    assert.ok(key !== undefined, `Unknown argument ${argument}.`);
    const value = args[index + 1];
    assert.ok(value !== undefined, `Missing value for ${argument}.`);
    optionsValue[key] = key === "output" ? value : Number(value);
    index += 1;
  }
  assert.ok(Number.isInteger(optionsValue.seedStart) && optionsValue.seedStart >= 0, "--seed-start must be a non-negative integer.");
  assert.ok(Number.isInteger(optionsValue.seedCount) && optionsValue.seedCount >= 1 && optionsValue.seedCount <= 100, "--seed-count must be between 1 and 100.");
  assert.ok(Number.isInteger(optionsValue.turns) && optionsValue.turns >= 1 && optionsValue.turns <= 100, "--turns must be between 1 and 100.");
  assert.ok(optionsValue.seedStart + optionsValue.seedCount <= 0x1_0000_0000, "Requested seeds must fit in an unsigned 32-bit integer.");
  return optionsValue;
}
