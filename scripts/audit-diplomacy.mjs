import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { trustedMcpAuditEnv } from "./lib/trusted-mcp-audit-env.mjs";
import { nextOpponentBattleCommand } from "../dist/packages/core/src/automation.js";

const root = resolve(fileURLToPath(new URL("..", import.meta.url)));
const defaults = {
  seedStart: 9_100,
  seedCount: 3,
  turns: 36,
  output: "artifacts/simulation-audit/diplomacy/latest",
};
const options = parseOptions(process.argv.slice(2), defaults);
const scenarios = [
  { id: "scen_coalition_realm_190", activeFactionId: "fac_cao" },
  { id: "scen_guandu_200", activeFactionId: "fac_cao" },
  { id: "scen_guandu_realm_200", activeFactionId: "fac_cao" },
  { id: "scen_red_cliffs_realm_208", activeFactionId: "fac_cao" },
];
const outputDirectory = resolve(root, options.output);
const version = await readFile(resolve(root, "VERSION"), "utf8").then((value) => value.trim());
const gitCommit = execFileSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" }).trim();
const auditScriptSha256 = sha256(await readFile(fileURLToPath(import.meta.url)));
const diplomacyEventTypes = [
  "diplomacySucceeded", "diplomacyFailed", "hostilityDeclared", "allianceCancelled", "truceExpired",
];
const diplomacyCommandTypes = ["negotiate", "declareHostility", "breakAlliance"];
const client = new Client({ name: "sanguo-lite-diplomacy-audit", version });
const transport = new StdioClientTransport({
  command: process.execPath,
  args: ["dist/packages/mcp/src/server.js"],
  cwd: root,
  env: trustedMcpAuditEnv(),
  stderr: "pipe",
});
transport.stderr?.on("data", (chunk) => process.stderr.write(`MCP server: ${chunk.toString()}`));
await mkdir(resolve(outputDirectory, "replays"), { recursive: true });

const sessions = [];
try {
  await client.connect(transport);
  const availableScenarios = await callTool("list_scenarios");
  for (const scenario of scenarios) {
    assert.ok(availableScenarios.some(({ id }) => id === scenario.id), `MCP does not expose ${scenario.id}.`);
  }
  for (const scenario of scenarios) {
    for (let offset = 0; offset < options.seedCount; offset += 1) {
      sessions.push(await simulateSession(scenario, options.seedStart + offset));
    }
  }
} finally {
  await client.close();
}

const diplomacyEventCounts = countBy(sessions.flatMap(({ diplomacyEvents }) => diplomacyEvents), ({ type }) => type);
const report = {
  formatVersion: 1,
  generatedAt: new Date().toISOString(),
  applicationVersion: version,
  gitCommit,
  auditScriptSha256,
  requestedMonths: options.turns,
  seedStart: options.seedStart,
  seedCountPerScenario: options.seedCount,
  scenarios: sessions.map(({ scenarioId, scenarioDigest }) => ({ scenarioId, scenarioDigest }))
    .filter((scenario, index, all) => all.findIndex((candidate) => candidate.scenarioId === scenario.scenarioId) === index),
  policy: "MCP auto-turn policy controls every faction. Realm scenarios use the initialized Cao Cao advisor when active; battles use the game automation policy.",
  criteria: {
    negotiations: "Count truce/alliance attempts, outcomes and success chances by objective and faction.",
    strategicImpact: "Track relation changes, truce expirations, battles and city captures across monthly snapshots.",
    replayability: "Each compressed replay is audited through MCP and stores seed, commands, events and snapshots.",
    limitation: "Rule-based automated play is a balance signal, not a substitute for human play experience.",
  },
  summary: {
    sessionCount: sessions.length,
    replayAuditsPassed: sessions.filter(({ replayAudit }) => replayAudit.matches).length,
    totalDiplomacyEvents: sessions.reduce((total, { diplomacyEvents }) => total + diplomacyEvents.length, 0),
    diplomacyEventCounts: Object.fromEntries(diplomacyEventTypes.map((type) => [type, diplomacyEventCounts[type] ?? 0])),
    totalBattles: sessions.reduce((total, { battles }) => total + battles.length, 0),
    totalCityCaptures: sessions.reduce((total, { captures }) => total + captures.length, 0),
  },
  sessions,
};
const reportPath = resolve(outputDirectory, "report.json");
await writeFile(reportPath, `${JSON.stringify(report, null, 2)}\n`);
process.stdout.write(`${JSON.stringify({ report: reportPath, ...report.summary }, null, 2)}\n`);

