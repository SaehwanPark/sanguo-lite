import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { parseArgs } from "node:util";
import { gzipSync } from "node:zlib";
import { previewSowDiscord, stepGame } from "../dist/packages/core/src/game.js";
import { createRng, nextInt } from "../dist/packages/core/src/rng.js";
import { replayStepOptions } from "../dist/packages/core/src/replay.js";
import { createInitialState } from "../dist/packages/core/src/state.js";
import { pairKey } from "../dist/packages/core/src/relations.js";
import { supportDebtBetween, previewSupportRequest } from "../dist/packages/core/src/support-contracts.js";
import { readCampaignCatalog } from "../dist/packages/data/src/catalog-node.js";

const { values } = parseArgs({ options: {
  "seed-start": { type: "string", default: "14900" },
  output: { type: "string", default: "artifacts/simulation-audit/p4c-subterfuge" },
} });
const seedStart = Number(values["seed-start"]);
assert.ok(Number.isInteger(seedStart) && seedStart >= 0 && seedStart + 3 <= 0x1_0000_0000);
const catalog = await readCampaignCatalog();
const asset = catalog.get("scen_red_cliffs_realm_208");
assert.ok(asset);
const scenario = asset.scenario;
const actor = "fac_cao";
const debtor = "fac_liu_bei";
const creditor = "fac_sun_quan";
const initialState = prepareObservedSupportState(scenario);
const preview = previewSowDiscord(initialState, debtor, creditor);
assert.equal(preview.available, true, JSON.stringify(preview.error));

const seedCases = [
  { outcome: "alliance-weakened", minimum: 1, maximum: preview.successChance },
  { outcome: "exposed", minimum: preview.successChance + 1, maximum: preview.successChance + preview.exposureChance },
  { outcome: "failed", minimum: preview.successChance + preview.exposureChance + 1, maximum: 100 },
];
const runs = seedCases.map(({ outcome, minimum, maximum }, index) => {
  const seed = findSeedInRange(seedStart + index, minimum, maximum);
  const replay = runDiscordReplay(asset, initialState, seed, outcome);
  return { outcome, seed, replay };
});
const repeat = runDiscordReplay(asset, initialState, runs[0].seed, runs[0].outcome);
assert.equal(hashJson(repeat.replay), hashJson(runs[0].replay.replay), "Same seed changed the sow-discord replay.");

const output = values.output;
await mkdir(`${output}/replays`, { recursive: true });
const replayAudits = [];
for (const run of runs) {
  const file = `replays/${run.outcome}.replay.json.gz`;
  const json = JSON.stringify(run.replay.replay);
  await writeFile(`${output}/${file}`, gzipSync(Buffer.from(json, "utf8")));
  replayAudits.push({
    outcome: run.outcome,
    seed: run.seed,
    roll: run.replay.event.roll,
    successChance: run.replay.event.successChance,
    exposureChance: run.replay.event.exposureChance,
    replaySha256: hashJson(run.replay.replay),
    replayFile: file,
  });
}

const targetedSupport = auditTargetedSupportRequest(scenario);
const report = {
  formatVersion: 1,
  title: "P4-4C observation-grounded subterfuge audit",
  applicationVersion: (await readFile("VERSION", "utf8")).trim(),
  sourceCommit: (await import("node:child_process")).execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim(),
  cli: `npm run audit:p4c-subterfuge -- --seed-start=${seedStart} --output=${output}`,
  scenarioId: scenario.id,
  scenarioDigest: asset.digest,
  playerFactionId: actor,
  rules: {
    minimumNetSupportDebt: 1_000,
    pairCooldownMonths: 6,
    goldCost: 200,
    successRange: [15, 65],
    evidence: "The setup completes a real accepted P3A food-support contract from one AI faction to another, then confirms P4A observes and stores the public delivery report for the player.",
    targetedSupport: "The shared hostile rival is request-time evidence and an additional 200 gold cost. The accepted support contract continues through ordinary P3A acceptance and fulfillment.",
  },
  observedSupportSetup: {
    eventType: "supportFulfilled",
    evidenceKind: "food-support-delivery",
    netSupportDebt: supportDebtBetween(initialState, debtor, creditor),
    visibleReport: initialState.advisorQuarter.intelligenceReports.some((report) =>
      report.evidenceKind === "food-support-delivery" && report.relatedFactionIds.includes(debtor)
      && report.relatedFactionIds.includes(creditor)),
  },
  targetedSupport,
  replayAudits,
  deterministicRepeat: { seed: runs[0].seed, matches: true, replaySha256: hashJson(repeat.replay) },
  limitations: [
    "The intrigue audit seeds its start snapshot with an accepted support contract so all three RNG outcomes can be isolated. P3A fulfillment and P4A observation are executed in the setup and captured in the initial snapshot.",
    "This fixed scenario verifies command and replay contracts, not long-horizon AI frequency or strategic balance.",
    "Targeted support is verified through the request preview and event contract. Its normal acceptance and fulfillment lifecycle remains covered by the P3A support contract tests.",
  ],
};
await writeFile(`${output}/report.json`, `${JSON.stringify(report, null, 2)}\n`);
await writeFile(`${output}/README.md`, renderReadme(report));
process.stdout.write(JSON.stringify({
  report: `${output}/report.json`,
  observedSupportSetup: report.observedSupportSetup,
  targetedSupport,
  replayAudits,
  deterministicRepeat: report.deterministicRepeat,
}, null, 2) + "\n");

