import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { gzipSync } from "node:zlib";
import { parseArgs } from "node:util";
import { GameSessionManager, loadScenarioCatalog } from "../dist/packages/mcp/src/session-manager.js";

const { values } = parseArgs({ options: {
  output: { type: "string", default: "artifacts/simulation-audit/release" },
  group: { type: "string" },
  turns: { type: "string", default: "120" },
  seeds: { type: "string", default: "8" },
} });
const turns = Number(values.turns);
const seedCount = Number(values.seeds);
assert.ok(Number.isInteger(turns) && turns >= 1 && turns <= 120);
assert.ok(Number.isInteger(seedCount) && seedCount >= 1);
const output = resolve(values.output);
const campaigns = [
  { key: "coalition", id: "scen_coalition_realm_190", strong: "fac_liu_biao", weak: "fac_yuan" },
  { key: "guandu", id: "scen_guandu_realm_200", strong: "fac_cao", weak: "fac_liu_zhang" },
  { key: "red-cliffs", id: "scen_red_cliffs_realm_208", strong: "fac_cao", weak: "fac_liu_bei" },
].filter((campaign) => values.group === undefined || campaign.key === values.group);
assert.ok(campaigns.length > 0);
const catalog = await loadScenarioCatalog();
await mkdir(output, { recursive: true });

for (const campaign of campaigns) {
  const samples = [];
  const examples = [];
  for (const faction of [campaign.strong, campaign.weak]) {
    for (let i = 0; i < seedCount; i += 1) {
      const run = play(campaign, faction, 1400 + i, "observe");
      samples.push(run.summary);
      if (run.summary.outcome === "defeat" && !examples.some(({ outcome }) => outcome === "defeat")) {
        await writeReplay(campaign, "defeat", run.replay);
        examples.push(run.summary);
      }
    }
  }
  const victory = play(campaign, campaign.strong, 809, "conquer");
  await writeReplay(campaign, "conquest", victory.replay);
  await writeFile(resolve(output, `${campaign.key}-actions.json`), JSON.stringify(victory.actions));
  examples.push(victory.summary);
  await writeFile(resolve(output, `${campaign.key}.json`), JSON.stringify({ samples, examples }, null, 2) + "\n");
  console.log(`${campaign.key}: ${samples.length} long runs, ${victory.summary.outcome ?? "in progress"} in ${victory.summary.months} months`);
  if (turns === 120) assert.equal(victory.summary.outcome, "victory",
    `${campaign.key} seed ${victory.summary.seed} controls ${victory.summary.finalCities} cities after ${turns} months. See ${output} for the replay.`);
}

async function writeReplay(campaign, suffix, replay) {
  await writeFile(resolve(output, `${campaign.key}-${suffix}.json.gz`), gzipSync(JSON.stringify(replay), { level: 9 }));
}

