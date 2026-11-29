import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  estimateBattleFireCasualties,
  estimateBattleTacticSuccessChance,
  listLegalCommands,
} from "../../../dist/packages/core/src/game.js";
import { parseScenario } from "../../../dist/packages/core/src/scenario.js";
import { loadScenarioCatalog, GameSessionManager } from "../../../dist/packages/mcp/src/session-manager.js";
import {
  applyBrowserCommand,
  createBrowserSession,
  readSavedReplay,
  saveReplayDocument,
} from "../../../dist/packages/web/src/session.js";

const scenarioSource = readFileSync(new URL("../../data/scenarios/guandu-200.json", import.meta.url), "utf8");
const scenarioResult = parseScenario(JSON.parse(scenarioSource));
assert.equal(scenarioResult.ok, true);
const scenario = scenarioResult.value;
const sessionManager = new GameSessionManager(await loadScenarioCatalog());

async function auditBrowserReplay(replay) {
  const result = sessionManager.auditReplay(JSON.stringify(replay));
  assert.equal(result.ok, true);
  assert.equal(result.value.matches, true, JSON.stringify(result.value.mismatch));
}

function apply(session, command) {
  const result = applyBrowserCommand(session, command);
  assert.equal(result.ok, true, result.error ?? "Browser command should be accepted.");
  return result;
}

test("browser commands and player delegation produce an auditable replay", async () => {
  let session = await createBrowserSession(scenario, scenarioSource, 809, scenario.factions[0].id);
  session = apply(session, { type: "developCity", cityId: "city_xuchang" }).session;
  const transport = apply(session, { type: "transportTroops", sourceCityId: "city_luoyang", targetCityId: "city_xuchang", count: 1_000 });
  assert.ok(transport.events.some((event) => event.type === "troopsTransported"));
  session = transport.session;
  session = apply(session, { type: "setCityDelegation", cityId: "city_chenliu", policy: "economy" }).session;
  const endTurn = apply(session, { type: "endTurn" });

  assert.ok(endTurn.automaticCommands.some((command) => command.type === "delegatedAction"));
  assert.ok(endTurn.session.replay.snapshots.length === endTurn.session.replay.commands.length + 1);
  await auditBrowserReplay(endTurn.session.replay);
});

test("transporting troops before month end completes the AI battle and keeps its replay auditable", async () => {
  let session = await createBrowserSession(scenario, scenarioSource, 809, "fac_cao");
  session = apply(session, {
    type: "transportTroops", sourceCityId: "city_chenliu", targetCityId: "city_xuchang", count: 3_000,
  }).session;

  const endTurn = apply(session, { type: "endTurn" });
  session = endTurn.session;
  assert.equal(session.state.year, 200);
  assert.equal(session.state.month, 2);
  assert.ok(session.state.phase === "strategy" || session.state.phase === "event");

  for (const entry of session.replay.commands) {
    if (entry.command.type !== "attackBattleUnit") continue;
    const stateBeforeCommand = session.replay.snapshots[entry.index].state;
    assert.equal(stateBeforeCommand.phase, "battle");
    const legal = listLegalCommands(stateBeforeCommand, stateBeforeCommand.battle.activeFactionId);
    assert.ok(legal.some((command) => JSON.stringify(command) === JSON.stringify(entry.command)), JSON.stringify(entry.command));
  }

  if (session.state.phase === "event") {
    const choice = listLegalCommands(session.state, session.state.playerFactionId)[0];
    assert.ok(choice?.type === "chooseEvent");
    session = apply(session, choice).session;
  }
  await auditBrowserReplay(session.replay);
});

test("alliance can be cancelled from diplomacy and the replay restores hostile sorties", async () => {
  let session = await createBrowserSession(scenario, scenarioSource, 0, "fac_cao");
  session = apply(session, { type: "negotiate", targetFactionId: "fac_yuan", objective: "alliance" }).session;
  assert.equal(session.state.diplomacy[0].status, "allied");
  assert.ok(!listLegalCommands(session.state, session.state.playerFactionId).some((command) => command.type === "breakAlliance"));
  assert.ok(!listLegalCommands(session.state, session.state.playerFactionId).some((command) => command.type === "march"));

  session = apply(session, { type: "endTurn" }).session;
  if (session.state.phase === "event") {
    const choice = listLegalCommands(session.state, session.state.playerFactionId)[0];
    assert.ok(choice?.type === "chooseEvent");
    session = apply(session, choice).session;
  }
  const breakCommand = listLegalCommands(session.state, session.state.playerFactionId).find((command) => command.type === "breakAlliance");
  assert.ok(breakCommand);
  session = apply(session, breakCommand).session;
  assert.equal(session.state.diplomacy[0].status, "hostile");
  assert.ok(listLegalCommands(session.state, session.state.playerFactionId).some((command) =>
    command.type === "march" && command.sourceCityId === "city_chenliu" && command.targetCityId === "city_puyang"));
  await auditBrowserReplay(session.replay);
});

