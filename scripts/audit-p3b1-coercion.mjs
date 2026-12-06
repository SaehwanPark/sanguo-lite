import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { trustedMcpAuditEnv } from "./lib/trusted-mcp-audit-env.mjs";
import { MODELING_CONFIG } from "../dist/packages/core/src/modeling-config.js";

const root = resolve(fileURLToPath(new URL("..", import.meta.url)));
const options = parseOptions(process.argv.slice(2));
const outputDirectory = resolve(root, options.output);
const version = await readFile(resolve(root, "VERSION"), "utf8").then((value) => value.trim());
const coercionConfig = MODELING_CONFIG.diplomacy.coercion;
const client = new Client({ name: "sanguo-lite-p3b1-coercion-audit", version });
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
    proposerFactionId: "fac_liu_yao",
    targetFactionId: "fac_gongsun_du",
    expectedResponse: "accepted",
    context: "weak isolated target with an opportunistic diplomatic preference",
  },
  {
    scenarioId: "scen_guandu_realm_200",
    proposerFactionId: "fac_sun_ce",
    targetFactionId: "fac_gongsun_du",
    expectedResponse: "accepted",
    context: "weak target in the Guandu realm campaign",
  },
  {
    scenarioId: "scen_red_cliffs_realm_208",
    proposerFactionId: "fac_sun_quan",
    targetFactionId: "fac_gongsun_kang",
    expectedResponse: "accepted",
    context: "weak target in the Red Cliffs realm campaign",
  },
  {
    scenarioId: "scen_red_cliffs_realm_208",
    proposerFactionId: "fac_han_xuan",
    targetFactionId: "fac_liu_bei",
    expectedResponse: "rejected",
    context: "target ruler preferences make subordination less acceptable",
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
      process.stdout.write(`${run.scenarioId} seed ${seed}: ${run.response}, ratio ${run.powerRatio.toFixed(2)}, replay ok\n`);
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
  const repeatClient = new Client({ name: "sanguo-lite-p3b1-repeat", version });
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
    assert.equal(repeat.replaySha256, first.replaySha256,
      "The same coercion scenario and seed produced a different replay.");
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
  title: "P3B-1 coercion and subordination MCP audit",
  applicationVersion: version,
  cli: `node scripts/audit-p3b1-coercion.mjs --seed-start=${options.seedStart} --seed-count=${options.seedCount}${options.verifyReplay ? " --verify-replay" : ""}`,
  ruleContract: {
    candidatePowerRatio: { minimum: coercionConfig.minimumPowerRatio, maximum: coercionConfig.maximumPowerRatio },
    tributeGold: coercionConfig.tributeGold,
    agreementMonths: coercionConfig.agreementDurationMonths,
    responseMonths: coercionConfig.offerExpiresAfterMonths,
    acceptanceThreshold: coercionConfig.aiAcceptanceThreshold,
    rulerPolicyProxy: "Campaign diplomatic preferences stand in for the target ruler's stance and independence preference; the scenario schema has no separate ruler independence field.",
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
    "The audit submits one scripted demand per case; it measures contract behavior, not organic AI proposal frequency or campaign balance.",
    "Seed variation changes campaign RNG and subsequent AI actions. Candidate eligibility uses the same starting scenario and power band in each case.",
    "Human judgments about whether a specific ruler should accept remain a follow-up play review.",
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
  assert.equal(created.state.coercionRulesVersion, 1);
  assert.deepEqual(created.state.coercionOffers, []);
  const initial = created.state;
  const legal = await callTool(activeClient, "list_legal_commands", {
    sessionId: created.sessionId,
    factionId: auditCase.proposerFactionId,
  });
  const command = legal.find((item) => item.type === "requestCoercion"
    && item.targetFactionId === auditCase.targetFactionId);
  assert.ok(command, `${auditCase.scenarioId}/${seed} is missing the expected coercion candidate.`);

  const requested = await callTool(activeClient, "apply_command", { sessionId: created.sessionId, command });
  assert.equal(requested.outcome.ok, true, JSON.stringify(requested.outcome.error));
  const offer = requested.state.coercionOffers.find((item) => item.offerId === command.offerId);
  assert.ok(offer);
  assert.equal(offer.status, "pending");
  assert.ok(offer.powerRatioAtOffer >= coercionConfig.minimumPowerRatio
    && offer.powerRatioAtOffer <= coercionConfig.maximumPowerRatio);
  assert.equal(requested.state.factions[auditCase.proposerFactionId].gold, initial.factions[auditCase.proposerFactionId].gold);
  assert.equal(requested.state.factions[auditCase.targetFactionId].gold, initial.factions[auditCase.targetFactionId].gold);
  assert.equal(requested.events.filter((event) => event.type === "coercionOffered" && event.offerId === offer.offerId).length, 1);

  const advanced = await callTool(activeClient, "advance_turns", {
    sessionId: created.sessionId,
    turns: 1,
    aiPolicy: "auto",
  });
  const finalOffer = advanced.state.coercionOffers.find((item) => item.offerId === offer.offerId);
  assert.ok(finalOffer, `${auditCase.scenarioId}/${seed} lost the coercion record.`);
  assert.equal(finalOffer.status, auditCase.expectedResponse,
    `${auditCase.scenarioId}/${seed} expected ${auditCase.expectedResponse}, got ${finalOffer.status}.`);

  const exported = await callTool(activeClient, "export_replay", {
    sessionId: created.sessionId,
    compression: "gzip-base64",
    format: "compact",
  });
  const compressed = Buffer.from(exported.gzipBase64, "base64");
  const replay = JSON.parse(gunzipSync(compressed, { maxOutputLength: 50_000_000 }).toString("utf8"));
  assert.equal(replay.coercionRulesVersion, 1);
  const replayAudit = await callTool(activeClient, "audit_replay", { replayGzipBase64: exported.gzipBase64 });
  assert.equal(replayAudit.matches, true, `${auditCase.scenarioId}/${seed} replay mismatch: ${JSON.stringify(replayAudit.mismatch)}`);
  assert.equal(replay.snapshots.at(-1)?.afterCommandCount, replay.commands.length);
  const replayAuditSummary = { matches: replayAudit.matches, commandsReplayed: replayAudit.commandsReplayed };
  const offerEvents = replay.domainEvents.filter(({ event }) => event.offerId === offer.offerId).map(({ event }) => event);
  const responseEvent = offerEvents.find((event) => event.type === "coercionAccepted" || event.type === "coercionRejected");
  assert.ok(responseEvent);
  assert.equal(responseEvent.type, finalOffer.status === "accepted" ? "coercionAccepted" : "coercionRejected");
  if (finalOffer.status === "accepted") {
    assert.equal(responseEvent.tributeGold, coercionConfig.tributeGold);
    assert.equal(finalOffer.expiresAtMonth - finalOffer.acceptedAtMonth, coercionConfig.agreementDurationMonths);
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
    tributeGold: offer.tributeGold,
    response: finalOffer.status,
    acceptedAtMonth: finalOffer.acceptedAtMonth ?? null,
    expiresAtMonth: finalOffer.expiresAtMonth ?? null,
    responseEvent,
    replayAudit: replayAuditSummary,
    replayCommands: replay.commands.length,
    replaySha256,
    ...(writeReplay ? { replayFile } : {}),
  };
}

async function callTool(activeClient, name, args = {}) {
  let result;
  try {
    result = await activeClient.callTool({ name, arguments: args });
  } catch (error) {
    process.stderr.write(`MCP call ${name} failed: ${error instanceof Error ? error.message : String(error)}\n`);
    throw error;
  }
  const text = result.content.filter((block) => block.type === "text").map((block) => block.text).join("\n");
  if (result.isError) throw new Error(`MCP tool ${name} returned an error: ${text}`);
  return text.length > 0 ? JSON.parse(text) : null;
}

function parseOptions(args) {
  const options = { output: "artifacts/simulation-audit/p3b1-coercion", seedStart: 14_300, seedCount: 3, verifyReplay: false };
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