function play(campaign, faction, seed, policy) {
  const manager = new GameSessionManager(catalog);
  const created = manager.createSession(campaign.id, seed, faction);
  assert.ok(created.ok, created.error);
  const id = created.value.sessionId;
  let state = created.value.state;
  let months = 0;
  const actions = [];
  const monthly = [];
  const legal = () => manager.listLegalCommands(id, faction).value;
  const apply = (command) => {
    const result = manager.applyCommand(id, command);
    assert.ok(result.ok && result.value.outcome.ok, JSON.stringify({ campaign: campaign.id, faction, seed, command, result }));
    actions.push(command);
    state = result.value.state;
  };
  const ownership = () => Object.values(state.cities).filter((city) => city.factionId === faction);
  const record = () => {
    assertState(state);
    monthly.push({
      year: state.year, month: state.month,
      cities: ownership().length,
      troops: ownership().reduce((sum, city) => sum + city.troops, 0),
      gold: state.factions[faction].gold, food: state.factions[faction].food,
    });
  };

  if (policy === "conquer" && state.factions[faction].activeAdvisorId != null) apply({ type: "dismissAdvisor" });
  record();
  while (months < turns && state.phase !== "ended") {
    const start = state.year * 12 + state.month;
    if (state.pendingDecision != null) {
      apply({ type: "advisorDecision", choice: state.pendingDecision.kind === "prisoners" ? "invite" : "approve" });
    } else if (state.phase === "event") {
      const choice = legal().at(-1);
      assert.ok(choice, "A pending event requires a legal free response.");
      apply(choice);
    } else {
      assert.equal(state.phase, "strategy");
      if (policy === "conquer") conquerMonth();
      if (state.phase === "ended") break;
      apply({ type: "endTurn" });
    }
    if (state.phase !== "ended" && state.year * 12 + state.month > start) {
      months += 1;
      record();
    }
  }
  if (state.phase === "ended") record();
  const exported = manager.exportReplay(id, "compact");
  assert.ok(exported.ok, exported.error);
  const replay = exported.value.replay;
  const audit = manager.auditReplay(exported.value.json);
  assert.ok(audit.ok && audit.value.matches, JSON.stringify(audit.ok ? audit.value.mismatch : audit.error));
  for (const snapshot of replay.snapshots) assertState(snapshot.state);
  const events = replay.domainEvents.map(({ event }) => event);
  const longGaps = signalGaps(events, months);
  return {
    replay, actions, summary: {
      scenario: campaign.id, faction, seed, policy, months, outcome: state.campaignOutcome?.result ?? null,
      finalCities: ownership().length, commands: replay.commands.length, bytes: Buffer.byteLength(exported.value.json),
      battles: events.filter((event) => event.type === "battleStarted").length,
      captures: events.filter((event) => event.type === "cityCaptured").length,
      truces: events.filter((event) => event.type === "diplomacySucceeded" && event.objective === "truce").length,
      eliminated: events.filter((event) => event.type === "factionEliminated").length,
      ...longGaps, monthly,
    },
  };

  function conquerMonth() {
    // The conquest policy issues its own city orders, including in cities captured in prior months.
    const delegated = ownership().filter(({ delegationPolicy }) => delegationPolicy !== null).map(({ id }) => id);
    if (delegated.length > 0) apply({ type: "setCitiesDelegation", cityIds: delegated, policy: null });
    const tried = new Set();
    const canPressAttack = (command) => command.type === "march"
      && command.troops >= Math.min(15_500, state.cities[command.targetCityId].troops * .85);
    for (let attack = 0; attack < 5 && state.phase === "strategy"; attack += 1) {
      const planned = legal().filter((command) => canPressAttack(command) && !tried.has(command.targetCityId))
        .map((command) => {
          const target = state.cities[command.targetCityId], home = state.cities[command.sourceCityId];
          const relation = state.factions[target.factionId].capitalCityId === target.id ? 75 : 0;
          return { command, score: command.troops / Math.max(1000, target.troops) * 300
            + state.generals[command.generalId].stats.might + home.morale * .3 + relation + (home.isSupplied ? 20 : -60) };
        }).sort((a, b) => b.score - a.score)[0]?.command;
      if (planned === undefined) break;
      const spare = Object.values(state.generals).filter((general) => planned.troops >= 10000
        && general.cityId === planned.sourceCityId && general.id !== planned.generalId && general.factionId === faction && !general.actedThisTurn)
        .sort((a, b) => b.stats.might - a.stats.might || a.id.localeCompare(b.id))[0];
      apply(spare === undefined ? planned : { ...planned, wings: [{ generalId: spare.id, troops: Math.floor(planned.troops / 3 / 1000) * 1000 }] });
      if (state.phase === "battle") apply({ type: "setBattleControl", control: "automatic" });
      if (state.cities[planned.targetCityId].factionId !== faction) tried.add(planned.targetCityId);
    }
    if (state.phase === "ended") return;
    const currentLegal = legal();
    if (!currentLegal.some(canPressAttack)) {
      const adjacent = new Set(ownership().flatMap((city) => city.adjacentCityIds).map((id) => state.cities[id].factionId));
      const unlock = currentLegal.find((command) => (command.type === "declareHostility" || command.type === "breakAlliance")
        && adjacent.has(command.targetFactionId));
      if (unlock !== undefined) apply(unlock);
    }
    for (let count = 0; count < 3; count += 1) {
      const reinforcement = frontOfficerOrder();
      if (reinforcement === undefined) break;
      apply(reinforcement);
    }
    for (const city of ownership().sort((a, b) => a.troops - b.troops)) {
      if (city.actedThisTurn || city.delegationPolicy !== null) continue;
      const front = (land) => land.adjacentCityIds.some((id) => state.cities[id].factionId !== faction);
      const hasEnemy = front(city);
      const options = legal().filter((command) => command.cityId === city.id || command.sourceCityId === city.id);
      const reserve = options.filter((command) => command.type === "transportTroops" && !hasEnemy
        && state.cities[command.targetCityId].troops < 18000 && front(state.cities[command.targetCityId])
        && (command.count === 4000 || command.count === 3000)).at(-1);
      const recruit = options.filter((command) => command.type === "recruitTroops" && command.count <= (hasEnemy ? 5000 : 2000)
        && command.count + city.troops <= (hasEnemy ? 30000 : 10000)).at(-1);
      const action = reserve ?? recruit ?? options.find((command) => command.type === "recruitGeneral")
        ?? options.find((command) => command.type === "improveCityCommerce") ?? options.find((command) => command.type === "improveCityIrrigation");
      if (action !== undefined) apply(action);
    }
  }

  function frontOfficerOrder() {
    const cities = ownership();
    const officers = new Map(cities.map(({ id }) => [id, 0]));
    for (const general of Object.values(state.generals)) {
      if (general.factionId === faction) officers.set(general.cityId, (officers.get(general.cityId) ?? 0) + 1);
    }
    const front = (city) => city.adjacentCityIds.some((id) => state.cities[id].factionId !== faction);
    const openFronts = cities.filter((city) => front(city) && !officers.get(city.id));
    if (openFronts.length === 0) return undefined;
    const distances = new Map(openFronts.map(({ id }) => [id, 0]));
    const queue = openFronts.map(({ id }) => id);
    for (const id of queue) {
      for (const neighbor of state.cities[id].adjacentCityIds) {
        if (officers.has(neighbor) && !distances.has(neighbor)) {
          distances.set(neighbor, distances.get(id) + 1);
          queue.push(neighbor);
        }
      }
    }
    return legal().filter((command) => command.type === "moveGeneral"
      && distances.get(command.targetCityId) < distances.get(command.sourceCityId)
      && (!front(state.cities[command.sourceCityId]) || officers.get(command.sourceCityId) > 1))
      .sort((a, b) => distances.get(a.targetCityId) - distances.get(b.targetCityId)
        || Number(a.generalId === state.factions[faction].rulerGeneralId) - Number(b.generalId === state.factions[faction].rulerGeneralId)
        || state.generals[b.generalId].stats.might - state.generals[a.generalId].stats.might)[0];
  }
}