test("browser replay storage round-trips a complete replay document", async () => {
  const previousStorage = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  const values = new Map();
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: {
      getItem(key) { return values.get(key) ?? null; },
      setItem(key, value) { values.set(key, value); },
    },
  });
  try {
    let session = await createBrowserSession(scenario, scenarioSource, 809, scenario.factions[0].id);
    session = apply(session, { type: "developCity", cityId: "city_xuchang" }).session;
    assert.equal(saveReplayDocument(session.replay), true);
    assert.deepEqual(readSavedReplay(), session.replay);
  } finally {
    if (previousStorage === undefined) {
      delete globalThis.localStorage;
    } else {
      Object.defineProperty(globalThis, "localStorage", previousStorage);
    }
  }
});

test("browser battle turns apply automatic defense and record projected fire damage", async () => {
  let session = await createBrowserSession(scenario, scenarioSource, 809, scenario.factions[0].id);
  const march = listLegalCommands(session.state, session.state.playerFactionId).find((command) =>
    command.type === "march"
      && command.sourceCityId === "city_luoyang"
      && command.targetCityId === "city_ye"
      && command.generalId === "gen_xuhuang"
      && command.troops === 14_000);
  assert.ok(march, "The representative scenario should offer the expected march.");
  session = apply(session, march).session;
  assert.equal(session.state.phase, "battle");

  const battle = session.state.battle;
  assert.ok(battle);
  const attacker = battle.units["gen_xuhuang"];
  const defender = battle.units[battle.defenderGeneralId];
  assert.ok(attacker && defender);
  const distance = (position) => Math.max(
    Math.abs(position.q - defender.position.q),
    Math.abs(position.r - defender.position.r),
    Math.abs(position.q + position.r - defender.position.q - defender.position.r),
  );
  const move = listLegalCommands(session.state, session.state.playerFactionId)
    .filter((command) => command.type === "moveBattleUnit" && command.generalId === attacker.generalId)
    .sort((left, right) => distance(left.destination) - distance(right.destination))[0];
  assert.ok(move?.type === "moveBattleUnit");
  session = apply(session, move).session;

  const response = apply(session, { type: "endBattleTurn" });
  assert.ok(response.automaticCommands.length > 0);
  assert.ok(response.events.some((event) => event.type === "battleAttackResolved" || event.type === "battleTacticResolved"));
  session = response.session;

  const fire = { type: "useBattleTactic", generalId: "gen_xuhuang", tactic: "fire", targetGeneralId: battle.defenderGeneralId };
  const preFire = session.state;
  const projectedChance = estimateBattleTacticSuccessChance(preFire, fire.generalId, fire.targetGeneralId, "fire");
  const projectedDamage = estimateBattleFireCasualties(preFire, fire.generalId, fire.targetGeneralId);
  if (listLegalCommands(preFire, preFire.playerFactionId).some((command) => JSON.stringify(command) === JSON.stringify(fire))) {
    const fireResult = apply(session, fire);
    const fireEvent = fireResult.events.find((event) => event.type === "battleTacticResolved" && event.tactic === "fire");
    assert.ok(fireEvent);
    assert.ok(projectedChance !== null);
    assert.equal(fireEvent.success, fireEvent.roll <= projectedChance);
    assert.ok(projectedDamage !== null);
    if (fireEvent.success) {
      assert.ok(fireEvent.casualties >= projectedDamage.minimum && fireEvent.casualties <= projectedDamage.maximum);
    } else {
      assert.equal(fireEvent.casualties, 0);
    }
    session = fireResult.session;
  }

  await auditBrowserReplay(session.replay);
});
