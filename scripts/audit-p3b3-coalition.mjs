import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync, gzipSync } from "node:zlib";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { trustedMcpAuditEnv } from "./lib/trusted-mcp-audit-env.mjs";
import { antiHegemonyAcceptanceScore, listLegalCommands, stepGame } from "../dist/packages/core/src/game.js";
import { ANTI_HEGEMONY_CONFIG } from "../dist/packages/core/src/anti-hegemony-config.js";
import { isAntiHegemonyNonAggressionActive } from "../dist/packages/core/src/anti-hegemony-contracts.js";
import { beginMonthClose, nextMonthCommand } from "../dist/packages/core/src/automation.js";
import { createRng } from "../dist/packages/core/src/rng.js";
import { replayStepOptions } from "../dist/packages/core/src/replay.js";
import { readCampaignCatalog } from "../dist/packages/data/src/catalog-node.js";

const root = resolve(fileURLToPath(new URL("..", import.meta.url)));
const options = parseOptions(process.argv.slice(2));
const outputDirectory = resolve(root, options.output);
const version = await readFile(resolve(root, "VERSION"), "utf8").then((value) => value.trim());
const catalog = await readCampaignCatalog();
const cases = [
  {
    id: "guandu-yuan-liu-bei",
    scenarioId: "scen_guandu_realm_200",
    proposerFactionId: "fac_yuan",
    inviteeFactionId: "fac_liu_bei",
    targetFactionId: "fac_cao",
    context: "A nearby realm responds to a shared threat in the Guandu campaign.",
  },
  {
    id: "coalition-han-fu-tao-qian",
    scenarioId: "scen_coalition_realm_190",
    proposerFactionId: "fac_han_fu",
    inviteeFactionId: "fac_tao_qian",
    targetFactionId: "fac_cao",
    context: "A cautious invitee rejects a low-score invitation in the Coalition campaign.",
  },
  {
    id: "red-cliffs-sun-quan-liu-bei",
    scenarioId: "scen_red_cliffs_realm_208",
    proposerFactionId: "fac_sun_quan",
    inviteeFactionId: "fac_liu_bei",
    targetFactionId: "fac_cao",
    context: "A strongly threatened invitee accepts in the Red Cliffs campaign.",
  },
];

await mkdir(resolve(outputDirectory, "replays"), { recursive: true });
const client = new Client({ name: "sanguo-lite-p3b3-coalition-audit", version });
const transport = new StdioClientTransport({
  command: process.execPath,
  args: ["dist/packages/mcp/src/server.js"],
  cwd: root,
  env: trustedMcpAuditEnv(),
  stderr: "pipe",
});
transport.stderr?.on("data", (chunk) => process.stderr.write("MCP server: " + chunk.toString()));

