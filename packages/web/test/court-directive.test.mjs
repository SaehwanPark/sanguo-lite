import assert from "node:assert/strict";
import test from "node:test";
import { listLegalCommands, stepGame } from "../../../dist/packages/core/src/game.js";
import { compactReplay } from "../../../dist/packages/core/src/replay.js";
import { readCampaignCatalog } from "../../../dist/packages/data/src/catalog-node.js";
import { GameSessionManager, loadScenarioCatalog } from "../../../dist/packages/mcp/src/session-manager.js";
import { applyBrowserCommand, createBrowserSession, restoreBrowserSession } from "../../../dist/packages/web/src/session.js";

const catalog = await readCampaignCatalog();
const manager = new GameSessionManager(await loadScenarioCatalog());
const guandu = catalog.get("scen_guandu_realm_200");
const player = "fac_cao";
const protection = { version: 1, objective: "preserve", risk: "cautious", rivalFactionId: "fac_yuan", protectedFactionId: "fac_yuan" };
const setDirective = (directive) => ({ type: "setCourtDirective", directive });

test("protection is persistent and checks automatic execution and both decision choices", async () => {
  const starting = await createBrowserSession(guandu.scenario, guandu.source, 809, player);
  const configured = applyBrowserCommand(starting, setDirective(protection));
  assert.equal(configured.ok, true, configured.error);
  assert.deepEqual(configured.session.rng, starting.rng);
  assert.equal(configured.events.at(-1).type, "courtDirectiveChanged");
  const { state, rng } = configured.session;
  const march = listLegalCommands(state, player).find((command) =>
    command.type === "march" && state.cities[command.targetCityId].factionId === "fac_yuan");
  assert.ok(march);
  const negotiate = listLegalCommands(state, player).find((command) => command.type === "negotiate");
  assert.ok(negotiate);
  assert.deepEqual(stepGame(state, { type: "executeAdvisorOrder", order: march }, rng),
    { ok: false, error: { code: "court-directive-prohibits-order" } });
  assert.equal(stepGame(state, { type: "proposeAdvisorDecision", order: march }, rng).ok, false);
  assert.equal(stepGame(state, { type: "proposeAdvisorDecision", order: negotiate, alternative: march }, rng).ok, false);
  const stale = { ...state, pendingDecision: { kind: "strategy", order: negotiate, alternative: march } };
  assert.deepEqual(stepGame(stale, { type: "advisorDecision", choice: "alternative" }, rng),
    { ok: false, error: { code: "court-directive-prohibits-order" } });
  assert.equal(stepGame(stale, { type: "advisorDecision", choice: "decline" }, rng).nextState.pendingDecision, null);
  assert.equal(stepGame(state, march, rng).ok, true);
  assert.equal(stepGame(state, setDirective({ ...protection, protectedFactionId: player }), rng).ok, false);
  const replacement = listLegalCommands(state, player).find((command) =>
    command.type === "assignAdvisor" && command.generalId !== state.factions[player].activeAdvisorId);
  assert.ok(replacement);
  const changed = applyBrowserCommand(configured.session, replacement);
  assert.equal(changed.ok, true, changed.error);
  const manual = applyBrowserCommand(changed.session, { type: "dismissAdvisor" });
  assert.equal(manual.ok, true, manual.error);
  assert.deepEqual(manual.session.state.factions[player].courtDirective, protection);
  const replay = compactReplay(manual.session.replay);
  const restored = await restoreBrowserSession(guandu.scenario, guandu.source, replay);
  assert.deepEqual(restored?.state, manual.session.state);
  const audit = manager.auditReplay(JSON.stringify(replay));
  assert.ok(audit.ok && audit.value.matches);
});

test("advisor multi-choice decisions accept only stable legal options and replay the selected contract", async () => {
  const starting = await createBrowserSession(guandu.scenario, guandu.source, 840, player);
  const legal = listLegalCommands(starting.state, player);
  const march = legal.find((command) => command.type === "march");
  const truce = legal.find((command) => command.type === "negotiate" && command.objective === "truce");
  assert.ok(march);
  assert.ok(truce);
  const proposal = { type: "proposeAdvisorDecision", order: march, choices: [
    { id: `solo-${march.targetCityId}`, kind: "solo", order: march },
    { id: `truce-${truce.targetFactionId}`, kind: "truce", order: truce },
  ] };
  const proposed = stepGame(starting.state, proposal, starting.rng);
  assert.equal(proposed.ok, true, JSON.stringify(proposed.error));
  assert.equal(proposed.nextState.pendingDecision.choices.length, 2);
  const options = listLegalCommands(proposed.nextState, player).filter((command) => command.type === "advisorDecision");
  assert.deepEqual(options.map((command) => command.choice), ["select", "select", "delegate", "decline"]);
  assert.equal(stepGame(proposed.nextState, { type: "advisorDecision", choice: "select", optionId: "unlisted" }, proposed.nextRng).ok, false);

  const pendingSession = {
    ...starting,
    state: proposed.nextState,
    rng: proposed.nextRng,
    replay: {
      ...starting.replay,
      commands: [{ index: 0, command: proposal, outcome: { ok: true } }],
      domainEvents: proposed.events.map((event) => ({ commandIndex: 0, event })),
      snapshots: [starting.replay.snapshots[0], { afterCommandCount: 1, state: proposed.nextState, rng: proposed.nextRng }],
    },
  };
  const selected = applyBrowserCommand(pendingSession, { type: "advisorDecision", choice: "select", optionId: `truce-${truce.targetFactionId}` });
  assert.equal(selected.ok, true, selected.error);
  assert.ok(selected.events.some((event) => event.type === "advisorDecisionResolved" && event.choice === "select"
    && event.optionId === `truce-${truce.targetFactionId}`));
  const compact = compactReplay(selected.session.replay);
  const restored = await restoreBrowserSession(guandu.scenario, guandu.source, compact);
  assert.deepEqual(restored?.state, selected.session.state);
  const audit = manager.auditReplay(JSON.stringify(compact));
  assert.ok(audit.ok && audit.value.matches);

  const delegated = stepGame(proposed.nextState, { type: "advisorDecision", choice: "delegate" }, proposed.nextRng);
  assert.equal(delegated.ok, true, JSON.stringify(delegated.error));
  assert.equal(delegated.events[0].optionId, proposal.choices[0].id);
  assert.equal(delegated.nextState.pendingDecision, null);
});

