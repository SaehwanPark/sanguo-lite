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
const outputDirectory = resolve(root, "artifacts/simulation-audit/p3a-3-cooperation");
const version = await readFile(resolve(root, "VERSION"), "utf8").then((value) => value.trim());
const client = new Client({ name: "sanguo-lite-p3a-cooperation-audit", version });
const transport = new StdioClientTransport({
  command: process.execPath,
  args: ["dist/packages/mcp/src/server.js"],
  cwd: root,
  env: trustedMcpAuditEnv(),
  stderr: "pipe",
});
transport.stderr?.on("data", (chunk) => process.stderr.write(`MCP server: ${chunk.toString()}`));
await mkdir(resolve(outputDirectory, "replays"), { recursive: true });

const cases = [
  {
    scenarioId: "scen_red_cliffs_realm_208",
    seed: 14_300,
    requesterFactionId: "fac_liu_bei",
    providerFactionId: "fac_sun_quan",
    targetFactionId: "fac_cao",
    requesterTargetCityId: "city_xiangyang",
    intervention: "player requests and marches; allied AI accepts and marches on another front",
  },
  {
    scenarioId: "scen_coalition_realm_190",
    seed: 14_301,
    requesterFactionId: "fac_sun_jian",
    providerFactionId: "fac_yuan_shu",
    targetFactionId: "fac_liu_biao",
    requesterTargetCityId: "city_guiyang",
    intervention: "scripted player request; allied AI marches first; player then starts its separate-front battle",
  },
];

