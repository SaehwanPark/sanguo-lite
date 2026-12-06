import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { trustedMcpAuditEnv } from "./lib/trusted-mcp-audit-env.mjs";
import { annexationAcceptanceScore } from "../dist/packages/core/src/game.js";
import { MODELING_CONFIG } from "../dist/packages/core/src/modeling-config.js";

const root = resolve(fileURLToPath(new URL("..", import.meta.url)));
const options = parseOptions(process.argv.slice(2));
const outputDirectory = resolve(root, options.output);
const version = await readFile(resolve(root, "VERSION"), "utf8").then((value) => value.trim());
const annexationConfig = MODELING_CONFIG.diplomacy.annexation;
const client = new Client({ name: "sanguo-lite-p3b2-annexation-audit", version });
const transport = new StdioClientTransport({
  command: process.execPath,
  args: ["dist/packages/mcp/src/server.js"],
  cwd: root,
  env: trustedMcpAuditEnv(),
  stderr: "pipe",
});
transport.stderr?.on("data", (chunk) => process.stderr.write(`MCP server: ${chunk.toString()}`));

const cases = [
  {
    scenarioId: "scen_coalition_realm_190",
    proposerFactionId: "fac_cao",
    targetFactionId: "fac_kong",
    expectedResponse: "accepted",
    context: "isolated single-city target accepts at just above the 5x candidate threshold",
  },
  {
    scenarioId: "scen_guandu_realm_200",
    proposerFactionId: "fac_cao",
    targetFactionId: "fac_gongsun_du",
    expectedResponse: "accepted",
    context: "very weak isolated target in the Guandu realm campaign",
  },
  {
    scenarioId: "scen_red_cliffs_realm_208",
    proposerFactionId: "fac_cao",
    targetFactionId: "fac_gongsun_kang",
    expectedResponse: "accepted",
    context: "very weak isolated target in the Red Cliffs realm campaign",
  },
  {
    scenarioId: "scen_guandu_realm_200",
    proposerFactionId: "fac_yuan",
    targetFactionId: "fac_gongsun_du",
    expectedResponse: "cancelled",
    context: "the target is eliminated by another AI faction before it can respond",
  },
  {
    scenarioId: "scen_guandu_realm_200",
    proposerFactionId: "fac_cao",
    targetFactionId: "fac_liu_bei",
    expectedResponse: "rejected",
    context: "eligible power ratio but the target's diplomatic evaluation remains below threshold",
  },
  {
    scenarioId: "scen_red_cliffs_realm_208",
    proposerFactionId: "fac_cao",
    targetFactionId: "fac_han_xuan",
    expectedResponse: "rejected",
    context: "eligible power ratio but a conservative target does not accept annexation",
  },
];