test("quarterly council agendas open on choice, expire stale options, and preserve replay state", async () => {
  const starting = await createBrowserSession(guandu.scenario, guandu.source, 847, player);
  const legal = listLegalCommands(starting.state, player);
  const march = legal.find((command) => command.type === "march" && starting.state.cities[command.targetCityId].factionId === "fac_yuan");
  const truce = legal.find((command) => command.type === "negotiate" && command.objective === "truce");
  assert.ok(march);
  assert.ok(truce);
  const currentMonth = starting.state.year * 12 + starting.state.month;
  const agendaItem = {
    id: "council-test-intelligence",
    kind: "intelligence-response",
    title: "허창 방비 검토",
    context: "접경의 공개 병력 증강을 관측했습니다.",
    openedAtMonth: currentMonth,
    expiresAtMonth: currentMonth + 2,
    status: "open",
    sourceReportId: "report-test",
    targetCityId: "city_xuchang",
    confidence: 55,
    evidenceKind: "garrison-buildup",
    options: [
      { id: "truce-yuan", kind: "truce", order: truce },
      { id: "counter-yuan", kind: "solo", order: march },
    ],
    opinions: [],
    advisorSummary: "최종 선택은 군주에게 맡깁니다.",
  };
  const state = {
    ...starting.state,
    factions: { ...starting.state.factions, [player]: { ...starting.state.factions[player], lastAdvisorDecisionMonth: currentMonth } },
    quarterlyBriefing: { year: starting.state.year, month: starting.state.month, orders: 0, trained: 0, newTroops: 0,
      citiesTaken: 0, strengthChange: 0, intent: "develop", councilAgenda: [agendaItem] },
  };
  const openCommand = { type: "proposeCourtAgendaDecision", agendaItemId: agendaItem.id };
  assert.ok(listLegalCommands(state, player).some((command) => JSON.stringify(command) === JSON.stringify(openCommand)));
  const pending = stepGame(state, openCommand, starting.rng);
  assert.equal(pending.ok, true, JSON.stringify(pending.error));
  assert.equal(pending.nextState.pendingDecision.agendaItemId, agendaItem.id);
  assert.equal(pending.nextState.pendingDecision.choices.length, 2);

  const loyaltyBefore = Object.fromEntries(Object.entries(state.generals).map(([id, general]) => [id, general.loyalty]));
  const ignored = stepGame(pending.nextState, { type: "advisorDecision", choice: "decline" }, pending.nextRng);
  assert.equal(ignored.ok, true, JSON.stringify(ignored.error));
  assert.equal(ignored.nextState.quarterlyBriefing.councilAgenda[0].status, "ignored");
  assert.deepEqual(Object.fromEntries(Object.entries(ignored.nextState.generals).map(([id, general]) => [id, general.loyalty])), loyaltyBefore);
  assert.ok(ignored.events.some((event) => event.type === "advisorAgendaResolved" && event.outcome === "ignored"));
  assert.equal(stepGame(ignored.nextState, openCommand, ignored.nextRng).ok, false, "an ignored agenda must not be proposed twice");

  const stale = { ...state, quarterlyBriefing: { ...state.quarterlyBriefing,
    councilAgenda: [{ ...agendaItem, expiresAtMonth: currentMonth - 1 }] } };
  const expired = stepGame(stale, openCommand, starting.rng);
  assert.equal(expired.ok, true, JSON.stringify(expired.error));
  assert.equal(expired.nextState.quarterlyBriefing.councilAgenda[0].status, "expired");
  assert.equal(expired.nextState.pendingDecision, null);

  const mandatory = { ...state, pendingDecision: { kind: "prisoners", cityId: "city_xuchang", generalIds: [] } };
  assert.equal(listLegalCommands(mandatory, player).some((command) => command.type === "proposeCourtAgendaDecision"), false);
  assert.deepEqual(stepGame(mandatory, openCommand, starting.rng), { ok: false, error: { code: "decision-pending" } });

  const replay = {
    ...starting.replay,
    scenarioDigest: "f".repeat(64),
    snapshots: [{ afterCommandCount: 0, state, rng: starting.rng }],
  };
  const manualSession = { ...starting, state, replay };
  const opened = applyBrowserCommand(manualSession, openCommand);
  assert.equal(opened.ok, true, opened.error);
  const closed = applyBrowserCommand(opened.session, { type: "advisorDecision", choice: "decline" });
  assert.equal(closed.ok, true, closed.error);
  const restored = await restoreBrowserSession(guandu.scenario, guandu.source, compactReplay(closed.session.replay));
  assert.deepEqual(restored?.state, closed.session.state);
});