function setRelation(relations, left, right, status) {
  return [...relations.filter((relation) => pairKey(relation.factionA, relation.factionB) !== pairKey(left, right)),
    { factionA: left, factionB: right, status, expiresAtMonth: null }];
}

function prepareObservedSupportState(source) {
  const base = createInitialState(source, actor);
  const month = base.year * 12 + base.month;
  const prepared = {
    ...base,
    diplomacy: setRelation(base.diplomacy, debtor, creditor, "allied"),
    supportContracts: [{ requestId: "audit-delivery", requesterFactionId: debtor, providerFactionId: creditor,
      gold: 0, food: 15_000, status: "accepted", requestedAtMonth: month - 1, acceptedAtMonth: month,
      expiresAtMonth: month + 3 }],
    factions: { ...base.factions, [actor]: { ...base.factions[actor], gold: 2_000, reputation: 60,
      diplomacyUsedThisTurn: false } },
  };
  const transfer = stepGame(prepared, { type: "aiAction", factionId: creditor,
    command: { type: "fulfillSupport", requestId: "audit-delivery" } }, createRng(39));
  assert.equal(transfer.ok, true, JSON.stringify(transfer.error));
  assert.ok(transfer.events.some((event) => event.type === "supportFulfilled" && event.food > 0));
  assert.ok(transfer.events.some((event) => event.type === "intelligenceReportRecorded"
    && event.report.evidenceKind === "food-support-delivery"));
  assert.ok(transfer.nextState.advisorQuarter.intelligenceReports.some((report) =>
    report.evidenceKind === "food-support-delivery" && report.expiresAtMonth === undefined));
  assert.equal(supportDebtBetween(transfer.nextState, debtor, creditor), 1_500);
  return { ...transfer.nextState, factions: { ...transfer.nextState.factions,
    [actor]: { ...transfer.nextState.factions[actor], gold: 2_000, reputation: 60, diplomacyUsedThisTurn: false } } };
}

