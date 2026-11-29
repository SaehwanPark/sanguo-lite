import { McpServer } from "@modelcontextprotocol/server";
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import * as z from "zod/v4";
import type { GameCommand } from "../../core/src/model.js";
import { GameSessionManager, loadScenarioCatalog } from "./session-manager.js";

const gameCommandSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("developCity"), cityId: z.string().min(1) }),
  z.object({ type: z.literal("improveCityCommerce"), cityId: z.string().min(1) }),
  z.object({ type: z.literal("improveCityIrrigation"), cityId: z.string().min(1) }),
  z.object({ type: z.literal("recruitTroops"), cityId: z.string().min(1), count: z.number().int() }),
  z.object({ type: z.literal("transportTroops"), sourceCityId: z.string().min(1), targetCityId: z.string().min(1), count: z.number().int() }),
  z.object({ type: z.literal("setCityDelegation"), cityId: z.string().min(1), policy: z.enum(["economy", "military", "balanced"]).nullable() }),
  z.object({ type: z.literal("searchGeneral"), cityId: z.string().min(1) }),
  z.object({ type: z.literal("recruitGeneral"), cityId: z.string().min(1), generalId: z.string().min(1) }),
  z.object({ type: z.literal("negotiate"), targetFactionId: z.string().min(1), objective: z.enum(["alliance", "truce"]) }),
  z.object({ type: z.literal("march"), sourceCityId: z.string().min(1), targetCityId: z.string().min(1), generalId: z.string().min(1), troops: z.number().int() }),
  z.object({ type: z.literal("moveBattleUnit"), generalId: z.string().min(1), destination: z.object({ q: z.number().int(), r: z.number().int() }) }),
  z.object({ type: z.literal("attackBattleUnit"), attackerGeneralId: z.string().min(1), targetGeneralId: z.string().min(1) }),
  z.object({ type: z.literal("useBattleTactic"), generalId: z.string().min(1), tactic: z.enum(["fire", "confuse", "rally"]), targetGeneralId: z.string().min(1).optional() }),
  z.object({ type: z.literal("endBattleTurn") }),
  z.object({ type: z.literal("retreatBattle") }),
  z.object({ type: z.literal("chooseEvent"), choiceId: z.string().min(1) }),
  z.object({ type: z.literal("endTurn") }),
]);

function createGameServer(manager: GameSessionManager): McpServer {
  const server = new McpServer({ name: "sanguo-lite-simulation", version: "0.1.0" });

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
      }),
    },
    async ({ scenarioId, seed, activeFactionId }) => serviceResult(manager.createSession(scenarioId, seed, activeFactionId)),
  );

  server.registerTool(
    "get_game_state",
    {
      description: "Read the complete current state for a simulation session.",
      inputSchema: z.object({ sessionId: z.string().min(1) }),
    },
    async ({ sessionId }) => serviceResult(manager.getGameState(sessionId)),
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
    "apply_command",
    {
      description: "Apply one domain command and record its result, events, and resulting state snapshot.",
      inputSchema: z.object({ sessionId: z.string().min(1), command: gameCommandSchema }),
    },
    async ({ sessionId, command }) => serviceResult(manager.applyCommand(sessionId, command as GameCommand)),
  );

  server.registerTool(
    "advance_turns",
    {
      description: "Advance turns with automatic or passive faction actions; every applied command is added to the replay.",
      inputSchema: z.object({
        sessionId: z.string().min(1),
        turns: z.number().int().min(1).max(100),
        aiPolicy: z.enum(["auto", "passive"]).optional(),
      }),
    },
    async ({ sessionId, turns, aiPolicy }) => serviceResult(manager.advanceTurns(sessionId, turns, aiPolicy)),
  );

  server.registerTool(
    "export_replay",
    {
      description: "Export a JSON replay containing the scenario digest, seed, commands, domain events, and snapshots.",
      inputSchema: z.object({ sessionId: z.string().min(1) }),
    },
    async ({ sessionId }) => serviceResult(manager.exportReplay(sessionId)),
  );

  server.registerTool(
    "audit_replay",
    {
      description: "Replay a JSON audit record and report the first command or snapshot mismatch.",
      inputSchema: z.object({ replayJson: z.string().min(2).max(5_000_000) }),
    },
    async ({ replayJson }) => serviceResult(manager.auditReplay(replayJson)),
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