function assertState(state) {
  for (const faction of Object.values(state.factions)) {
    assert.ok(faction.gold >= 0 && faction.food >= 0, faction.id);
    if (faction.capitalCityId != null) assert.equal(state.cities[faction.capitalCityId]?.factionId, faction.id);
  }
  for (const city of Object.values(state.cities)) {
    assert.ok(city.troops >= 0 && city.troops <= 30_000 && state.factions[city.factionId], city.id);
  }
  for (const general of Object.values(state.generals)) {
    assert.ok(state.cities[general.cityId], general.id);
    if (general.factionId !== null) assert.equal(state.cities[general.cityId].factionId, general.factionId, general.id);
  }
  if (state.battle !== null) assert.ok(state.battle.round <= 12);
}

function signalGaps(events, months) {
  let month = 0, battleAt = 0, captureAt = 0, warGap = 0, territoryGap = 0;
  for (const event of events) {
    if (event.type === "turnAdvanced") month += 1;
    if (event.type === "battleStarted") {
      warGap = Math.max(warGap, month - battleAt);
      battleAt = month;
    }
    if (event.type === "cityCaptured") {
      territoryGap = Math.max(territoryGap, month - captureAt);
      captureAt = month;
    }
  }
  return {
    longestWarGap: Math.max(warGap, months - battleAt),
    longestTerritoryGap: Math.max(territoryGap, months - captureAt),
  };
}
