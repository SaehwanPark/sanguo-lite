import assert from "node:assert/strict";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { gunzipSync } from "node:zlib";
import { createRng, nextInt } from "../../../dist/packages/core/src/rng.js";
import { estimateDiplomacySuccessChance } from "../../../dist/packages/core/src/game.js";
import test from "node:test";

async function callTool(client, name, args = {}) {
  let result;
  try {
    result = await client.callTool({ name, arguments: args });
  } catch (error) {
    process.stderr.write(`MCP call ${name} failed: ${error instanceof Error ? error.message : String(error)}\n`);
    throw error;
  }
  const text = result.content
    .filter((block) => block.type === "text")
    .map((block) => block.text)
    .join("\n");
  let value = null;
  if (text.length > 0) {
    try {
      value = JSON.parse(text);
    } catch {
      value = text;
    }
  }
  return { value, isError: result.isError === true };
}

function findSeedForRolls(maxRolls) {
  for (let seed = 1; seed < 100_000; seed += 1) {
    let state = createRng(seed);
    let matches = true;
    for (const maxRoll of maxRolls) {
      const roll = nextInt(state, 1, 100);
      state = roll.nextState;
      if (roll.value > maxRoll) {
        matches = false;
        break;
      }
    }
    if (matches) return seed;
  }
  throw new Error("No seed found for requested deterministic rolls.");
}

function findSeedForRollAbove(minimumRoll) {
  for (let seed = 1; seed < 100_000; seed += 1) {
    if (nextInt(createRng(seed), 1, 100).value > minimumRoll) return seed;
  }
  throw new Error("No seed found for a failed diplomacy attempt.");
}

function hexDistance(left, right) {
  return Math.max(Math.abs(left.q - right.q), Math.abs(left.r - right.r), Math.abs(left.q + left.r - right.q - right.r));
}

async function playBattleFromLegalCommands(client, sessionId) {
  for (let turn = 0; turn < 200; turn += 1) {
    const { value: state } = await callTool(client, "get_game_state", { sessionId });
    if (state.phase !== "battle") return state;
    const factionId = state.battle.activeFactionId;
    const legal = (await callTool(client, "list_legal_commands", { sessionId, factionId })).value;
    const unit = Object.values(state.battle.units).find((candidate) => candidate.factionId === factionId);
    const target = Object.values(state.battle.units).find((candidate) => candidate.factionId !== factionId);
    assert.ok(unit && target);
    const distance = hexDistance(unit.position, target.position);
    let command;
    if (factionId === state.battle.attackerFactionId && unit.troops < target.troops * 0.25) {
      command = { type: "retreatBattle" };
    } else if (distance <= 1) {
      command = { type: "attackBattleUnit", attackerGeneralId: unit.generalId, targetGeneralId: target.generalId };
    } else if (distance <= 2 && legal.some((candidate) => candidate.type === "useBattleTactic" && candidate.tactic === "fire")) {
      command = { type: "useBattleTactic", generalId: unit.generalId, tactic: "fire", targetGeneralId: target.generalId };
    } else {
      const moves = legal.filter((candidate) => candidate.type === "moveBattleUnit" && candidate.generalId === unit.generalId)
        .sort((left, right) => hexDistance(left.destination, target.position) - hexDistance(right.destination, target.position));
      command = moves[0] ?? { type: "endBattleTurn" };
    }
    const applied = await callTool(client, "apply_command", { sessionId, command });
    assert.equal(applied.value.outcome.ok, true, JSON.stringify(applied.value.outcome.error));
  }
  throw new Error("The battle did not return to the strategy phase within 200 commands.");
}