await mkdir(resolve(outputDirectory, "replays"), { recursive: true });
const runs = [];
let auditError;
try {
  await client.connect(transport);
  for (const auditCase of cases) {
    for (let offset = 0; offset < options.seedCount; offset += 1) {
      const seed = options.seedStart + offset;
      const run = await simulate(auditCase, seed, true);
      runs.push(run);
      process.stdout.write(`${run.scenarioId} seed ${seed}: ${run.response}, ratio ${run.powerRatio.toFixed(2)}, score ${run.acceptanceScore}, replay ok\n`);
    }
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

let deterministicRepeat = null;
if (options.verifyReplay) {
  const first = runs[0];
  const repeatClient = new Client({ name: "sanguo-lite-p3b2-repeat", version });
  const repeatTransport = new StdioClientTransport({
    command: process.execPath,
    args: ["dist/packages/mcp/src/server.js"],
    cwd: root,
    env: trustedMcpAuditEnv(),
    stderr: "pipe",
  });
  repeatTransport.stderr?.on("data", (chunk) => process.stderr.write(`MCP server: ${chunk.toString()}`));
  try {
    await repeatClient.connect(repeatTransport);
    const repeat = await simulate(cases[0], first.seed, false, repeatClient);
    assert.equal(repeat.replaySha256, first.replaySha256, "The same annexation scenario and seed produced a different replay.");
    deterministicRepeat = { scenarioId: first.scenarioId, seed: first.seed, replaySha256: repeat.replaySha256, matches: true };
  } finally {
    try {
      await repeatClient.close();
    } catch {
      // The MCP stdio server may close its process before the client finishes shutdown.
    }
  }
}

const report = {
  formatVersion: 1,
  title: "P3B-2 peaceful annexation MCP audit",
  applicationVersion: version,
  cli: `node scripts/audit-p3b2-annexation.mjs --seed-start=${options.seedStart} --seed-count=${options.seedCount}${options.verifyReplay ? " --verify-replay" : ""}`,
  ruleContract: {
    minimumCandidatePowerRatio: annexationConfig.minimumPowerRatio,
    offerExpiresAfterMonths: annexationConfig.offerExpiresAfterMonths,
    pairCooldownMonths: annexationConfig.pairCooldownMonths,
    aiAcceptanceThreshold: annexationConfig.aiAcceptanceThreshold,
    debtMigration: "Rewrite target debtor/creditor IDs to the annexer, aggregate same-direction pairs, and extinguish self-debt without a resource transfer.",
  },
  summary: {
    runs: runs.length,
    accepted: runs.filter((run) => run.response === "accepted").length,
    rejected: runs.filter((run) => run.response === "rejected").length,
    cancelled: runs.filter((run) => run.response === "cancelled").length,
    replayAuditsPassed: runs.filter((run) => run.replayAudit.matches).length,
  },
  deterministicRepeat,
  cases: runs,
  limitations: [
    "The audit submits one scripted proposal per case; it measures contract response and replay integrity, not organic proposal frequency or campaign balance.",
    "Seed variation changes campaign RNG and subsequent AI actions; candidate eligibility and the initial score use the same starting scenario for each case.",
    "The scripted scenarios do not exercise every corrupted-reference guard; those guards have focused core tests.",
  ],
};
const reportPath = resolve(outputDirectory, "report.json");
await writeFile(reportPath, `${JSON.stringify(report, null, 2)}\n`);
process.stdout.write(`${JSON.stringify({ report: reportPath, ...report.summary, deterministicRepeat }, null, 2)}\n`);

async function simulate(auditCase, seed, writeReplay, activeClient = client) {
  const created = await callTool(activeClient, "create_session", {
    scenarioId: auditCase.scenarioId,
    seed,
    activeFactionId: auditCase.proposerFactionId,
  });
  assert.equal(created.state.annexationRulesVersion, 1);
  assert.deepEqual(created.state.annexationOffers, []);
  const initial = created.state;
  const legal = await callTool(activeClient, "list_legal_commands", {
    sessionId: created.sessionId,
    factionId: auditCase.proposerFactionId,
  });
  const command = legal.find((item) => item.type === "requestAnnexation" && item.targetFactionId === auditCase.targetFactionId);
  assert.ok(command, `${auditCase.scenarioId}/${seed} is missing the expected annexation candidate.`);

  const requested = await callTool(activeClient, "apply_command", { sessionId: created.sessionId, command });
  assert.equal(requested.outcome.ok, true, JSON.stringify(requested.outcome.error));
  const offer = requested.state.annexationOffers.find((item) => item.offerId === command.offerId);
  assert.ok(offer);
  assert.equal(offer.status, "pending");
  assert.ok(offer.powerRatioAtOffer >= annexationConfig.minimumPowerRatio);
  const acceptanceScore = annexationAcceptanceScore(initial, offer);
  if (auditCase.expectedResponse !== "cancelled") {
    assert.equal(acceptanceScore >= annexationConfig.aiAcceptanceThreshold, auditCase.expectedResponse === "accepted",
      `${auditCase.scenarioId}/${seed} expected score ${auditCase.expectedResponse}, got ${acceptanceScore}.`);
  }
  assert.equal(requested.state.factions[auditCase.proposerFactionId].gold, initial.factions[auditCase.proposerFactionId].gold);
  assert.equal(requested.state.factions[auditCase.targetFactionId].gold, initial.factions[auditCase.targetFactionId].gold);
  assert.equal(requested.events.filter((event) => event.type === "annexationOffered" && event.offerId === offer.offerId).length, 1);

  const advances = await callTool(activeClient, "advance_turns", {
    sessionId: created.sessionId,
    turns: 1,
    aiPolicy: "auto",
  });
  const finalOffer = advances.state.annexationOffers.find((item) => item.offerId === offer.offerId);
  assert.ok(finalOffer, `${auditCase.scenarioId}/${seed} lost the annexation offer record.`);
  assert.equal(finalOffer.status, auditCase.expectedResponse,
    `${auditCase.scenarioId}/${seed} expected ${auditCase.expectedResponse}, got ${finalOffer.status} (${finalOffer.closeReason ?? "no close reason"}).`);

  const exported = await callTool(activeClient, "export_replay", {
    sessionId: created.sessionId,
    compression: "gzip-base64",
    format: "compact",
  });
  const compressed = Buffer.from(exported.gzipBase64, "base64");
  const replay = JSON.parse(gunzipSync(compressed, { maxOutputLength: 50_000_000 }).toString("utf8"));
  assert.equal(replay.annexationRulesVersion, 1);
  const replayAudit = await callTool(activeClient, "audit_replay", { replayGzipBase64: exported.gzipBase64 });
  assert.equal(replayAudit.matches, true, `${auditCase.scenarioId}/${seed} replay mismatch: ${JSON.stringify(replayAudit.mismatch)}`);
  assert.equal(replay.snapshots.at(-1)?.afterCommandCount, replay.commands.length);
  const replayAuditSummary = { matches: replayAudit.matches, commandsReplayed: replayAudit.commandsReplayed };
  const offerEvents = replay.domainEvents.filter(({ event }) => event.offerId === offer.offerId).map(({ event }) => event);
  const responseEvent = offerEvents.find((event) => ["annexationAccepted", "annexationRejected", "annexationCancelled"].includes(event.type));
  assert.ok(responseEvent);
  const responseTypeByStatus = { accepted: "annexationAccepted", rejected: "annexationRejected", cancelled: "annexationCancelled" };
  assert.equal(responseEvent.type, responseTypeByStatus[finalOffer.status]);
  if (finalOffer.status === "accepted") {
    assert.ok(responseEvent.cityIds.length > 0);
    assert.equal(finalOffer.closedAtMonth, finalOffer.acceptedAtMonth);
    assert.equal(advances.state.factions[auditCase.targetFactionId].capitalCityId, null);
    assert.ok(responseEvent.goldTransferred >= 0 && responseEvent.foodTransferred >= 0);
  } else {
    assert.ok(!offerEvents.some((event) => event.type === "annexationAccepted"));
    if (finalOffer.status === "cancelled") assert.equal(finalOffer.closeReason, "faction-eliminated");
  }

  const replaySha256 = createHash("sha256").update(compressed).digest("hex");
  const replayFile = `replays/${auditCase.scenarioId}-seed-${seed}-${auditCase.proposerFactionId}-${auditCase.targetFactionId}.json.gz`;
  if (writeReplay) await writeFile(resolve(outputDirectory, replayFile), compressed);
  return {
    scenarioId: auditCase.scenarioId,
    proposerFactionId: auditCase.proposerFactionId,
    targetFactionId: auditCase.targetFactionId,
    context: auditCase.context,
    expectedResponse: auditCase.expectedResponse,
    seed,
    powerRatio: offer.powerRatioAtOffer,
    acceptanceScore,
    response: finalOffer.status,
    acceptedAtMonth: finalOffer.acceptedAtMonth ?? null,
    responseEvent,
    replayAudit: replayAuditSummary,
    replayCommands: replay.commands.length,
    replaySha256,
    ...(writeReplay ? { replayFile } : {}),
  };
}

async function callTool(activeClient, name, args = {}) {
  const result = await activeClient.callTool({ name, arguments: args });
  const text = result.content.filter((block) => block.type === "text").map((block) => block.text).join("\n");
  if (result.isError) throw new Error(`MCP tool ${name} returned an error: ${text}`);
  return text.length > 0 ? JSON.parse(text) : null;
}

function parseOptions(args) {
  const options = { output: "artifacts/simulation-audit/p3b2-annexation", seedStart: 14_400, seedCount: 3, verifyReplay: false };
  for (const arg of args) {
    if (arg === "--verify-replay") {
      options.verifyReplay = true;
      continue;
    }
    const [key, value] = arg.split("=", 2);
    if (key === "--output" && value !== undefined) options.output = value;
    else if (key === "--seed-start" && value !== undefined) options.seedStart = Number(value);
    else if (key === "--seed-count" && value !== undefined) options.seedCount = Number(value);
    else throw new Error(`Unknown audit option: ${arg}`);
  }
  if (!Number.isInteger(options.seedStart) || options.seedStart < 0 || options.seedStart > 0xffff_ffff) {
    throw new RangeError("--seed-start must be an unsigned 32-bit integer.");
  }
  if (!Number.isInteger(options.seedCount) || options.seedCount < 1 || options.seedCount > 5
    || options.seedStart + options.seedCount - 1 > 0xffff_ffff) {
    throw new RangeError("--seed-count must be between 1 and 5 with a valid seed range.");
  }
  return options;
}
