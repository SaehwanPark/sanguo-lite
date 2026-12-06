import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { parseArgs } from "node:util";
import { gzipSync } from "node:zlib";
import { absoluteMonth } from "../dist/packages/core/src/calendar.js";
import { previewPlantInfiltration, stepGame } from "../dist/packages/core/src/game.js";
import { createRng, nextInt } from "../dist/packages/core/src/rng.js";
import { replayStepOptions } from "../dist/packages/core/src/replay.js";
import { createInitialState } from "../dist/packages/core/src/state.js";
import { readCampaignCatalog } from "../dist/packages/data/src/catalog-node.js";

const { values } = parseArgs({ options: {
  "seed-start": { type: "string", default: "15100" },
  output: { type: "string", default: "artifacts/simulation-audit/p4d-infiltration" },
} });
const seedStart = Number(values["seed-start"]);
assert.ok(Number.isInteger(seedStart) && seedStart >= 0 && seedStart + 900 <= 0x1_0000_0000);
const catalog = await readCampaignCatalog();
const scenarioIds = ["scen_guandu_realm_200", "scen_coalition_realm_190", "scen_red_cliffs_realm_208"];
const scenarios = scenarioIds.map((scenarioId) => {
  const asset = catalog.get(scenarioId);
  assert.ok(asset, `Missing representative campaign ${scenarioId}`);
  return asset;
});

const audits = [];
for (let scenarioIndex = 0; scenarioIndex < scenarios.length; scenarioIndex += 1) {
  const asset = scenarios[scenarioIndex];
  const prepared = prepareVulnerableFront(asset.scenario);
  const preview = previewPlantInfiltration(prepared.state, prepared.targetCityId);
  assert.equal(preview.available, true, JSON.stringify(preview.error));
  const seedCases = [
    { outcome: "planted", minimum: 1, maximum: preview.successChance },
    { outcome: "exposed", minimum: preview.successChance + 1, maximum: preview.successChance + preview.exposureChance },
    { outcome: "failed", minimum: preview.successChance + preview.exposureChance + 1, maximum: 100 },
  ];
  for (let outcomeIndex = 0; outcomeIndex < seedCases.length; outcomeIndex += 1) {
    const seedCase = seedCases[outcomeIndex];
    assert.ok(seedCase.minimum <= seedCase.maximum,
      `${asset.scenario.id} has no deterministic ${seedCase.outcome} roll range`);
    const seed = findSeedInRange(seedStart + scenarioIndex * 100 + outcomeIndex, seedCase.minimum, seedCase.maximum);
    const run = runReplay(asset, prepared, seed, seedCase.outcome);
    audits.push({
      scenarioId: asset.scenario.id,
      scenarioDigest: asset.digest,
      actorFactionId: prepared.actorFactionId,
      targetCityId: prepared.targetCityId,
      sourceCityId: prepared.sourceCityId,
      outcome: seedCase.outcome,
      seed,
      roll: run.event.roll,
      successChance: run.event.successChance,
      exposureChance: run.event.exposureChance,
      battleEffectApplied: run.effectEvent !== undefined,
      defenderMoraleLoss: run.effectEvent?.defenderMoraleLoss ?? 0,
      commands: run.replay.commands.length,
      replaySha256: hashJson(run.replay),
      replayFile: `replays/${asset.scenario.id}-${seedCase.outcome}.replay.json.gz`,
      replay: run.replay,
    });
  }
}

for (const audit of audits) {
  const replay = audit.replay;
  const file = audit.replayFile;
  await mkdir(`${values.output}/replays`, { recursive: true });
  await writeFile(`${values.output}/${file}`, gzipSync(Buffer.from(JSON.stringify(replay), "utf8")));
  delete audit.replay;
}
for (let scenarioIndex = 0; scenarioIndex < scenarios.length; scenarioIndex += 1) {
  const sameOutcome = audits[scenarioIndex * 3];
  const repeat = runReplay(scenarios[scenarioIndex], prepareVulnerableFront(scenarios[scenarioIndex].scenario), sameOutcome.seed, "planted");
  assert.equal(hashJson(repeat.replay), sameOutcome.replaySha256, "Same seed changed the infiltration replay.");
}