test("trusted audit MCP export reproduces a seeded session replay", { timeout: 20_000 }, async () => {
  const client = new Client({ name: "sanguo-lite-mcp-contract", version: "0.0.0" });
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: ["dist/packages/mcp/src/server.js"],
    cwd: process.cwd(),
    env: { ...process.env, SANGUO_MCP_ENABLE_FULL_REPLAY_EXPORT: "1" },
    stderr: "pipe",
  });
  transport.stderr?.on("data", (chunk) => process.stderr.write(`MCP server: ${chunk.toString()}`));

  try {
    await client.connect(transport);
    const { tools } = await client.listTools();
    assert.deepEqual(tools.map((tool) => tool.name).sort(), [
      "advance_turns",
      "apply_command",
      "audit_replay",
      "create_session",
      "export_replay",
      "get_game_state",
      "list_legal_commands",
      "list_prisoners",
      "list_scenarios",
      "preview_infiltration",
      "preview_support_request",
    ]);

    const scenarios = await callTool(client, "list_scenarios");
    assert.equal(scenarios.value[0].id, "scen_guandu_200");
    assert.equal(scenarios.value[0].cities, 8);

    const specializationSession = await callTool(client, "create_session", {
      scenarioId: "scen_guandu_realm_200", seed: 1_410, activeFactionId: "fac_cao",
    });
    assert.equal(specializationSession.value.state.realmEconomyRulesVersion, 4);
    assert.equal(specializationSession.value.state.antiHegemonyRulesVersion, 1);
    assert.equal(specializationSession.value.state.intelligenceRulesVersion, 1);
    assert.equal(specializationSession.value.state.intrigueRulesVersion, 1);
    const unavailableAgenda = await callTool(client, "apply_command", {
      sessionId: specializationSession.value.sessionId,
      command: { type: "proposeCourtAgendaDecision", agendaItemId: "not-open" },
    });
    assert.equal(unavailableAgenda.value.outcome.ok, false);
    assert.equal(unavailableAgenda.value.outcome.error.code, "decision-unavailable");
    const specialization = await callTool(client, "apply_command", {
      sessionId: specializationSession.value.sessionId,
      command: { type: "setCitySpecialization", cityId: "city_xuchang", specialization: "farmingLogistics" },
    });
    assert.equal(specialization.value.outcome.ok, true);
    assert.equal(specialization.value.state.cities.city_xuchang.pendingSpecialization, "farmingLogistics");
    const specializationReplay = await callTool(client, "export_replay", { sessionId: specializationSession.value.sessionId });
    const specializationAudit = await callTool(client, "audit_replay", { replayJson: specializationReplay.value.json });
    assert.equal(specializationAudit.value.matches, true);
    assert.equal(specializationReplay.value.replay.antiHegemonyRulesVersion, 1);
    assert.equal(specializationReplay.value.replay.coercionRulesVersion, 1);
    assert.equal(specializationReplay.value.replay.intelligenceRulesVersion, 1);
    assert.equal(specializationReplay.value.replay.councilRulesVersion, 1);
    const legacyCoercionReplay = structuredClone(specializationReplay.value.replay);
    delete legacyCoercionReplay.coercionRulesVersion;
    for (const snapshot of legacyCoercionReplay.snapshots) {
      delete snapshot.state.coercionRulesVersion;
      delete snapshot.state.coercionOffers;
    }
    const legacyCoercionAudit = await callTool(client, "audit_replay", { replayJson: JSON.stringify(legacyCoercionReplay) });
    assert.equal(legacyCoercionAudit.value.matches, true, JSON.stringify(legacyCoercionAudit.value.mismatch));
    assert.equal(legacyCoercionAudit.value.finalState.coercionRulesVersion, undefined);
    const legacyAnnexationReplay = structuredClone(specializationReplay.value.replay);
    delete legacyAnnexationReplay.annexationRulesVersion;
    for (const snapshot of legacyAnnexationReplay.snapshots) {
      delete snapshot.state.annexationRulesVersion;
      delete snapshot.state.annexationOffers;
    }
    const legacyAnnexationAudit = await callTool(client, "audit_replay", { replayJson: JSON.stringify(legacyAnnexationReplay) });
    assert.equal(legacyAnnexationAudit.value.matches, true, JSON.stringify(legacyAnnexationAudit.value.mismatch));
    assert.equal(legacyAnnexationAudit.value.finalState.annexationRulesVersion, undefined);
    const legacyAntiHegemonyReplay = structuredClone(specializationReplay.value.replay);
    delete legacyAntiHegemonyReplay.antiHegemonyRulesVersion;
    for (const snapshot of legacyAntiHegemonyReplay.snapshots) {
      delete snapshot.state.antiHegemonyRulesVersion;
      delete snapshot.state.antiHegemonyInvitations;
      delete snapshot.state.antiHegemonyCoalitions;
      delete snapshot.state.antiHegemonyRenewals;
      delete snapshot.state.antiHegemonyCooldowns;
    }
    const legacyAntiHegemonyAudit = await callTool(client, "audit_replay", {
      replayJson: JSON.stringify(legacyAntiHegemonyReplay),
    });
    assert.equal(legacyAntiHegemonyAudit.value.matches, true, JSON.stringify(legacyAntiHegemonyAudit.value.mismatch));
    assert.equal(legacyAntiHegemonyAudit.value.finalState.antiHegemonyRulesVersion, undefined);
    const legacyIntelligenceReplay = structuredClone(specializationReplay.value.replay);
    delete legacyIntelligenceReplay.intelligenceRulesVersion;
    for (const snapshot of legacyIntelligenceReplay.snapshots) delete snapshot.state.intelligenceRulesVersion;
    const legacyIntelligenceAudit = await callTool(client, "audit_replay", {
      replayJson: JSON.stringify(legacyIntelligenceReplay),
    });
    assert.equal(legacyIntelligenceAudit.value.matches, true, JSON.stringify(legacyIntelligenceAudit.value.mismatch));
    assert.equal(legacyIntelligenceAudit.value.finalState.intelligenceRulesVersion, undefined);
    const legacyCouncilReplay = structuredClone(specializationReplay.value.replay);
    delete legacyCouncilReplay.councilRulesVersion;
    for (const snapshot of legacyCouncilReplay.snapshots) {
      delete snapshot.state.councilRulesVersion;
      if (snapshot.state.advisorQuarter) delete snapshot.state.advisorQuarter.intelligenceReports;
      if (snapshot.state.quarterlyBriefing) delete snapshot.state.quarterlyBriefing.councilAgenda;
    }
    const legacyCouncilAudit = await callTool(client, "audit_replay", { replayJson: JSON.stringify(legacyCouncilReplay) });
    assert.equal(legacyCouncilAudit.value.matches, true, JSON.stringify(legacyCouncilAudit.value.mismatch));
    assert.equal(legacyCouncilAudit.value.finalState.councilRulesVersion, undefined);

    const annexationSession = await callTool(client, "create_session", {
      scenarioId: "scen_red_cliffs_realm_208", seed: 1_425, activeFactionId: "fac_cao",
    });
    const annexationLegal = await callTool(client, "list_legal_commands", {
      sessionId: annexationSession.value.sessionId, factionId: "fac_cao",
    });
    const annexationRequest = annexationLegal.value.find((command) => command.type === "requestAnnexation");
    assert.ok(annexationRequest);
    const annexationApplied = await callTool(client, "apply_command", {
      sessionId: annexationSession.value.sessionId, command: annexationRequest,
    });
    assert.equal(annexationApplied.value.outcome.ok, true);
    assert.equal(annexationApplied.value.events[0].type, "annexationOffered");
    const annexationReplay = await callTool(client, "export_replay", { sessionId: annexationSession.value.sessionId });
    assert.equal(annexationReplay.value.replay.annexationRulesVersion, 1);
    const annexationAudit = await callTool(client, "audit_replay", { replayJson: annexationReplay.value.json });
    assert.equal(annexationAudit.value.matches, true, JSON.stringify(annexationAudit.value.mismatch));
    const annexationRejectSchema = await callTool(client, "apply_command", {
      sessionId: annexationSession.value.sessionId,
      command: { type: "respondAnnexation", offerId: annexationRequest.offerId, response: "reject" },
    });
    assert.equal(annexationRejectSchema.value.outcome.ok, false);
    assert.equal(annexationRejectSchema.value.outcome.error.reason, "phase");

    const coalitionSession = await callTool(client, "create_session", {
      scenarioId: "scen_red_cliffs_realm_208", seed: 1_426, activeFactionId: "fac_sun_quan",
    });
    const coalitionLegal = await callTool(client, "list_legal_commands", {
      sessionId: coalitionSession.value.sessionId, factionId: "fac_sun_quan",
    });
    const coalitionInvitation = coalitionLegal.value.find((command) => command.type === "inviteAntiHegemony"
      && command.inviteeFactionId === "fac_liu_bei" && command.targetFactionId === "fac_cao");
    assert.ok(coalitionInvitation);
    const coalitionApplied = await callTool(client, "apply_command", {
      sessionId: coalitionSession.value.sessionId, command: coalitionInvitation,
    });
    assert.equal(coalitionApplied.value.outcome.ok, true);
    assert.equal(coalitionApplied.value.events[0].type, "antiHegemonyInvitationSent");
    const coalitionReplay = await callTool(client, "export_replay", { sessionId: coalitionSession.value.sessionId });
    assert.equal(coalitionReplay.value.replay.antiHegemonyRulesVersion, 1);
    const coalitionAudit = await callTool(client, "audit_replay", { replayJson: coalitionReplay.value.json });
    assert.equal(coalitionAudit.value.matches, true, JSON.stringify(coalitionAudit.value.mismatch));

    const supportSession = await callTool(client, "create_session", {
      scenarioId: "scen_red_cliffs_realm_208", seed: 1_421, activeFactionId: "fac_liu_bei",
    });
    const infiltrationSession = await callTool(client, "create_session", {
      scenarioId: "scen_red_cliffs_realm_208", seed: 1_423, activeFactionId: "fac_cao",
    });
    assert.equal(infiltrationSession.value.state.infiltrationRulesVersion, 1);
    const infiltrationPreview = await callTool(client, "preview_infiltration", {
      sessionId: infiltrationSession.value.sessionId, targetCityId: "city_jiangxia",
    });
    assert.equal(infiltrationPreview.value.available, false);
    assert.equal(infiltrationPreview.value.error.code, "infiltration-unavailable");

    const supportPreview = await callTool(client, "preview_support_request", {
      sessionId: supportSession.value.sessionId, providerFactionId: "fac_sun_quan", gold: 200, food: 2_000,
      strategicTargetFactionId: "fac_cao",
    });
    assert.equal(supportPreview.value.available, true, JSON.stringify(supportPreview.value.error));
    const supportRequested = await callTool(client, "apply_command", {
      sessionId: supportSession.value.sessionId,
      command: { type: "requestSupport", requestId: "mcp-support-1", providerFactionId: "fac_sun_quan", gold: 200, food: 2_000,
        strategicTargetFactionId: "fac_cao" },
    });
    assert.equal(supportRequested.value.outcome.ok, true);
    assert.equal(supportRequested.value.events[0].type, "supportRequested");
    assert.equal(supportRequested.value.events[0].strategicTargetFactionId, "fac_cao");
    assert.equal(supportRequested.value.state.supportContracts[0].strategicTargetFactionId, "fac_cao");
    const supportReplay = await callTool(client, "export_replay", { sessionId: supportSession.value.sessionId });
    const supportAudit = await callTool(client, "audit_replay", { replayJson: supportReplay.value.json });
    assert.equal(supportAudit.value.matches, true, JSON.stringify(supportAudit.value.mismatch));
    assert.equal(supportAudit.value.finalState.supportContracts[0].status, "pending");

    const intrigueSession = await callTool(client, "create_session", {
      scenarioId: "scen_red_cliffs_realm_208", seed: 1_422, activeFactionId: "fac_cao",
    });
    const invalidDiscord = await callTool(client, "apply_command", {
      sessionId: intrigueSession.value.sessionId,
      command: { type: "sowDiscord", debtorFactionId: "fac_liu_bei", creditorFactionId: "fac_sun_quan" },
    });
    assert.equal(invalidDiscord.value.outcome.ok, false);
    assert.equal(invalidDiscord.value.outcome.error.code, "intrigue-unavailable");
    const intrigueReplay = await callTool(client, "export_replay", { sessionId: intrigueSession.value.sessionId });
    assert.equal(intrigueReplay.value.replay.intrigueRulesVersion, 1);
    const intrigueAudit = await callTool(client, "audit_replay", { replayJson: intrigueReplay.value.json });
    assert.equal(intrigueAudit.value.matches, true, JSON.stringify(intrigueAudit.value.mismatch));

    const created = await callTool(client, "create_session", {
      scenarioId: "scen_guandu_200",
      seed: 2026,
      activeFactionId: "fac_cao",
    });
    const sessionId = created.value.sessionId;
    assert.equal(created.value.state.month, 1);

    const legal = await callTool(client, "list_legal_commands", { sessionId, factionId: "fac_cao" });
    assert.ok(legal.value.some((command) => command.type === "developCity" && command.cityId === "city_xuchang"));
    assert.ok(legal.value.some((command) => command.type === "endTurn"));

    const developed = await callTool(client, "apply_command", {
      sessionId,
      command: { type: "developCity", cityId: "city_xuchang" },
    });
    assert.equal(developed.value.outcome.ok, true);
    assert.equal(developed.value.state.cities.city_xuchang.development, 82);
    assert.equal(developed.value.events[0].type, "cityDevelopmentImproved");

    const advanced = await callTool(client, "advance_turns", { sessionId, turns: 1, aiPolicy: "passive" });
    assert.equal(advanced.value.turnsAdvanced, 1);
    assert.equal(advanced.value.state.month, 2);
    assert.equal(advanced.value.state.phase, "strategy");
    const advancedAgain = await callTool(client, "advance_turns", { sessionId, turns: 1, aiPolicy: "passive" });
    assert.equal(advancedAgain.value.turnsAdvanced, 1);
    assert.equal(advancedAgain.value.state.month, 3);

    const exported = await callTool(client, "export_replay", { sessionId });
    assert.equal(exported.value.replay.commands.length, 3);
    assert.ok(exported.value.replay.domainEvents.length > 4);
    assert.equal(exported.value.replay.snapshots.length, 4);

    const audited = await callTool(client, "audit_replay", { replayJson: exported.value.json });
    assert.equal(audited.value.matches, true);
    assert.equal(audited.value.commandsReplayed, 3);

    const diplomacyProbe = await callTool(client, "create_session", {
      scenarioId: "scen_guandu_realm_200",
      seed: 1,
      activeFactionId: "fac_cao",
    });
    const diplomacyChance = estimateDiplomacySuccessChance(diplomacyProbe.value.state, "fac_yuan", "truce");
    const failedDiplomacy = await callTool(client, "create_session", {
      scenarioId: "scen_guandu_realm_200",
      seed: findSeedForRollAbove(diplomacyChance),
      activeFactionId: "fac_cao",
    });
    const failedOffer = await callTool(client, "apply_command", {
      sessionId: failedDiplomacy.value.sessionId,
      command: { type: "negotiate", targetFactionId: "fac_yuan", objective: "truce" },
    });
    assert.equal(failedOffer.value.events[0].type, "diplomacyFailed");
    const failedReplay = await callTool(client, "export_replay", { sessionId: failedDiplomacy.value.sessionId });
    assert.equal(failedReplay.value.replay.diplomacyRetryRulesVersion, 1);
    const failedReplayAudit = await callTool(client, "audit_replay", { replayJson: failedReplay.value.json });
    assert.equal(failedReplayAudit.value.matches, true);

    const legacyDiplomacyReplay = structuredClone(failedReplay.value.replay);
    delete legacyDiplomacyReplay.diplomacyRetryRulesVersion;
    for (const snapshot of legacyDiplomacyReplay.snapshots) {
      for (const faction of Object.values(snapshot.state.factions)) delete faction.diplomacyRetryAfter;
    }
    const legacyDiplomacyAudit = await callTool(client, "audit_replay", { replayJson: JSON.stringify(legacyDiplomacyReplay) });
    assert.equal(legacyDiplomacyAudit.value.matches, true);

    const second = await callTool(client, "create_session", {
      scenarioId: "scen_guandu_200",
      seed: 2026,
      activeFactionId: "fac_cao",
    });
    await callTool(client, "apply_command", {
      sessionId: second.value.sessionId,
      command: { type: "developCity", cityId: "city_xuchang" },
    });
    await callTool(client, "advance_turns", { sessionId: second.value.sessionId, turns: 1, aiPolicy: "passive" });
    await callTool(client, "advance_turns", { sessionId: second.value.sessionId, turns: 1, aiPolicy: "passive" });
    const secondReplay = await callTool(client, "export_replay", { sessionId: second.value.sessionId });
    assert.deepEqual(secondReplay.value.replay, exported.value.replay);

    const rejectedSession = await callTool(client, "create_session", {
      scenarioId: "scen_guandu_200",
      seed: 9,
      activeFactionId: "fac_cao",
    });
    const stateBeforeRejection = await callTool(client, "get_game_state", { sessionId: rejectedSession.value.sessionId });
    const rejected = await callTool(client, "apply_command", {
      sessionId: rejectedSession.value.sessionId,
      command: { type: "developCity", cityId: "city_ye" },
    });
    assert.deepEqual(rejected.value.outcome.error, {
      code: "city-not-owned", cityId: "city_ye", factionId: "fac_cao",
    });
    const stateAfterRejection = await callTool(client, "get_game_state", { sessionId: rejectedSession.value.sessionId });
    assert.deepEqual(stateAfterRejection.value, stateBeforeRejection.value);
    const rejectedReplay = await callTool(client, "export_replay", { sessionId: rejectedSession.value.sessionId });
    assert.equal(rejectedReplay.value.replay.commands[0].outcome.ok, false);
    assert.deepEqual(rejectedReplay.value.replay.snapshots[0].state, rejectedReplay.value.replay.snapshots[1].state);
    const rejectedAudit = await callTool(client, "audit_replay", { replayJson: rejectedReplay.value.json });
    assert.equal(rejectedAudit.value.matches, true);

    const people = await callTool(client, "create_session", {
      scenarioId: "scen_guandu_200",
      seed: findSeedForRolls([93, 66, 65]),
      activeFactionId: "fac_cao",
    });
    const peopleLegal = await callTool(client, "list_legal_commands", {
      sessionId: people.value.sessionId,
      factionId: "fac_cao",
    });
    assert.ok(peopleLegal.value.some((command) => command.type === "searchGeneral" && command.cityId === "city_xuchang"));
    const search = await callTool(client, "apply_command", {
      sessionId: people.value.sessionId,
      command: { type: "searchGeneral", cityId: "city_xuchang" },
    });
    assert.equal(search.value.events[0].type, "generalDiscovered");
    await callTool(client, "advance_turns", { sessionId: people.value.sessionId, turns: 1, aiPolicy: "passive" });
    const recruitment = await callTool(client, "apply_command", {
      sessionId: people.value.sessionId,
      command: { type: "recruitGeneral", cityId: "city_xuchang", generalId: "gen_liuye" },
    });
    assert.equal(recruitment.value.events[0].type, "generalRecruited");
    const negotiation = await callTool(client, "apply_command", {
      sessionId: people.value.sessionId,
      command: { type: "negotiate", targetFactionId: "fac_yuan", objective: "truce" },
    });
    assert.equal(negotiation.value.events[0].type, "diplomacySucceeded");
    const peopleReplay = await callTool(client, "export_replay", { sessionId: people.value.sessionId });
    const peopleAudit = await callTool(client, "audit_replay", { replayJson: peopleReplay.value.json });
    assert.equal(peopleAudit.value.matches, true);
    assert.ok(peopleAudit.value.commandsReplayed > 3);

    const battle = await callTool(client, "create_session", {
      scenarioId: "scen_guandu_200",
      seed: 55,
      activeFactionId: "fac_cao",
    });
    const battleStart = await callTool(client, "apply_command", {
      sessionId: battle.value.sessionId,
      command: { type: "march", sourceCityId: "city_luoyang", targetCityId: "city_ye", generalId: "gen_xuhuang", troops: 5_000 },
    });
    assert.equal(battleStart.value.state.phase, "battle");
    const battleMove = await callTool(client, "apply_command", {
      sessionId: battle.value.sessionId,
      command: { type: "moveBattleUnit", generalId: "gen_xuhuang", destination: { q: 1, r: 2 } },
    });
    assert.equal(battleMove.value.events[0].type, "battleUnitMoved");
    const defenderTurn = await callTool(client, "apply_command", {
      sessionId: battle.value.sessionId,
      command: { type: "endBattleTurn" },
    });
    const battleWait = await callTool(client, "apply_command", {
      sessionId: battle.value.sessionId,
      command: { type: "waitBattleUnit", generalId: defenderTurn.value.state.battle.defenderGeneralId },
    });
    assert.equal(battleWait.value.events[0].type, "battleUnitWaited");
    await callTool(client, "apply_command", {
      sessionId: battle.value.sessionId,
      command: { type: "endBattleTurn" },
    });
    const retreat = await callTool(client, "apply_command", {
      sessionId: battle.value.sessionId,
      command: { type: "retreatBattle" },
    });
    assert.equal(retreat.value.state.phase, "strategy");
    const battleReplay = await callTool(client, "export_replay", { sessionId: battle.value.sessionId });
    const battleAudit = await callTool(client, "audit_replay", { replayJson: battleReplay.value.json });
    assert.equal(battleAudit.value.matches, true);
    assert.equal(battleAudit.value.commandsReplayed, 6);

    const integrated = await callTool(client, "create_session", {
      scenarioId: "scen_guandu_200",
      seed: 809,
      activeFactionId: "fac_yuan",
    });
    await callTool(client, "apply_command", {
      sessionId: integrated.value.sessionId,
      command: { type: "developCity", cityId: "city_guandu" },
    });
    await callTool(client, "apply_command", {
      sessionId: integrated.value.sessionId,
      command: { type: "setCityDelegation", cityId: "city_puyang", policy: "economy" },
    });
    const expedition = await callTool(client, "apply_command", {
      sessionId: integrated.value.sessionId,
      command: { type: "march", sourceCityId: "city_ye", targetCityId: "city_runan", generalId: "gen_yuantan", troops: 20_000 },
    });
    assert.equal(expedition.value.state.phase, "battle");
    const battleEnd = await playBattleFromLegalCommands(client, integrated.value.sessionId);
    assert.equal(battleEnd.phase, "strategy");
    const monthEnd = await callTool(client, "apply_command", {
      sessionId: integrated.value.sessionId,
      command: { type: "endTurn" },
    });
    assert.equal(monthEnd.value.state.phase, "strategy");
    assert.equal(monthEnd.value.events.some((event) => event.type === "eventTriggered"), false);
    const integratedReplay = await callTool(client, "export_replay", { sessionId: integrated.value.sessionId, compression: "gzip-base64" });
    const integratedReplayDocument = JSON.parse(gunzipSync(Buffer.from(integratedReplay.value.gzipBase64, "base64")).toString("utf8"));
    const integratedAudit = await callTool(client, "audit_replay", { replayGzipBase64: integratedReplay.value.gzipBase64 });
    assert.equal(integratedAudit.value.matches, true);
    assert.ok(integratedReplayDocument.domainEvents.some(({ event }) => event.type === "battleResolved"));
    assert.equal(integratedReplayDocument.domainEvents.some(({ event }) => event.type === "eventTriggered"), false);
    assert.ok(integratedReplayDocument.commands.some(({ command }) => command.type === "delegatedAction"));
    assert.ok(integratedReplayDocument.commands.some(({ command }) => command.type === "aiAction"));

    const tamperedReplay = structuredClone(exported.value.replay);
    tamperedReplay.snapshots[2].state.month = 12;
    const tampered = await callTool(client, "audit_replay", { replayJson: JSON.stringify(tamperedReplay) });
    assert.equal(tampered.value.matches, false);
    assert.equal(tampered.value.mismatch.kind, "snapshot");
    assert.equal(tampered.value.mismatch.afterCommandCount, 2);

    const invalid = await callTool(client, "apply_command", {
      sessionId,
      command: { type: "march", cityId: "city_xuchang" },
    });
    assert.equal(invalid.isError, true);

    const prisoners = await callTool(client, "list_prisoners", { sessionId: integrated.value.sessionId });
    assert.ok(Array.isArray(prisoners.value));
    const retainerRes = await callTool(client, "apply_command", {
      sessionId: integrated.value.sessionId,
      command: { type: "designateKeyRetainer", generalId: "gen_tianfeng", role: "retainer", assign: true },
    });
    assert.equal(retainerRes.value.outcome.ok, true);
    assert.ok(retainerRes.value.state.factions.fac_yuan.keyRetainerIds.includes("gen_tianfeng"));
    const loyaltyAudit = await callTool(client, "export_replay", { sessionId: integrated.value.sessionId });
    const auditedLoyalty = await callTool(client, "audit_replay", { replayJson: loyaltyAudit.value.json });
    assert.equal(auditedLoyalty.value.matches, true);
  } finally {
    await client.close().catch(() => {});
  }
});

