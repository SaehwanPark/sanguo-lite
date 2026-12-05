import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { ADVISOR_BALANCE_CONFIG } from "../dist/packages/core/src/advisor-balance-config.js";
import { settleMonthlyEconomy } from "../dist/packages/core/src/economy.js";
import { computeTradeSettlement } from "../dist/packages/core/src/trade.js";
import { createInitialState } from "../dist/packages/core/src/state.js";
import { readCampaignCatalog } from "../dist/packages/data/src/catalog-node.js";

const { values } = parseArgs({ options: {
  output: { type: "string", default: "artifacts/simulation-audit/p2-2c-trade/report.json" },
} });
const output = resolve(values.output);
const scenarioIds = ["scen_coalition_realm_190", "scen_guandu_realm_200", "scen_red_cliffs_realm_208"];
const seeds = [3200, 3201, 3202];
const monthCount = 24;
const catalog = await readCampaignCatalog();
const scenarios = scenarioIds.map((scenarioId) => {
  const asset = catalog.get(scenarioId);
  assert.ok(asset, `Missing realm campaign ${scenarioId}`);
  assert.equal(asset.scenario.campaignRules.strategy, "realm");
  return asset;
});

const pairsByScenario = new Map(scenarios.map((asset) => [asset.scenario.id, selectBilateralMarkets(asset.scenario)]));
const runs = [];
for (const asset of scenarios) {
  for (const seed of seeds) {
    for (const rulesVersion of [2, 3]) {
      for (const relationship of ["peace", "war"]) {
        const run = runSettlementSeries(asset.scenario, seed, rulesVersion, relationship, pairsByScenario.get(asset.scenario.id));
        assert.deepEqual(
          runSettlementSeries(asset.scenario, seed, rulesVersion, relationship, pairsByScenario.get(asset.scenario.id)),
          run,
          `Repeated trade settlement changed for ${asset.scenario.id}, seed ${seed}, v${rulesVersion}, ${relationship}`,
        );
        runs.push({ scenarioId: asset.scenario.id, scenarioDigest: asset.digest, ...run });
      }
    }
  }
}

for (const scenarioId of scenarioIds) {
  const peacefulV3 = runs.filter((run) => run.scenarioId === scenarioId && run.rulesVersion === 3 && run.relationship === "peace");
  const warV3 = runs.filter((run) => run.scenarioId === scenarioId && run.rulesVersion === 3 && run.relationship === "war");
  const peacefulV2 = runs.filter((run) => run.scenarioId === scenarioId && run.rulesVersion === 2 && run.relationship === "peace");
  assert.ok(peacefulV3.some((run) => run.summary.some((faction) => faction.tradeGoldIncome > 0)),
    `No v3 trade income in peaceful ${scenarioId}: ${JSON.stringify({ markets: pairsByScenario.get(scenarioId) })}`);
  assert.ok(warV3.every((run) => run.summary.every((faction) => faction.tradeGoldIncome === 0)),
    `War relationships retained trade in ${scenarioId}`);
  assert.ok(peacefulV2.every((run) => run.summary.every((faction) => faction.tradeGoldIncome === 0)),
    `v2 legacy rules generated trade in ${scenarioId}`);
}

const report = {
  title: "P2-2C bilateral trade settlement audit",
  scenarioIds,
  scenarios: scenarios.map(({ scenario, digest }) => ({ scenarioId: scenario.id, scenarioDigest: digest })),
  seeds,
  monthsPerRun: monthCount,
  rulesVersions: [2, 3],
  relationshipVariants: ["peace", "war"],
  method: "Controlled monthly settlements for three realm campaigns. Ownership, commerce, and the selected bilateral market set are fixed; peaceful relations set those connected pairs to allied and war relations set them to hostile. v2/v3 and three seeds are paired. This isolates route eligibility and accounting from AI orders, battles, and city capture.",
  selectedMarkets: Object.fromEntries([...pairsByScenario].map(([scenarioId, pairs]) => [scenarioId, pairs])),
  deterministicRepeat: true,
  runs,
  summary: summarize(runs),
  limitations: [
    "The audit does not simulate diplomacy negotiation or AI strategy choices; those contracts are covered by command tests and the separate MCP campaign audit.",
    "A fixed 24-month settlement comparison does not establish long-war balance or prove that peace is always preferable.",
  ],
};
await mkdir(resolve(output, ".."), { recursive: true });
await writeFile(output, `${JSON.stringify(report, null, 2)}\n`);
console.log(`Wrote ${runs.length} settlement series (${monthCount} months each) to ${output}`);

function selectBilateralMarkets(scenario) {
  const state = createInitialState(scenario, scenario.factions[0].id, "normal", ADVISOR_BALANCE_CONFIG, true, 3);
  const neutralBase = { ...state, diplomacy: state.diplomacy.map((relation) => ({
    ...relation, status: "hostile", expiresAtMonth: null,
  })) };
  const factions = Object.values(state.factions).map((faction) => faction.id).sort();
  const candidates = [];
  for (let left = 0; left < factions.length; left += 1) {
    for (let right = left + 1; right < factions.length; right += 1) {
      const factionA = factions[left];
      const factionB = factions[right];
      const marketState = withRelation(neutralBase, factionA, factionB, "allied");
      const trade = computeTradeSettlement(marketState);
      const routes = trade.routes.filter((route) => route.factionA === factionA && route.factionB === factionB);
      if (routes.length === 0) continue;
      const citiesA = Object.values(state.cities).filter((city) => city.factionId === factionA).length;
      const citiesB = Object.values(state.cities).filter((city) => city.factionId === factionB).length;
      candidates.push({
        factionA,
        factionB,
        citiesA,
        citiesB,
        routeCount: routes.length,
        grossGold: routes.reduce((total, route) => total + route.grossGold, 0),
        combinedCities: citiesA + citiesB,
      });
    }
  }
  candidates.sort((left, right) => left.combinedCities - right.combinedCities
    || right.routeCount - left.routeCount || right.grossGold - left.grossGold
    || left.factionA.localeCompare(right.factionA) || left.factionB.localeCompare(right.factionB));
  assert.ok(candidates.length >= 3, `Expected at least three connected bilateral markets in ${scenario.id}`);
  const selected = [candidates[0], candidates[Math.floor(candidates.length / 2)], candidates.at(-1)];
  return [...new Map(selected.map((pair) => [`${pair.factionA}:${pair.factionB}`, pair])).values()];
}