const report = {
  formatVersion: 1,
  title: "P4-4D vulnerability-based infiltration audit",
  applicationVersion: (await readFile("VERSION", "utf8")).trim(),
  sourceCommit: execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim(),
  cli: `npm run audit:p4d-infiltration -- --seed-start=${seedStart} --output=${values.output}`,
  representativeCampaigns: scenarioIds,
  rules: {
    minimumCityMorale: 2,
    maximumCityMorale: 40,
    maximumKnownGarrisonGeneralLoyalty: 55,
    attemptGoldCost: 200,
    attemptCooldownMonths: 6,
    operationDurationMonths: 3,
    defenderInitialMoraleLoss: 12,
    requirements: "Hostile adjacent garrison, visible morale and known vulnerable active officer, capital diplomacy action, one RNG draw.",
  },
  replayAudits: audits,
  deterministicRepeats: scenarioIds.map((scenarioId, index) => ({
    scenarioId,
    seed: audits[index * 3].seed,
    matches: true,
    replaySha256: audits[index * 3].replaySha256,
  })),
  limitations: [
    "Each campaign is prepared with a reproducible vulnerable hostile frontier so planted, exposed, and failed RNG branches can be isolated. The setup is stored in the initial replay snapshot.",
    "Successful cases include the actual march command and verify one-time defender initial morale loss. Rejected-march retention, retreat exhaustion, stabilization, ownership change, expiry, and MCP redaction have focused contract tests.",
    "This fixed-seed verification confirms rule and replay contracts; it does not estimate long-horizon AI frequency or strategy balance. Cross-system tuning remains in P5.",
  ],
};
await writeFile(`${values.output}/report.json`, `${JSON.stringify(report, null, 2)}\n`);
await writeFile(`${values.output}/README.md`, renderReadme(report));
process.stdout.write(JSON.stringify({ report: `${values.output}/report.json`, sourceCommit: report.sourceCommit,
  representativeCampaigns: scenarioIds, replayAudits: audits, deterministicRepeats: report.deterministicRepeats }, null, 2) + "\n");

function prepareVulnerableFront(scenario) {
  const factionIds = scenario.factions.map(({ id }) => id).sort();
  for (const actorFactionId of factionIds) {
    const initial = createInitialState(scenario, actorFactionId);
    const targetCity = Object.values(initial.cities).filter((city) => city.factionId !== actorFactionId && city.troops > 0)
      .sort((left, right) => left.id.localeCompare(right.id)).find((city) => city.adjacentCityIds
        .some((cityId) => initial.cities[cityId]?.factionId === actorFactionId)
        && Object.values(initial.generals).some((general) => general.cityId === city.id
          && general.factionId === city.factionId && general.status !== "captured" && general.status !== "dead"));
    if (targetCity === undefined) continue;
    const targetGeneral = Object.values(initial.generals).filter((general) => general.cityId === targetCity.id
      && general.factionId === targetCity.factionId && general.status !== "captured" && general.status !== "dead")
      .sort((left, right) => left.id.localeCompare(right.id))[0];
    const sourceCityId = targetCity.adjacentCityIds.filter((cityId) => initial.cities[cityId]?.factionId === actorFactionId)
      .sort().find((cityId) => Object.values(initial.generals).some((general) => general.cityId === cityId
        && general.factionId === actorFactionId && general.status !== "captured" && general.status !== "dead"));
    if (targetGeneral === undefined || sourceCityId === undefined) continue;
    const sourceGeneral = Object.values(initial.generals).filter((general) => general.cityId === sourceCityId
      && general.factionId === actorFactionId && general.status !== "captured" && general.status !== "dead")
      .sort((left, right) => left.id.localeCompare(right.id))[0];
    if (sourceGeneral === undefined) continue;
    const pair = (relation) => [relation.factionA, relation.factionB].sort().join(":");
    const relationKey = [actorFactionId, targetCity.factionId].sort().join(":");
    const capitalId = initial.factions[actorFactionId].capitalCityId;
    const cities = Object.fromEntries(Object.entries(initial.cities).map(([cityId, city]) => [cityId, {
      ...city,
      ...(cityId === targetCity.id ? { morale: 30, actionPoints: 8, actionHistoryThisTurn: [], actedThisTurn: false } : {}),
      ...(cityId === sourceCityId ? { troops: Math.max(20_000, city.troops), actionPoints: 8, actionHistoryThisTurn: [], actedThisTurn: false } : {}),
      ...(cityId === capitalId ? { actionPoints: 8, actionHistoryThisTurn: [], actedThisTurn: false } : {}),
    }]));
    const state = {
      ...initial,
      diplomacy: [...initial.diplomacy.filter((relation) => pair(relation) !== relationKey), {
        factionA: actorFactionId, factionB: targetCity.factionId, status: "hostile", expiresAtMonth: null,
      }],
      factions: { ...initial.factions, [actorFactionId]: { ...initial.factions[actorFactionId], gold: 5_000,
        food: Math.max(initial.factions[actorFactionId].food, 100_000), diplomacyUsedThisTurn: false } },
      cities,
      generals: { ...initial.generals, [targetGeneral.id]: { ...targetGeneral, loyalty: 50, isKnown: true } },
    };
    const preview = previewPlantInfiltration(state, targetCity.id);
    if (!preview.available) continue;
    return { state, actorFactionId, targetCityId: targetCity.id, sourceCityId, sourceGeneralId: sourceGeneral.id };
  }
  throw new Error(`No adjacent frontier with a known active garrison general in ${scenario.id}.`);
}

