import assert from "node:assert/strict";
import test from "node:test";
import { absoluteMonth } from "../../../dist/packages/core/src/calendar.js";
import { beginMonthClose, nextMonthCommand } from "../../../dist/packages/core/src/automation.js";
import { recaptureTarget, recordRecaptureMemory } from "../../../dist/packages/core/src/recapture-memory.js";
import { compactReplay } from "../../../dist/packages/core/src/replay.js";
import { readCampaignCatalog } from "../../../dist/packages/data/src/catalog-node.js";
import { GameSessionManager, loadScenarioCatalog } from "../../../dist/packages/mcp/src/session-manager.js";
import { restoreBrowserSession } from "../../../dist/packages/web/src/session.js";

const manager = new GameSessionManager(await loadScenarioCatalog());
const catalog = await readCampaignCatalog();
const player = "fac_cao";

test("a committed loss survives a compact restore and MCP audit under the opt-in rules", async () => {
  const campaign = catalog.get("scen_guandu_realm_200");
  const { sessionId } = manager.createSession(campaign.scenario.id, 809, player).value;
  for (let step = 0; step < 4; step += 1) {
    const state = manager.getGameState(sessionId).value;
    const result = state.phase === "event"
      ? manager.applyCommand(sessionId, manager.listLegalCommands(sessionId, player).value[0])
      : manager.advanceTurns(sessionId, 1);
    assert.equal(result.ok, true, result.error);
  }
  const replay = manager.exportReplay(sessionId).value.replay;
  const loss = replay.domainEvents.find(({ event, commandIndex }) =>
    event.type === "cityCaptured" && event.previousFactionId === player
    && replay.snapshots[commandIndex + 1].state.recaptureMemory?.cityId === event.cityId);
  assert.ok(loss);
  assert.equal(replay.snapshots[0].state.recaptureMemory, undefined);
  const restored = await restoreBrowserSession(campaign.scenario, campaign.source, compactReplay(replay));
  assert.deepEqual(restored?.state, replay.snapshots.at(-1).state);
  assert.deepEqual(restored?.rng, replay.snapshots.at(-1).rng);
  const audit = manager.auditReplay(JSON.stringify(compactReplay(replay)));
  assert.ok(audit.ok && audit.value.matches);

  const before = replay.snapshots[loss.commandIndex].state;
  const after = replay.snapshots[loss.commandIndex + 1].state;
  const city = after.cities[loss.event.cityId];
  const retaken = { ...after, cities: { ...after.cities, [city.id]: { ...city, factionId: player } } };
  const cleared = recordRecaptureMemory(before, { ok: true, nextState: retaken, nextRng: restored.rng, events: [] });
  assert.equal(cleared.nextState.recaptureMemory, undefined);
});

test("a recent loss can redirect a lawful sortie but expires and respects protection", () => {
  const { state } = manager.createSession("scen_red_cliffs_realm_208", 809, player).value;
  const progress = { ...beginMonthClose("auto", "automatic"), advisorStage: 1 };
  const nextOrder = (given) => nextMonthCommand(given, progress)?.command;
  const cityId = "city_jiangxia";
  const memory = { cityId, lostAtMonth: absoluteMonth(state.year, state.month) };
  const recent = { ...state, recaptureMemory: memory };
  const original = nextOrder(state);
  const prioritizes = nextOrder(recent);
  assert.equal(original.type, "march");
  assert.notEqual(original.targetCityId, cityId);
  assert.equal(prioritizes.type, "march");
  assert.equal(prioritizes.targetCityId, cityId);
  const expired = { ...state, recaptureMemory: { ...memory, lostAtMonth: memory.lostAtMonth - 12 } };
  assert.equal(recaptureTarget(expired), undefined);
  assert.deepEqual(nextOrder(expired), original);
  const protectedRealm = { ...recent, factions: { ...state.factions, [player]: {
    ...state.factions[player], courtDirective: { version: 1, objective: "discretion", risk: "standard",
      protectedFactionId: state.cities[cityId].factionId },
  } } };
  const selected = nextOrder(protectedRealm);
  assert.notEqual((selected?.order ?? selected)?.targetCityId, cityId);
});
