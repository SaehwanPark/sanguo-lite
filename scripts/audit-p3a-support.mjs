import assert from "node:assert/strict";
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
const options = parseOptions(process.argv.slice(2));
const scenarios = [
  { scenarioId: "scen_coalition_realm_190", requesterFactionId: "fac_cao", providerFactionId: "fac_yuan", expectedAvailable: true },
  { scenarioId: "scen_red_cliffs_realm_208", requesterFactionId: "fac_liu_bei", providerFactionId: "fac_sun_quan", expectedAvailable: true },
  { scenarioId: "scen_guandu_realm_200", requesterFactionId: "fac_cao", providerFactionId: "fac_yuan", expectedAvailable: false },
];
const amounts = { gold: 250, food: 2_500 };
const outputDirectory = resolve(root, options.output);
const version = await readFile(resolve(root, "VERSION"), "utf8").then((value) => value.trim());
const client = new Client({ name: "sanguo-lite-p3a-support-audit", version });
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
let repeatTarget;
let repeat;
let auditError;
try {
  await client.connect(transport);
  const availableScenarios = await callTool("list_scenarios");
  for (const scenario of scenarios) {
    assert.ok(availableScenarios.some(({ id }) => id === scenario.scenarioId), `MCP does not expose ${scenario.scenarioId}.`);
    for (let offset = 0; offset < options.seedCount; offset += 1) {
      const run = await simulate(scenario, options.seedStart + offset, true);
      runs.push(run);
      process.stdout.write(`${run.scenarioId} seed ${run.seed}: ${run.finalStatus}, ${run.supportEventCounts.supportFulfilled ?? 0} fulfilled, replay ${run.replayAudit.matches ? "ok" : "mismatch"}\n`);
    }
  }
  repeatTarget = runs.find((run) => run.expectedAvailable);
  repeat = await simulate(scenarios.find(({ scenarioId }) => scenarioId === repeatTarget.scenarioId), repeatTarget.seed, false);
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

assert.equal(repeat.replaySha256, repeatTarget.replaySha256, "The same support scenario and seed produced a different replay.");
const report = {
  formatVersion: 1,
  title: "P3A-2 support contract MCP audit",
  applicationVersion: version,
  requestedMonths: options.maxMonths,
  seedStart: options.seedStart,
  seedCountPerScenario: options.seedCount,
  request: amounts,
  method: "For two scenarios with an eligible allied pair, a player command requests support and MCP automatic turns let the provider AI accept and fulfill it. Guandu verifies a hostile adjacent pair is rejected. Every compact replay is audited through MCP; one successful seed is repeated to compare replay hashes.",
  deterministicRepeat: {
    scenarioId: repeatTarget.scenarioId,
    seed: repeatTarget.seed,
    firstSha256: repeatTarget.replaySha256,
    repeatedSha256: repeat.replaySha256,
    matches: repeat.replaySha256 === repeatTarget.replaySha256,
  },
  summary: {
    sessionCount: runs.length,
    replayAuditsPassed: runs.filter(({ replayAudit }) => replayAudit.matches).length,
    successfulRequests: runs.filter(({ expectedAvailable, finalStatus }) => expectedAvailable && finalStatus === "fulfilled").length,
    hostileRequestsRejected: runs.filter(({ expectedAvailable, finalStatus }) => !expectedAvailable && finalStatus === "rejected").length,
    supportEventCounts: countBy(runs.flatMap(({ supportEvents }) => supportEvents), ({ type }) => type),
  },
  runs,
  limitations: [
    "The scripted request is used to verify provider AI response and transfer across the eligible campaign fixtures; it does not measure organic request frequency or campaign balance.",
    "The Guandu case verifies the hostile relationship guard. It does not turn an initially hostile faction pair into a support-eligible relationship.",
    "Human judgments about whether the AI should accept or request a particular package remain a follow-up play review.",
  ],
};
const reportPath = resolve(outputDirectory, "report.json");
await writeFile(reportPath, `${JSON.stringify(report, null, 2)}\n`);
process.stdout.write(`${JSON.stringify({ report: reportPath, ...report.summary, deterministicRepeat: report.deterministicRepeat }, null, 2)}\n`);

async function simulate(scenario, seed, writeReplay) {
  const created = await callTool("create_session", {
    scenarioId: scenario.scenarioId,
    seed,
    activeFactionId: scenario.requesterFactionId,
  });
  const sessionId = created.sessionId;
  const initialState = created.state;
  const preview = await callTool("preview_support_request", {
    sessionId,
    providerFactionId: scenario.providerFactionId,
    ...amounts,
  });
  assert.equal(preview.available, scenario.expectedAvailable,
    `${scenario.scenarioId}/${seed} preview mismatch: ${JSON.stringify(preview.error)}`);

  const requestId = `p3a2-${scenario.scenarioId}-${seed}`;
  const requested = await callTool("apply_command", { sessionId, command: {
    type: "requestSupport", requestId, providerFactionId: scenario.providerFactionId, ...amounts,
  } });
  assert.equal(requested.outcome.ok, scenario.expectedAvailable,
    `${scenario.scenarioId}/${seed} request outcome mismatch: ${JSON.stringify(requested.outcome)}`);

  let state = requested.state;
  if (scenario.expectedAvailable) {
    for (let month = 0; month < options.maxMonths && state.phase !== "ended"; month += 1) {
      state = await settlePrompts(sessionId, state);
      if (state.phase !== "strategy") break;
      const advanced = await callTool("advance_turns", { sessionId, turns: 1, aiPolicy: "auto" });
      state = await settlePrompts(sessionId, advanced.state);
      if (state.supportContracts?.find(({ requestId: id }) => id === requestId)?.status === "fulfilled") break;
    }
  }

  const contract = state.supportContracts?.find(({ requestId: id }) => id === requestId);
  const finalStatus = contract?.status ?? (scenario.expectedAvailable ? "missing" : "rejected");
  if (scenario.expectedAvailable) assert.equal(finalStatus, "fulfilled", `${scenario.scenarioId}/${seed} did not fulfill within ${options.maxMonths} months.`);
  else assert.equal(finalStatus, "rejected");

  const exported = await callTool("export_replay", { sessionId, compression: "gzip-base64", format: "compact" });
  const compressed = Buffer.from(exported.gzipBase64, "base64");
  const replay = JSON.parse(gunzipSync(compressed, { maxOutputLength: 50_000_000 }).toString("utf8"));
  const replayAudit = await callTool("audit_replay", { replayGzipBase64: exported.gzipBase64 });
  assert.equal(replayAudit.matches, true, `${scenario.scenarioId}/${seed} replay mismatch: ${JSON.stringify(replayAudit.mismatch)}`);
  assert.equal(replay.snapshots.at(-1)?.afterCommandCount, replay.commands.length);
  const supportEvents = replay.domainEvents.filter(({ event }) => event.requestId === requestId).map(({ event }) => event);
  const supportEventCounts = countBy(supportEvents, ({ type }) => type);
  if (scenario.expectedAvailable) {
    assert.equal(supportEventCounts.supportRequested, 1);
    assert.equal(supportEventCounts.supportAccepted, 1);
    assert.equal(supportEventCounts.supportFulfilled, 1);
    const transfer = supportEvents.find(({ type }) => type === "supportFulfilled");
    assert.deepEqual({ gold: transfer.gold, food: transfer.food, debtAdded: transfer.debtAdded }, {
      ...amounts, debtAdded: amounts.gold + amounts.food / 10,
    });
  } else {
    assert.equal(supportEvents.length, 0);
    assert.equal(requested.outcome.error.code, "support-request-unavailable");
  }

  const replaySha256 = createHash("sha256").update(compressed).digest("hex");
  const replayFile = `replays/${scenario.scenarioId}-seed-${seed}-${scenario.requesterFactionId}.json.gz`;
  if (writeReplay) await writeFile(resolve(outputDirectory, replayFile), compressed);
  return {
    scenarioId: scenario.scenarioId,
    requesterFactionId: scenario.requesterFactionId,
    providerFactionId: scenario.providerFactionId,
    expectedAvailable: scenario.expectedAvailable,
    seed,
    requestId,
    amounts,
    finalStatus,
    completedMonth: state.supportContracts?.find(({ requestId: id }) => id === requestId)?.closedAtMonth ?? null,
    supportEvents,
    supportEventCounts,
    replayAudit,
    replayCommands: replay.commands.length,
    replaySha256,
    ...(writeReplay ? { replayFile } : {}),
    initialProviderResources: {
      gold: initialState.factions[scenario.providerFactionId]?.gold ?? null,
      food: initialState.factions[scenario.providerFactionId]?.food ?? null,
    },
    finalDebts: state.supportDebts ?? [],
  };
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
      const legal = await callTool("list_legal_commands", { sessionId, factionId: state.activeFactionId });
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
  if (result.isError === true) throw new Error(`MCP tool ${name} failed: ${JSON.stringify(value?.error ?? text)}`);
  return value;
}

function countBy(items, key) {
  return Object.fromEntries([...items.reduce((counts, item) => {
    const label = key(item);
    counts.set(label, (counts.get(label) ?? 0) + 1);
    return counts;
  }, new Map()).entries()].sort(([left], [right]) => String(left).localeCompare(String(right))));
}

function parseOptions(args) {
  const options = { maxMonths: 3, seedStart: 14_300, seedCount: 3, output: "artifacts/simulation-audit/p3a-2-support" };
  for (const argument of args) {
    const [name, value] = argument.replace(/^--/, "").split("=", 2);
    if (name === "max-months" || name === "seed-start" || name === "seed-count" || name === "output") {
      options[name.replace(/-([a-z])/g, (_, letter) => letter.toUpperCase())] = name === "output" ? value : Number(value);
    } else {
      throw new Error(`Unknown argument ${argument}`);
    }
  }
  assert.ok(Number.isInteger(options.maxMonths) && options.maxMonths >= 1 && options.maxMonths <= 12);
  assert.ok(Number.isInteger(options.seedStart) && options.seedStart >= 0 && options.seedStart + options.seedCount <= 0x1_0000_0000);
  assert.ok(Number.isInteger(options.seedCount) && options.seedCount >= 1 && options.seedCount <= 10);
  return options;
}
