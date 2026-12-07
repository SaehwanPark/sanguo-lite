import assert from "node:assert/strict";
import test from "node:test";
import { summarizeBattleEnd } from "../../../dist/packages/core/src/battle-summary.js";
import { readCampaignCatalog } from "../../../dist/packages/data/src/catalog-node.js";
import { GameSessionManager, loadScenarioCatalog } from "../../../dist/packages/mcp/src/session-manager.js";
import { battlePlayback, battleReportStops, confirmBattleReport, restoreBattleReport, showsBattleBeat } from "../../../dist/packages/web/src/battle-watch.js";
import { applyBrowserCommand, createBrowserSession, restoreBrowserSession } from "../../../dist/packages/web/src/session.js";
import { compactReplay } from "../../../dist/packages/core/src/replay.js";

const watches = ["adaptive", "summary", "full"];
const catalog = await readCampaignCatalog();
const guandu = catalog.get("scen_guandu_realm_200");

test("same-sized sorties have different relative importance while capital defense remains visible", async () => {
  const { state } = await createBrowserSession(guandu.scenario, guandu.source, 809, "fac_cao");
  const battle = { attackerFactionId: "fac_cao", defenderFactionId: "fac_yuan", targetCityId: "city_pingyuan",
    initialAttackerTroops: 3_000, initialDefenderTroops: 3_000, formation: { control: "automatic" } };
  const compactRealm = { ...state, cities: { city_beihai: { ...state.cities.city_beihai, troops: 4_000 } } };
  assert.equal(battlePlayback(compactRealm, battle, "adaptive"), "highlights");
  assert.equal(battlePlayback(state, battle, "adaptive"), "summary");
  assert.equal(showsBattleBeat("highlights", [{ type: "battleUnitMoved" }], battle), false);
  assert.equal(showsBattleBeat("highlights", [{ type: "battleAttackResolved", casualties: 800 }], battle), true);
  assert.equal(showsBattleBeat("summary", [{ type: "battleAttackResolved", casualties: 800 }], battle), false);
  assert.equal(showsBattleBeat("full", [{ type: "battleUnitMoved" }], battle), true);
  const capitalDefense = { ...battle, attackerFactionId: "fac_yuan", defenderFactionId: "fac_cao",
    targetCityId: state.factions.fac_cao.capitalCityId };
  for (const watch of watches) assert.equal(battlePlayback(state, capitalDefense, watch), "full");
});

test("automatic recordings keep the same state and RNG across all presentation modes", async () => {
  const manager = new GameSessionManager(await loadScenarioCatalog());
  const player = "fac_cao";
  const { sessionId } = manager.createSession(guandu.scenario.id, 809, player, undefined,
    { annexationRulesVersion: 0, antiHegemonyRulesVersion: 0 }).value;
  const directed = manager.applyCommand(sessionId, {
    type: "setCourtDirective",
    directive: { version: 1, objective: "expand", risk: "bold", rivalFactionId: "fac_yuan" },
  });
  assert.equal(directed.ok, true, directed.error);
  for (let step = 0; step < 12; step += 1) {
    const state = manager.getGameState(sessionId).value;
    const result = state.phase === "event" ? manager.applyCommand(sessionId, manager.listLegalCommands(sessionId, player).value[0])
      : manager.advanceTurns(sessionId, 1);
    assert.equal(result.ok, true, result.error);
  }
  const raw = compactReplay(manager.exportReplay(sessionId).value.replay);
  const session = await restoreBrowserSession(guandu.scenario, guandu.source, raw);
  assert.ok(session);
  const replay = session.replay;
  const shown = { summary: 0, adaptive: 0, full: 0 };
  const stops = { summary: 0, adaptive: 0, full: 0 };
  for (const { event, commandIndex } of replay.domainEvents) {
    const before = replay.snapshots[commandIndex].state;
    const battle = before.battle;
    if (battle === null || battle.formation?.control !== "automatic" || !("battleId" in event)
      || event.battleId !== battle.id || (battle.attackerFactionId !== replay.activeFactionId && battle.defenderFactionId !== replay.activeFactionId)) continue;
    for (const watch of watches) {
      if (showsBattleBeat(battlePlayback(before, battle, watch), [event], battle)) shown[watch] += 1;
      if (event.type !== "battleResolved") continue;
      const after = replay.snapshots[commandIndex + 1].state;
      const commandEvents = replay.domainEvents.filter((entry) => entry.commandIndex === commandIndex).map((entry) => entry.event);
      const summary = summarizeBattleEnd(before, after, commandEvents);
      if (summary !== null && battleReportStops(before, after, summary, watch)) stops[watch] += 1;
    }
  }
  assert.ok(shown.summary < shown.full && shown.adaptive < shown.full);
  assert.ok(stops.summary < stops.full && stops.adaptive <= stops.full);
  assert.deepEqual(compactReplay(replay), raw);

  const capture = replay.domainEvents.find(({ event, commandIndex }) => event.type === "generalFateResolved" && event.fate === "captured"
    && replay.snapshots[commandIndex + 1].state.generals[event.generalId]?.capturedByFactionId === player);
  assert.ok(capture);
  const prefix = {
    ...replay, commands: replay.commands.slice(0, capture.commandIndex + 1),
    domainEvents: replay.domainEvents.filter(({ commandIndex }) => commandIndex <= capture.commandIndex),
    snapshots: replay.snapshots.slice(0, capture.commandIndex + 2),
  };
  const prisonerSession = await restoreBrowserSession(guandu.scenario, guandu.source, compactReplay(prefix));
  assert.ok(prisonerSession);
  const release = applyBrowserCommand(prisonerSession, { type: "resolvePrisoner", generalId: capture.event.generalId, disposition: "release" });
  assert.equal(release.ok, true, release.error);
  const reload = await restoreBrowserSession(guandu.scenario, guandu.source, compactReplay(release.session.replay));
  assert.ok(reload);
  for (const watch of watches) {
    assert.equal(restoreBattleReport(reload, watch)?.summary.battleId, capture.event.battleId);
  }
});

test("manual and unconfirmed battle reports restore independently of watch settings", async () => {
  let session = await createBrowserSession(guandu.scenario, guandu.source, 809, "fac_cao");
  for (const command of [
    { type: "dismissAdvisor" },
    { type: "march", sourceCityId: "city_beihai", targetCityId: "city_pingyuan", generalId: "gen_zangba", troops: 5_000 },
    { type: "setBattleControl", control: "manual" },
    { type: "retreatBattle" },
  ]) {
    const result = applyBrowserCommand(session, command);
    assert.equal(result.ok, true, result.error);
    session = result.session;
  }
  const restored = await restoreBrowserSession(guandu.scenario, guandu.source, compactReplay(session.replay), session.persistence);
  assert.ok(restored);
  const values = new Map();
  globalThis.localStorage = { getItem: (key) => values.get(key) ?? null, setItem: (key, value) => values.set(key, value) };
  try {
    const report = restoreBattleReport(restored, "summary");
    assert.ok(report);
    for (const watch of watches) assert.deepEqual(restoreBattleReport(restored, watch), report);
    confirmBattleReport(restored, report);
    for (const watch of watches) assert.equal(restoreBattleReport(restored, watch), null);
  } finally {
    delete globalThis.localStorage;
  }
});
