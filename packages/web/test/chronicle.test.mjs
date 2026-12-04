import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import test from "node:test";
import { compactReplay } from "../../../dist/packages/core/src/replay.js";
import { readCampaignCatalog } from "../../../dist/packages/data/src/catalog-node.js";
import { GameSessionManager, loadScenarioCatalog } from "../../../dist/packages/mcp/src/session-manager.js";
import { projectChronicle } from "../../../dist/packages/web/src/chronicle.js";
import { applyBrowserCommand, createBrowserSession, restoreBrowserSession } from "../../../dist/packages/web/src/session.js";

const catalog = await readCampaignCatalog();
const sessions = new GameSessionManager(await loadScenarioCatalog());
const guandu = catalog.get("scen_guandu_realm_200");
const local = catalog.get("scen_guandu_200");

function apply(session, command) {
  const result = applyBrowserCommand(session, command);
  assert.equal(result.ok, true, JSON.stringify(result.error));
  return result.session;
}

test("an officer record uses confirmed battle participants and preserves replay evidence", async () => {
  let session = await createBrowserSession(guandu.scenario, guandu.source, 809, "fac_cao");
  const newCampaign = projectChronicle(session.replay);
  assert.equal(newCampaign.entries.length, 0);
  assert.equal(newCampaign.officers.size, 0);
  assert.equal(newCampaign.observations.length, 1);
  assert.equal(newCampaign.tenures.length, 1);
  const initialAdvisor = session.state.factions.fac_cao.activeAdvisorId;

  session = apply(session, { type: "dismissAdvisor" });
  session = apply(session, {
    type: "march", sourceCityId: "city_beihai", targetCityId: "city_pingyuan", generalId: "gen_zangba", troops: 5_000,
  });
  assert.equal(projectChronicle(session.replay).officers.has("gen_zangba"), false);
  session = apply(session, { type: "setBattleControl", control: "manual" });
  assert.equal(projectChronicle(session.replay).officers.get("gen_zangba").battles[0].result, "ongoing");
  session = apply(session, { type: "retreatBattle" });

  const compact = compactReplay(session.replay);
  const restored = await restoreBrowserSession(guandu.scenario, guandu.source, compact);
  assert.ok(restored);
  const projected = projectChronicle(session.replay);
  assert.deepEqual(projectChronicle(restored.replay), projected);
  assert.deepEqual(restored.state, session.state);
  assert.deepEqual(restored.rng, session.rng);
  assert.deepEqual(restored.replay.domainEvents, session.replay.domainEvents);
  const audit = sessions.auditReplay(JSON.stringify(compact));
  assert.ok(audit.ok && audit.value.matches);

  const attacker = projected.officers.get("gen_zangba").battles;
  const wing = projected.officers.get("gen_yuantan").battles;
  assert.deepEqual(attacker.map(({ commanded, result, capturedCity }) => ({ commanded, result, capturedCity })),
    [{ commanded: true, result: "loss", capturedCity: false }]);
  assert.equal(wing[0].commanded, false);
  assert.equal(wing[0].result, "win");
  assert.equal(wing[0].entry, attacker[0].entry);
  assert.equal(attacker[0].entry.event, session.replay.domainEvents[attacker[0].entry.sequence - 1].event);
  assert.equal(projected.tenures[0].generalId, initialAdvisor);
  assert.deepEqual(projected.tenures[0].end, projected.entries[0].date);
});

test("a legacy compact conquest recovers the same sourced chronology after rehydration", async () => {
  const source = new URL("../../../artifacts/simulation-audit/release/red-cliffs-conquest.json.gz", import.meta.url);
  const replay = JSON.parse(gunzipSync(readFileSync(source)));
  assert.equal(replay.supplyEconomyRulesVersion, undefined);
  const campaign = catalog.get(replay.scenarioId);
  const restored = await restoreBrowserSession(campaign.scenario, campaign.source, replay);
  assert.ok(restored);
  assert.equal(restored.state.campaignOutcome.result, "victory");
  const { entries, totals, observations } = projectChronicle(restored.replay);
  assert.equal(entries.at(-1).event.type, "campaignEnded");
  assert.equal(observations.at(-1).cities, Object.keys(restored.state.cities).length);
  assert.ok(totals.taken > totals.lost && totals.lost > 0);
  const reclaimed = entries.find((entry) => entry.reclaimed);
  assert.ok(reclaimed);
  assert.equal(reclaimed.event.type, "cityCaptured");
  assert.ok(entries.some(({ event, sequence }) => sequence < reclaimed.sequence && event.type === "cityCaptured"
    && event.cityId === reclaimed.event.cityId && event.previousFactionId === replay.activeFactionId));
  assert.ok(entries.every(({ event, sequence }) => restored.replay.domainEvents[sequence - 1].event === event));
});

test("the final loss stays in the chronicle when the campaign ends before the month advances", async () => {
  const scenario = { ...local.scenario, cities: local.scenario.cities.map((city) => city.id === "city_ye"
    ? { ...city, factionId: "fac_yuan", troops: 100, morale: 1 }
    : { ...city, factionId: "fac_cao" }) };
  const source = JSON.stringify(scenario);
  const digest = createHash("sha256").update(source).digest("hex");
  const manager = new GameSessionManager(new Map([[scenario.id, { scenario, digest }]]));
  const player = "fac_yuan";
  const created = manager.createSession(scenario.id, 71, player);
  assert.ok(created.ok);
  const advanced = manager.advanceTurns(created.value.sessionId, 1, "auto");
  assert.ok(advanced.ok);
  const browser = apply(await createBrowserSession(scenario, source, 71, player), { type: "endTurn" });
  const projected = projectChronicle(advanced.value.replay);
  assert.deepEqual(projectChronicle(browser.replay), projected);
  assert.equal(projected.entries.at(-1).event.result, "defeat");
  assert.equal(projected.observations[0].cities, 1);
  assert.equal(projected.observations.at(-1).cities, 0);
  assert.ok(projected.entries.some(({ event }) => event.type === "battleResolved" && event.loserFactionId === player));
});
