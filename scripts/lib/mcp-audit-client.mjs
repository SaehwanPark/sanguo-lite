import assert from "node:assert/strict";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { performance } from "node:perf_hooks";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import {
  buildSimulationSnapshot,
  longestTerritorialStagnation,
  resolveFinalSnapshotTurn,
  selectComparisonSnapshot,
  upsertSimulationSnapshot,
} from "./audit-snapshot.mjs";

const REPO_ROOT = resolve(fileURLToPath(new URL("../..", import.meta.url)));
const DEFAULT_SERVER_ENTRY = resolve(REPO_ROOT, "dist/packages/mcp/src/server.js");

/**
 * Shared headless MCP client for simulation audits and playthrough verification.
 */
export class McpAuditClient {
  #client;
  #transport;
  #connected = false;

  constructor({ serverEntry = DEFAULT_SERVER_ENTRY, enableFullReplayExport = true } = {}) {
    this.#client = new Client({ name: "sanguo-lite-audit-client", version: "1.0.0" });
    this.#transport = new StdioClientTransport({
      command: process.execPath,
      args: [serverEntry],
      cwd: REPO_ROOT,
      env: {
        ...process.env,
        ...(enableFullReplayExport ? { SANGUO_MCP_ENABLE_FULL_REPLAY_EXPORT: "1" } : {}),
      },
      stderr: "pipe",
    });
  }

  async connect() {
    if (this.#connected) return;
    await this.#client.connect(this.#transport);
    this.#connected = true;
  }

  async close() {
    if (!this.#connected) return;
    this.#connected = false;
    await this.#transport.close();
  }

  async callTool(name, args = {}) {
    await this.connect();
    const result = await this.#client.callTool({ name, arguments: args });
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
    if (result.isError === true) {
      const detail = typeof value === "object" && value !== null && "error" in value ? value.error : text;
      throw new Error(`MCP tool '${name}' failed: ${detail}`);
    }
    return value;
  }

  listScenarios() {
    return this.callTool("list_scenarios", {});
  }

  createSession({ scenarioId, seed, activeFactionId, difficulty, advisorOverride }) {
    return this.callTool("create_session", {
      scenarioId,
      seed,
      ...(activeFactionId === undefined ? {} : { activeFactionId }),
      ...(difficulty === undefined ? {} : { difficulty }),
      ...(advisorOverride === undefined ? {} : { advisorOverride }),
    });
  }

  getGameState(sessionId) {
    return this.callTool("get_game_state", { sessionId });
  }

  listLegalCommands(sessionId, factionId) {
    return this.callTool("list_legal_commands", { sessionId, factionId });
  }

  applyCommand(sessionId, command, options = {}) {
    return this.callTool("apply_command", { sessionId, command, ...options });
  }

  advanceTurns(sessionId, turns = 1, aiPolicy = "auto") {
    return this.callTool("advance_turns", { sessionId, turns, aiPolicy });
  }

  exportReplay(sessionId, { format = "full", compression = "json" } = {}) {
    return this.callTool("export_replay", { sessionId, format, compression });
  }

  auditReplay(replayInput) {
    if (typeof replayInput === "string") {
      return this.callTool("audit_replay", { replayJson: replayInput });
    }
    return this.callTool("audit_replay", replayInput);
  }
}

/**
 * Run a single full-campaign audit simulation strictly through MCP tool calls.
 */
export async function runCampaignViaMcp(client, job, { applyIntervention = null } = {}) {
  const scenarioId = job.scenarioId ?? "scen_guandu_realm_200";
  const created = await client.createSession({
    scenarioId,
    seed: job.seed,
    activeFactionId: job.factionId,
    difficulty: job.difficulty,
    ...(job.intellect !== undefined
      ? { advisorOverride: { intellect: job.intellect, style: job.advisorStyle ?? "balanced" } }
      : {}),
  });

  const sessionId = created.sessionId;
  let state = created.state;
  let totalCommands = 0;

  const commandCounts = {};
  const domainEventCounts = {};
  const monthEventCounts = {};
  const battleResolutions = [];
  const economySettlements = [];
  const diplomacyEvents = [];
  const informationEvents = [];
  const courtEvents = [];
  const commandLatencyMs = [];
  const turnLatencyMs = [];
  const snapshots = [];
  let completedTurns = 0;
  let safetyCounter = 0;
  let battlesResolved = 0;
  let battlesWon = 0;
  let playerCaptures = 0;
  let recordInterventionCommand = false;
  const interventionCommandCounts = {};

  const startCities = Object.values(state.cities).filter((city) => city.factionId === job.factionId).length;
  const startTroops = Object.values(state.cities)
    .filter((city) => city.factionId === job.factionId)
    .reduce((sum, city) => sum + city.troops, 0);

  const recordEvents = (events) => {
    for (const event of events) {
      domainEventCounts[event.type] = (domainEventCounts[event.type] ?? 0) + 1;
      monthEventCounts[event.type] = (monthEventCounts[event.type] ?? 0) + 1;
      if (event.type === "battleResolved") {
        if (event.winnerFactionId === job.factionId) battlesWon += 1;
        battlesResolved += 1;
        battleResolutions.push({ turn: completedTurns, ...event });
      }
      if (event.type === "cityCaptured" && event.newFactionId === job.factionId) playerCaptures += 1;
      if (event.type === "monthlySettlement" && event.factionId === job.factionId) {
        economySettlements.push({ turn: completedTurns, ...event });
      }
      if (/alliance|truce|coercion|annexation|antiHegemony|support|cooperation|hostility|diplomacy|treaty|betrayal/i.test(event.type)) {
        diplomacyEvents.push({ turn: completedTurns, ...event });
      }
      if (event.type === "intelligenceReportRecorded" || event.type.startsWith("infiltration") || event.type.startsWith("intrigue")) {
        informationEvents.push({ turn: completedTurns, ...event });
      }
      if (event.type.startsWith("advisor") || event.type.startsWith("court") || event.type.startsWith("quarterlyBriefed")) {
        courtEvents.push({ turn: completedTurns, ...event });
      }
    }
  };

  const apply = async (command) => {
    const started = performance.now();
    const applied = await client.applyCommand(
      sessionId,
      command,
      command.type === "march" ? { playerBattleAutomation: true } : {},
    );
    commandLatencyMs.push(performance.now() - started);
    if (!applied.outcome?.ok) {
      throw new Error(`MCP command ${JSON.stringify(command)} rejected ${JSON.stringify(applied.outcome?.error)} for ${job.powerTier}/${job.intellectTier}/${job.difficulty}/seed=${job.seed}`);
    }
    totalCommands += 1;
    commandCounts[command.type] = (commandCounts[command.type] ?? 0) + 1;
    if (recordInterventionCommand) {
      interventionCommandCounts[command.type] = (interventionCommandCounts[command.type] ?? 0) + 1;
    }
    state = applied.state;
    recordEvents(applied.events ?? []);
    if (command.type === "march" && state.phase === "battle") {
      const autoBattleCmd = state.battle?.formation?.control === "pending"
        ? { type: "setBattleControl", control: "automatic" }
        : { type: "delegateBattle" };
      const resolved = await client.applyCommand(sessionId, autoBattleCmd);
      if (resolved.outcome?.ok) {
        totalCommands += 1;
        state = resolved.state;
        recordEvents(resolved.events ?? []);
      }
    }
    return applied;
  };

  const appendSnapshot = (turn, endedMidMonth = false) => {
    upsertSimulationSnapshot(snapshots, buildSimulationSnapshot({
      turn,
      state,
      factionId: job.factionId,
      endedMidMonth,
      playerCaptures,
      battlesResolved,
      battlesWon,
      commandCount: totalCommands,
      interventionCommandCounts,
      monthEventCounts,
      commandCounts,
      domainEventCounts,
    }));
    for (const key of Object.keys(monthEventCounts)) delete monthEventCounts[key];
  };

  if (created.advisorId !== undefined && state.factions[job.factionId]?.activeAdvisorId !== created.advisorId) {
    await apply({ type: "assignAdvisor", generalId: created.advisorId });
  }

  appendSnapshot(0);

  while (completedTurns < job.turns && state.phase !== "ended") {
    safetyCounter += 1;
    if (safetyCounter > 40_000) {
      throw new Error(`Step limit exceeded in ${job.powerTier}/${job.intellectTier}/${job.difficulty}/seed=${job.seed}`);
    }
    if (state.phase === "battle") {
      await apply(state.battle?.formation?.control === "pending"
        ? { type: "setBattleControl", control: "automatic" }
        : { type: "delegateBattle" });
      continue;
    }
    if (state.phase === "event") {
      const event = state.events.find((candidate) => candidate.id === state.pendingEventId);
      assert.ok(event, `Missing pending event ${state.pendingEventId}`);
      const legal = await client.listLegalCommands(sessionId, job.factionId);
      const choice = event.choices.find((candidate) => candidate.costsRequired !== true
        && legal.some((command) => command.type === "chooseEvent" && command.choiceId === candidate.id))
        ?? event.choices.find((candidate) => legal.some((command) => command.type === "chooseEvent" && command.choiceId === candidate.id));
      assert.ok(choice, `No legal event choice for ${event.id}`);
      await apply({ type: "chooseEvent", choiceId: choice.id });
      continue;
    }
    if (state.pendingDecision != null) {
      const choice = state.pendingDecision.kind === "prisoners" ? "invite" : "approve";
      await apply({ type: "advisorDecision", choice });
      continue;
    }

    if ((job.policy === "ruler_intervene" || job.policy === "naive_intervene") && state.phase === "strategy" && applyIntervention !== null) {
      recordInterventionCommand = true;
      await applyIntervention(state, job, apply, () => state, sessionId);
      if (state.phase === "battle") {
        await apply(state.battle?.formation?.control === "pending"
          ? { type: "setBattleControl", control: "automatic" }
          : { type: "delegateBattle" });
      }
      recordInterventionCommand = false;
    }
    if (state.phase !== "strategy" || state.pendingDecision != null) {
      continue;
    }

    const beforeMonthKey = state.year * 12 + state.month;
    const monthStarted = performance.now();
    const advanced = await client.advanceTurns(sessionId, 1, "auto");
    state = advanced.state;
    totalCommands = advanced.replayMetadata.commandCount;
    recordEvents(advanced.events ?? []);
    const afterMonthKey = state.year * 12 + state.month;
    if (afterMonthKey > beforeMonthKey) {
      completedTurns += 1;
      turnLatencyMs.push(performance.now() - monthStarted);
      appendSnapshot(completedTurns);
    } else if (state.phase !== "ended" && state.phase !== "event" && state.pendingDecision == null) {
      throw new Error(`Stalled month at ${state.year}-${state.month}`);
    }
  }

  const finalTurnInfo = resolveFinalSnapshotTurn(completedTurns, state, snapshots, totalCommands);
  const trailing = snapshots.at(-1);
  if (trailing === undefined || trailing.turn !== finalTurnInfo.turn || trailing.commandCount !== totalCommands) {
    appendSnapshot(finalTurnInfo.turn, finalTurnInfo.endedMidMonth);
  }

  let replayVerified = null;
  if (job.verifyReplay) {
    const exported = await client.exportReplay(sessionId, { format: "compact", compression: "gzip-base64" });
    const audited = await client.auditReplay({ replayGzipBase64: exported.gzipBase64 });
    replayVerified = audited.matches === true;
    assert.equal(replayVerified, true, `MCP replay determinism mismatch for ${job.seed}: ${JSON.stringify(audited)}`);
  }

  const finalOwnedCities = Object.values(state.cities).filter((city) => city.factionId === job.factionId);
  const finalCities = finalOwnedCities.length;
  const finalTroops = finalOwnedCities.reduce((sum, city) => sum + city.troops, 0);
  const outcome = state.campaignOutcome?.result ?? "ongoing";
  const cityGrowth = finalCities / Math.max(1, startCities);
  const troopGrowth = finalTroops / Math.max(1, startTroops);
  const growthMultiple = outcome === "defeat" ? 0 : (cityGrowth + troopGrowth) / 2;
  const comparison = selectComparisonSnapshot(snapshots, job.comparisonHorizon);
  const comparisonCityGrowth = comparison.cityCount / Math.max(1, startCities);
  const comparisonTroopGrowth = comparison.troops / Math.max(1, startTroops);
  const comparisonGrowthMultiple = comparison.outcome === "defeat" ? 0 : (comparisonCityGrowth + comparisonTroopGrowth) / 2;
  const maxTerritorialStagnationMonths = longestTerritorialStagnation(snapshots.filter((snapshot) => snapshot.turn <= comparison.turn));
  const finalTurn = snapshots.at(-1)?.turn ?? completedTurns;

  return {
    sessionId,
    policy: job.policy,
    powerTier: job.powerTier,
    factionId: job.factionId,
    intellectTier: job.intellectTier,
    intellect: job.intellect,
    advisorStyle: job.advisorStyle ?? "balanced",
    difficulty: job.difficulty,
    seed: job.seed,
    turnsCompleted: finalTurn,
    outcome,
    unified: outcome === "victory",
    survived: outcome !== "defeat",
    unificationMonth: outcome === "victory" ? finalTurn : null,
    startCities,
    finalCities,
    startTroops,
    finalTroops,
    cityGrowth: Number(cityGrowth.toFixed(3)),
    troopGrowth: Number(troopGrowth.toFixed(3)),
    growthMultiple: Number(growthMultiple.toFixed(3)),
    comparison: {
      turn: comparison.turn,
      year: comparison.year,
      month: comparison.month,
      outcome: comparison.outcome,
      unified: comparison.outcome === "victory",
      survived: comparison.cityCount > 0 && comparison.outcome !== "defeat",
      cityCount: comparison.cityCount,
      troops: comparison.troops,
      gold: comparison.gold,
      food: comparison.food,
      cityGrowth: Number(comparisonCityGrowth.toFixed(3)),
      troopGrowth: Number(comparisonTroopGrowth.toFixed(3)),
      growthMultiple: Number(comparisonGrowthMultiple.toFixed(3)),
      playerCaptures: comparison.playerCaptures,
      battlesResolved: comparison.battlesResolved,
      battlesWon: comparison.battlesWon,
      commandCount: comparison.commandCount,
      commandCounts: comparison.commandCounts,
      domainEventCounts: comparison.domainEventCounts,
      interventionCommandCounts: comparison.interventionCommandCounts,
      averageMorale: comparison.averageMorale,
    },
    maxTerritorialStagnationMonths,
    playerCaptures,
    battlesResolved,
    battlesWon,
    commandCount: totalCommands,
    replayVerified,
    snapshots,
    battleResolutions,
    economySettlements,
    diplomacyEvents,
    informationEvents,
    courtEvents,
    latency: {
      command: summarizeLatency(commandLatencyMs),
      turn: summarizeLatency(turnLatencyMs),
    },
  };
}

function summarizeLatency(values) {
  if (values.length === 0) return { samples: 0, meanMs: 0, medianMs: 0, p95Ms: 0, maxMs: 0 };
  const sorted = [...values].sort((left, right) => left - right);
  const sum = sorted.reduce((acc, value) => acc + value, 0);
  const quantile = (ratio) => sorted[Math.min(sorted.length - 1, Math.floor((sorted.length - 1) * ratio))];
  return {
    samples: sorted.length,
    meanMs: Number((sum / sorted.length).toFixed(3)),
    medianMs: Number(quantile(0.5).toFixed(3)),
    p95Ms: Number(quantile(0.95).toFixed(3)),
    maxMs: Number(sorted.at(-1).toFixed(3)),
  };
}