function runReplay(asset, prepared, seed, expectedOutcome) {
  const state = prepared.state;
  const rng = createRng(seed);
  const replay = {
    formatVersion: 1,
    scenarioId: asset.scenario.id,
    scenarioDigest: asset.digest,
    seed,
    activeFactionId: prepared.actorFactionId,
    difficulty: "normal",
    diplomacyRetryRulesVersion: 1,
    prisonerLoyaltyRulesVersion: 1,
    battleObjectiveRulesVersion: 1,
    simulationModelingRulesVersion: 2,
    advisorBalanceRulesVersion: 4,
    nestedCommandRulesVersion: 1,
    supportContractsRulesVersion: 1,
    cooperationRulesVersion: 1,
    coercionRulesVersion: 1,
    annexationRulesVersion: 1,
    antiHegemonyRulesVersion: 1,
    intelligenceRulesVersion: 1,
    councilRulesVersion: 1,
    intrigueRulesVersion: 1,
    infiltrationRulesVersion: 1,
    realmEconomyRulesVersion: 4,
    strategicDecisionsRulesVersion: 1,
    recaptureMemoryRulesVersion: 1,
    battlefieldRulesVersion: 3,
    commands: [],
    domainEvents: [],
    snapshots: [{ afterCommandCount: 0, state, rng }],
  };
  let currentState = state;
  let currentRng = rng;
  const outcomes = [];
  const first = apply({ type: "plantInfiltration", targetCityId: prepared.targetCityId });
  assert.equal(first.result.events.find((event) => event.type === "infiltrationResolved")?.outcome, expectedOutcome);
  if (expectedOutcome === "planted") {
    const march = apply({ type: "march", sourceCityId: prepared.sourceCityId, targetCityId: prepared.targetCityId,
      generalId: prepared.sourceGeneralId, troops: 5_000 });
    const effectEvent = march.result.events.find((event) => event.type === "infiltrationEffectApplied");
    assert.ok(effectEvent, `${asset.scenario.id} successful infiltration did not affect its march`);
    assert.equal(march.result.nextState.infiltrationOperations.length, 0);
    outcomes.push({ event: first.result.events.find((event) => event.type === "infiltrationResolved"), effectEvent });
  } else {
    assert.equal(first.result.nextState.infiltrationOperations.length, 0);
    outcomes.push({ event: first.result.events.find((event) => event.type === "infiltrationResolved") });
  }

  function apply(command) {
    const commandIndex = replay.commands.length;
    const result = stepGame(currentState, command, currentRng, replayStepOptions(replay));
    assert.equal(result.ok, true, JSON.stringify(result.error));
    replay.commands.push({ index: commandIndex, command, outcome: { ok: true } });
    replay.domainEvents.push(...result.events.map((event) => ({ commandIndex, event })));
    replay.snapshots.push({ afterCommandCount: commandIndex + 1, state: result.nextState, rng: result.nextRng });
    currentState = result.nextState;
    currentRng = result.nextRng;
    return { result };
  }

  const serialized = JSON.parse(JSON.stringify(replay));
  for (let index = 0; index < serialized.commands.length; index += 1) {
    const command = serialized.commands[index];
    const before = serialized.snapshots[index];
    const replayed = stepGame(before.state, command.command, before.rng, replayStepOptions(serialized));
    assert.equal(replayed.ok, true, JSON.stringify(replayed.error));
    assert.deepEqual(replayed.events, serialized.domainEvents.filter((entry) => entry.commandIndex === index).map(({ event }) => event));
    assert.deepEqual(replayed.nextState, serialized.snapshots[index + 1].state);
    assert.deepEqual(replayed.nextRng, serialized.snapshots[index + 1].rng);
  }
  return { replay: serialized, event: outcomes[0].event, effectEvent: outcomes[0].effectEvent };
}

function findSeedInRange(start, minimum, maximum) {
  for (let seed = start; seed < 0x1_0000_0000; seed += 1) {
    const roll = nextInt(createRng(seed), 1, 100).value;
    if (roll >= minimum && roll <= maximum) return seed;
  }
  throw new Error(`No seed found for roll range ${minimum}..${maximum}.`);
}

function hashJson(value) {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

function renderReadme(value) {
  return `# ${value.title}\n\n`+
    + `Version: ${value.applicationVersion}  \nSource commit: ${value.sourceCommit}  \nCommand: \`${value.cli}\`\n\n`
    + `This deterministic audit covers three global campaigns. Each has planted, exposed, and failed attempts; planted cases also start a real battle and apply the morale penalty once. Compressed replays are under \`replays/\`.\n\n`
    + `| Campaign | Actor | Target | Outcome | Seed | Roll / chance | Battle effect | Replay SHA-256 |\n| --- | --- | --- | --- | ---: | --- | --- | --- |\n`
    + value.replayAudits.map((audit) => `| ${audit.scenarioId} | ${audit.actorFactionId} | ${audit.targetCityId} | ${audit.outcome} | ${audit.seed} | ${audit.roll} / ${audit.successChance}% + ${audit.exposureChance}% | ${audit.battleEffectApplied ? `morale -${audit.defenderMoraleLoss}` : "—"} | \`${audit.replaySha256}\` |`).join("\n")
    + `\n\n## Limits\n\n${value.limitations.map((item) => `- ${item}`).join("\n")}\n`;
}