async function simulateSession({ id: scenarioId, activeFactionId }, seed) {
  const created = await callTool("create_session", { scenarioId, seed, activeFactionId });
  const sessionId = created.sessionId;
  const initialState = created.state;
  const startMonth = monthNumber(initialState);
  let state = initialState;
  const monthlyStates = [{ month: startMonth, state }];
  let turnsAdvanced = 0;
  let closeGuard = 0;
  let actionCount = 0;

  while (state.phase !== "ended" && monthNumber(state) - startMonth < options.turns) {
    state = await settlePrompts(sessionId, state);
    if (state.phase === "ended") break;
    assert.equal(state.phase, "strategy", `Unexpected phase ${state.phase} in ${scenarioId}/${seed}.`);

    const before = monthNumber(state);
    const advanced = await callTool("advance_turns", { sessionId, turns: 1, aiPolicy: "auto" });
    turnsAdvanced += advanced.turnsAdvanced;
    state = advanced.state;
    state = await settlePrompts(sessionId, state);
    const currentMonth = monthNumber(state);
    if (currentMonth !== monthlyStates.at(-1).month) monthlyStates.push({ month: currentMonth, state });
    actionCount += 1;
    if (actionCount > options.turns * 100) throw new Error(`Session ${scenarioId}/${seed} exceeded its action limit.`);
    if (monthNumber(state) === before && state.phase === "strategy" && state.pendingDecision == null) {
      closeGuard += 1;
      assert.ok(closeGuard < 100, `Month close stalled in ${scenarioId}/${seed} at ${state.year}-${state.month}.`);
    } else {
      closeGuard = 0;
    }
  }

  const exported = await callTool("export_replay", { sessionId, compression: "gzip-base64", format: "compact" });
  const compressed = Buffer.from(exported.gzipBase64, "base64");
  const replayJson = gunzipSync(compressed, { maxOutputLength: 50_000_000 }).toString("utf8");
  const replay = JSON.parse(replayJson);
  const replayAudit = await callTool("audit_replay", { replayGzipBase64: exported.gzipBase64 });
  assert.equal(replayAudit.matches, true, `Replay audit failed for ${scenarioId}/${seed}: ${JSON.stringify(replayAudit.mismatch)}`);
  assert.equal(replay.snapshots.at(-1)?.afterCommandCount, replay.commands.length, `Compact replay checkpoint mismatch for ${scenarioId}/${seed}.`);

  const replayFile = `replays/${scenarioId}-seed-${seed}-cao.json.gz`;
  await writeFile(resolve(outputDirectory, replayFile), compressed);
  const diplomacyEvents = replay.domainEvents.filter(({ event }) => diplomacyEventTypes.includes(event.type))
    .map(({ commandIndex, event }) => ({ commandIndex, ...event }));
  const effectiveCommands = replay.commands.flatMap(({ command }) => command.type === "aiAction"
    ? [{ type: command.command.type, factionId: command.factionId }]
    : [command]);
  const monthlyDiplomacy = summarizeMonthlyDiplomacy(monthlyStates);
  const finalState = state;
  const row = {
    scenarioId,
    scenarioDigest: replay.scenarioDigest,
    activeFactionId,
    playerAdvisorAtStart: initialState.factions[activeFactionId]?.activeAdvisorId ?? null,
    seed,
    turnsAdvanced,
    finalMonth: { year: state.year, month: state.month, phase: state.phase },
    commandCount: replay.commands.length,
    eventCount: replay.domainEvents.length,
    actionCommandCounts: countBy(effectiveCommands, ({ type }) => type),
    diplomacyCommandCounts: countBy(effectiveCommands.filter(({ type }) => diplomacyCommandTypes.includes(type)), ({ type }) => type),
    diplomacyEvents,
    monthlyDiplomacy,
    initialRelations: summarizeRelations(initialState.diplomacy),
    finalRelations: summarizeRelations(finalState.diplomacy),
    battles: replay.domainEvents.filter(({ event }) => event.type === "battleResolved")
      .map(({ commandIndex, event }) => ({ commandIndex, ...event })),
    captures: replay.domainEvents.filter(({ event }) => event.type === "cityCaptured")
      .map(({ commandIndex, event }) => ({ commandIndex, ...event })),
    finalCitiesByFaction: countBy(Object.values(finalState.cities), ({ factionId: owner }) => owner),
    replay: replayFile,
    replaySha256: sha256(replayJson),
    replayGzipSha256: sha256(compressed),
    replayAudit,
  };
  process.stdout.write(`${scenarioId} seed ${seed}: ${row.diplomacyEvents.length} diplomatic events, ${row.battles.length} battles, replay ${replayAudit.matches ? "matches" : "mismatch"}\n`);
  return row;
}