const runs = [];
let deterministicRepeat = null;
let auditError;
try {
  await client.connect(transport);
  for (const auditCase of cases) {
    for (let offset = 0; offset < options.seedCount; offset += 1) {
      const seed = options.seedStart + offset;
      const run = await simulate(auditCase, seed, true);
      runs.push(run);
      process.stdout.write(auditCase.id + " seed " + seed + ": " + run.response
        + ", score " + run.acceptanceScore + ", replay ok\n");
    }
  }
  if (options.verifyReplay) {
    const first = runs[0];
    const repeated = await simulate(cases[0], first.seed, false);
    assert.equal(repeated.replaySha256, first.replaySha256, "The same case and seed produced a different replay.");
    deterministicRepeat = { caseId: first.caseId, seed: first.seed, replaySha256: repeated.replaySha256, matches: true };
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

const report = {
  formatVersion: 1,
  title: "P3B-3 anti-hegemony coalition MCP audit",
  applicationVersion: version,
  cli: "node scripts/audit-p3b3-coalition.mjs --seed-start=" + options.seedStart
    + " --seed-count=" + options.seedCount + (options.verifyReplay ? " --verify-replay" : ""),
  ruleContract: {
    hegemonThreatThreshold: ANTI_HEGEMONY_CONFIG.hegemonThreshold,
    maximumTargetDistanceHops: ANTI_HEGEMONY_CONFIG.maximumTargetDistanceHops,
    invitationExpiresAfterMonths: ANTI_HEGEMONY_CONFIG.invitationExpiresAfterMonths,
    coalitionDurationMonths: ANTI_HEGEMONY_CONFIG.coalitionDurationMonths,
    aiAcceptanceThreshold: ANTI_HEGEMONY_CONFIG.aiAcceptanceThreshold,
    invitationOutcome: "The production AI selector accepts at or above the configured score and rejects below it.",
  },
  summary: {
    runs: runs.length,
    accepted: runs.filter((run) => run.response === "accepted").length,
    rejected: runs.filter((run) => run.response === "rejected").length,
    replayAuditsPassed: runs.filter((run) => run.replayAudit.matches).length,
  },
  deterministicRepeat,
  cases: runs,
  limitations: [
    "The audit runs one scripted invitation per campaign and starts the AI turn at the invitee so unrelated earlier commands cannot change eligibility.",
    "It verifies the production legal-command and AI-selection functions through MCP replay audit; it does not measure organic proposal frequency or long-horizon campaign balance.",
    "Pairwise diplomacy, member hostility, renewal, elimination, expiry, and duplicate-support edge cases remain covered by focused core contract tests.",
  ],
};
const reportPath = resolve(outputDirectory, "report.json");
await writeFile(reportPath, JSON.stringify(report, null, 2) + "\n");
process.stdout.write(JSON.stringify({ report: reportPath, ...report.summary, deterministicRepeat }, null, 2) + "\n");

async function simulate(auditCase, seed, writeReplay) {
  const scenario = catalog.get(auditCase.scenarioId)?.scenario;
  assert.ok(scenario, "Unknown audit scenario: " + auditCase.scenarioId);
  const created = await callTool(client, "create_session", {
    scenarioId: auditCase.scenarioId,
    seed,
    activeFactionId: auditCase.targetFactionId,
  });
  assert.equal(created.state.antiHegemonyRulesVersion, 1);
  assert.deepEqual(created.state.antiHegemonyInvitations, []);

  const exported = await callTool(client, "export_replay", {
    sessionId: created.sessionId,
    compression: "gzip-base64",
    format: "full",
  });
  const replay = JSON.parse(gunzipSync(Buffer.from(exported.gzipBase64, "base64"),
    { maxOutputLength: 50_000_000 }).toString("utf8"));
  assert.equal(replay.antiHegemonyRulesVersion, 1);
  assert.equal(replay.scenarioId, auditCase.scenarioId);
  let state = replay.snapshots[0].state;
  let rng = replay.snapshots[0].rng;
  const originalDiplomacy = JSON.stringify(state.diplomacy);
  const replayCommands = [];
  const replayEvents = [];
  const replaySnapshots = [replay.snapshots[0]];
  const rules = replayStepOptions(replay);

  const candidateState = { ...state, activeFactionId: auditCase.proposerFactionId };
  const legal = listLegalCommands(candidateState, auditCase.proposerFactionId);
  assert.ok(legal.some((command) => command.type === "inviteAntiHegemony"
    && command.inviteeFactionId === auditCase.inviteeFactionId && command.targetFactionId === auditCase.targetFactionId),
  auditCase.id + " is missing the expected legal invitation.");

  let commandIndex = 0;
  const apply = (command) => {
    const outcome = stepGame(state, command, rng, rules);
    assert.equal(outcome.ok, true, JSON.stringify(outcome.error));
    replayCommands.push({ index: commandIndex, command, outcome: { ok: true } });
    replayEvents.push(...outcome.events.map((event) => ({ commandIndex, event })));
    state = outcome.nextState;
    rng = outcome.nextRng;
    replaySnapshots.push({ afterCommandCount: commandIndex + 1, state, rng });
    commandIndex += 1;
    return outcome;
  };

  const month = state.year * 12 + state.month;
  const invitationId = "p3b3-" + auditCase.id + "-" + seed;
  apply({
    type: "aiAction",
    factionId: auditCase.proposerFactionId,
    command: {
      type: "inviteAntiHegemony",
      invitationId,
      inviteeFactionId: auditCase.inviteeFactionId,
      targetFactionId: auditCase.targetFactionId,
    },
  });
  const invitation = state.antiHegemonyInvitations.find((item) => item.invitationId === invitationId);
  assert.ok(invitation);
  assert.equal(invitation.status, "pending");
  assert.equal(invitation.responseDueMonth, month + ANTI_HEGEMONY_CONFIG.invitationExpiresAfterMonths);

  const acceptanceScore = antiHegemonyAcceptanceScore(state, auditCase.inviteeFactionId,
    auditCase.targetFactionId, auditCase.proposerFactionId);
  const expectedResponse = acceptanceScore >= ANTI_HEGEMONY_CONFIG.aiAcceptanceThreshold ? "accept" : "reject";
  const aiFactions = Object.values(state.factions).map((faction) => faction.id)
    .sort().filter((factionId) => factionId !== state.playerFactionId);
  const inviteeIndex = aiFactions.indexOf(auditCase.inviteeFactionId);
  assert.ok(inviteeIndex >= 0, "The invitee must be controlled by the AI during this audit.");
  const selection = nextMonthCommand(state, { ...beginMonthClose("auto", "automatic"), factionIndex: inviteeIndex });
  assert.equal(selection?.command.type, "aiAction");
  assert.equal(selection.command.factionId, auditCase.inviteeFactionId);
  assert.equal(selection.command.command.type, "respondAntiHegemonyInvitation");
  assert.equal(selection.command.command.invitationId, invitationId);
  assert.equal(selection.command.command.response, expectedResponse);
  apply(selection.command);

  const finalInvitation = state.antiHegemonyInvitations.find((item) => item.invitationId === invitationId);
  assert.equal(finalInvitation.status, expectedResponse === "accept" ? "accepted" : "rejected");
  assert.deepEqual(state.diplomacy, JSON.parse(originalDiplomacy), "Coalition participation must preserve pairwise diplomacy.");
  const coalition = state.antiHegemonyCoalitions.find((item) => item.coalitionId === invitation.coalitionId);
  if (expectedResponse === "accept") {
    assert.ok(coalition);
    assert.equal(coalition.status, "active");
    assert.deepEqual(coalition.memberFactionIds, [auditCase.proposerFactionId, auditCase.inviteeFactionId]);
    assert.equal(coalition.targetFactionId, auditCase.targetFactionId);
    assert.equal(coalition.expiresAtMonth, month + ANTI_HEGEMONY_CONFIG.coalitionDurationMonths);
    assert.equal(isAntiHegemonyNonAggressionActive(state, auditCase.proposerFactionId, auditCase.inviteeFactionId), true);
  } else {
    assert.equal(coalition, undefined);
    assert.equal(isAntiHegemonyNonAggressionActive(state, auditCase.proposerFactionId, auditCase.inviteeFactionId), false);
  }

  replay.commands = replayCommands;
  replay.domainEvents = replayEvents;
  replay.snapshots = replaySnapshots;
  const compressed = gzipSync(Buffer.from(JSON.stringify(replay), "utf8"));
  const replayAudit = await callTool(client, "audit_replay", { replayGzipBase64: compressed.toString("base64") });
  assert.equal(replayAudit.matches, true, auditCase.id + "/" + seed + " replay mismatch: " + JSON.stringify(replayAudit.mismatch));
  const replaySha256 = createHash("sha256").update(compressed).digest("hex");
  const replayFile = "replays/" + auditCase.id + "-seed-" + seed + ".json.gz";
  if (writeReplay) await writeFile(resolve(outputDirectory, replayFile), compressed);
  return {
    caseId: auditCase.id,
    scenarioId: auditCase.scenarioId,
    proposerFactionId: auditCase.proposerFactionId,
    inviteeFactionId: auditCase.inviteeFactionId,
    targetFactionId: auditCase.targetFactionId,
    context: auditCase.context,
    seed,
    acceptanceScore,
    expectedResponse,
    response: finalInvitation.status,
    expiresAtMonth: coalition?.expiresAtMonth ?? null,
    replayAudit: { matches: replayAudit.matches, commandsReplayed: replayAudit.commandsReplayed },
    replayCommands: replay.commands.length,
    replaySha256,
    ...(writeReplay ? { replayFile } : {}),
  };
}

async function callTool(activeClient, name, args = {}) {
  const result = await activeClient.callTool({ name, arguments: args });
  const text = result.content.filter((block) => block.type === "text").map((block) => block.text).join("\n");
  if (result.isError) throw new Error("MCP tool " + name + " returned an error: " + text);
  return text.length > 0 ? JSON.parse(text) : null;
}

function parseOptions(args) {
  const options = { output: "artifacts/simulation-audit/p3b3-coalition", seedStart: 14_700, seedCount: 3, verifyReplay: false };
  for (const arg of args) {
    if (arg === "--verify-replay") {
      options.verifyReplay = true;
      continue;
    }
    const [key, value] = arg.split("=", 2);
    if (key === "--output" && value !== undefined) options.output = value;
    else if (key === "--seed-start" && value !== undefined) options.seedStart = Number(value);
    else if (key === "--seed-count" && value !== undefined) options.seedCount = Number(value);
    else throw new Error("Unknown audit option: " + arg);
  }
  if (!Number.isInteger(options.seedStart) || options.seedStart < 0
    || !Number.isInteger(options.seedCount) || options.seedCount < 1 || options.seedCount > 20) {
    throw new RangeError("The audit seed range must contain 1 to 20 unsigned seeds.");
  }
  return options;
}