function playFourMonths(scenario, faction, seed, directive) {
  const created = manager.createSession(scenario, seed, faction, undefined,
    { annexationRulesVersion: 0, antiHegemonyRulesVersion: 0 });
  assert.equal(created.ok, true, created.error);
  const { sessionId, state: initial } = created.value;
  assert.equal(manager.applyCommand(sessionId, setDirective(directive)).value.outcome.ok, true);
  for (let attempts = 0; attempts < 12;) {
    const current = manager.getGameState(sessionId).value;
    if ((current.year - initial.year) * 12 + current.month - initial.month >= 4) break;
    if (current.phase === "event") {
      assert.equal(manager.applyCommand(sessionId, listLegalCommands(current, faction)[0]).ok, true);
    } else if (current.phase === "battle") {
      const legal = listLegalCommands(current, current.battle.activeFactionId);
      const automatic = legal.find((command) => command.type === "setBattleControl" && command.control === "automatic")
        ?? legal.find((command) => command.type === "delegateBattle");
      assert.ok(automatic, `A battle at ${current.year}-${current.month} should expose automatic resolution.`);
      const resolved = manager.applyCommand(sessionId, automatic);
      assert.equal(resolved.ok, true, resolved.error);
    } else {
      const result = manager.advanceTurns(sessionId, 1);
      assert.equal(result.ok, true, result.error);
    }
    attempts += 1;
  }
  const state = manager.getGameState(sessionId).value;
  assert.equal((state.year - initial.year) * 12 + state.month - initial.month, 4);
  const replay = manager.exportReplay(sessionId).value.replay;
  const audit = manager.auditReplay(JSON.stringify(compactReplay(replay)));
  assert.ok(audit.ok && audit.value.matches);
  const events = replay.domainEvents.map(({ event }) => event);
  const playerMarches = events.filter((event) => event.type === "battleStarted" && event.attackerFactionId === faction);
  return { state, events, playerMarches };
}

test("same-seed court plans differ by objective in large and small factions", () => {
  const expand = { version: 1, objective: "expand", risk: "bold", rivalFactionId: "fac_yuan" };
  const expanded = playFourMonths(guandu.scenario.id, player, 809, expand);
  const protectedRealm = playFourMonths(guandu.scenario.id, player, 809, protection);
  assert.ok(expanded.playerMarches.some(({ defenderFactionId }) => defenderFactionId === "fac_yuan"));
  assert.ok(protectedRealm.playerMarches.every(({ defenderFactionId }) => defenderFactionId !== "fac_yuan"));
  assert.ok(Array.isArray(protectedRealm.state.quarterlyBriefing.councilAgenda));
  assert.ok(protectedRealm.state.quarterlyBriefing.councilAgenda.length <= 2);
  const review = protectedRealm.state.quarterlyBriefing.directiveReview;
  assert.deepEqual(review.directive, protection);
  assert.equal(review.delegatedMonths, 3);
  assert.ok(review.starting.rivalFrontTroops > 0);
  assert.notEqual(review.starting.troops, review.observed.troops);
  const redCliffs = "scen_red_cliffs_realm_208";
  const weakPlayer = "fac_liu_bei";
  const weakExpansion = playFourMonths(redCliffs, weakPlayer, 815, { ...expand, rivalFactionId: "fac_cao" });
  const weakDevelopment = playFourMonths(redCliffs, weakPlayer, 815, { version: 1, objective: "build", risk: "cautious", rivalFactionId: "fac_cao" });
  assert.deepEqual(weakExpansion.state.quarterlyBriefing.directiveReview.directive, { ...expand, rivalFactionId: "fac_cao" });
  assert.deepEqual(weakDevelopment.state.quarterlyBriefing.directiveReview.directive, { version: 1, objective: "build", risk: "cautious", rivalFactionId: "fac_cao" });
  const midSmall = playFourMonths(guandu.scenario.id, "fac_liu_biao", 815, { ...expand, rivalFactionId: "fac_cao" });
  const midSmallBuild = playFourMonths(guandu.scenario.id, "fac_liu_biao", 815, { version: 1, objective: "build", risk: "cautious", rivalFactionId: "fac_cao" });
  assert.notEqual(midSmall.state.factions.fac_liu_biao.food, midSmallBuild.state.factions.fac_liu_biao.food);
});