async function settlePrompts(sessionId, currentState) {
  let state = currentState;
  for (let guard = 0; guard < 1_000; guard += 1) {
    if (state.phase === "battle") {
      const factionId = state.battle.activeFactionId;
      const legal = await callTool("list_legal_commands", { sessionId, factionId });
      const command = state.battle.formation?.control === "pending"
        ? legal.find((candidate) => candidate.type === "setBattleControl" && candidate.control === "automatic")
        : nextOpponentBattleCommand(state);
      const selected = command !== undefined && legal.some((candidate) => JSON.stringify(candidate) === JSON.stringify(command))
        ? command : legal.find((candidate) => candidate.type === "endBattleTurn") ?? legal[0];
      assert.ok(selected, `No legal battle command for ${factionId}.`);
      const result = await callTool("apply_command", { sessionId, command: selected, playerBattleAutomation: true });
      assert.equal(result.outcome.ok, true, `Battle command ${selected.type} failed.`);
      state = result.state;
      continue;
    }
    if (state.phase === "event") {
      const event = state.events.find(({ id }) => id === state.pendingEventId);
      assert.ok(event, `Missing pending event ${state.pendingEventId}.`);
      const factionId = state.activeFactionId;
      const legal = await callTool("list_legal_commands", { sessionId, factionId });
      const choice = event.choices.find(({ id, costsRequired }) => costsRequired !== true
        && legal.some((command) => command.type === "chooseEvent" && command.choiceId === id))
        ?? event.choices.find(({ id }) => legal.some((command) => command.type === "chooseEvent" && command.choiceId === id));
      assert.ok(choice, `No legal response for event ${event.id}.`);
      const result = await callTool("apply_command", { sessionId, command: { type: "chooseEvent", choiceId: choice.id } });
      assert.equal(result.outcome.ok, true, `Event response failed for ${event.id}.`);
      state = result.state;
      continue;
    }
    if (state.pendingDecision != null) {
      const choice = state.pendingDecision.kind === "prisoners" ? "release" : "approve";
      const result = await callTool("apply_command", { sessionId, command: { type: "advisorDecision", choice } });
      assert.equal(result.outcome.ok, true, `Advisor decision ${choice} failed.`);
      state = result.state;
      continue;
    }
    return state;
  }
  throw new Error(`Prompt resolution did not settle in session ${sessionId}.`);
}

async function callTool(name, args = {}) {
  const result = await client.callTool({ name, arguments: args });
  const text = result.content.filter((block) => block.type === "text").map((block) => block.text).join("\n");
  const value = text.length === 0 ? null : JSON.parse(text);
  if (result.isError === true || value?.error !== undefined) throw new Error(`MCP tool ${name} failed: ${value?.error ?? text}`);
  return value;
}

function summarizeMonthlyDiplomacy(snapshots) {
  return snapshots.map(({ month, state }) => ({
    month,
    relations: summarizeRelations(state.diplomacy),
    citiesByFaction: countBy(Object.values(state.cities), ({ factionId }) => factionId),
  }));
}

function summarizeRelations(relations) {
  return Object.fromEntries(["hostile", "neutral", "allied"].map((status) => [
    status, relations.filter((relation) => relation.status === status).length,
  ]));
}

function countBy(items, key) {
  return Object.fromEntries([...items.reduce((counts, item) => {
    const label = key(item);
    counts.set(label, (counts.get(label) ?? 0) + 1);
    return counts;
  }, new Map()).entries()].sort(([left], [right]) => String(left).localeCompare(String(right))));
}

function monthNumber(state) {
  return state.year * 12 + state.month;
}

function sha256(value) {
  return createHash("sha256").update(value).digest("hex");
}

function parseOptions(args, initial) {
  const options = { ...initial };
  const keys = { "--seed-start": "seedStart", "--seed-count": "seedCount", "--turns": "turns", "--output": "output" };
  for (let index = 0; index < args.length; index += 1) {
    const argument = args[index];
    if (argument === "--help") {
      process.stdout.write("Usage: node scripts/audit-diplomacy.mjs [--seed-start N] [--seed-count N] [--turns N] [--output PATH]\n");
      process.exit(0);
    }
    const key = keys[argument];
    assert.ok(key !== undefined, `Unknown argument ${argument}.`);
    const value = args[index + 1];
    assert.ok(value !== undefined, `Missing value for ${argument}.`);
    options[key] = key === "output" ? value : Number(value);
    index += 1;
  }
  assert.ok(Number.isInteger(options.seedStart) && options.seedStart >= 0, "--seed-start must be a non-negative integer.");
  assert.ok(Number.isInteger(options.seedCount) && options.seedCount >= 1 && options.seedCount <= 100, "--seed-count must be between 1 and 100.");
  assert.ok(Number.isInteger(options.turns) && options.turns >= 1 && options.turns <= 100, "--turns must be between 1 and 100.");
  assert.ok(options.seedStart + options.seedCount <= 0x1_0000_0000, "Requested seeds must fit in an unsigned 32-bit integer.");
  return options;
}
