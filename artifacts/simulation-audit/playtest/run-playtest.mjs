import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { gzipSync } from "node:zlib";
import { parseArgs } from "node:util";
import { hexDistance } from "../../../dist/packages/core/src/battle-map.js";
import { estimateBattleAttackCasualties } from "../../../dist/packages/core/src/game.js";
import { nextOpponentBattleCommand } from "../../../dist/packages/core/src/automation.js";
import { GameSessionManager, loadScenarioCatalog } from "../../../dist/packages/mcp/src/session-manager.js";
import { readCampaignCatalog } from "../../../dist/packages/data/src/catalog-node.js";

const parsed = parseArgs({ options: {
  output: { type: "string", default: "artifacts/simulation-audit/playtest" },
  scenario: { type: "string" },
  difficulty: { type: "string" },
  skill: { type: "string" },
  "seed-count": { type: "string", default: "3" },
  "seed-start": { type: "string", default: "2400" },
  turns: { type: "string", default: "24" },
} });
const output = resolve(parsed.values.output);
const turns = Number(parsed.values.turns);
const seeds = Array.from({ length: Number(parsed.values["seed-count"]) }, (_, index) => Number(parsed.values["seed-start"]) + index);
const difficulties = parsed.values.difficulty === undefined ? ["easy", "normal", "hard"] : [parsed.values.difficulty];
const skillLevels = parsed.values.skill === undefined ? ["beginner", "intermediate", "expert"] : [parsed.values.skill];
const allScenarioIds = ["scen_coalition_realm_190", "scen_guandu_realm_200", "scen_red_cliffs_realm_208"];
const scenarioIds = parsed.values.scenario === undefined ? allScenarioIds : [parsed.values.scenario];
assert.ok(Number.isInteger(turns) && turns >= 1 && turns <= 120);
assert.ok(seeds.length > 0 && seeds.every((seed) => Number.isInteger(seed) && seed >= 0 && seed <= 0xffff_ffff));
assert.ok(scenarioIds.every((id) => allScenarioIds.includes(id)));
assert.ok(difficulties.every((difficulty) => ["easy", "normal", "hard"].includes(difficulty)));
assert.ok(skillLevels.every((skill) => ["beginner", "intermediate", "expert"].includes(skill)));
const labels = { easy: "쉬움", normal: "보통", hard: "어려움", beginner: "초보", intermediate: "중수", expert: "고수" };
const packageJson = JSON.parse(await readFile("package.json", "utf8"));
const version = (await readFile("VERSION", "utf8")).trim();
const campaignCatalog = await readCampaignCatalog();
const sessionCatalog = await loadScenarioCatalog();
await mkdir(resolve(output, "replays"), { recursive: true });

const sessions = [];
for (const scenarioId of scenarioIds) {
  const campaign = campaignCatalog.get(scenarioId);
  assert.ok(campaign, `Missing campaign ${scenarioId}`);
  const recommended = campaign.briefings.find(({ recommended: isRecommended }) => isRecommended);
  assert.ok(recommended, `Missing recommended faction for ${scenarioId}`);
  for (const difficulty of difficulties) {
    for (const skill of skillLevels) {
      for (const seed of seeds) {
        sessions.push(await play({ campaign, factionId: recommended.factionId, difficulty, skill, seed }));
      }
    }
  }
}
const interactionProbes = probeDelegation(campaignCatalog, sessionCatalog, scenarioIds);

const groups = [];
for (const scenarioId of scenarioIds) {
  for (const difficulty of difficulties) {
    for (const skill of skillLevels) {
      const samples = sessions.filter((session) => session.scenarioId === scenarioId
        && session.difficulty === difficulty && session.skill === skill);
      groups.push(summarizeGroup(samples));
    }
  }
}

