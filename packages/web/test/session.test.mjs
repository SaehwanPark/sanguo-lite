import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  estimateBattleFireCasualties,
  estimateBattleTacticSuccessChance,
  estimateFormationRetreat,
  listLegalCommands,
  stepGame,
} from "../../../dist/packages/core/src/game.js";
import { parseScenario } from "../../../dist/packages/core/src/scenario.js";
import { compactReplay } from "../../../dist/packages/core/src/replay.js";
import { loadScenarioCatalog, GameSessionManager } from "../../../dist/packages/mcp/src/session-manager.js";
import { readCampaignCatalog } from "../../../dist/packages/data/src/catalog-node.js";
import {
  applyBrowserCommand,
  canExecuteAutoTick,
  clearSavedGameSession,
  createBrowserSession,
  deriveGameControlMode,
  hasSavedGameSession,
  readSavedReplay,
  readSavedGameSession,
  restoreBrowserSession,
  saveGameSession,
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

function scenarioWithOnePlayerCity() {
  return {
    ...scenario,
    cities: scenario.cities.map((city) => ({
      ...city,
      factionId: city.id === "city_ye" ? "fac_yuan" : "fac_cao",
      troops: city.id === "city_ye" ? 100 : city.troops,
      morale: city.id === "city_ye" ? 1 : city.morale,
    })),
  };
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

test("legacy saves omit support contracts and preserve their original replay state", async () => {
  const fresh = await createBrowserSession(scenario, scenarioSource, 1_429, "fac_cao");
  const { supportContractsRulesVersion: _removed, ...legacyInitialState } = fresh.state;
  const { supportContractsRulesVersion: _legacyMarker, ...legacyHeader } = fresh.replay;
  const legacyReplay = {
    ...legacyHeader,
    snapshots: [{ ...fresh.replay.snapshots[0], state: legacyInitialState }],
  };

  const restored = await restoreBrowserSession(scenario, scenarioSource, legacyReplay);
  assert.ok(restored);
  assert.equal(restored.state.supportContractsRulesVersion, undefined);
  assert.equal(restored.replay.supportContractsRulesVersion, undefined);
  await auditBrowserReplay(legacyReplay);
});

test("new local browser sessions keep cooperation disabled", async () => {
  const session = await createBrowserSession(scenario, scenarioSource, 1_430, "fac_cao");
  assert.equal(session.state.campaignRules.strategy, undefined);
  assert.equal(session.state.cooperationRulesVersion, undefined);
  assert.equal(session.state.cooperationOperations, undefined);
  assert.equal(session.replay.cooperationRulesVersion, undefined);
});

test("city specialization requests survive browser restore and MCP replay audit", async () => {
  const { scenario: realm, source } = (await readCampaignCatalog()).get("scen_guandu_realm_200");
  const initial = await createBrowserSession(realm, source, 1_410, "fac_cao");
  assert.equal(initial.state.realmEconomyRulesVersion, 4);

  const pin = apply(initial, {
    type: "setCitySpecialization", cityId: "city_xuchang", specialization: "farmingLogistics",
  });
  assert.equal(pin.session.state.cities.city_xuchang.specializationPinned, false);
  assert.equal(pin.session.state.cities.city_xuchang.pendingSpecialization, "farmingLogistics");
  assert.ok(pin.events.some((event) => event.type === "citySpecializationScheduled"));

  const restored = await restoreBrowserSession(realm, source, pin.session.replay);
  assert.ok(restored);
  assert.deepEqual(restored.state.cities.city_xuchang, pin.session.state.cities.city_xuchang);
  await auditBrowserReplay(restored.replay);
});

test("support acceptance survives a compact browser save and fulfills in an auditable replay", async () => {
  const supportScenario = {
    ...scenario,
    factions: scenario.factions.map((faction) => faction.id === "fac_cao"
      ? { ...faction, gold: 0, food: 0 }
      : faction.id === "fac_yuan" ? { ...faction, gold: 10_000, food: 40_000 } : faction),
    diplomacy: [{ factionA: "fac_cao", factionB: "fac_yuan", status: "allied", expiresAtMonth: null }],
  };
  const source = JSON.stringify(supportScenario);
  const digest = createHash("sha256").update(source).digest("hex");
  const supportManager = new GameSessionManager(new Map([[supportScenario.id, { scenario: supportScenario, digest }]]));
  let session = await createBrowserSession(supportScenario, source, 1_433, "fac_yuan");

  const monthClose = applyBrowserCommand(session, { type: "endTurn" });
  assert.equal(monthClose.ok, true, monthClose.error);
  session = monthClose.session;
  assert.ok(session.state.supportContracts?.some((contract) => contract.requesterFactionId === "fac_cao"));
  assert.equal(session.state.activeFactionId, "fac_yuan");
  const createdContract = session.state.supportContracts.find((contract) => contract.requesterFactionId === "fac_cao");
  assert.ok(createdContract);
  const generatedRequestId = createdContract.requestId;
  assert.ok(listLegalCommands(session.state, "fac_yuan").some((command) =>
    command.type === "respondSupport" && command.requestId === generatedRequestId && command.response === "accept"));

  const accepted = applyBrowserCommand(session, { type: "respondSupport", requestId: generatedRequestId, response: "accept" });
  assert.equal(accepted.ok, true, accepted.error);
  session = accepted.session;
  assert.equal(session.state.supportContracts[0].status, "accepted");
  const saved = compactReplay(session.replay);
  const restored = await restoreBrowserSession(supportScenario, source, saved);
  assert.ok(restored);
  assert.equal(restored.state.supportContracts[0].status, "accepted");
  assert.deepEqual(restored.state.factions.fac_yuan, session.state.factions.fac_yuan);

  const fulfilled = applyBrowserCommand(restored, { type: "fulfillSupport", requestId: generatedRequestId });
  assert.equal(fulfilled.ok, true, fulfilled.error);
  assert.equal(fulfilled.session.state.supportContracts[0].status, "fulfilled");
  const audit = supportManager.auditReplay(JSON.stringify(compactReplay(fulfilled.session.replay)));
  assert.equal(audit.ok, true);
  assert.equal(audit.value.matches, true, JSON.stringify(audit.value.mismatch));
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

test("browser month end stops on the AI capture that defeats the player and records an auditable ending", async () => {
  const endingScenario = scenarioWithOnePlayerCity();
  const endingScenarioSource = JSON.stringify(endingScenario);
  const digest = createHash("sha256").update(endingScenarioSource).digest("hex");
  const endingManager = new GameSessionManager(new Map([[endingScenario.id, { scenario: endingScenario, digest }]]));
  const session = await createBrowserSession(endingScenario, endingScenarioSource, 71, "fac_yuan");

  const result = applyBrowserCommand(session, { type: "endTurn" });

  assert.equal(result.ok, true, result.error ?? "Ending during AI actions should complete the month close.");
  assert.equal(result.session.state.phase, "ended");
  assert.equal(result.session.state.campaignOutcome.result, "defeat");
  assert.ok(result.events.some((event) => event.type === "campaignEnded"));
  assert.ok(result.automaticCommands.length > 0);
  assert.ok(!result.session.replay.commands.some((entry) => entry.command.type === "endTurn"));
  const browserAudit = endingManager.auditReplay(JSON.stringify(result.session.replay));
  assert.equal(browserAudit.ok, true);
  assert.equal(browserAudit.value.matches, true);

  const afterEnd = applyBrowserCommand(result.session, { type: "endTurn" });
  assert.equal(afterEnd.ok, false);
  assert.equal(afterEnd.session.replay.commands.length, result.session.replay.commands.length);
});

test("MCP turn automation returns the terminal state without another month command", () => {
  const endingScenario = scenarioWithOnePlayerCity();
  const digest = createHash("sha256").update(JSON.stringify(endingScenario)).digest("hex");
  const endingManager = new GameSessionManager(new Map([[endingScenario.id, { scenario: endingScenario, digest }]]));
  const created = endingManager.createSession(endingScenario.id, 71, "fac_yuan");
  assert.equal(created.ok, true);

  const advanced = endingManager.advanceTurns(created.value.sessionId, 1, "auto");

  assert.equal(advanced.ok, true, advanced.error ?? "AI capture should complete the requested turn with a terminal result.");
  assert.equal(advanced.value.turnsAdvanced, 0);
  assert.equal(advanced.value.state.phase, "ended");
  assert.equal(advanced.value.state.campaignOutcome.result, "defeat");
  assert.ok(!advanced.value.replay.commands.some((entry) => entry.command.type === "endTurn"));
  const audit = endingManager.auditReplay(JSON.stringify(advanced.value.replay));
  assert.equal(audit.ok, true);
  assert.equal(audit.value.matches, true);
  assert.deepEqual(endingManager.listLegalCommands(created.value.sessionId, "fac_yuan").value, []);

  const commandCount = advanced.value.replay.commands.length;
  const rejected = endingManager.applyCommand(created.value.sessionId, { type: "endTurn" });
  assert.equal(rejected.ok, false);
  assert.equal(endingManager.exportReplay(created.value.sessionId).value.replay.commands.length, commandCount);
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
      removeItem(key) { values.delete(key); },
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

test("active browser game restores exact strategy, battle, and event snapshots", async () => {
  const previousStorage = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  const values = new Map();
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: {
      getItem(key) { return values.get(key) ?? null; },
      setItem(key, value) { values.set(key, value); },
      removeItem(key) { values.delete(key); },
    },
  });
  try {
    let strategy = await createBrowserSession(scenario, scenarioSource, 809, "fac_cao");
    strategy = apply(strategy, { type: "developCity", cityId: "city_xuchang" }).session;

    let battle = await createBrowserSession(scenario, scenarioSource, 809, "fac_cao");
    const march = listLegalCommands(battle.state, battle.state.playerFactionId).find((command) => command.type === "march");
    assert.ok(march?.type === "march");
    battle = apply(battle, march).session;
    assert.equal(battle.state.phase, "battle");

    const eventScenario = structuredClone(scenario);
    eventScenario.events[0].choices = [{ id: "acknowledge", label: "보고 확인", hint: "계속", effects: [] }];
    const eventScenarioSource = JSON.stringify(eventScenario);
    let event = await createBrowserSession(eventScenario, eventScenarioSource, 0, "fac_cao");
    event = apply(event, { type: "endTurn" }).session;
    assert.equal(event.state.phase, "event");

    for (const expected of [strategy, battle, event]) {
      values.clear();
      assert.equal(saveGameSession(expected.replay), true);
      assert.equal(hasSavedGameSession(), true);
      const stored = readSavedGameSession();
      assert.ok(stored);
      const restored = await restoreBrowserSession(scenario, scenarioSource, stored);
      assert.ok(restored);
      assert.deepEqual(restored.state, expected.state);
      assert.deepEqual(restored.rng, expected.rng);
      assert.deepEqual(restored.replay, expected.replay);

      const actor = restored.state.phase === "battle"
        ? restored.state.battle.activeFactionId
        : restored.state.playerFactionId;
      const nextCommand = listLegalCommands(restored.state, actor)[0];
      assert.ok(nextCommand);
      const expectedNext = apply(expected, nextCommand);
      const restoredNext = apply(restored, nextCommand);
      assert.deepEqual(restoredNext.replay, expectedNext.replay);
    }
    assert.equal(clearSavedGameSession(), true);
    assert.equal(hasSavedGameSession(), false);
  } finally {
    if (previousStorage === undefined) {
      delete globalThis.localStorage;
    } else {
      Object.defineProperty(globalThis, "localStorage", previousStorage);
    }
  }
});

test("active browser game resumes the last checkpoint when scenario data changes and reports storage failures", async () => {
  const previousStorage = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: {
      getItem() { return null; },
      setItem() { throw new Error("quota exceeded"); },
      removeItem() { throw new Error("storage unavailable"); },
    },
  });
  try {
    const session = await createBrowserSession(scenario, scenarioSource, 809, "fac_cao");
    const progressed = apply(session, { type: "developCity", cityId: "city_xuchang" }).session;
    assert.equal(saveGameSession(progressed.replay), false);
    assert.equal(hasSavedGameSession(), false);
    assert.equal(clearSavedGameSession(), false);
    const restored = await restoreBrowserSession(scenario, `${scenarioSource} `, progressed.replay);
    assert.ok(restored);
    assert.equal(restored.restoreMode, "checkpoint");
    assert.deepEqual(restored.state, progressed.state);
    assert.deepEqual(restored.rng, progressed.rng);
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
  const response = apply(session, move);
  assert.ok(response.automaticCommands.some((command) => command.type === "endBattleTurn"));
  assert.ok(response.automaticCommands.length > 0);
  assert.ok(response.events.some((event) => event.type === "battleAttackResolved" || event.type === "battleTacticResolved"));
  session = response.session;
  assert.equal(session.state.battle?.activeFactionId, session.state.playerFactionId);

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

test("waiting after the final friendly action automatically plays the opponent and returns the initiative", async () => {
  let session = await createBrowserSession(scenario, scenarioSource, 809, "fac_cao");
  const march = listLegalCommands(session.state, session.state.playerFactionId).find((command) =>
    command.type === "march" && command.sourceCityId === "city_luoyang" && command.targetCityId === "city_ye"
      && command.generalId === "gen_xuhuang" && command.troops === 5_000);
  assert.ok(march);
  session = apply(session, march).session;

  const waited = apply(session, { type: "waitBattleUnit", generalId: "gen_xuhuang" });

  assert.ok(waited.events.some((event) => event.type === "battleUnitWaited"));
  assert.ok(waited.automaticCommands.some((command) => command.type === "endBattleTurn"));
  assert.ok(waited.automaticCommands.some((command) => command.type === "moveBattleUnit" || command.type === "attackBattleUnit" || command.type === "useBattleTactic"));
  assert.equal(waited.session.state.phase, "battle");
  assert.equal(waited.session.state.battle?.activeFactionId, waited.session.state.playerFactionId);
  assert.equal(waited.session.state.battle?.round, 2);
  await auditBrowserReplay(waited.session.replay);
});

test("direct defense resumes the exact remaining month in the browser and MCP", async () => {
  const caseScenario = structuredClone(scenario);
  caseScenario.events[0].choices = [{ id: "acknowledge", label: "보고 확인", hint: "계속", effects: [] }];
  const source = JSON.stringify(caseScenario);
  const manager = new GameSessionManager(new Map([[scenario.id, {
    scenario: caseScenario, digest: createHash("sha256").update(source).digest("hex"),
  }]]));
  let browser = await createBrowserSession(caseScenario, source, 809, "fac_cao");
  const created = manager.createSession(scenario.id, 809, "fac_cao");
  assert.equal(created.ok, true);
  const id = created.value.sessionId;
  const run = (command, options) => {
    const web = applyBrowserCommand(browser, command, options);
    assert.equal(web.ok, true, web.error);
    const mcp = manager.applyCommand(id, command, options);
    assert.equal(mcp.ok, true, mcp.error);
    browser = web.session;
    assert.deepEqual(mcp.value.state, browser.state);
    assert.deepEqual(manager.exportReplay(id).value.replay, browser.replay);
  };
  const reopen = async () => {
    const persisted = JSON.parse(JSON.stringify({ ...browser.persistence, monthProgress: browser.monthProgress }));
    const restored = await restoreBrowserSession(caseScenario, source, browser.replay, persisted);
    assert.ok(restored);
    assert.deepEqual(restored.monthProgress, browser.monthProgress);
    browser = restored;
  };

  run({ type: "improveCityCommerce", cityId: "city_xuchang" });
  run({ type: "transportTroops", sourceCityId: "city_chenliu", targetCityId: "city_xuchang", count: 3_000 });
  run({ type: "endTurn" }, { manualPlayerDefense: true });
  assert.equal(browser.state.battle.activeFactionId, browser.state.playerFactionId);
  assert.equal(browser.monthProgress.marched, true);
  await reopen();

  for (let turn = 0; browser.state.phase === "battle" && turn < 80; turn += 1) {
    run({ type: "waitBattleUnit", generalId: browser.state.battle.defenderGeneralId });
  }
  assert.equal(browser.state.phase, "strategy");
  assert.equal(browser.state.month, 1);
  await reopen();
  run({ type: "endTurn" });
  assert.equal(browser.state.month, 2);
  assert.equal(browser.monthProgress, null);
  assert.equal(browser.replay.commands.filter(({ command }) =>
    command.type === "aiAction" && command.command.type === "march").length, 1);
  assert.equal(browser.state.phase, "event");
  await reopen();
  run(listLegalCommands(browser.state, browser.state.playerFactionId)[0]);
  assert.equal(manager.auditReplay(JSON.stringify(browser.replay)).value.matches, true);
});

test("browser session records prisonerLoyaltyRulesVersion and replays reward and retainer commands", async () => {
  let browser = await createBrowserSession(scenario, scenarioSource, 809, "fac_cao");
  assert.equal(browser.replay.prisonerLoyaltyRulesVersion, 1);

  const retained = apply(browser, {
    type: "designateKeyRetainer",
    generalId: "gen_xuhuang",
    role: "retainer",
    assign: true,
  });
  browser = retained.session;
  assert.ok(browser.state.factions.fac_cao.keyRetainerIds.includes("gen_xuhuang"));

  const gov = apply(browser, {
    type: "designateKeyRetainer",
    generalId: "gen_xunyu",
    role: "governor",
    assign: true,
  });
  browser = gov.session;
  const xunyuCity = browser.state.generals.gen_xunyu.cityId;
  assert.equal(browser.state.cities[xunyuCity].governorGeneralId, "gen_xunyu");

  const reward = apply(browser, { type: "rewardGeneral", generalId: "gen_zhangliao" });
  browser = reward.session;
  assert.equal(browser.state.generals.gen_zhangliao.rewardedThisTurn, true);

  const restored = await restoreBrowserSession(scenario, scenarioSource, browser.replay);
  assert.ok(restored !== null);
  assert.deepEqual(restored.state, browser.state);
  await auditBrowserReplay(browser.replay);
});

test("canExecuteAutoTick strictly permits auto-tick only for unblocked advisor running sessions", async () => {
  const { scenario: realmScenario, source: realmSource } = (await readCampaignCatalog()).get("scen_guandu_realm_200");
  const browser = await createBrowserSession(realmScenario, realmSource, 809, "fac_cao");
  const runningMode = deriveGameControlMode({
    state: browser.state,
    advisorDelegated: true,
    autoPlaying: true,
    isApplying: false,
    hasTurnBeat: false,
    monthClosePending: false,
    hasBattleSummary: false,
    uiBlocked: false,
  });
  assert.equal(canExecuteAutoTick(browser, runningMode), true);

  const dismissed = apply(browser, { type: "dismissAdvisor" }).session;
  const manualMode = deriveGameControlMode({
    state: dismissed.state,
    advisorDelegated: false,
    autoPlaying: true,
    isApplying: false,
    hasTurnBeat: false,
    monthClosePending: false,
    hasBattleSummary: false,
    uiBlocked: false,
  });
  assert.equal(canExecuteAutoTick(dismissed, manualMode), false);
  assert.equal(canExecuteAutoTick({ ...browser, monthProgress: { aiPolicy: "auto", defensePolicy: "player", factionIndex: 0, remainingCities: null, marched: false, battleCommands: 0 } }, runningMode), false);
});


test("browser restoration and MCP audit preserve both recorded decision rules versions", async () => {
  const { scenario: realm, source } = (await readCampaignCatalog()).get("scen_guandu_realm_200");
  const browser = await createBrowserSession(realm, source, 809, "fac_cao");
  assert.equal(browser.replay.nestedCommandRulesVersion, 1);
  assert.equal(browser.replay.antiHegemonyRulesVersion, 1);
  assert.equal(browser.replay.intelligenceRulesVersion, 1);
  assert.equal(browser.replay.councilRulesVersion, 1);
  const { prisonerLoyaltyRulesVersion, simulationModelingRulesVersion, nestedCommandRulesVersion, ...oldReplay } = browser.replay;
  const initial = oldReplay.snapshots[0];
  const order = {
    type: "march", sourceCityId: "city_beihai", targetCityId: "city_pingyuan",
    generalId: "gen_zangba", troops: 5_000,
  };
  const options = { prisonerLoyaltyRules: false, simulationModelingRules: false, siegeRules: false };
  const direct = stepGame(initial.state, order, initial.rng, options);
  assert.equal(direct.ok, true);

  for (const recordedWithFix of [false, true]) {
    const replay = recordedWithFix ? { ...oldReplay, nestedCommandRulesVersion } : oldReplay;
    const commands = [
      { type: "proposeAdvisorDecision", order },
      { type: "advisorDecision", choice: "approve" },
    ];
    const snapshots = [initial];
    const domainEvents = [];
    const recorded = commands.map((command, index) => {
      const { state, rng } = snapshots[index];
      const result = stepGame(state, command, rng, { ...options, legacyNestedRules: !recordedWithFix });
      assert.equal(result.ok, true);
      snapshots.push({ afterCommandCount: index + 1, state: result.nextState, rng: result.nextRng });
      domainEvents.push(...result.events.map((event) => ({ commandIndex: index, event })));
      return { index, command, outcome: { ok: true } };
    });

    const state = snapshots.at(-1).state;
    if (recordedWithFix) {
      assert.deepEqual(state.battle, direct.nextState.battle);
      assert.deepEqual(state.generals, direct.nextState.generals);
      assert.equal(state.factions.fac_cao.food, direct.nextState.factions.fac_cao.food);
    } else {
      assert.equal(state.generals.gen_zangba.loyalty, 96);
      assert.equal(state.generals.gen_zangba.honoredThisTurn, true);
    }
    const document = { ...replay, commands: recorded, snapshots, domainEvents };
    const restored = await restoreBrowserSession(realm, source, document);
    assert.deepEqual(restored?.state, state);
    assert.equal(restored?.state.antiHegemonyRulesVersion, 1);
    await auditBrowserReplay(document);
  }

  const legacy = structuredClone(browser.replay);
  delete legacy.antiHegemonyRulesVersion;
  delete legacy.intelligenceRulesVersion;
  delete legacy.councilRulesVersion;
  for (const snapshot of legacy.snapshots) {
    delete snapshot.state.antiHegemonyRulesVersion;
    delete snapshot.state.antiHegemonyInvitations;
    delete snapshot.state.antiHegemonyCoalitions;
    delete snapshot.state.antiHegemonyRenewals;
    delete snapshot.state.antiHegemonyCooldowns;
    delete snapshot.state.intelligenceRulesVersion;
    delete snapshot.state.councilRulesVersion;
    if (snapshot.state.advisorQuarter) delete snapshot.state.advisorQuarter.intelligenceReports;
    if (snapshot.state.quarterlyBriefing) delete snapshot.state.quarterlyBriefing.councilAgenda;
  }
  const restoredLegacy = await restoreBrowserSession(realm, source, legacy);
  assert.equal(restoredLegacy?.state.antiHegemonyRulesVersion, undefined);
  assert.equal(restoredLegacy?.state.intelligenceRulesVersion, undefined);
  assert.equal(restoredLegacy?.state.councilRulesVersion, undefined);
  await auditBrowserReplay(legacy);
});

test("manual formation can retreat with the quoted losses or delegate the remaining battle", async () => {
  const { scenario: realm, source } = (await readCampaignCatalog()).get("scen_guandu_realm_200");
  let browser = await createBrowserSession(realm, source, 809, "fac_cao");
  browser = apply(browser, { type: "dismissAdvisor" }).session;
  browser = apply(browser, {
    type: "march", sourceCityId: "city_beihai", targetCityId: "city_pingyuan",
    generalId: "gen_zangba", troops: 5_000,
  }).session;
  assert.equal(stepGame(browser.state, { type: "delegateBattle" }, browser.rng).ok, false);
  browser = apply(browser, { type: "setBattleControl", control: "manual" }).session;
  assert.equal(listLegalCommands(browser.state, "fac_cao").some(({ type }) => type === "delegateBattle"), true);

  const expected = estimateFormationRetreat(browser.state, "fac_cao");
  const retreated = apply(browser, { type: "retreatBattle" });
  const retreat = retreated.events.find((event) => event.type === "battleRetreated");
  assert.deepEqual(
    { destinationCityId: retreat.destinationCityId, survivors: retreat.survivors, casualties: retreat.casualties },
    expected,
  );

  const automated = apply(browser, { type: "delegateBattle" });
  assert.ok(automated.events.some((event) => event.type === "battleDelegated"));
  assert.ok(automated.events.some((event) => event.type === "battleResolved"));
  assert.ok(automated.automaticCommands.length > 0);
  assert.equal(automated.session.state.battle, null);
  await auditBrowserReplay(automated.session.replay);
});

test("interactive court asks about a major march even after using the quarter's discretionary decision", async () => {
  const { scenario: realm, source } = (await readCampaignCatalog()).get("scen_guandu_realm_200");
  let browser = await createBrowserSession(realm, source, 809, "fac_cao");
  browser = apply(browser, {
    type: "setCourtDirective",
    directive: { version: 1, objective: "expand", risk: "bold", rivalFactionId: "fac_yuan" },
  }).session;
  const options = { manualPlayerDefense: true };
  const first = applyBrowserCommand(browser, { type: "endTurn" }, options);
  assert.equal(first.ok, true);
  assert.equal(first.session.state.pendingDecision?.order?.type, "negotiate");
  const second = applyBrowserCommand(first.session, { type: "advisorDecision", choice: "approve" }, options);
  assert.equal(second.ok, true);
  const proposed = second.session.state.pendingDecision?.order;
  assert.equal(proposed?.type, "march");
  assert.ok(proposed.troops >= 12_000 || Object.values(second.session.state.factions).some((faction) => faction.capitalCityId === proposed.targetCityId));
  const declined = applyBrowserCommand(second.session, { type: "advisorDecision", choice: "decline" }, options);
  assert.equal(declined.ok, true);
  assert.notEqual(declined.session.state.pendingDecision?.order?.targetCityId, proposed.targetCityId);
  await auditBrowserReplay(declined.session.replay);
});

test("new supply-economy replays cap stockpiles while legacy sessions retain their original settlement", async () => {
  const { scenario: realm, source } = (await readCampaignCatalog()).get("scen_guandu_realm_200");
  for (const enabled of [false, true]) {
    let browser = await createBrowserSession(realm, source, 809, "fac_cao", undefined, "normal", undefined, enabled);
    assert.equal(browser.replay.supplyEconomyRulesVersion, enabled ? 1 : undefined);
    assert.equal(browser.state.supplyEconomyRulesVersion, enabled ? 1 : undefined);
    browser = apply(browser, { type: "dismissAdvisor" }).session;
    const close = apply(browser, { type: "endTurn" });
    assert.ok(close.events.some(({ type }) => type === "monthlySettlement"));
    const replay = close.session.replay;
    const restored = await restoreBrowserSession(realm, source, replay);
    assert.deepEqual(restored?.state, close.session.state);
    await auditBrowserReplay(replay);
  }
});

test("object key order does not affect restored or audited replay records", async () => {
  const reverseKeys = (value) => {
    if (Array.isArray(value)) return value.map(reverseKeys);
    if (value === null || typeof value !== "object") return value;
    return Object.fromEntries(Object.entries(value).reverse().map(([key, item]) => [key, reverseKeys(item)]));
  };
  const initial = await createBrowserSession(scenario, scenarioSource, 809, "fac_cao");
  const changed = apply(initial, { type: "improveCityCommerce", cityId: "city_xuchang" }).session;
  const reordered = reverseKeys(changed.replay);
  const restored = await restoreBrowserSession(scenario, scenarioSource, reordered);
  assert.deepEqual(restored?.state, changed.state);
  await auditBrowserReplay(reordered);
});
