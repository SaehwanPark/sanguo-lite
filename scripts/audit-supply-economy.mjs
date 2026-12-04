import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import { availableParallelism } from "node:os";
import { parseArgs } from "node:util";
import { isMainThread, parentPort, Worker, workerData } from "node:worker_threads";
import { beginMonthClose, nextMonthCommand } from "../dist/packages/core/src/automation.js";
import { listLegalCommands, stepGame } from "../dist/packages/core/src/game.js";
import { createRng } from "../dist/packages/core/src/rng.js";
import { createInitialState } from "../dist/packages/core/src/state.js";
import { readCampaignCatalog } from "../dist/packages/data/src/catalog-node.js";

const FACTIONS = ["fac_cao", "fac_liu_zhang"];
const DIFFICULTIES = ["easy", "normal", "hard"];
const SCENARIO = "scen_guandu_realm_200";

function runScenario(scenario, { faction, difficulty, seed, turns, supplyEconomy, automatic }) {
  let state = createInitialState(scenario, faction, difficulty, undefined, supplyEconomy);
  let rng = createRng(seed);
  let months = 0;
  let commands = 0;
  let decisions = 0;
  let progress = null;
  const sample = () => ({
    month: months,
    factions: Object.fromEntries(Object.entries(state.factions).map(([id, { gold, food }]) => [id, { gold, food }])),
  });
  const series = [sample()];
  while (months < turns && state.phase !== "ended") {
    let command;
    if (state.pendingDecision != null) {
      command = { type: "advisorDecision", choice: state.pendingDecision.kind === "strategy" ? "approve" : "invite" };
      decisions += 1;
    } else if (state.phase === "event") {
      command = listLegalCommands(state, faction).find((candidate) => candidate.type === "chooseEvent");
    } else if (!automatic && state.phase === "battle" && state.battle?.formation?.control === "pending"
      && (state.battle.attackerFactionId === faction || state.battle.defenderFactionId === faction)) {
      command = { type: "setBattleControl", control: "automatic" };
    } else {
      progress ??= beginMonthClose("auto", automatic ? "automatic" : "player");
      const next = nextMonthCommand(state, progress);
      assert.notEqual(next, null, `Month stalled at ${state.year}-${state.month}, ${state.phase}`);
      command = next.command;
      progress = next.progress;
    }
    assert.ok(command !== undefined);
    const result = stepGame(state, command, rng);
    assert.ok(result.ok, JSON.stringify({ faction, difficulty, seed, command, error: result.error }));
    const advanced = state.month !== result.nextState.month;
    state = result.nextState;
    rng = result.nextRng;
    commands += 1;
    assert.ok(commands < 50_000, "Application exceeded the command limit.");
    if (advanced) {
      months += 1;
      series.push(sample());
    }
  }
  return {
    faction, difficulty, seed, months, commands, decisions, supplyEconomy,
    outcome: state.campaignOutcome?.result ?? "ongoing", final: sample(), series,
  };
}

async function main() {
  const { values } = parseArgs({ options: {
    output: { type: "string", default: "supply-economy-audit.json" },
    seeds: { type: "string", default: "20" },
    "seed-start": { type: "string", default: "801" },
    turns: { type: "string", default: "60" },
    automatic: { type: "boolean" },
  } });
  const seedCount = Number(values.seeds);
  const seedStart = Number(values["seed-start"]);
  const turns = Number(values.turns);
  assert.ok(Number.isInteger(seedCount) && seedCount > 0 && seedCount <= 100);
  assert.ok(Number.isInteger(seedStart) && seedStart >= 0 && seedStart + seedCount <= 0x1_0000_0000);
  assert.ok(Number.isInteger(turns) && turns > 0 && turns <= 120);

  const seeds = Array.from({ length: seedCount }, (_, index) => seedStart + index);
  const jobs = [false, true].flatMap((supplyEconomy) => FACTIONS.flatMap((faction) =>
    DIFFICULTIES.flatMap((difficulty) => seeds.map((seed) => ({
      faction, difficulty, seed, turns, supplyEconomy, automatic: values.automatic === true,
    })))));
  const workers = Math.min(8, availableParallelism(), jobs.length);
  const records = [];
  await Promise.all(Array.from({ length: workers }, (_, offset) => new Promise((done, reject) => {
    const worker = new Worker(new URL(import.meta.url), { workerData: jobs.filter((_, index) => index % workers === offset) });
    worker.on("message", (record) => {
      records.push(record);
      if (records.length % seedCount === 0) console.log(`${records.length}/${jobs.length}판 완료`);
    });
    worker.on("error", reject);
    worker.on("exit", (status) => status === 0 ? done() : reject(new Error(`Worker exited with status ${status}`)));
  })));
  records.sort((a, b) => Number(a.supplyEconomy) - Number(b.supplyEconomy)
    || a.faction.localeCompare(b.faction) || a.difficulty.localeCompare(b.difficulty) || a.seed - b.seed);
  await writeFile(values.output, JSON.stringify({ scenario: SCENARIO, turns, seeds, automatic: values.automatic === true, records }));
}

if (isMainThread) {
  await main();
} else {
  const { scenario } = (await readCampaignCatalog()).get(SCENARIO);
  for (const job of workerData) parentPort.postMessage(runScenario(scenario, job));
}