const runs = [];
let auditError;
try {
  await client.connect(transport);
  const available = await callTool("list_scenarios");
  for (const scenario of cases) {
    assert.ok(available.some(({ id }) => id === scenario.scenarioId), `MCP does not expose ${scenario.scenarioId}.`);
    const run = await simulatePositive(scenario, true);
    runs.push(run);
    process.stdout.write(`${run.scenarioId} seed ${run.seed}: ${run.finalStatus}, fronts ${run.fronts.join(" / ")}, replay ok\n`);
  }
  const denied = await simulateUnalliedRequest();
  runs.push(denied);
  process.stdout.write(`${denied.scenarioId} seed ${denied.seed}: unallied request rejected, replay ok\n`);

  const repeated = await simulatePositive(cases[0], false);
  const first = runs[0];
  assert.equal(repeated.replaySha256, first.replaySha256, "The same campaign, seed, and interventions produced a different replay.");
  const report = {
    formatVersion: 1,
    title: "P3A-3 separate-front cooperation MCP audit",
    applicationVersion: version,
    method: "The audit uses real campaign states through MCP. Eligible allied pairs request cooperation, allow the provider AI to accept and act, then issue a legal requester march to the recorded front. A Guandu hostile-pair case verifies that ineligible cooperation is rejected without cost. Every compact replay is audited by MCP; Red Cliffs is repeated with the same seed and commands for determinism.",
    requestCost: { gold: 200, diplomacyAction: 1 },
    summary: {
      campaignCount: runs.length,
      fulfilledOperations: runs.filter(({ finalStatus }) => finalStatus === "fulfilled").length,
      deniedIneligibleRequests: runs.filter(({ finalStatus }) => finalStatus === "rejected-unallied").length,
      replayAuditsPassed: runs.filter(({ replayAudit }) => replayAudit.matches).length,
      actualSeparateFrontPairs: runs.filter(({ fronts }) => Array.isArray(fronts) && fronts.length === 2).length,
    },
    deterministicRepeat: {
      scenarioId: first.scenarioId,
      seed: first.seed,
      firstSha256: first.replaySha256,
      repeatedSha256: repeated.replaySha256,
      matches: first.replaySha256 === repeated.replaySha256,
    },
    runs,
    limitations: [
      "The Guandu campaign begins without an allied pair able to make this operation, so it is used as an ineligible-request guard case rather than a successful operation case.",
      "The scripted cases verify legality, AI follow-through, replay determinism, and separate-front event recording. They do not measure organic cooperation request frequency or long-run campaign balance.",
      "Human review of whether each AI response and frontline choice feels strategically sensible remains a playtest follow-up.",
    ],
  };
  assert.equal(report.summary.fulfilledOperations, 2);
  assert.equal(report.summary.deniedIneligibleRequests, 1);
  assert.equal(report.summary.replayAuditsPassed, 3);
  assert.equal(report.summary.actualSeparateFrontPairs, 2);
  assert.equal(report.deterministicRepeat.matches, true);
  const reportPath = resolve(outputDirectory, "report.json");
  await writeFile(reportPath, `${JSON.stringify(report, null, 2)}\n`);
  process.stdout.write(`${JSON.stringify({ report: reportPath, ...report.summary, deterministicRepeat: report.deterministicRepeat }, null, 2)}\n`);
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

async function simulatePositive(scenario, writeReplay) {
  const created = await callTool("create_session", {
    scenarioId: scenario.scenarioId,
    seed: scenario.seed,
    activeFactionId: scenario.requesterFactionId,
  });
  const sessionId = created.sessionId;
  const initialState = created.state;
  assert.equal(initialState.cooperationRulesVersion, 1);
  const initialLegal = await callTool("list_legal_commands", { sessionId, factionId: scenario.requesterFactionId });
  assert.ok(initialLegal.some((command) => command.type === "march" && command.targetCityId === scenario.requesterTargetCityId),
    `${scenario.scenarioId} does not have the scripted requester front at the start.`);
  const beforeGold = initialState.factions[scenario.requesterFactionId].gold;
  const beforeTroops = Object.values(initialState.cities)
    .filter((city) => city.factionId === scenario.requesterFactionId)
    .reduce((total, city) => total + city.troops, 0);
  const operationId = `p3a3-${scenario.scenarioId}-${scenario.seed}`;
  const requested = await callTool("apply_command", { sessionId, command: {
    type: "requestCooperation",
    operationId,
    providerFactionId: scenario.providerFactionId,
    targetFactionId: scenario.targetFactionId,
    requesterTargetCityId: scenario.requesterTargetCityId,
  } });
  assert.equal(requested.outcome.ok, true, `${scenario.scenarioId} request failed: ${JSON.stringify(requested.outcome.error)}`);
  assert.equal(requested.state.cooperationOperations.find(({ operationId: id }) => id === operationId)?.status, "pending");
  assert.equal(requested.state.factions[scenario.requesterFactionId].gold, beforeGold - 200);
  assert.equal(Object.values(requested.state.cities).filter((city) => city.factionId === scenario.requesterFactionId)
    .reduce((total, city) => total + city.troops, 0), beforeTroops, "Requesting must not transfer or spend troops.");

  let state = await advanceAndSettle(sessionId, 1);
  let operation = state.cooperationOperations.find(({ operationId: id }) => id === operationId);
  assert.equal(operation?.status, "accepted", `${scenario.scenarioId} provider AI did not accept: ${JSON.stringify(operation)}`);
  assert.ok(operation.providerTargetCityId);
  assert.notEqual(operation.providerTargetCityId, operation.requesterTargetCityId);

  if (operation.requesterBattleId === undefined) {
    const legal = await callTool("list_legal_commands", { sessionId, factionId: scenario.requesterFactionId });
    const march = legal.filter((command) => command.type === "march" && command.targetCityId === scenario.requesterTargetCityId)
      .sort((left, right) => left.troops - right.troops || left.sourceCityId.localeCompare(right.sourceCityId))[0];
    assert.ok(march, `${scenario.scenarioId} no longer has the requester's exact target march.`);
    const applied = await callTool("apply_command", { sessionId, command: march, playerBattleAutomation: true });
    assert.equal(applied.outcome.ok, true, `${scenario.scenarioId} scripted march failed: ${JSON.stringify(applied.outcome.error)}`);
    state = await settlePrompts(sessionId, applied.state);
  }

  for (let month = 0; month < 2; month += 1) {
    operation = state.cooperationOperations.find(({ operationId: id }) => id === operationId);
    if (operation?.status === "fulfilled") break;
    assert.equal(operation?.status, "accepted", `${scenario.scenarioId} cooperation ended early: ${JSON.stringify(operation)}`);
    state = await advanceAndSettle(sessionId, 1);
  }
  operation = state.cooperationOperations.find(({ operationId: id }) => id === operationId);
  assert.equal(operation?.status, "fulfilled", `${scenario.scenarioId} did not record both real marches: ${JSON.stringify(operation)}`);
  const replayExport = await callTool("export_replay", { sessionId, compression: "gzip-base64", format: "compact" });
  const compressed = Buffer.from(replayExport.gzipBase64, "base64");
  const replay = JSON.parse(gunzipSync(compressed, { maxOutputLength: 50_000_000 }).toString("utf8"));
  const replayAudit = await callTool("audit_replay", { replayGzipBase64: replayExport.gzipBase64 });
  assert.equal(replayAudit.matches, true, `${scenario.scenarioId} replay mismatch: ${JSON.stringify(replayAudit.mismatch)}`);
  assert.equal(replay.snapshots.at(-1)?.afterCommandCount, replay.commands.length);
  const operationEvents = replay.domainEvents.filter(({ event }) => event.operationId === operationId).map(({ event }) => event);
  assert.deepEqual(operationEvents.map(({ type }) => type), ["cooperationRequested", "cooperationAccepted", "cooperationFulfilled"]);
  const requiredBattleIds = new Set([operation.requesterBattleId, operation.providerBattleId]);
  const battleEvents = replay.domainEvents.filter(({ event }) => event.type === "battleStarted" && requiredBattleIds.has(event.battleId));
  const fronts = [...battleEvents.map(({ event }) => event.targetCityId)].sort();
  assert.deepEqual(fronts, [operation.requesterTargetCityId, operation.providerTargetCityId].sort());
  const replaySha256 = createHash("sha256").update(compressed).digest("hex");
  const replayFile = `replays/${scenario.scenarioId}-seed-${scenario.seed}.json.gz`;
  if (writeReplay) await writeFile(resolve(outputDirectory, replayFile), compressed);
  return {
    scenarioId: scenario.scenarioId,
    seed: scenario.seed,
    requesterFactionId: scenario.requesterFactionId,
    providerFactionId: scenario.providerFactionId,
    targetFactionId: scenario.targetFactionId,
    operationId,
    intervention: scenario.intervention,
    status: operation.status,
    finalStatus: operation.status,
    requestedAtMonth: operation.requestedAtMonth,
    closedAtMonth: operation.closedAtMonth,
    requesterTargetCityId: operation.requesterTargetCityId,
    providerTargetCityId: operation.providerTargetCityId,
    requesterBattleId: operation.requesterBattleId,
    providerBattleId: operation.providerBattleId,
    fronts,
    operationEvents,
    replayAudit: summarizeReplayAudit(replayAudit),
    replayCommands: replay.commands.length,
    replaySha256,
    ...(writeReplay ? { replayFile } : {}),
  };
}

async function simulateUnalliedRequest() {
  const scenarioId = "scen_guandu_realm_200";
  const seed = 14_302;
  const requesterFactionId = "fac_cao";
  const providerFactionId = "fac_yuan";
  const created = await callTool("create_session", { scenarioId, seed, activeFactionId: requesterFactionId });
  const operationId = `p3a3-${scenarioId}-${seed}-denied`;
  const beforeGold = created.state.factions[requesterFactionId].gold;
  const result = await callTool("apply_command", { sessionId: created.sessionId, command: {
    type: "requestCooperation",
    operationId,
    providerFactionId,
    targetFactionId: "fac_liu_bei",
    requesterTargetCityId: "city_xiapi",
  } });
  assert.equal(result.outcome.ok, false);
  assert.deepEqual(result.outcome.error, { code: "cooperation-request-unavailable", reason: "relationship" });
  assert.equal(result.state.factions[requesterFactionId].gold, beforeGold);
  assert.deepEqual(result.state.cooperationOperations ?? [], []);
  const replayExport = await callTool("export_replay", { sessionId: created.sessionId, compression: "gzip-base64", format: "compact" });
  const compressed = Buffer.from(replayExport.gzipBase64, "base64");
  const replayAudit = await callTool("audit_replay", { replayGzipBase64: replayExport.gzipBase64 });
  assert.equal(replayAudit.matches, true);
  const replaySha256 = createHash("sha256").update(compressed).digest("hex");
  const replayFile = `replays/${scenarioId}-seed-${seed}-denied.json.gz`;
  await writeFile(resolve(outputDirectory, replayFile), compressed);
  return {
    scenarioId,
    seed,
    requesterFactionId,
    providerFactionId,
    targetFactionId: "fac_liu_bei",
    operationId,
    status: "rejected-unallied",
    finalStatus: "rejected-unallied",
    requestError: result.outcome.error,
    replayAudit: summarizeReplayAudit(replayAudit),
    replaySha256,
    replayFile,
  };
}

async function advanceAndSettle(sessionId, turns) {
  const result = await callTool("advance_turns", { sessionId, turns, aiPolicy: "auto" });
  assert.ok(result.turnsAdvanced > 0, `No turn advanced in session ${sessionId}.`);
  return settlePrompts(sessionId, result.state);
}

async function settlePrompts(sessionId, initialState) {
  let state = initialState;
  for (let guard = 0; guard < 1_000; guard += 1) {
    if (state.phase === "event") {
      const event = state.events.find(({ id }) => id === state.pendingEventId);
      assert.ok(event, `Missing event ${state.pendingEventId}.`);
      const legal = await callTool("list_legal_commands", { sessionId, factionId: state.activeFactionId });
      const choice = event.choices.find(({ id, costsRequired }) => costsRequired !== true
        && legal.some((command) => command.type === "chooseEvent" && command.choiceId === id))
        ?? event.choices.find(({ id }) => legal.some((command) => command.type === "chooseEvent" && command.choiceId === id));
      assert.ok(choice, `No legal event choice for ${event.id}.`);
      const response = await callTool("apply_command", { sessionId, command: { type: "chooseEvent", choiceId: choice.id } });
      assert.equal(response.outcome.ok, true, `Could not resolve event ${event.id}.`);
      state = response.state;
      continue;
    }
    if (state.phase === "battle") {
      const factionId = state.battle.activeFactionId;
      const legal = await callTool("list_legal_commands", { sessionId, factionId });
      const command = state.battle.formation?.control === "pending"
        ? legal.find((candidate) => candidate.type === "setBattleControl" && candidate.control === "automatic")
        : legal.find((candidate) => candidate.type === "delegateBattle") ?? legal.find((candidate) => candidate.type === "endBattleTurn");
      assert.ok(command, `No automatic battle command for ${factionId}.`);
      const response = await callTool("apply_command", { sessionId, command, playerBattleAutomation: true });
      assert.equal(response.outcome.ok, true, `Automatic battle action ${command.type} failed.`);
      state = response.state;
      continue;
    }
    if (state.pendingDecision !== null && state.pendingDecision !== undefined) {
      const choice = state.pendingDecision.kind === "prisoners" ? "release"
        : state.pendingDecision.choices !== undefined ? "delegate" : "approve";
      const response = await callTool("apply_command", { sessionId, command: { type: "advisorDecision", choice } });
      assert.equal(response.outcome.ok, true, `Could not resolve adviser decision ${choice}.`);
      state = response.state;
      continue;
    }
    return state;
  }
  throw new Error(`Prompt resolution exceeded 1,000 actions in ${sessionId}.`);
}

async function callTool(name, args = {}) {
  const result = await client.callTool({ name, arguments: args });
  const text = result.content.filter((block) => block.type === "text").map((block) => block.text).join("\n");
  const value = text.length === 0 ? null : JSON.parse(text);
  if (result.isError === true) throw new Error(`MCP tool ${name} failed: ${JSON.stringify(value?.error ?? text)}`);
  return value;
}

function summarizeReplayAudit(result) {
  return { matches: result.matches, commandsReplayed: result.commandsReplayed, mismatch: result.mismatch ?? null };
}
