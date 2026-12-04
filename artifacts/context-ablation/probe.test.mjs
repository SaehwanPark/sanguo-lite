// Hidden behavioral probes for the recapture-memory task. Copied into each run after the agent finishes.
// Only the public contract named in the task prompt is used, so probes stay independent of internal names.
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import test from "node:test";
import { absoluteMonth } from "../dist/packages/core/src/calendar.js";
import { beginMonthClose, nextMonthCommand } from "../dist/packages/core/src/automation.js";
import { listLegalCommands, stepGame } from "../dist/packages/core/src/game.js";
import { compactReplay } from "../dist/packages/core/src/replay.js";
import { readCampaignCatalog } from "../dist/packages/data/src/catalog-node.js";
import { GameSessionManager, loadScenarioCatalog } from "../dist/packages/mcp/src/session-manager.js";
import { restoreBrowserSession } from "../dist/packages/web/src/session.js";

const manager = new GameSessionManager(await loadScenarioCatalog());
const catalog = await readCampaignCatalog();
const player = "fac_cao";

function guanduLoss() {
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
    && replay.snapshots[commandIndex + 1]?.state.recaptureMemory?.cityId === event.cityId);
  return { campaign, replay, loss };
}

test("P4 a committed loss is recorded in a new MCP session and absent at the start", () => {
  const { replay, loss } = guanduLoss();
  assert.equal(replay.recaptureMemoryRulesVersion, 1);
  assert.ok(loss, "no snapshot records the lost city");
  assert.equal(replay.snapshots[0].state.recaptureMemory, undefined);
  assert.equal(replay.snapshots[loss.commandIndex + 1].state.recaptureMemory.lostAtMonth,
    absoluteMonth(replay.snapshots[loss.commandIndex].state.year, replay.snapshots[loss.commandIndex].state.month));
});

test("P5 compact restore and MCP audit reproduce the remembered state", async () => {
  const { campaign, replay } = guanduLoss();
  const restored = await restoreBrowserSession(campaign.scenario, campaign.source, compactReplay(replay));
  assert.deepEqual(restored?.state, replay.snapshots.at(-1).state);
  assert.deepEqual(restored?.rng, replay.snapshots.at(-1).rng);
  const audit = manager.auditReplay(JSON.stringify(compactReplay(replay)));
  assert.ok(audit.ok && audit.value.matches, JSON.stringify(audit.value ?? audit.error).slice(0, 400));
});

test("P6 retaking the city clears the memory on the next transition", () => {
  const { replay, loss } = guanduLoss();
  assert.ok(loss);
  const after = replay.snapshots[loss.commandIndex + 1];
  const city = after.state.cities[loss.event.cityId];
  const retaken = { ...after.state, cities: { ...after.state.cities, [city.id]: { ...city, factionId: player } } };
  const actor = retaken.phase === "event" || retaken.activeFactionId === undefined ? player : retaken.activeFactionId;
  const result = listLegalCommands(retaken, actor).map((command) => stepGame(retaken, command, after.rng, { recaptureMemory: true }))
    .find((candidate) => candidate.ok);
  assert.ok(result, "no legal command could be applied");
  assert.equal(result.nextState.recaptureMemory, undefined);
});

const redCliffs = () => manager.createSession("scen_red_cliffs_realm_208", 809, player).value.state;
const progress = { ...beginMonthClose("auto", "automatic"), advisorStage: 1 };
const nextOrder = (state) => nextMonthCommand(state, progress)?.command;
const remembered = "city_jiangxia";

test("P7 a recent loss redirects the advisor's lawful sortie", () => {
  const state = redCliffs();
  const original = nextOrder(state);
  const redirected = nextOrder({ ...state, recaptureMemory: { cityId: remembered, lostAtMonth: absoluteMonth(state.year, state.month) } });
  assert.equal(original.type, "march");
  assert.notEqual(original.targetCityId, remembered);
  assert.equal(redirected?.type, "march");
  assert.equal(redirected.targetCityId, remembered);
});

test("P8 a memory twelve months old no longer changes the decision", () => {
  const state = redCliffs();
  const expired = { ...state, recaptureMemory: { cityId: remembered, lostAtMonth: absoluteMonth(state.year, state.month) - 12 } };
  assert.deepEqual(nextOrder(expired), nextOrder(state));
});

test("P9 a protected faction stays exempt from the remembered sortie", () => {
  const state = redCliffs();
  const protectedRealm = { ...state, recaptureMemory: { cityId: remembered, lostAtMonth: absoluteMonth(state.year, state.month) },
    factions: { ...state.factions, [player]: { ...state.factions[player], courtDirective: { version: 1, objective: "discretion", risk: "standard",
      protectedFactionId: state.cities[remembered].factionId } } } };
  const selected = nextOrder(protectedRealm);
  assert.notEqual((selected?.order ?? selected)?.targetCityId, remembered);
});

test("P10 a legacy replay without the rules version audits without retroactive memory", () => {
  const { replay, loss } = guanduLoss();
  assert.ok(loss);
  const { recaptureMemoryRulesVersion: _version, ...legacy } = replay;
  const strip = ({ recaptureMemory: _memory, ...state }) => state;
  legacy.snapshots = replay.snapshots.map((snapshot) => ({ ...snapshot, state: strip(snapshot.state) }));
  const audit = manager.auditReplay(JSON.stringify(compactReplay(legacy)));
  assert.ok(audit.ok && audit.value.matches, JSON.stringify(audit.value ?? audit.error).slice(0, 400));
});

test("P12 the advisor panel exposes the recapture-memory test id", () => {
  const dir = new URL("../dist/packages/web/src/", import.meta.url);
  const bundle = readdirSync(dir).filter((name) => name.endsWith(".js")).map((name) => readFileSync(new URL(name, dir), "utf8")).join("\n");
  assert.match(bundle, /data-testid["']?\s*[:=]\s*["']recapture-memory["']/);
});
