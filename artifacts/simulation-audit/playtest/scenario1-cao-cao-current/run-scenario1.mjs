import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";
import { parseArgs } from "node:util";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { coordinateKey, findBattleObjectiveMove, hexDistance } from "../../../../dist/packages/core/src/battle-map.js";
import { estimateBattleAttackCasualties } from "../../../../dist/packages/core/src/game.js";
import { nextOpponentBattleCommand } from "../../../../dist/packages/core/src/automation.js";

const root = resolve(fileURLToPath(new URL("../../../../", import.meta.url)));
const defaults = { seedStart: 3100, seedCount: 3, turns: 24, output: "artifacts/simulation-audit/playtest/scenario1-cao-cao-current" };
const modes = ["advisor-auto", "direct-cautious", "direct-aggressive", "direct-cautious-flanks", "direct-aggressive-flanks", "direct-cautious-objective", "direct-aggressive-objective"];
const options = parseOptions(process.argv.slice(2), defaults);
const output = resolve(root, options.output);
const scenarioId = "scen_guandu_realm_200";
const factionId = "fac_cao";
const difficulties = ["easy", "normal", "hard"];
const selectedModes = options.modes ?? modes;
const seeds = Array.from({ length: options.seedCount }, (_, index) => options.seedStart + index);
const version = (await readFile(resolve(root, "VERSION"), "utf8")).trim();
const commit = execFileSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" }).trim();
const client = new Client({ name: "sanguo-lite-scenario1-playtest", version });
const transport = new StdioClientTransport({
  command: process.execPath,
  args: ["dist/packages/mcp/src/server.js"],
  cwd: root,
  stderr: "pipe",
});
transport.stderr?.on("data", (chunk) => process.stderr.write(`MCP server: ${chunk.toString()}`));

await mkdir(resolve(output, "replays"), { recursive: true });
const sessions = [];
try {
  await client.connect(transport);
  const scenarios = await callTool("list_scenarios");
  assert.ok(scenarios.some(({ id }) => id === scenarioId), `MCP does not expose ${scenarioId}.`);
  for (const difficulty of difficulties) {
    for (const mode of selectedModes) {
      for (const seed of seeds) {
        sessions.push(await play({ difficulty, mode, seed }));
      }
    }
  }
} finally {
  await client.close();
}

