import { McpServer } from "@modelcontextprotocol/server";
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import { gunzipSync, gzipSync } from "node:zlib";
import * as z from "zod/v4";
import { advisorStyles, campaignDifficulties, strategyPolicies, type GameCommand } from "../../core/src/model.js";
import {
  advisorDecisionSchema,
  assignAdvisorSchema,
  designateKeyRetainerSchema,
  dismissAdvisorSchema,
  endTurnSchema,
  GameSessionManager,
  loadScenarioCatalog,
  recruitGeneralCommandSchema,
  resolvePrisonerSchema,
  rewardGeneralSchema,
  setCourtDirectiveSchema,
  requestSupportCommandSchema,
  respondSupportCommandSchema,
  fulfillSupportCommandSchema,
  cancelSupportCommandSchema,
  requestCooperationCommandSchema,
  respondCooperationCommandSchema,
  cancelCooperationCommandSchema,
  requestCoercionCommandSchema,
  respondCoercionCommandSchema,
  requestAnnexationCommandSchema,
  respondAnnexationCommandSchema,
  inviteAntiHegemonyCommandSchema,
  respondAntiHegemonyInvitationCommandSchema,
  leaveAntiHegemonyCoalitionCommandSchema,
  proposeAntiHegemonyRenewalCommandSchema,
  respondAntiHegemonyRenewalCommandSchema,
} from "./session-manager.js";

const gameCommandSchema = z.discriminatedUnion("type", [
  assignAdvisorSchema, dismissAdvisorSchema, advisorDecisionSchema, setCourtDirectiveSchema,
  z.object({ type: z.literal("proposeCourtAgendaDecision"), agendaItemId: z.string().min(1).max(256) }),
  z.object({ type: z.literal("approveStrategyPolicy"), policy: z.enum(strategyPolicies) }),
  z.object({ type: z.literal("delegateBattle") }),
  z.object({ type: z.literal("setBattleControl"), control: z.enum(["manual", "automatic"]), defenders: z.array(z.string().min(1)).min(1).max(3).optional() }),
  z.object({ type: z.literal("shootBattleUnit"), attackerGeneralId: z.string().min(1), targetGeneralId: z.string().min(1) }),
  z.object({ type: z.literal("moveGeneral"), sourceCityId: z.string().min(1), targetCityId: z.string().min(1), generalId: z.string().min(1) }),
  z.object({ type: z.literal("declareHostility"), targetFactionId: z.string().min(1) }),
  z.object({ type: z.literal("setCitiesDelegation"), cityIds: z.array(z.string().min(1)).min(1).max(40), policy: z.enum(["economy", "military", "balanced"]).nullable() }),
  z.object({ type: z.literal("developCity"), cityId: z.string().min(1) }),
  z.object({ type: z.literal("improveCityCommerce"), cityId: z.string().min(1) }),
  z.object({ type: z.literal("improveCityIrrigation"), cityId: z.string().min(1) }),
  z.object({ type: z.literal("trainTroops"), cityId: z.string().min(1) }),
  z.object({ type: z.literal("recruitTroops"), cityId: z.string().min(1), count: z.number().int() }),
  z.object({ type: z.literal("transportTroops"), sourceCityId: z.string().min(1), targetCityId: z.string().min(1), count: z.number().int() }),
  z.object({ type: z.literal("setCityDelegation"), cityId: z.string().min(1), policy: z.enum(["economy", "military", "balanced"]).nullable() }),
  z.object({ type: z.literal("setCitySpecialization"), cityId: z.string().min(1), specialization: z.enum(["farmingLogistics", "commercialTrade", "militaryFortress", "royalGovernance"]).nullable() }),
  z.object({ type: z.literal("searchGeneral"), cityId: z.string().min(1) }),
  recruitGeneralCommandSchema,
  resolvePrisonerSchema,
  rewardGeneralSchema,
  designateKeyRetainerSchema,
  z.object({ type: z.literal("negotiate"), targetFactionId: z.string().min(1), objective: z.enum(["alliance", "truce"]) }),
  z.object({ type: z.literal("breakAlliance"), targetFactionId: z.string().min(1) }),
  z.object({ type: z.literal("sowDiscord"), debtorFactionId: z.string().min(1), creditorFactionId: z.string().min(1) }),
  z.object({ type: z.literal("plantInfiltration"), targetCityId: z.string().min(1) }),
  requestSupportCommandSchema, respondSupportCommandSchema, fulfillSupportCommandSchema, cancelSupportCommandSchema,
  requestCooperationCommandSchema, respondCooperationCommandSchema, cancelCooperationCommandSchema,
  requestCoercionCommandSchema, respondCoercionCommandSchema, requestAnnexationCommandSchema, respondAnnexationCommandSchema,
  inviteAntiHegemonyCommandSchema, respondAntiHegemonyInvitationCommandSchema, leaveAntiHegemonyCoalitionCommandSchema,
  proposeAntiHegemonyRenewalCommandSchema, respondAntiHegemonyRenewalCommandSchema,
  z.object({ type: z.literal("march"), sourceCityId: z.string().min(1), targetCityId: z.string().min(1), generalId: z.string().min(1), troops: z.number().int(), wings: z.array(z.object({ generalId: z.string().min(1), troops: z.number().int() })).max(2).optional(), reinforcements: z.array(z.object({ cityId: z.string().min(1), troops: z.number().int().positive() })).max(12).optional() }),
  z.object({ type: z.literal("moveBattleUnit"), generalId: z.string().min(1), destination: z.object({ q: z.number().int(), r: z.number().int() }) }),
  z.object({ type: z.literal("waitBattleUnit"), generalId: z.string().min(1) }),
  z.object({ type: z.literal("attackBattleUnit"), attackerGeneralId: z.string().min(1), targetGeneralId: z.string().min(1) }),
  z.object({ type: z.literal("useBattleTactic"), generalId: z.string().min(1), tactic: z.enum(["fire", "confuse", "rally"]), targetGeneralId: z.string().min(1).optional() }),
  z.object({ type: z.literal("endBattleTurn") }),
  z.object({ type: z.literal("retreatBattle") }),
  z.object({ type: z.literal("chooseEvent"), choiceId: z.string().min(1) }),
  endTurnSchema,
]);