const report = {
  formatVersion: 1,
  applicationVersion: version,
  packageName: packageJson.name,
  gitCommit: await gitCommit(),
  generatedAt: new Date().toISOString(),
  method: {
    scenarioIds,
    difficulties,
    skillLevels,
    seeds,
    requestedTurns: turns,
    selection: "Each global campaign's data-designated recommended starting faction.",
    difficultyMechanics: "Difficulty is applied when createInitialState builds the campaign: opposing faction gold, food and garrisons use 0.9x / 1.0x / 1.1x for easy / normal / hard; the opposing strategist's lookahead depth also varies. Player starting resources are unchanged.",
    personas: {
      beginner: "Keeps the campaign's initial balanced delegation, closes each month, selects a legal free event option, and leaves battles to automation.",
      intermediate: "Manually controls delegated frontline cities, delegates the rear, attacks only with at least a 1.30 force-to-garrison ratio while preserving a reserve, recruits at weak fronts, and uses manual greedy battle actions.",
      expert: "Removes delegation, ranks city attacks by force ratio, commander might, supply and target value, permits up to two attacks per month, transfers reserves and officers toward exposed fronts, and uses damage-aware manual battle actions.",
    },
    notes: [
      "These are deterministic rule-based AI policies, not sampled human skill groups.",
      "NPC turns and delegated city orders use the production game automation; player actions and tactical commands are stored in the replay.",
      "The playtest drives the MCP session manager directly; it does not measure browser layout, input discoverability, audio or real-time pacing.",
    ],
  },
  campaigns: scenarioIds.map((id) => {
    const campaign = campaignCatalog.get(id);
    const recommended = campaign.briefings.find(({ recommended: isRecommended }) => isRecommended);
    const faction = campaign.scenario.factions.find(({ id: factionId }) => factionId === recommended.factionId);
    return { scenarioId: id, title: campaign.scenario.title, recommendedFactionId: recommended.factionId, recommendedFactionName: faction.name, cityCount: campaign.scenario.cities.length };
  }),
  sessionCount: sessions.length,
  groupCount: groups.length,
  interactionProbes,
  sessions,
  groups,
  overall: summarizeGroup(sessions),
};
await writeFile(resolve(output, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
console.log(JSON.stringify({ report: resolve(output, "report.json"), sessions: sessions.length, groups: groups.length, summary: report.overall }, null, 2));

async function play({ campaign, factionId, difficulty, skill, seed }) {
  const manager = new GameSessionManager(sessionCatalog);
  const created = manager.createSession(campaign.scenario.id, seed, factionId, difficulty);
  assert.ok(created.ok, created.error);
  const sessionId = created.value.sessionId;
  let state = created.value.state;
  const playerInputs = [];
  const monthly = [];
  let completedTurns = 0;
  let loopSteps = 0;

  const apply = (command, kind = "strategy") => {
    const result = manager.applyCommand(sessionId, command);
    assert.ok(result.ok, `${campaign.scenario.id}/${difficulty}/${skill}/${seed}: ${result.error}`);
    assert.ok(result.value.outcome.ok, `${JSON.stringify(command)}: ${JSON.stringify(result.value.outcome.error)}`);
    state = result.value.state;
    if (kind !== "automated-battle") playerInputs.push({ type: command.type, kind, year: state.year, month: state.month });
    return result.value;
  };

  while (completedTurns < turns && state.phase !== "ended") {
    if (++loopSteps > 20_000) throw new Error(`AI step limit reached: ${campaign.scenario.id}/${difficulty}/${skill}/${seed}`);
    if (state.phase === "event") {
      const event = state.events.find(({ id }) => id === state.pendingEventId);
      assert.ok(event, `Missing pending event ${state.pendingEventId}`);
      const legal = manager.listLegalCommands(sessionId, factionId);
      assert.ok(legal.ok, legal.error);
      const choice = event.choices.find((candidate) => candidate.costsRequired !== true
        && legal.value.some((command) => command.type === "chooseEvent" && command.choiceId === candidate.id))
        ?? event.choices.find((candidate) => legal.value.some((command) => command.type === "chooseEvent" && command.choiceId === candidate.id));
      assert.ok(choice, `No legal response for ${event.id}`);
      apply({ type: "chooseEvent", choiceId: choice.id }, "event");
      continue;
    }
    if (state.phase === "battle") {
      resolveBattle(manager, sessionId, factionId, skill, apply, () => state = manager.getGameState(sessionId).value);
      continue;
    }
    assert.equal(state.phase, "strategy");

    if (skill !== "beginner") {
      const owned = ownedCities(state, factionId);
      const frontIds = new Set(owned.filter((city) => isFrontCity(state, city, factionId)).map(({ id }) => id));
      const clearIds = owned.filter((city) => city.delegationPolicy !== null
        && (skill === "expert" || frontIds.has(city.id))).map(({ id }) => id);
      if (clearIds.length > 0) apply({ type: "setCitiesDelegation", cityIds: clearIds, policy: null }, "delegation");

      if (skill === "expert") {
        transferReserve(manager, sessionId, factionId, apply, () => state);
        repositionOfficer(manager, sessionId, factionId, apply, () => state);
      }

      const candidateCities = ownedCities(state, factionId)
        .filter((city) => city.delegationPolicy === null && !city.actedThisTurn)
        .sort((left, right) => Number(isFrontCity(state, right, factionId)) - Number(isFrontCity(state, left, factionId))
          || left.troops - right.troops || left.id.localeCompare(right.id));
      let attacks = 0;
      for (const city of candidateCities) {
        if (state.phase !== "strategy" || state.phase === "ended") break;
        const legal = manager.listLegalCommands(sessionId, factionId);
        assert.ok(legal.ok, legal.error);
        const attackLimit = skill === "expert" ? 2 : 1;
        const march = attacks < attackLimit ? chooseMarch(state, city.id, legal.value, skill) : null;
        if (march !== null) {
          apply(march, "march");
          attacks += 1;
          if (state.phase === "battle") {
            resolveBattle(manager, sessionId, factionId, skill, apply, () => state = manager.getGameState(sessionId).value);
          }
          continue;
        }
        const action = chooseCityOrder(state, city.id, legal.value, skill, isFrontCity(state, city, factionId));
        if (action !== null) apply(action, "city-order");
      }
    }

    const before = { year: state.year, month: state.month };
    apply({ type: "endTurn" }, "month-close");
    const advanced = state.year * 12 + state.month > before.year * 12 + before.month;
    if (advanced) completedTurns += 1;
    else assert.equal(state.phase, "ended", `Month did not advance from ${before.year}-${before.month}`);
    monthly.push(snapshot(state, factionId, completedTurns + Number(!advanced), playerInputs.length));
  }

  const exported = manager.exportReplay(sessionId, "compact");
  assert.ok(exported.ok, exported.error);
  const audit = manager.auditReplay(exported.value.json);
  assert.ok(audit.ok && audit.value.matches,
    `Replay mismatch for ${campaign.scenario.id}/${difficulty}/${skill}/${seed}: ${JSON.stringify(audit.ok ? audit.value.mismatch : audit.error)}`);
  const replayBytes = Buffer.from(exported.value.json);
  const gzip = gzipSync(replayBytes, { level: 9 });
  const replayName = `${campaign.scenario.id}-${difficulty}-${skill}-${seed}.json.gz`;
  await writeFile(resolve(output, "replays", replayName), gzip);

  const events = exported.value.replay.domainEvents.map(({ event }) => event);
  const startedById = new Map(exported.value.replay.domainEvents.filter(({ event }) => event.type === "battleStarted")
    .map(({ event }) => [event.battleId, event.attackerFactionId]));
  const playerAttackIds = new Set([...startedById].filter(([, attackerFactionId]) => attackerFactionId === factionId)
    .map(([battleId]) => battleId));
  const playerAttackResults = exported.value.replay.domainEvents.filter(({ event }) =>
    event.type === "battleResolved" && playerAttackIds.has(event.battleId));
  const startCities = Object.values(created.value.state.cities).filter(({ factionId: owner }) => owner === factionId).length;
  const finalOwned = ownedCities(state, factionId);
  const inputCounts = Object.fromEntries([...new Set(playerInputs.map(({ type }) => type))]
    .map((type) => [type, playerInputs.filter((input) => input.type === type).length]));
  const goldZeroMonths = monthly.filter(({ gold }) => gold === 0).length;
  const foodZeroMonths = monthly.filter(({ food }) => food === 0).length;
  const session = {
    scenarioId: campaign.scenario.id,
    difficulty,
    skill,
    seed,
    activeFactionId: factionId,
    turnsAdvanced: completedTurns,
    finalMonth: `${state.year}-${String(state.month).padStart(2, "0")}`,
    outcome: state.campaignOutcome?.result ?? "ongoing",
    outcomeAt: state.campaignOutcome === null ? null : `${state.campaignOutcome.year}-${String(state.campaignOutcome.month).padStart(2, "0")}`,
    startCityCount: startCities,
    finalCityCount: finalOwned.length,
    cityChange: finalOwned.length - startCities,
    finalCityShare: Number((finalOwned.length / Object.keys(state.cities).length).toFixed(3)),
    finalTroops: finalOwned.reduce((total, city) => total + city.troops, 0),
    finalGold: state.factions[factionId].gold,
    finalFood: state.factions[factionId].food,
    minimumMonthlyGold: Math.min(...monthly.map(({ gold }) => gold)),
    minimumMonthlyFood: Math.min(...monthly.map(({ food }) => food)),
    goldZeroMonths,
    foodZeroMonths,
    goldBelow5000Months: monthly.filter(({ gold }) => gold < 5_000).length,
    unsuppliedCityMonths: monthly.reduce((total, month) => total + month.supplyBlockedCities, 0),
    maximumUnsuppliedCities: Math.max(0, ...monthly.map(({ supplyBlockedCities }) => supplyBlockedCities)),
    playerBattlesStarted: events.filter((event) => event.type === "battleStarted" && event.attackerFactionId === factionId).length,
    playerBattlesResolved: events.filter((event) => event.type === "battleResolved" && (event.winnerFactionId === factionId || event.loserFactionId === factionId)).length,
    playerBattleWins: events.filter((event) => event.type === "battleResolved" && event.winnerFactionId === factionId).length,
    playerAttacksResolved: playerAttackResults.length,
    playerAttackWins: playerAttackResults.filter(({ event }) => event.winnerFactionId === factionId).length,
    playerAttackLosses: playerAttackResults.filter(({ event }) => event.winnerFactionId !== factionId).length,
    playerAttackCauses: Object.fromEntries([...new Set(playerAttackResults.map(({ event }) => event.cause))]
      .map((cause) => [cause, playerAttackResults.filter(({ event }) => event.cause === cause).length])),
    playerAttackWinCauses: aggregateCauseCounts(playerAttackResults.filter(({ event }) => event.winnerFactionId === factionId)),
    playerAttackLossCauses: aggregateCauseCounts(playerAttackResults.filter(({ event }) => event.winnerFactionId !== factionId)),
    playerCitiesCaptured: events.filter((event) => event.type === "cityCaptured" && event.newFactionId === factionId).length,
    playerCitiesLost: events.filter((event) => event.type === "cityCaptured" && event.previousFactionId === factionId).length,
    eliminations: events.filter((event) => event.type === "factionEliminated").length,
    triggeredEvents: events.filter((event) => event.type === "eventTriggered").length,
    eventChoices: events.filter((event) => event.type === "eventChoiceResolved").length,
    playerInputCount: playerInputs.length,
    playerCityOrders: playerInputs.filter(({ kind }) => ["city-order", "march"].includes(kind)).length,
    playerCommandsPerTurn: Number((playerInputs.length / Math.max(1, completedTurns)).toFixed(1)),
    inputCounts,
    monthly,
    replay: `replays/${replayName}`,
    replaySha256: createHash("sha256").update(replayBytes).digest("hex"),
    replayGzipSha256: createHash("sha256").update(gzip).digest("hex"),
    commandCount: exported.value.replay.commands.length,
    eventCount: exported.value.replay.domainEvents.length,
    replayAudit: audit.value,
  };
  console.log(`${campaign.scenario.title} · ${labels[difficulty]} · ${labels[skill]} · ${seed}: ${session.outcome}, ${session.finalCityCount}/${Object.keys(state.cities).length} cities, ${session.playerBattlesStarted} attacks`);
  return session;
}

function resolveBattle(manager, sessionId, factionId, skill, apply, refresh) {
  let state = manager.getGameState(sessionId).value;
  if (state.battle?.formation?.control === "pending") {
    apply({ type: "setBattleControl", control: skill === "beginner" ? "automatic" : "manual" }, "battle-control");
    state = manager.getGameState(sessionId).value;
  }
  if (skill === "beginner" || state.battle?.formation?.control === "automatic") {
    refresh();
    return;
  }
  for (let count = 0; state.phase === "battle" && count < 600; count += 1) {
    const battleFaction = state.battle.activeFactionId;
    let command;
    if (battleFaction !== factionId) {
      command = nextOpponentBattleCommand(state);
      if (command === null) command = { type: "endBattleTurn" };
    } else {
      const legal = manager.listLegalCommands(sessionId, factionId);
      assert.ok(legal.ok, legal.error);
      command = chooseBattleCommand(state, legal.value, skill);
    }
    apply(command, battleFaction === factionId ? "battle-action" : "automated-battle");
    state = manager.getGameState(sessionId).value;
  }
  assert.notEqual(state.phase, "battle", `Battle exceeded 600 commands in ${sessionId}`);
  refresh();
}

function chooseBattleCommand(state, legal, skill) {
  const battle = state.battle;
  const factionId = battle.activeFactionId;
  const active = Object.values(battle.units).filter((unit) => unit.factionId === factionId && unit.troops > 0 && unit.morale > 0);
  const enemies = Object.values(battle.units).filter((unit) => unit.factionId !== factionId && unit.troops > 0 && unit.morale > 0);
  const unitActionTypes = new Set(["moveBattleUnit", "waitBattleUnit", "attackBattleUnit", "shootBattleUnit", "useBattleTactic"]);
  const unitActions = legal.filter(({ type }) => unitActionTypes.has(type));
  if (unitActions.length === 0) return { type: "endBattleTurn" };

  const attacks = unitActions.flatMap((command) => {
    if (command.type === "attackBattleUnit" || command.type === "shootBattleUnit") {
      const damage = estimateBattleAttackCasualties(state, command.attackerGeneralId, command.targetGeneralId, command.type === "shootBattleUnit");
      return [{ command, score: (damage?.maximum ?? 0) + (damage?.minimum ?? 0) / 2 }];
    }
    if (command.type === "useBattleTactic" && command.tactic === "fire" && command.targetGeneralId !== undefined) {
      const damage = estimateBattleAttackCasualties(state, command.generalId, command.targetGeneralId, true);
      return [{ command, score: (damage?.maximum ?? 0) + (damage?.minimum ?? 0) / 2 - 100 }];
    }
    if (skill === "expert" && command.type === "useBattleTactic" && command.tactic === "confuse" && command.targetGeneralId !== undefined) {
      const target = battle.units[command.targetGeneralId];
      return [{ command, score: target === undefined ? 0 : target.troops * 0.3 + (target.morale < 45 ? 1000 : 0) }];
    }
    if (skill === "expert" && command.type === "useBattleTactic" && command.tactic === "rally") {
      const unit = battle.units[command.generalId];
      return [{ command, score: unit === undefined ? 0 : (100 - unit.morale) * unit.troops / 100 }];
    }
    return [];
  }).sort((left, right) => right.score - left.score);
  if (attacks[0] !== undefined && attacks[0].score > 0) return attacks[0].command;

  const moves = unitActions.filter((command) => command.type === "moveBattleUnit").map((command) => {
    const unit = battle.units[command.generalId];
    if (unit === undefined) return { command, score: -1 };
    const before = Math.min(...enemies.map((enemy) => hexDistance(unit.position, enemy.position)), 99);
    const after = Math.min(...enemies.map((enemy) => hexDistance(command.destination, enemy.position)), 99);
    const objective = battle.formation?.objective;
    const objectiveProgress = objective === undefined ? 0 : hexDistance(unit.position, objective) - hexDistance(command.destination, objective);
    return { command, score: (before - after) * 100 + (skill === "expert" ? objectiveProgress * 8 : 0) };
  }).sort((left, right) => right.score - left.score);
  if (moves[0]?.score > 0) return moves[0].command;

  const waits = unitActions.filter((command) => command.type === "waitBattleUnit");
  return waits[0] ?? { type: "endBattleTurn" };
}

function chooseMarch(state, cityId, legal, skill) {
  const city = state.cities[cityId];
  if (city === undefined || !isFrontCity(state, city, state.playerFactionId)) return null;
  const ratio = skill === "expert" ? 1.12 : 1.3;
  const reserve = skill === "expert" ? 3_000 : 4_000;
  const candidates = legal.filter((command) => command.type === "march" && command.sourceCityId === cityId
    && command.troops <= city.troops - reserve
    && command.troops >= Math.ceil(Math.max(1_000, state.cities[command.targetCityId].troops * ratio) / 1_000) * 1_000)
    .map((command) => {
      const target = state.cities[command.targetCityId];
      const commander = state.generals[command.generalId];
      const defenderFaction = state.factions[target.factionId];
      const supply = city.isSupplied ? 300 : -1000;
      const capital = defenderFaction.capitalCityId === target.id ? 1200 : 0;
      const score = supply + capital + (commander?.stats.might ?? 0) * 8 - target.troops * 0.03 - command.troops * 0.01;
      return { command, score, troopsNeeded: command.troops };
    }).sort((left, right) => right.score - left.score || left.troopsNeeded - right.troopsNeeded);
  return candidates[0]?.command ?? null;
}

function chooseCityOrder(state, cityId, legal, skill, frontline) {
  const city = state.cities[cityId];
  if (city === undefined) return null;
  const actions = legal.filter((command) => "cityId" in command && command.cityId === cityId);
  const recruits = actions.filter((command) => command.type === "recruitTroops");
  const targetPressure = Math.max(0, ...city.adjacentCityIds.map((id) => {
    const target = state.cities[id];
    return target !== undefined && target.factionId !== city.factionId && isHostile(state, city.factionId, target.factionId) ? target.troops : 0;
  }));
  if (frontline && (city.troops < Math.min(16_000, targetPressure * 0.75) || city.troops < (skill === "expert" ? 12_000 : 9_000))) {
    const desired = skill === "expert" ? 5_000 : 2_000;
    const recruit = recruits.find(({ count }) => count === desired) ?? recruits.filter(({ count }) => count <= desired).at(-1);
    if (recruit !== undefined) return recruit;
  }
  if (skill === "expert" && city.troops < 7_000) {
    const recruit = recruits.at(-1);
    if (recruit !== undefined) return recruit;
  }
  if (skill === "expert") {
    const general = actions.find((command) => command.type === "recruitGeneral");
    if (general !== undefined && state.factions[city.factionId].gold > 1200) return general;
  }
  const improvements = actions.filter((command) => ["developCity", "improveCityCommerce", "improveCityIrrigation"].includes(command.type));
  const statFor = (type) => type === "developCity" ? city.development
    : type === "improveCityCommerce" ? city.commerce : city.irrigation;
  return improvements.sort((left, right) => statFor(left.type) - statFor(right.type) || left.type.localeCompare(right.type))[0]
    ?? recruits[0]
    ?? null;
}

function transferReserve(manager, sessionId, factionId, apply, getState) {
  const state = getState();
  const legal = manager.listLegalCommands(sessionId, factionId);
  assert.ok(legal.ok, legal.error);
  const fronts = new Set(ownedCities(state, factionId).filter((city) => isFrontCity(state, city, factionId)).map(({ id }) => id));
  const candidates = legal.value.filter((command) => command.type === "transportTroops" && !fronts.has(command.sourceCityId)
    && fronts.has(command.targetCityId) && command.count >= 4_000 && command.count <= 8_000
    && state.cities[command.sourceCityId].troops - command.count >= 7_000
    && state.cities[command.targetCityId].troops < 18_000)
    .map((command) => ({ command, score: (18_000 - state.cities[command.targetCityId].troops) - command.count * 0.25 }))
    .sort((left, right) => right.score - left.score);
  const selected = candidates[0]?.command;
  if (selected !== undefined) apply(selected, "logistics");
}

function repositionOfficer(manager, sessionId, factionId, apply, getState) {
  const state = getState();
  const fronts = ownedCities(state, factionId).filter((city) => isFrontCity(state, city, factionId));
  const stationed = (cityId) => Object.values(state.generals).filter((general) => general.cityId === cityId && general.factionId === factionId);
  const vacant = fronts.filter((city) => stationed(city.id).length === 0).sort((a, b) => a.troops - b.troops);
  if (vacant.length === 0) return;
  const legal = manager.listLegalCommands(sessionId, factionId);
  assert.ok(legal.ok, legal.error);
  const target = vacant[0];
  const candidates = legal.value.filter((command) => command.type === "moveGeneral" && command.targetCityId === target.id
    && stationed(command.sourceCityId).length >= 2)
    .sort((left, right) => state.generals[right.generalId].stats.might - state.generals[left.generalId].stats.might);
  if (candidates[0] !== undefined) apply(candidates[0], "officer-move");
}

function isFrontCity(state, city, factionId) {
  return city.adjacentCityIds.some((id) => state.cities[id] !== undefined
    && state.cities[id].factionId !== factionId && isHostile(state, factionId, state.cities[id].factionId));
}

function isHostile(state, first, second) {
  return state.diplomacy.some(({ factionA, factionB, status }) => status === "hostile"
    && ((factionA === first && factionB === second) || (factionA === second && factionB === first)));
}

function ownedCities(state, factionId) {
  return Object.values(state.cities).filter((city) => city.factionId === factionId);
}

function probeDelegation(campaigns, catalog, ids) {
  return ids.map((scenarioId) => {
    const campaign = campaigns.get(scenarioId);
    const factionId = campaign.briefings.find(({ recommended }) => recommended).factionId;
    const manager = new GameSessionManager(catalog);
    const created = manager.createSession(scenarioId, 7700, factionId, "normal");
    assert.ok(created.ok, created.error);
    const initial = created.value.state;
    const owned = ownedCities(initial, factionId);
    const city = owned.find((candidate) => candidate.delegationPolicy !== null && candidate.development < 100
      && initial.factions[factionId].gold >= 100);
    assert.ok(city, `No delegated city available for the delegation probe in ${scenarioId}`);
    const legalBefore = manager.listLegalCommands(created.value.sessionId, factionId);
    assert.ok(legalBefore.ok, legalBefore.error);
    const blockedListed = legalBefore.value.some((command) => command.type === "developCity" && command.cityId === city.id);
    const blocked = manager.applyCommand(created.value.sessionId, { type: "developCity", cityId: city.id });
    assert.ok(blocked.ok, blocked.error);
    const rejection = blocked.value.outcome.ok ? null : blocked.value.outcome.error.code;
    const unchangedAfterRejection = JSON.stringify(blocked.value.state) === JSON.stringify(initial);
    const unassigned = manager.applyCommand(created.value.sessionId, { type: "setCitiesDelegation", cityIds: [city.id], policy: null });
    assert.ok(unassigned.ok && unassigned.value.outcome.ok, JSON.stringify(unassigned));
    const legalAfter = manager.listLegalCommands(created.value.sessionId, factionId);
    assert.ok(legalAfter.ok, legalAfter.error);
    const manualListedAfter = legalAfter.value.some((command) => command.type === "developCity" && command.cityId === city.id);
    const manual = manager.applyCommand(created.value.sessionId, { type: "developCity", cityId: city.id });
    assert.ok(manual.ok, manual.error);
    return {
      scenarioId,
      activeFactionId: factionId,
      initialOwnedCities: owned.length,
      initiallyDelegatedCities: owned.filter((candidate) => candidate.delegationPolicy !== null).length,
      delegatedCityProbed: city.id,
      manualOrderListedWhileDelegated: blockedListed,
      delegatedOrderRejection: rejection,
      stateUnchangedAfterRejectedOrder: unchangedAfterRejection,
      manualOrderListedAfterUndelegation: manualListedAfter,
      manualOrderAcceptedAfterUndelegation: manual.value.outcome.ok,
    };
  });
}

function snapshot(state, factionId, turn, playerInputCount) {
  const cities = ownedCities(state, factionId);
  return {
    turn,
    year: state.year,
    month: state.month,
    phase: state.phase,
    cities: cities.length,
    troops: cities.reduce((total, city) => total + city.troops, 0),
    gold: state.factions[factionId].gold,
    food: state.factions[factionId].food,
    supplyBlockedCities: cities.filter(({ isSupplied }) => !isSupplied).length,
    playerInputCount,
  };
}

function summarizeGroup(samples) {
  const mean = (key) => Number((samples.reduce((total, sample) => total + sample[key], 0) / Math.max(1, samples.length)).toFixed(2));
  const unique = (key) => new Set(samples.map((sample) => sample[key])).size === 1 ? samples[0]?.[key] ?? null : null;
  const outcomes = Object.fromEntries(["victory", "defeat", "ongoing"].map((outcome) => [outcome, samples.filter((sample) => sample.outcome === outcome).length]));
  const totalAttacks = samples.reduce((total, sample) => total + sample.playerBattlesStarted, 0);
  const totalCaptures = samples.reduce((total, sample) => total + sample.playerCitiesCaptured, 0);
  const totalResolvedAttacks = samples.reduce((total, sample) => total + sample.playerAttacksResolved, 0);
  const totalAttackWins = samples.reduce((total, sample) => total + sample.playerAttackWins, 0);
  const playerAttackCauses = {};
  const playerAttackWinCauses = {};
  const playerAttackLossCauses = {};
  for (const sample of samples) {
    for (const [cause, count] of Object.entries(sample.playerAttackCauses)) {
      playerAttackCauses[cause] = (playerAttackCauses[cause] ?? 0) + count;
    }
    for (const [cause, count] of Object.entries(sample.playerAttackWinCauses)) {
      playerAttackWinCauses[cause] = (playerAttackWinCauses[cause] ?? 0) + count;
    }
    for (const [cause, count] of Object.entries(sample.playerAttackLossCauses)) {
      playerAttackLossCauses[cause] = (playerAttackLossCauses[cause] ?? 0) + count;
    }
  }
  return {
    scenarioId: unique("scenarioId"),
    difficulty: unique("difficulty"),
    skill: unique("skill"),
    sampleCount: samples.length,
    outcomes,
    meanTurnsAdvanced: mean("turnsAdvanced"),
    meanFinalCityCount: mean("finalCityCount"),
    meanCityChange: mean("cityChange"),
    meanFinalCityShare: mean("finalCityShare"),
    meanFinalTroops: mean("finalTroops"),
    meanFinalGold: mean("finalGold"),
    meanFinalFood: mean("finalFood"),
    meanPlayerBattlesStarted: mean("playerBattlesStarted"),
    meanPlayerBattlesResolved: mean("playerBattlesResolved"),
    meanPlayerBattleWins: mean("playerBattleWins"),
    meanCitiesCaptured: mean("playerCitiesCaptured"),
    meanCapturesPerPlayerAttack: Number((totalCaptures / Math.max(1, totalAttacks)).toFixed(2)),
    meanPlayerAttacksResolved: mean("playerAttacksResolved"),
    meanPlayerAttackWins: mean("playerAttackWins"),
    playerAttackWinRate: Number((totalAttackWins / Math.max(1, totalResolvedAttacks)).toFixed(3)),
    playerAttackCauses,
    playerAttackWinCauses,
    playerAttackLossCauses,
    meanCitiesLost: mean("playerCitiesLost"),
    meanGoldZeroMonths: mean("goldZeroMonths"),
    meanFoodZeroMonths: mean("foodZeroMonths"),
    meanPlayerCommandsPerTurn: mean("playerCommandsPerTurn"),
    meanGoldBelow5000Months: mean("goldBelow5000Months"),
    meanUnsuppliedCityMonths: mean("unsuppliedCityMonths"),
    samplesWithUnsuppliedCities: samples.filter((sample) => sample.unsuppliedCityMonths > 0).length,
    maximumUnsuppliedCities: Math.max(0, ...samples.map((sample) => sample.maximumUnsuppliedCities)),
    minimumMonthlyGold: Math.min(...samples.map((sample) => sample.minimumMonthlyGold)),
    minimumMonthlyFood: Math.min(...samples.map((sample) => sample.minimumMonthlyFood)),
    replayAuditsPassed: samples.filter((sample) => sample.replayAudit.matches).length,
    meanCommandCount: mean("commandCount"),
  };
}

function aggregateCauseCounts(results) {
  const totals = {};
  for (const { event } of results) totals[event.cause] = (totals[event.cause] ?? 0) + 1;
  return totals;
}

async function gitCommit() {
  const { execFile } = await import("node:child_process");
  return await new Promise((resolvePromise) => execFile("git", ["rev-parse", "HEAD"], (error, stdout) =>
    resolvePromise(error ? null : stdout.trim())));
}