const groups = selectedModes.flatMap((mode) => difficulties.map((difficulty) => {
  const samples = sessions.filter((session) => session.mode === mode && session.difficulty === difficulty);
  return summarize(samples, { mode, difficulty });
}));
const report = {
  formatVersion: 1,
  generatedAt: new Date().toISOString(),
  applicationVersion: version,
  gitCommit: commit,
  scenario: { id: scenarioId, title: "관도 대치", factionId, factionName: "조조군", cityCount: 40, scenarioDigest: sessions[0]?.scenarioDigest ?? null },
  method: {
    requestedMonths: options.turns,
    seeds,
    difficulties,
    modes: {
      "advisor-auto": "시나리오가 처음 임명하는 책사와 기본 균형 위임을 유지한다. MCP advance_turns로 게임의 책사, 위임, 상대 세력과 자동 전술 전투를 실행한다.",
      "direct-cautious": "책사를 해임한 뒤, 조종 AI가 행동 가능한 도시마다 한 건씩 명령하고 한 달에 단일 장수 출진을 최대 한 번 선택한다. 출진 병력은 목표 수비대의 1.30배 이상이며 4,000명을 남긴다.",
      "direct-aggressive": "책사를 해임한 뒤, 조종 AI가 행동 가능한 도시마다 한 건씩 명령하고 한 달에 단일 장수 출진을 최대 두 번 선택한다. 출진 병력은 목표 수비대의 1.12배 이상이며 3,000명을 남긴다.",
      "direct-cautious-flanks": "조심스러운 친정 정책에 게임 책사의 측면 장수 편성 규칙을 적용한다. 출진 가능한 추가 장수 최대 두 명이 부대를 나눠 이끈다.",
      "direct-aggressive-flanks": "공격적인 친정 정책에 게임 책사의 측면 장수 편성 규칙을 적용한다. 출진 가능한 추가 장수 최대 두 명이 부대를 나눠 이끈다.",
      "direct-cautious-objective": "조심스러운 친정 정책에 측면 장수 편성과 거점 우선 전술 조언을 적용한다. 직접 조종 AI가 전투 중 명령을 하나씩 고른다.",
      "direct-aggressive-objective": "공격적인 친정 정책에 측면 장수 편성과 거점 우선 전술 조언을 적용한다. 직접 조종 AI가 전투 중 명령을 하나씩 고른다.",
    },
    sharedHandling: "책사 자동·기본 친정 방식은 게임의 자동 전술 전투를 사용한다. 거점 전술 방식은 조조군 전투 명령을 직접 골라 실행하고 상대 전투는 게임 자동 정책에 맡긴다. 모든 방식에서 무료 사건 응답 중 첫 항목을 고르고 포로 처분은 석방한다. 난이도는 상대 세력의 초기 자원·수비 병력에 영향을 주며 조조군 시작 자원은 바꾸지 않는다.",
    interpretation: [
      "규칙 기반 AI 플레이이며 사람의 플레이나 LLM 에이전트의 실력 평가가 아니다.",
      "24개월 표본은 초기 압박과 운영을 본다. 목표 진행 기간인 48~96개월의 전체 전역 평가는 아니다.",
      "설정마다 시드 세 개를 사용한 탐색 표본이다. 평균만으로 밸런스를 확정할 수 없다.",
      "친정 정책은 휴리스틱이며 게임 책사의 전략 판단과 다르다.",
    ],
  },
  sessionCount: sessions.length,
  groups,
  sessions,
};
await writeFile(resolve(output, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
console.log(JSON.stringify({ report: resolve(output, "report.json"), sessionCount: report.sessionCount, groups }, null, 2));

async function play({ difficulty, mode, seed }) {
  const created = await callTool("create_session", { scenarioId, seed, activeFactionId: factionId, difficulty });
  const sessionId = created.sessionId;
  const initialState = created.state;
  const startingCities = cityCount(initialState, factionId);
  const startMonth = monthNumber(initialState);
  const monthly = [];
  const commandCounts = {};
  let manualStrategicCommands = 0;
  let playerWings = 0;
  let eventChoices = 0;
  let prisonerDecisions = 0;
  let stepCount = 0;
  let state = initialState;

  const refresh = async () => state = await callTool("get_game_state", { sessionId });
  const apply = async (command, { playerBattleAutomation = false, manual = false } = {}) => {
    const args = { sessionId, command, ...(playerBattleAutomation ? { playerBattleAutomation: true } : {}) };
    const result = await callTool("apply_command", args);
    assert.ok(result.outcome?.ok, `${mode}/${difficulty}/${seed}: ${JSON.stringify(command)} -> ${JSON.stringify(result.outcome?.error)}`);
    state = result.state;
    commandCounts[command.type] = (commandCounts[command.type] ?? 0) + 1;
    if (manual && command.type !== "setBattleControl") manualStrategicCommands += 1;
    if (command.type === "march") playerWings += command.wings?.length ?? 0;
    return result;
  };

  if (mode !== "advisor-auto") {
    await apply({ type: "dismissAdvisor" });
  }

  const settlePrompts = async () => {
    for (let guard = 0; guard < 100; guard += 1) {
      await refresh();
      if (state.phase === "battle") {
        await resolveBattle();
        continue;
      }
      if (state.phase === "event") {
        const event = state.events.find(({ id }) => id === state.pendingEventId);
        assert.ok(event, `Missing pending event ${state.pendingEventId}`);
        const legal = await callTool("list_legal_commands", { sessionId, factionId });
        const choice = event.choices.find(({ costsRequired, id }) => costsRequired !== true
          && legal.some((command) => command.type === "chooseEvent" && command.choiceId === id))
          ?? event.choices.find(({ id }) => legal.some((command) => command.type === "chooseEvent" && command.choiceId === id));
        assert.ok(choice, `No legal response for ${event.id}`);
        await apply({ type: "chooseEvent", choiceId: choice.id });
        eventChoices += 1;
        continue;
      }
      if (state.pendingDecision !== null && state.pendingDecision !== undefined) {
        const decision = state.pendingDecision;
        const choice = decision.kind === "prisoners" ? "release" : "approve";
        await apply({ type: "advisorDecision", choice });
        prisonerDecisions += Number(decision.kind === "prisoners");
        continue;
      }
      return;
    }
    throw new Error(`Prompt resolution did not settle in ${mode}/${difficulty}/${seed}.`);
  };

  const resolveBattle = async () => {
    if (mode.endsWith("-objective")) {
      if (state.battle?.formation?.control === "pending") {
        await apply({ type: "setBattleControl", control: "manual" });
      }
      for (let guard = 0; state.phase === "battle" && guard < 1200; guard += 1) {
        const active = state.battle.activeFactionId;
        const legal = await callTool("list_legal_commands", { sessionId, factionId: active });
        const command = active === factionId
          ? chooseObjectiveBattleCommand(state, legal)
          : nextOpponentBattleCommand(state) ?? legal.find(({ type }) => type === "endBattleTurn");
        assert.ok(command, `No tactical command for ${active} in ${mode}/${difficulty}/${seed}.`);
        await apply(command);
        await refresh();
      }
      assert.notEqual(state.phase, "battle", `Objective battle exceeded the command limit in ${mode}/${difficulty}/${seed}.`);
      return;
    }
    for (let guard = 0; state.phase === "battle" && guard < 1200; guard += 1) {
      const active = state.battle.activeFactionId;
      const legal = await callTool("list_legal_commands", { sessionId, factionId: active });
      const command = legal.find(({ type }) => type === "setBattleControl")
        ?? legal.find(({ type }) => type === "endBattleTurn")
        ?? legal.find(({ type }) => ["attackBattleUnit", "shootBattleUnit", "useBattleTactic", "moveBattleUnit", "waitBattleUnit"].includes(type));
      assert.ok(command, `No legal tactical command for ${active}.`);
      await apply(command, { playerBattleAutomation: true });
      await refresh();
    }
    assert.notEqual(state.phase, "battle", `Battle exceeded the command limit in ${mode}/${difficulty}/${seed}.`);
  };

  let lastMonth = monthNumber(state);
  while (state.phase !== "ended" && monthNumber(state) - startMonth < options.turns) {
    if (++stepCount > options.turns * 1000) throw new Error(`Step limit reached in ${mode}/${difficulty}/${seed}.`);
    await settlePrompts();
    if (state.phase === "ended") break;
    if (state.phase !== "strategy") throw new Error(`Unexpected phase ${state.phase} in ${mode}/${difficulty}/${seed}.`);

    if (mode !== "advisor-auto") {
      await issueDirectOrders(mode);
      await settlePrompts();
      if (state.phase === "ended") break;
    }

    const before = monthNumber(state);
    for (let closeGuard = 0; closeGuard < 100; closeGuard += 1) {
      const advanced = await callTool("advance_turns", { sessionId, turns: 1, aiPolicy: "auto" });
      state = advanced.state;
      await settlePrompts();
      if (monthNumber(state) > before || state.phase === "ended") break;
      if (state.phase !== "strategy" || state.pendingDecision != null) continue;
      if (closeGuard === 99) throw new Error(`Month close did not finish in ${mode}/${difficulty}/${seed}.`);
    }
    if (monthNumber(state) > lastMonth) {
      monthly.push(monthSnapshot(state, factionId, monthNumber(state) - startMonth));
      lastMonth = monthNumber(state);
    } else if (state.phase !== "ended" && monthNumber(state) === before) {
      if (state.phase === "strategy" && state.pendingDecision == null) {
        throw new Error(`Month close made no progress in ${mode}/${difficulty}/${seed} at ${state.year}-${state.month}.`);
      }
    }
  }

  const exported = await callTool("export_replay", { sessionId, compression: "gzip-base64", format: "compact" });
  const compressed = Buffer.from(exported.gzipBase64, "base64");
  const replayJson = await gunzipText(compressed);
  const replay = JSON.parse(replayJson);
  const replayAudit = await callTool("audit_replay", { replayGzipBase64: exported.gzipBase64 });
  assert.equal(replayAudit.matches, true, `Replay audit mismatch: ${JSON.stringify(replayAudit.mismatch)}`);
  const replayName = `${mode}-${difficulty}-${seed}.json.gz`;
  await writeFile(resolve(output, "replays", replayName), compressed);
  const events = replay.domainEvents.map(({ event }) => event);
  const playerBattles = events.filter((event) => event.type === "battleStarted" && event.attackerFactionId === factionId);
  const battleIds = new Set(playerBattles.map(({ battleId }) => battleId));
  const playerAttackResults = events.filter((event) => event.type === "battleResolved" && battleIds.has(event.battleId));
  const finalCities = cityCount(state, factionId);
  const turnsAdvanced = monthNumber(state) - startMonth;
  const row = {
    mode, difficulty, seed, scenarioDigest: replay.scenarioDigest, turnsAdvanced,
    finalMonth: `${state.year}-${String(state.month).padStart(2, "0")}`,
    outcome: state.campaignOutcome?.result ?? "ongoing",
    startingCities, finalCities, cityChange: finalCities - startingCities,
    finalGold: state.factions[factionId]?.gold ?? null,
    finalFood: state.factions[factionId]?.food ?? null,
    finalTroops: Object.values(state.cities).filter(({ factionId: owner }) => owner === factionId)
      .reduce((total, city) => total + city.troops, 0),
    playerAttacks: playerBattles.length,
    playerAttackWins: playerAttackResults.filter(({ winnerFactionId }) => winnerFactionId === factionId).length,
    playerAttackLosses: playerAttackResults.filter(({ winnerFactionId }) => winnerFactionId !== factionId).length,
    playerAttackCauses: countBy(playerAttackResults, ({ cause }) => cause),
    playerCitiesCaptured: events.filter((event) => event.type === "cityCaptured" && event.newFactionId === factionId).length,
    playerCitiesLost: events.filter((event) => event.type === "cityCaptured" && event.previousFactionId === factionId).length,
    goldZeroMonths: monthly.filter(({ gold }) => gold === 0).length,
    foodZeroMonths: monthly.filter(({ food }) => food === 0).length,
    minimumMonthlyGold: Math.min(state.factions[factionId]?.gold ?? Infinity, ...monthly.map(({ gold }) => gold)),
    minimumMonthlyFood: Math.min(state.factions[factionId]?.food ?? Infinity, ...monthly.map(({ food }) => food)),
    maximumUnsuppliedCities: Math.max(0, ...monthly.map(({ unsuppliedCities }) => unsuppliedCities)),
    manualStrategicCommands, commandsPerMonth: round(manualStrategicCommands / Math.max(1, turnsAdvanced), 1),
    playerWings,
    eventChoices, prisonerDecisions, commandCounts, monthly,
    commandCount: replay.commands.length, eventCount: replay.domainEvents.length,
    replay: `replays/${replayName}`,
    replaySha256: sha256(replayJson), replayGzipSha256: sha256(compressed), replayAudit,
  };
  process.stdout.write(`${mode} · ${difficulty} · ${seed}: ${row.outcome}, ${row.finalCities}/${Object.keys(state.cities).length} cities, ${row.playerAttacks} attacks\n`);
  return row;

  async function issueDirectOrders(controlMode) {
    const aggressive = controlMode.includes("aggressive");
    const useFlanks = controlMode.endsWith("-flanks") || controlMode.endsWith("-objective");
    const maximumAttacks = aggressive ? 2 : 1;
    const ratio = aggressive ? 1.12 : 1.3;
    const reserve = aggressive ? 3_000 : 4_000;
    const cityOrder = Object.values(state.cities).filter(({ factionId: owner }) => owner === factionId)
      .sort((a, b) => Number(isFront(state, b, factionId)) - Number(isFront(state, a, factionId))
        || a.troops - b.troops || a.id.localeCompare(b.id)).map(({ id }) => id);
    let attacks = 0;
    for (const cityId of cityOrder) {
      await settlePrompts();
      if (state.phase !== "strategy") break;
      const city = state.cities[cityId];
      if (city?.factionId !== factionId || city.actedThisTurn) continue;
      const legal = await callTool("list_legal_commands", { sessionId, factionId });
      const selectedMarch = attacks < maximumAttacks ? chooseMarch(state, cityId, legal, ratio, reserve) : null;
      const march = selectedMarch === null || !useFlanks ? selectedMarch : flankOrders(state, selectedMarch);
      if (march !== null) {
        await apply(march, { manual: true });
        attacks += 1;
        await settlePrompts();
        continue;
      }
      const order = chooseCityOrder(state, cityId, legal, isFront(state, city, factionId));
      if (order !== null) await apply(order, { manual: true });
    }
  }
}

function flankOrders(state, action) {
  if (action.type !== "march" || action.troops < 4_000) return action;
  const officers = Object.values(state.generals).filter((general) => general.id !== action.generalId
    && general.cityId === action.sourceCityId && general.factionId === factionId && !general.actedThisTurn)
    .sort((a, b) => b.stats.might - a.stats.might || a.id.localeCompare(b.id))
    .slice(0, action.troops >= 9_000 ? 2 : 1);
  const share = Math.floor(action.troops / (officers.length + 1) / 1_000) * 1_000;
  return officers.length === 0 ? action : { ...action, wings: officers.map(({ id }) => ({ generalId: id, troops: share })) };
}

function chooseObjectiveBattleCommand(state, legal) {
  const battle = state.battle;
  const activeFaction = battle.activeFactionId;
  const attacking = activeFaction === battle.attackerFactionId;
  const objective = battle.formation?.objective;
  const living = Object.values(battle.units).filter((unit) => unit.troops > 0 && unit.morale > 0);
  const objectiveHolder = objective === undefined ? undefined : living.find((unit) =>
    coordinateKey(unit.position) === coordinateKey(objective));
  const attacks = legal.filter((command) => command.type === "attackBattleUnit" || command.type === "shootBattleUnit")
    .map((command) => {
      const estimate = estimateBattleAttackCasualties(state, command.attackerGeneralId, command.targetGeneralId, command.type === "shootBattleUnit");
      const target = battle.units[command.targetGeneralId];
      const holdsObjective = objective !== undefined && target !== undefined
        && coordinateKey(target.position) === coordinateKey(objective);
      return { command, score: (estimate?.maximum ?? 0) + (estimate?.minimum ?? 0) / 2 + Number(holdsObjective) * 6_000 };
    }).sort((a, b) => b.score - a.score);

  if (objectiveHolder !== undefined && objectiveHolder.factionId !== activeFaction) {
    const objectiveAttack = attacks.find(({ command }) => command.targetGeneralId === objectiveHolder.generalId);
    if (objectiveAttack !== undefined) return objectiveAttack.command;
  }

  const moves = legal.filter((command) => command.type === "moveBattleUnit");
  if (attacking && objectiveHolder === undefined) {
    const move = findBattleObjectiveMove(battle, moves);
    if (move !== undefined) return move;
  }

  const rally = legal.find((command) => command.type === "useBattleTactic" && command.tactic === "rally"
    && battle.units[command.generalId]?.morale <= 35);
  if (rally !== undefined) return rally;
  if (attacks[0]?.score > 0) return attacks[0].command;

  if (objectiveHolder?.factionId === activeFaction) {
    const hold = legal.find((command) => command.type === "waitBattleUnit" && command.generalId === objectiveHolder.generalId);
    if (hold !== undefined) return hold;
  }

  const enemy = living.filter((unit) => unit.factionId !== activeFaction);
  const stronghold = battle.formation?.stronghold;
  const positioned = moves.map((command) => {
    const unit = battle.units[command.generalId];
    if (unit === undefined) return { command, score: -Infinity };
    const before = Math.min(...enemy.map((other) => hexDistance(unit.position, other.position)), 99);
    const after = Math.min(...enemy.map((other) => hexDistance(command.destination, other.position)), 99);
    const objectiveProgress = objective === undefined ? 0
      : hexDistance(unit.position, objective) - hexDistance(command.destination, objective);
    const fortificationProgress = stronghold === undefined ? 0
      : hexDistance(unit.position, stronghold) - hexDistance(command.destination, stronghold);
    const score = attacking ? objectiveProgress * 100 + (before - after) * 10
      : (objectiveHolder?.factionId === battle.attackerFactionId ? (before - after) * 100 : fortificationProgress * 100 + (before - after) * 10);
    return { command, score };
  }).sort((a, b) => b.score - a.score);
  if (positioned[0]?.score > 0) return positioned[0].command;

  const wait = legal.find((command) => command.type === "waitBattleUnit");
  return wait ?? legal.find((command) => command.type === "endBattleTurn");
}

function chooseMarch(state, cityId, legal, ratio, reserve) {
  const city = state.cities[cityId];
  if (city === undefined || !isFront(state, city, factionId)) return null;
  const candidates = legal.filter((command) => command.type === "march" && command.sourceCityId === cityId
    && command.troops <= city.troops - reserve
    && command.troops >= Math.ceil(Math.max(1_000, state.cities[command.targetCityId].troops * ratio) / 1_000) * 1_000)
    .map((command) => {
      const target = state.cities[command.targetCityId];
      const commander = state.generals[command.generalId];
      const supply = city.isSupplied ? 300 : -1000;
      const capital = state.factions[target.factionId]?.capitalCityId === target.id ? 1200 : 0;
      return { command, score: supply + capital + (commander?.stats.might ?? 0) * 8 - target.troops * 0.03 - command.troops * 0.01 };
    }).sort((a, b) => b.score - a.score || a.command.troops - b.command.troops);
  return candidates[0]?.command ?? null;
}

function chooseCityOrder(state, cityId, legal, frontline) {
  const city = state.cities[cityId];
  if (city === undefined) return null;
  const actions = legal.filter((command) => "cityId" in command && command.cityId === cityId);
  const recruits = actions.filter((command) => command.type === "recruitTroops");
  const pressure = Math.max(0, ...city.adjacentCityIds.map((id) => {
    const target = state.cities[id];
    return target !== undefined && target.factionId !== factionId && isHostile(state, factionId, target.factionId) ? target.troops : 0;
  }));
  if (frontline && (city.troops < Math.min(16_000, pressure * 0.75) || city.troops < 9_000)) {
    const recruit = recruits.find(({ count }) => count === 2_000) ?? recruits.filter(({ count }) => count <= 2_000).at(-1);
    if (recruit !== undefined) return recruit;
  }
  const improvements = actions.filter(({ type }) => ["developCity", "improveCityCommerce", "improveCityIrrigation"].includes(type));
  const stat = (type) => type === "developCity" ? city.development
    : type === "improveCityCommerce" ? city.commerce : city.irrigation;
  return improvements.sort((a, b) => stat(a.type) - stat(b.type) || a.type.localeCompare(b.type))[0]
    ?? recruits[0]
    ?? null;
}

function isFront(state, city, owner) {
  return city.adjacentCityIds.some((id) => state.cities[id] !== undefined
    && state.cities[id].factionId !== owner && isHostile(state, owner, state.cities[id].factionId));
}

function isHostile(state, first, second) {
  return state.diplomacy.some(({ factionA, factionB, status }) => status === "hostile"
    && ((factionA === first && factionB === second) || (factionA === second && factionB === first)));
}

function cityCount(state, owner) {
  return Object.values(state.cities).filter(({ factionId }) => factionId === owner).length;
}

function monthNumber(state) {
  return state.year * 12 + state.month;
}

function monthSnapshot(state, owner, turn) {
  const cities = Object.values(state.cities).filter(({ factionId }) => factionId === owner);
  const unsuppliedCities = cities.filter(({ isSupplied }) => !isSupplied).length;
  return {
    turn, year: state.year, month: state.month, cities: cities.length,
    troops: cities.reduce((total, city) => total + city.troops, 0),
    gold: state.factions[owner]?.gold ?? 0, food: state.factions[owner]?.food ?? 0,
    unsuppliedCities,
  };
}

function summarize(samples, dimensions) {
  return {
    ...dimensions,
    sampleCount: samples.length,
    outcomes: Object.fromEntries(["victory", "defeat", "ongoing"].map((outcome) => [outcome, samples.filter((sample) => sample.outcome === outcome).length])),
    meanTurnsAdvanced: mean(samples.map(({ turnsAdvanced }) => turnsAdvanced)),
    meanFinalCities: mean(samples.map(({ finalCities }) => finalCities)),
    meanCityChange: mean(samples.map(({ cityChange }) => cityChange)),
    meanFinalGold: mean(samples.map(({ finalGold }) => finalGold)),
    meanFinalFood: mean(samples.map(({ finalFood }) => finalFood)),
    meanPlayerAttacks: mean(samples.map(({ playerAttacks }) => playerAttacks)),
    meanPlayerAttackWinRate: ratio(samples.reduce((sum, sample) => sum + sample.playerAttackWins, 0), samples.reduce((sum, sample) => sum + sample.playerAttacks, 0)),
    meanCitiesCaptured: mean(samples.map(({ playerCitiesCaptured }) => playerCitiesCaptured)),
    meanCitiesLost: mean(samples.map(({ playerCitiesLost }) => playerCitiesLost)),
    meanCommandsPerMonth: mean(samples.map(({ commandsPerMonth }) => commandsPerMonth)),
    replayAuditsPassed: samples.filter(({ replayAudit }) => replayAudit.matches).length,
  };
}

function parseOptions(args, initial) {
  const options = { ...initial };
  for (let index = 0; index < args.length; index += 1) {
    const key = { "--seed-start": "seedStart", "--seed-count": "seedCount", "--turns": "turns", "--output": "output", "--modes": "modes" }[args[index]];
    assert.ok(key !== undefined, `Unknown argument ${args[index]}.`);
    const value = args[++index];
    assert.ok(value !== undefined, `Missing value for ${args[index - 1]}.`);
    options[key] = key === "output" ? value : key === "modes" ? value.split(",") : Number(value);
  }
  assert.ok(Number.isInteger(options.seedStart) && options.seedStart >= 0, "--seed-start must be non-negative.");
  assert.ok(Number.isInteger(options.seedCount) && options.seedCount >= 1 && options.seedCount <= 20, "--seed-count must be 1-20.");
  assert.ok(Number.isInteger(options.turns) && options.turns >= 1 && options.turns <= 100, "--turns must be 1-100.");
  if (options.modes !== undefined) assert.ok(options.modes.length > 0 && options.modes.every((mode) => modes.includes(mode)), "--modes must list supported modes.");
  assert.ok(options.seedStart + options.seedCount <= 0x1_0000_0000, "Seeds must fit in unsigned 32-bit integers.");
  return options;
}

async function callTool(name, args = {}) {
  const result = await client.callTool({ name, arguments: args });
  const text = result.content.filter((block) => block.type === "text").map((block) => block.text).join("\n");
  const value = text.length === 0 ? null : JSON.parse(text);
  if (result.isError === true || value?.error !== undefined) throw new Error(`MCP tool ${name} failed: ${value?.error ?? text}`);
  return value;
}

async function gunzipText(bytes) {
  return gunzipSync(bytes, { maxOutputLength: 50_000_000 }).toString("utf8");
}

function mean(values) {
  return values.length === 0 ? null : round(values.reduce((total, value) => total + value, 0) / values.length, 2);
}

function countBy(values, keyFor) {
  return values.reduce((counts, value) => {
    const key = keyFor(value);
    counts[key] = (counts[key] ?? 0) + 1;
    return counts;
  }, {});
}

function ratio(numerator, denominator) {
  return denominator === 0 ? null : round(numerator / denominator, 3);
}

function round(value, digits = 2) {
  return Number(value.toFixed(digits));
}

function sha256(value) {
  return createHash("sha256").update(value).digest("hex");
}