test("player-facing MCP refuses full replay exports in every format", { timeout: 20_000 }, async () => {
  const client = new Client({ name: "sanguo-lite-mcp-player-privacy", version: "0.0.0" });
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: ["dist/packages/mcp/src/server.js"],
    cwd: process.cwd(),
    env: { ...process.env, SANGUO_MCP_ENABLE_FULL_REPLAY_EXPORT: "" },
    stderr: "pipe",
  });
  try {
    await client.connect(transport);
    const created = await callTool(client, "create_session", {
      scenarioId: "scen_red_cliffs_realm_208", seed: 1_424, activeFactionId: "fac_cao",
    });
    const sessionId = created.value.sessionId;
    for (const args of [
      { sessionId },
      { sessionId, format: "full", compression: "json" },
      { sessionId, format: "compact", compression: "gzip-base64" },
    ]) {
      const denied = await callTool(client, "export_replay", args);
      assert.equal(denied.isError, true);
      assert.match(denied.value.error, /disabled for player-facing MCP/);
      assert.deepEqual(Object.keys(denied.value), ["error"]);
      assert.equal(denied.value.replay, undefined);
      assert.equal(denied.value.json, undefined);
      assert.equal(denied.value.gzipBase64, undefined);
    }
  } finally {
    await client.close().catch(() => {});
  }
});