function createGameServer(manager: GameSessionManager): McpServer {
  const server = new McpServer({ name: "sanguo-lite-simulation", version: "0.1.0" });
  const fullReplayExportEnabled = process.env.SANGUO_MCP_ENABLE_FULL_REPLAY_EXPORT === "1";

  server.registerTool(
    "list_scenarios",
    {
      description: "List validated scenarios available to start in the simulation harness.",
      inputSchema: z.object({}),
    },
    async () => jsonResult(manager.listScenarios()),
  );

  server.registerTool(
    "create_session",
    {
      description: "Create a deterministic game session from a scenario and unsigned 32-bit seed.",
      inputSchema: z.object({
        scenarioId: z.string().min(1),
        seed: z.number().int().min(0).max(0xffff_ffff),
        activeFactionId: z.string().min(1).optional(),
        difficulty: z.enum(campaignDifficulties).optional(),
        advisorOverride: z.object({
          intellect: z.number().int().min(0).max(100),
          style: z.enum(advisorStyles).optional(),
        }).optional(),
      }),
    },
    async ({ scenarioId, seed, activeFactionId, difficulty, advisorOverride }) => serviceResult(
      manager.createSession(
        scenarioId,
        seed,
        activeFactionId,
        difficulty,
        advisorOverride === undefined
          ? {}
          : {
            advisorOverride: {
              intellect: advisorOverride.intellect,
              ...(advisorOverride.style === undefined ? {} : { style: advisorOverride.style }),
            },
          },
      ),
    ),
  );

  server.registerTool(
    "get_game_state",
    {
      description: "Read the current state visible to the player faction for a simulation session.",
      inputSchema: z.object({ sessionId: z.string().min(1) }),
    },
    async ({ sessionId }) => serviceResult(manager.getGameState(sessionId)),
  );

  server.registerTool(
    "preview_support_request",
    {
      description: "Check whether the active faction can request the chosen gold and food package from a faction, including relationship, debt, cooldown, and monthly action limits.",
      inputSchema: z.object({
        sessionId: z.string().min(1), providerFactionId: z.string().min(1),
        gold: z.number().int().min(0), food: z.number().int().min(0), strategicTargetFactionId: z.string().min(1).optional(),
      }),
    },
    async ({ sessionId, providerFactionId, gold, food, strategicTargetFactionId }) => serviceResult(
      manager.previewSupportRequest(sessionId, providerFactionId, gold, food, strategicTargetFactionId),
    ),
  );

  server.registerTool(
    "preview_infiltration",
    {
      description: "Check the visible vulnerability, success and exposure chances, cost, and expiry of a city infiltration attempt.",
      inputSchema: z.object({ sessionId: z.string().min(1), targetCityId: z.string().min(1) }),
    },
    async ({ sessionId, targetCityId }) => serviceResult(manager.previewInfiltration(sessionId, targetCityId)),
  );

  server.registerTool(
    "list_legal_commands",
    {
      description: "List the domain commands currently available to the active faction.",
      inputSchema: z.object({ sessionId: z.string().min(1), factionId: z.string().min(1) }),
    },
    async ({ sessionId, factionId }) => serviceResult(manager.listLegalCommands(sessionId, factionId)),
  );

  server.registerTool(
    "list_prisoners",
    {
      description: "List captured enemy generals held by a faction along with recruitment probabilities.",
      inputSchema: z.object({ sessionId: z.string().min(1), factionId: z.string().min(1).optional() }),
    },
    async ({ sessionId, factionId }) => serviceResult(manager.listPrisoners(sessionId, factionId as never)),
  );

  server.registerTool(
    "apply_command",
    {
      description: "Apply one domain command and record its result, events, and resulting state snapshot.",
      inputSchema: z.object({
        sessionId: z.string().min(1),
        command: gameCommandSchema,
        manualPlayerDefense: z.boolean().optional(),
        playerBattleAutomation: z.boolean().optional(),
      }),
    },
    async ({ sessionId, command, manualPlayerDefense, playerBattleAutomation }) => serviceResult(
      manager.applyCommand(sessionId, command as GameCommand, { manualPlayerDefense, playerBattleAutomation }),
    ),
  );

  server.registerTool(
    "advance_turns",
    {
      description: "Advance turns with automatic or passive faction actions and return player-visible state plus replay counts.",
      inputSchema: z.object({
        sessionId: z.string().min(1),
        turns: z.number().int().min(1).max(100),
        aiPolicy: z.enum(["auto", "passive"]).optional(),
      }),
    },
    async ({ sessionId, turns, aiPolicy }) => {
      const result = manager.advanceTurns(sessionId, turns, aiPolicy);
      if (!result.ok) {
        return serviceResult(result);
      }
      const { turnsAdvanced, state, events, replay } = result.value;
      return jsonResult({
        turnsAdvanced,
        state,
        events,
        replayMetadata: {
          scenarioId: replay.scenarioId,
          scenarioDigest: replay.scenarioDigest,
          seed: replay.seed,
          commandCount: replay.commands.length,
          eventCount: replay.domainEvents.length,
          snapshotCount: replay.snapshots.length,
        },
      });
    },
  );

  server.registerTool(
    "export_replay",
    {
      description: "Export the full deterministic replay, including hidden AI actions and snapshots. Disabled unless SANGUO_MCP_ENABLE_FULL_REPLAY_EXPORT=1 is set by a trusted local audit operator.",
      inputSchema: z.object({ sessionId: z.string().min(1), compression: z.enum(["json", "gzip-base64"]).optional(), format: z.enum(["full", "compact"]).optional() }),
    },
    async ({ sessionId, compression, format }) => {
      if (!fullReplayExportEnabled) {
        return { ...jsonResult({ error: "Full replay export is disabled for player-facing MCP because it may reveal hidden AI actions and state." }), isError: true };
      }
      const result = manager.exportReplay(sessionId, format);
      if (!result.ok || compression !== "gzip-base64") {
        return serviceResult(result);
      }
      const { replay, json } = result.value;
      return jsonResult({
        compression,
        replayMetadata: {
          formatVersion: replay.formatVersion,
          scenarioId: replay.scenarioId,
          scenarioDigest: replay.scenarioDigest,
          seed: replay.seed,
          activeFactionId: replay.activeFactionId,
          commandCount: replay.commands.length,
          eventCount: replay.domainEvents.length,
          snapshotCount: replay.snapshots.length,
        },
        gzipBase64: gzipSync(Buffer.from(json)).toString("base64"),
      });
    },
  );

  server.registerTool(
    "audit_replay",
    {
      description: "Replay a JSON or gzip-base64 audit record and report the first command or snapshot mismatch.",
      inputSchema: z.object({
        replayJson: z.string().min(2).max(5_000_000).optional(),
        replayGzipBase64: z.string().min(2).max(5_000_000).optional(),
      }).refine((input) => (input.replayJson === undefined) !== (input.replayGzipBase64 === undefined), {
        message: "Provide exactly one replay representation.",
      }),
    },
    async ({ replayJson, replayGzipBase64 }) => {
      if (replayJson !== undefined) {
        return serviceResult(manager.auditReplay(replayJson));
      }
      try {
        const json = gunzipSync(Buffer.from(replayGzipBase64!, "base64"), { maxOutputLength: 50_000_000 }).toString("utf8");
        return serviceResult(manager.auditReplay(json));
      } catch (error) {
        return { ...jsonResult({ error: `Compressed replay could not be read: ${error instanceof Error ? error.message : String(error)}` }), isError: true };
      }
    },
  );

  return server;
}

function jsonResult(value: unknown) {
  return { content: [{ type: "text" as const, text: JSON.stringify(value, null, 2) }] };
}

function serviceResult<Value>(result: { readonly ok: true; readonly value: Value } | { readonly ok: false; readonly error: string }) {
  return result.ok
    ? jsonResult(result.value)
    : { ...jsonResult({ error: result.error }), isError: true };
}

const scenarioCatalog = await loadScenarioCatalog();
serveStdio(() => createGameServer(new GameSessionManager(scenarioCatalog)), {
  onerror: (error) => console.error(error.stack ?? error.message),
});