function runDiscordReplay(currentAsset, state, seed, expectedOutcome) {
  const rng = createRng(seed);
  const replay = {
    formatVersion: 1,
    scenarioId: currentAsset.scenario.id,
    scenarioDigest: currentAsset.digest,
    seed,
    activeFactionId: actor,
    difficulty: "normal",
    diplomacyRetryRulesVersion: 1,
    prisonerLoyaltyRulesVersion: 1,
    battleObjectiveRulesVersion: 1,
    simulationModelingRulesVersion: 2,
    advisorBalanceRulesVersion: 4,
    nestedCommandRulesVersion: 1,
    supportContractsRulesVersion: 1,
    intelligenceRulesVersion: 1,
    intrigueRulesVersion: 1,
    realmEconomyRulesVersion: 4,
    strategicDecisionsRulesVersion: 1,
    recaptureMemoryRulesVersion: 1,
    battlefieldRulesVersion: 3,
    commands: [],
    domainEvents: [],
    snapshots: [{ afterCommandCount: 0, state, rng }],
  };
  const command = { type: "sowDiscord", debtorFactionId: debtor, creditorFactionId: creditor };
  const result = stepGame(state, command, rng, replayStepOptions(replay));
  assert.equal(result.ok, true, JSON.stringify(result.error));
  assert.equal(result.events[0].outcome, expectedOutcome);
  replay.commands.push({ index: 0, command, outcome: { ok: true } });
  replay.domainEvents.push(...result.events.map((event) => ({ commandIndex: 0, event })));
  replay.snapshots.push({ afterCommandCount: 1, state: result.nextState, rng: result.nextRng });
  const serialized = JSON.parse(JSON.stringify(replay));
  let replayed = stepGame(serialized.snapshots[0].state, serialized.commands[0].command,
    serialized.snapshots[0].rng, replayStepOptions(serialized));
  assert.equal(replayed.ok, true);
  assert.deepEqual(replayed.events, serialized.domainEvents.map(({ event }) => event));
  assert.deepEqual(replayed.nextState, serialized.snapshots[1].state);
  assert.deepEqual(replayed.nextRng, serialized.snapshots[1].rng);
  return { replay: serialized, event: result.events[0] };
}

function auditTargetedSupportRequest(source) {
  const requester = actor;
  const provider = debtor;
  const target = creditor;
  const base = createInitialState(source, requester);
  const state = {
    ...base,
    diplomacy: setRelation(setRelation(setRelation(base.diplomacy, requester, provider, "allied"),
      requester, target, "hostile"), provider, target, "hostile"),
    factions: { ...base.factions, [requester]: { ...base.factions[requester], gold: 1_000, diplomacyUsedThisTurn: false } },
  };
  const preview = previewSupportRequest(state, requester, provider, { gold: 300, food: 2_000 }, target);
  assert.equal(preview.available, true, JSON.stringify(preview.error));
  assert.equal(preview.strategicGoldCost, 200);
  const result = stepGame(state, { type: "requestSupport", requestId: "audit-rival-support",
    providerFactionId: provider, gold: 300, food: 2_000, strategicTargetFactionId: target }, createRng(41));
  assert.equal(result.ok, true, JSON.stringify(result.error));
  assert.equal(result.nextState.factions[requester].gold, 800);
  assert.equal(result.nextState.supportContracts[0].strategicTargetFactionId, target);
  assert.equal(result.events[0].strategicTargetFactionId, target);
  assert.equal(result.nextState.supportContracts[0].status, "pending");
  assert.equal(result.nextState.diplomacy.find((relation) => pairKey(relation.factionA, relation.factionB) === pairKey(requester, target)).status, "hostile");
  return { available: preview.available, goldCost: preview.strategicGoldCost, contractStatus: result.nextState.supportContracts[0].status,
    targetFactionId: result.nextState.supportContracts[0].strategicTargetFactionId, hostileRelationPreserved: true };
}

function findSeedInRange(start, min, max) {
  assert.ok(min <= max, `No RNG values for range ${min}..${max}.`);
  for (let seed = start; seed < 0x1_0000_0000; seed += 1) {
    const roll = nextInt(createRng(seed), 1, 100).value;
    if (roll >= min && roll <= max) return seed;
  }
  throw new Error(`No seed found for roll range ${min}..${max}.`);
}

function hashJson(value) {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

function renderReadme(value) {
  return `# ${value.title}

- Version: ${value.applicationVersion}
- Scenario: ${value.scenarioId}
- Player: ${value.playerFactionId}
- Observed food-support delivery: debt ${value.observedSupportSetup.netSupportDebt}
- Targeted support: ${value.targetedSupport.contractStatus}, extra gold ${value.targetedSupport.goldCost}

## RNG outcomes

| Outcome | Seed | Roll | Success | Exposure | Replay |
| --- | ---: | ---: | ---: | ---: | --- |
${value.replayAudits.map((run) => `| ${run.outcome} | ${run.seed} | ${run.roll} | ${run.successChance}% | ${run.exposureChance}% | [${run.replayFile}](${run.replayFile}) |`).join("\n")}

Same-seed deterministic replay: ${value.deterministicRepeat.matches ? "passed" : "failed"} (${value.deterministicRepeat.replaySha256}).

## Scope

${value.limitations.map((item) => `- ${item}`).join("\n")}
`;
}