test("trusted audit MCP records a cooperative operation and automatic ally acceptance in the replay", { timeout: 20_000 }, async () => {
  const client = new Client({ name: "sanguo-lite-mcp-cooperation-contract", version: "0.0.0" });
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: ["dist/packages/mcp/src/server.js"],
    cwd: process.cwd(),
    env: { ...process.env, SANGUO_MCP_ENABLE_FULL_REPLAY_EXPORT: "1" },
    stderr: "pipe",
  });
  transport.stderr?.on("data", (chunk) => process.stderr.write(`MCP server: ${chunk.toString()}`));

  try {
    await client.connect(transport);
    const created = await callTool(client, "create_session", {
      scenarioId: "scen_red_cliffs_realm_208",
      seed: 14_300,
      activeFactionId: "fac_liu_bei",
    });
    const beforeTroops = created.value.state.cities.city_jiangxia.troops;
    const operationId = "mcp-cooperation-contract";
    const requested = await callTool(client, "apply_command", {
      sessionId: created.value.sessionId,
      command: {
        type: "requestCooperation",
        operationId,
        providerFactionId: "fac_sun_quan",
        targetFactionId: "fac_cao",
        requesterTargetCityId: "city_xiangyang",
      },
    });
    assert.equal(requested.value.outcome.ok, true, JSON.stringify(requested.value.outcome.error));
    assert.equal(requested.value.state.cooperationOperations[0].status, "pending");
    assert.equal(requested.value.state.factions.fac_liu_bei.gold, created.value.state.factions.fac_liu_bei.gold - 200);
    assert.equal(requested.value.state.cities.city_jiangxia.troops, beforeTroops);

    const advanced = await callTool(client, "advance_turns", {
      sessionId: created.value.sessionId,
      turns: 1,
      aiPolicy: "auto",
    });
    let state = advanced.value.state;
    for (let guard = 0; guard < 100 && state.phase === "event"; guard += 1) {
      const event = state.events.find(({ id }) => id === state.pendingEventId);
      assert.ok(event?.choices[0], `Missing response for ${state.pendingEventId}.`);
      const legal = await callTool(client, "list_legal_commands", {
        sessionId: created.value.sessionId,
        factionId: state.activeFactionId,
      });
      const choice = event.choices.find(({ id, costsRequired }) => costsRequired !== true
        && legal.value.some((command) => command.type === "chooseEvent" && command.choiceId === id))
        ?? event.choices.find(({ id }) => legal.value.some((command) => command.type === "chooseEvent" && command.choiceId === id));
      assert.ok(choice, `No legal response for event ${event.id}.`);
      const response = await callTool(client, "apply_command", {
        sessionId: created.value.sessionId,
        command: { type: "chooseEvent", choiceId: choice.id },
      });
      assert.equal(response.value.outcome.ok, true);
      state = response.value.state;
    }
    assert.equal(state.cooperationOperations[0].status, "accepted");
    assert.notEqual(state.cooperationOperations[0].providerTargetCityId, "city_xiangyang");

    const replay = await callTool(client, "export_replay", {
      sessionId: created.value.sessionId,
      compression: "gzip-base64",
      format: "compact",
    });
    const audit = await callTool(client, "audit_replay", { replayGzipBase64: replay.value.gzipBase64 });
    assert.equal(audit.value.matches, true, JSON.stringify(audit.value.mismatch));
  } finally {
    await client.close().catch(() => {});
  }
});
