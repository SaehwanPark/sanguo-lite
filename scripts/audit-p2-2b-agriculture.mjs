import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { ADVISOR_BALANCE_CONFIG } from "../dist/packages/core/src/advisor-balance-config.js";
import { cityAdministrativeEfficiency, cityCapitalDistance, foodStorageCapacity, settleMonthlyEconomy } from "../dist/packages/core/src/economy.js";
import { MODELING_CONFIG } from "../dist/packages/core/src/modeling-config.js";
import { createInitialState } from "../dist/packages/core/src/state.js";
import { readCampaignCatalog } from "../dist/packages/data/src/catalog-node.js";

const { values } = parseArgs({ options: {
  output: { type: "string", default: "artifacts/simulation-audit/p2-2b-agriculture/report.json" },
} });
const output = resolve(values.output);
const scenarioId = "scen_guandu_realm_200";
const factions = ["fac_cao", "fac_yuan"];
const seeds = [3100, 3101, 3102];
const monthCount = 24;
const catalog = await readCampaignCatalog();
const scenarioAsset = catalog.get(scenarioId);
assert.ok(scenarioAsset, `Missing campaign ${scenarioId}`);
const scenario = scenarioAsset.scenario;
assert.equal(scenario.cities.length, 40);
assert.equal(scenario.campaignRules.strategy, "realm");

const runs = [];
for (const seed of seeds) {
  for (const rulesVersion of [1, 2]) {
    runs.push(runSettlementSeries(scenario, seed, rulesVersion));
  }
}
for (const seed of seeds) {
  for (const rulesVersion of [1, 2]) {
    assert.deepEqual(
      runSettlementSeries(scenario, seed, rulesVersion),
      runs.find((run) => run.seed === seed && run.rulesVersion === rulesVersion),
      `Repeated settlement series changed for seed ${seed}, rules v${rulesVersion}`,
    );
  }
}

const report = {
  title: "P2-2B agriculture and logistics settlement audit",
  scenarioId,
  scenarioDigest: scenarioAsset.digest,
  factions,
  seeds,
  monthsPerRun: monthCount,
  rulesVersions: [1, 2],
  method: "Controlled monthly settlements with static ownership and city improvements; each city/month harvest draw uses the campaign seed and recorded date. AI orders, battles, events, and city actions are outside this focused economy audit.",
  deterministicRepeat: true,
  runs,
  summary: summarize(runs),
};
await mkdir(resolve(output, ".."), { recursive: true });
await writeFile(output, `${JSON.stringify(report, null, 2)}\n`);
console.log(`Wrote ${runs.length} settlement series (${monthCount} months each) to ${output}`);

function runSettlementSeries(sourceScenario, seed, rulesVersion) {
  let state = createInitialState(sourceScenario, "fac_cao", "normal", ADVISOR_BALANCE_CONFIG, true, rulesVersion);
  const start = Object.fromEntries(factions.map((factionId) => [factionId, {
    gold: state.factions[factionId].gold,
    food: state.factions[factionId].food,
  }]));
  const months = [];
  for (let index = 0; index < monthCount; index += 1) {
    const month = state.month === 12 ? 1 : state.month + 1;
    const year = state.month === 12 ? state.year + 1 : state.year;
    state = { ...state, year, month };
    const settlement = settleMonthlyEconomy(state, undefined, true, ADVISOR_BALANCE_CONFIG, seed);
    state = settlement.state;
    for (const factionId of factions) {
      const event = settlement.events.find((candidate) =>
        candidate.type === "monthlySettlement" && candidate.factionId === factionId);
      assert.ok(event, `Missing settlement event for ${factionId} at ${year}-${month}`);
      const owned = Object.values(state.cities).filter((city) => city.factionId === factionId);
      const supplied = owned.filter((city) => city.isSupplied).length;
      const administrativeEfficiencies = owned.map((city) => cityAdministrativeEfficiency(
        state, city, true, cityCapitalDistance(state, city),
      ));
      months.push({
        year,
        month,
        factionId,
        goldIncome: event.goldIncome,
        foodIncome: event.foodIncome,
        harvestLoss: event.harvestLoss ?? 0,
        spoiledFood: event.spoiledFood ?? 0,
        foodShortage: event.foodShortage,
        troopAttrition: event.troopAttrition,
        maintenance: event.maintenance,
        foodCapacity: foodStorageCapacity(state, factionId),
        suppliedCities: supplied,
        isolatedCities: owned.length - supplied,
        citiesBeyondFreeHops: owned.filter((city) => cityCapitalDistance(state, city) > MODELING_CONFIG.economy.lossOfStrengthGradient.freeHops).length,
        minimumAdministrativeEfficiency: Math.min(...administrativeEfficiencies),
        meanAdministrativeEfficiency: administrativeEfficiencies.reduce((total, efficiency) => total + efficiency, 0) / administrativeEfficiencies.length,
        gold: state.factions[factionId].gold,
        food: state.factions[factionId].food,
      });
    }
  }
  return {
    seed,
    rulesVersion,
    start,
    end: Object.fromEntries(factions.map((factionId) => [factionId, {
      gold: state.factions[factionId].gold,
      food: state.factions[factionId].food,
    }])),
    months,
  };
}

function summarize(series) {
  return [1, 2].flatMap((rulesVersion) => factions.map((factionId) => {
    const rows = series.filter((run) => run.rulesVersion === rulesVersion)
      .flatMap((run) => run.months.filter((month) => month.factionId === factionId));
    return {
      rulesVersion,
      factionId,
      factionMonths: rows.length,
      goldIncome: sum(rows, "goldIncome"),
      foodIncome: sum(rows, "foodIncome"),
      harvestLoss: sum(rows, "harvestLoss"),
      spoiledFood: sum(rows, "spoiledFood"),
      foodShortage: sum(rows, "foodShortage"),
      shortageMonths: rows.filter((row) => row.foodShortage > 0).length,
      troopAttrition: sum(rows, "troopAttrition"),
      suppliedCityMonths: sum(rows, "suppliedCities"),
      isolatedCityMonths: sum(rows, "isolatedCities"),
      citiesBeyondFreeHops: sum(rows, "citiesBeyondFreeHops"),
      minimumAdministrativeEfficiency: Math.min(...rows.map((row) => row.minimumAdministrativeEfficiency)),
      meanAdministrativeEfficiency: rows.reduce((total, row) => total + row.meanAdministrativeEfficiency, 0) / rows.length,
      capacityRange: [Math.min(...rows.map((row) => row.foodCapacity)), Math.max(...rows.map((row) => row.foodCapacity))],
    };
  }));
}

function sum(rows, field) {
  return rows.reduce((total, row) => total + row[field], 0);
}