function withRelation(state, factionA, factionB, status) {
  const key = [factionA, factionB].sort().join(":");
  const diplomacy = state.diplomacy.filter((relation) =>
    [relation.factionA, relation.factionB].sort().join(":") !== key);
  return {
    ...state,
    diplomacy: [...diplomacy, { factionA, factionB, status, expiresAtMonth: null }],
  };
}

function runSettlementSeries(scenario, seed, rulesVersion, relationship, markets) {
  const activeFactionId = scenario.factions[0].id;
  let state = createInitialState(scenario, activeFactionId, "normal", ADVISOR_BALANCE_CONFIG, true, rulesVersion);
  state = { ...state, diplomacy: state.diplomacy.map((relation) => ({
    ...relation, status: "hostile", expiresAtMonth: null,
  })) };
  for (const market of markets) {
    state = withRelation(state, market.factionA, market.factionB, relationship === "peace" ? "allied" : "hostile");
  }
  const start = Object.fromEntries(Object.keys(state.factions).sort().map((id) => [id, {
    gold: state.factions[id].gold,
    food: state.factions[id].food,
  }]));
  const months = [];
  for (let index = 0; index < monthCount; index += 1) {
    const month = state.month === 12 ? 1 : state.month + 1;
    const year = state.month === 12 ? state.year + 1 : state.year;
    state = { ...state, year, month };
    const settled = settleMonthlyEconomy(state, undefined, true, ADVISOR_BALANCE_CONFIG, seed);
    state = settled.state;
    for (const factionId of Object.keys(state.factions).sort()) {
      const event = settled.events.find((candidate) =>
        candidate.type === "monthlySettlement" && candidate.factionId === factionId);
      assert.ok(event, `Missing monthly settlement for ${factionId} at ${year}-${month}`);
      const trade = computeTradeSettlement(state);
      assert.equal(event.tradeGoldIncome ?? 0, trade.goldByFaction[factionId] ?? 0);
      months.push({
        year,
        month,
        factionId,
        goldIncome: event.goldIncome,
        tradeGoldIncome: event.tradeGoldIncome ?? 0,
        tradeRouteCount: event.tradeRouteCount ?? 0,
        foodIncome: event.foodIncome,
        foodShortage: event.foodShortage,
        troopAttrition: event.troopAttrition,
        gold: state.factions[factionId].gold,
        food: state.factions[factionId].food,
      });
    }
  }
  return {
    seed,
    rulesVersion,
    relationship,
    activeFactionId,
    selectedMarkets: markets,
    start,
    end: Object.fromEntries(Object.keys(state.factions).sort().map((id) => [id, {
      gold: state.factions[id].gold,
      food: state.factions[id].food,
    }])),
    months,
    summary: summarizeFactionMonths(months),
  };
}

function summarizeFactionMonths(months) {
  return [...new Set(months.map((month) => month.factionId))].sort().map((factionId) => {
    const rows = months.filter((month) => month.factionId === factionId);
    const goldIncome = sum(rows, "goldIncome");
    const tradeGoldIncome = sum(rows, "tradeGoldIncome");
    return {
      factionId,
      factionMonths: rows.length,
      goldIncome,
      tradeGoldIncome,
      tradeGoldShare: goldIncome === 0 ? 0 : tradeGoldIncome / goldIncome,
      activeTradeRouteMonths: sum(rows, "tradeRouteCount"),
      foodShortageMonths: rows.filter((row) => row.foodShortage > 0).length,
      troopAttrition: sum(rows, "troopAttrition"),
    };
  });
}

function summarize(runs) {
  return [2, 3].flatMap((rulesVersion) => ["peace", "war"].map((relationship) => {
    const selectedRuns = runs.filter((run) => run.rulesVersion === rulesVersion && run.relationship === relationship);
    return {
      rulesVersion,
      relationship,
      runCount: selectedRuns.length,
      factionMonths: selectedRuns.reduce((total, run) => total + run.months.length, 0),
      goldIncome: sum(selectedRuns.flatMap((run) => run.months), "goldIncome"),
      tradeGoldIncome: sum(selectedRuns.flatMap((run) => run.months), "tradeGoldIncome"),
      activeTradeRouteMonths: sum(selectedRuns.flatMap((run) => run.months), "tradeRouteCount"),
      foodShortageMonths: selectedRuns.flatMap((run) => run.months).filter((row) => row.foodShortage > 0).length,
      troopAttrition: sum(selectedRuns.flatMap((run) => run.months), "troopAttrition"),
    };
  }));
}

function sum(rows, field) {
  return rows.reduce((total, row) => total + row[field], 0);
}
