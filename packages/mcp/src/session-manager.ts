import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod/v4";
import { createRng } from "../../core/src/rng.js";
import { parseScenario } from "../../core/src/scenario.js";
import { createInitialState } from "../../core/src/state.js";
import { planAutomaticActions, type AiPolicy } from "../../core/src/automation.js";
import { listLegalCommands as getLegalCommands, stepGame } from "../../core/src/game.js";
import type {
  FactionId,
  GameCommand,
  DomainEvent,
  GameState,
  RngState,
  ScenarioData,
} from "../../core/src/model.js";
import type { ReplayCommand, ReplayDocument, ReplayEvent, ReplayOutcome, ReplaySnapshot } from "../../core/src/replay.js";

export interface ScenarioAsset {
  readonly scenario: ScenarioData;
  readonly digest: string;
}

interface GameSession {
  readonly id: string;
  readonly scenario: ScenarioData;
  readonly scenarioDigest: string;
  state: GameState;
  rng: RngState;
  replay: ReplayDocument;
}

export type ServiceResult<Value> =
  | { readonly ok: true; readonly value: Value }
  | { readonly ok: false; readonly error: string };

export async function loadScenarioCatalog(): Promise<ReadonlyMap<string, ScenarioAsset>> {
  const scenarioDirectory = fileURLToPath(new URL("../../../../packages/data/scenarios/", import.meta.url));
  const files = (await readdir(scenarioDirectory)).filter((file) => file.endsWith(".json")).sort();
  const catalog = new Map<string, ScenarioAsset>();

  for (const file of files) {
    const source = await readFile(join(scenarioDirectory, file), "utf8");
    let input: unknown;
    try {
      input = JSON.parse(source);
    } catch (error) {
      throw new Error(`${file}: invalid JSON (${error instanceof Error ? error.message : String(error)})`);
    }

    const result = parseScenario(input);
    if (!result.ok) {
      const details = result.issues.map((issue) => `${issue.path}: ${issue.message}`).join("; ");
      throw new Error(`${file}: scenario validation failed: ${details}`);
    }

    if (catalog.has(result.value.id)) {
      throw new Error(`${file}: duplicate scenario id '${result.value.id}'.`);
    }
    catalog.set(result.value.id, {
      scenario: result.value,
      digest: createHash("sha256").update(source).digest("hex"),
    });
  }

  if (catalog.size === 0) {
    throw new Error(`No scenario JSON files found in ${scenarioDirectory}.`);
  }
  return catalog;
}

export class GameSessionManager {
  private readonly sessions = new Map<string, GameSession>();
  private nextSessionNumber = 1;

  public constructor(private readonly catalog: ReadonlyMap<string, ScenarioAsset>) {}

  public listScenarios(): readonly { readonly id: string; readonly title: string; readonly factions: number; readonly cities: number; readonly generals: number }[] {
    return [...this.catalog.values()].map(({ scenario }) => ({
      id: scenario.id,
      title: scenario.title,
      factions: scenario.factions.length,
      cities: scenario.cities.length,
      generals: scenario.generals.length,
    }));
  }

  public createSession(
    scenarioId: string,
    seed: number,
    activeFactionId?: string,
  ): ServiceResult<{ readonly sessionId: string; readonly state: GameState; readonly scenarioDigest: string }> {
    const asset = this.catalog.get(scenarioId);
    if (asset === undefined) {
      return { ok: false, error: `Unknown scenario '${scenarioId}'.` };
    }
    if (!Number.isInteger(seed) || seed < 0 || seed > 0xffff_ffff) {
      return { ok: false, error: "Seed must be an unsigned 32-bit integer." };
    }

    const factionId = activeFactionId as FactionId | undefined;
    if (factionId !== undefined && !asset.scenario.factions.some((faction) => faction.id === factionId)) {
      return { ok: false, error: `Unknown player faction '${activeFactionId}' in scenario '${scenarioId}'.` };
    }

    const state = createInitialState(asset.scenario, factionId);
    const rng = createRng(seed);
    const sessionId = `session-${this.nextSessionNumber++}`;
    const replay: ReplayDocument = {
      formatVersion: 1,
      scenarioId: asset.scenario.id,
      scenarioDigest: asset.digest,
      seed,
      activeFactionId: state.activeFactionId,
      commands: [],
      domainEvents: [],
      snapshots: [{ afterCommandCount: 0, state, rng }],
    };

    this.sessions.set(sessionId, {
      id: sessionId,
      scenario: asset.scenario,
      scenarioDigest: asset.digest,
      state,
      rng,
      replay,
    });
    return { ok: true, value: { sessionId, state, scenarioDigest: asset.digest } };
  }

  public getGameState(sessionId: string): ServiceResult<GameState> {
    const session = this.sessions.get(sessionId);
    return session === undefined
      ? { ok: false, error: `Unknown session '${sessionId}'.` }
      : { ok: true, value: session.state };
  }

  public listLegalCommands(sessionId: string, factionId: string): ServiceResult<readonly GameCommand[]> {
    const session = this.sessions.get(sessionId);
    if (session === undefined) {
      return { ok: false, error: `Unknown session '${sessionId}'.` };
    }
    if (session.state.factions[factionId] === undefined) {
      return { ok: false, error: `Unknown faction '${factionId}'.` };
    }
    const activeFactionId = session.state.phase === "battle"
      ? session.state.battle?.activeFactionId
      : session.state.activeFactionId;
    if (factionId !== activeFactionId) {
      return { ok: false, error: `Faction '${factionId}' is not active.` };
    }

    return { ok: true, value: getLegalCommands(session.state, factionId as FactionId) };
  }

  public applyCommand(sessionId: string, command: GameCommand): ServiceResult<{
    readonly commandIndex: number;
    readonly outcome: ReplayOutcome;
    readonly state: GameState;
    readonly events: readonly DomainEvent[];
  }> {
    const session = this.sessions.get(sessionId);
    if (session === undefined) {
      return { ok: false, error: `Unknown session '${sessionId}'.` };
    }
    if (command.type === "aiAction" || command.type === "delegatedAction") {
      return { ok: false, error: "Automatic actions are generated by the turn policy." };
    }
    if (session.state.phase === "ended") {
      return { ok: false, error: "The campaign has ended." };
    }
    if (command.type === "endTurn") {
      const automationResult = this.runAutomaticActions(sessionId, "auto");
      if (!automationResult.ok) {
        return automationResult;
      }
      const updatedSession = this.sessions.get(sessionId)!;
      if (updatedSession.state.phase === "ended") {
        const lastCommand = updatedSession.replay.commands.at(-1);
        if (lastCommand === undefined) {
          return { ok: false, error: "The campaign has ended." };
        }
        const events = updatedSession.replay.domainEvents
          .filter((entry) => entry.commandIndex === lastCommand.index)
          .map((entry) => entry.event);
        return {
          ok: true,
          value: {
            commandIndex: lastCommand.index,
            outcome: lastCommand.outcome,
            state: updatedSession.state,
            events,
          },
        };
      }
    }
    return this.recordCommand(sessionId, command);
  }

  private recordCommand(sessionId: string, command: GameCommand): ServiceResult<{
    readonly commandIndex: number;
    readonly outcome: ReplayOutcome;
    readonly state: GameState;
    readonly events: readonly DomainEvent[];
  }> {
    const session = this.sessions.get(sessionId);
    if (session === undefined) {
      return { ok: false, error: `Unknown session '${sessionId}'.` };
    }

    const commandIndex = session.replay.commands.length;
    const result = stepGame(session.state, command, session.rng);
    const outcome: ReplayOutcome = result.ok ? { ok: true } : { ok: false, error: result.error };
    const commands: ReplayCommand[] = [
      ...session.replay.commands,
      { index: commandIndex, command, outcome },
    ];
    let events: ReplayEvent[] = [...session.replay.domainEvents];

    if (result.ok) {
      session.state = result.nextState;
      session.rng = result.nextRng;
      events = [...events, ...result.events.map((event) => ({ commandIndex, event }))];
    }

    const snapshot: ReplaySnapshot = {
      afterCommandCount: commandIndex + 1,
      state: session.state,
      rng: session.rng,
    };
    session.replay = {
      ...session.replay,
      commands,
      domainEvents: events,
      snapshots: [...session.replay.snapshots, snapshot],
    };
    return {
      ok: true,
      value: {
        commandIndex,
        outcome,
        state: session.state,
        events: result.ok ? result.events : [],
      },
    };
  }

  private runAutomaticActions(sessionId: string, aiPolicy: AiPolicy): ServiceResult<null> {
    const session = this.sessions.get(sessionId);
    if (session === undefined) {
      return { ok: false, error: `Unknown session '${sessionId}'.` };
    }
    const plan = planAutomaticActions(session.state, session.rng, aiPolicy);
    if (!plan.ok) {
      return { ok: false, error: `Automatic command '${plan.command.type}' was rejected: ${plan.error.code}` };
    }
    for (const command of plan.commands) {
      const result = this.recordCommand(sessionId, command);
      if (!result.ok) {
        return result;
      }
      if (!result.value.outcome.ok) {
        return { ok: false, error: `Automatic command '${command.type}' was rejected: ${result.value.outcome.error.code}` };
      }
    }
    return { ok: true, value: null };
  }

  public advanceTurns(sessionId: string, turns: number, aiPolicy: "auto" | "passive" = "auto"): ServiceResult<{
    readonly turnsAdvanced: number;
    readonly state: GameState;
    readonly replay: ReplayDocument;
  }> {
    const session = this.sessions.get(sessionId);
    if (session === undefined) {
      return { ok: false, error: `Unknown session '${sessionId}'.` };
    }
    if (!Number.isInteger(turns) || turns < 1 || turns > 100) {
      return { ok: false, error: "Turns must be an integer from 1 to 100." };
    }

    let turnsAdvanced = 0;
    for (let index = 0; index < turns; index += 1) {
      const currentSession = this.sessions.get(sessionId)!;
      if (currentSession.state.phase !== "strategy") {
        break;
      }
      const automationResult = this.runAutomaticActions(sessionId, aiPolicy);
      if (!automationResult.ok) {
        return { ok: false, error: `Turn ${index + 1} automatic action failed: ${automationResult.error}` };
      }
      if (this.sessions.get(sessionId)!.state.phase === "ended") {
        break;
      }
      const result = this.recordCommand(sessionId, { type: "endTurn" });
      if (!result.ok) {
        return { ok: false, error: `Turn ${index + 1} could not advance: ${result.error}` };
      }
      if (!result.value.outcome.ok) {
        const errorCode = result.value.outcome.error.code;
        return {
          ok: false,
          error: `Turn ${index + 1} could not advance: ${errorCode}`,
        };
      }
      turnsAdvanced += 1;
      if (result.value.state.phase !== "strategy") {
        break;
      }
    }
    const current = this.sessions.get(sessionId)!;
    return {
      ok: true,
      value: { turnsAdvanced, state: current.state, replay: current.replay },
    };
  }

  public exportReplay(sessionId: string): ServiceResult<{ readonly replay: ReplayDocument; readonly json: string }> {
    const session = this.sessions.get(sessionId);
    if (session === undefined) {
      return { ok: false, error: `Unknown session '${sessionId}'.` };
    }
    return { ok: true, value: { replay: session.replay, json: JSON.stringify(session.replay, null, 2) } };
  }

  public auditReplay(input: string): ServiceResult<ReplayAuditResult> {
    let raw: unknown;
    try {
      raw = JSON.parse(input);
    } catch (error) {
      return { ok: false, error: `Replay is not valid JSON: ${error instanceof Error ? error.message : String(error)}` };
    }

    const parsed = replaySchema.safeParse(raw);
    if (!parsed.success) {
      return { ok: false, error: `Replay schema is invalid: ${parsed.error.issues.map((issue) => issue.path.join(".") || "$").join(", ")}` };
    }
    const replay = parsed.data as unknown as ReplayDocument;
    if (replay.formatVersion !== 1) {
      return { ok: false, error: `Unsupported replay format version '${replay.formatVersion}'.` };
    }

    const asset = this.catalog.get(replay.scenarioId);
    if (asset === undefined) {
      return { ok: false, error: `Replay references unknown scenario '${replay.scenarioId}'.` };
    }
    if (asset.digest !== replay.scenarioDigest) {
      return {
        ok: true,
        value: { matches: false, mismatch: { kind: "scenario-digest", expected: replay.scenarioDigest, actual: asset.digest } },
      };
    }
    if (!asset.scenario.factions.some((faction) => faction.id === replay.activeFactionId)) {
      return { ok: false, error: `Replay references unknown active faction '${replay.activeFactionId}'.` };
    }

    let state = createInitialState(asset.scenario, replay.activeFactionId);
    let rng = createRng(replay.seed);
    const initialMismatch = compareSnapshot(replay.snapshots[0], { afterCommandCount: 0, state, rng });
    if (initialMismatch !== null) {
      return { ok: true, value: { matches: false, mismatch: { kind: "snapshot", afterCommandCount: 0, detail: initialMismatch } } };
    }
    if (replay.snapshots.length !== replay.commands.length + 1) {
      return {
        ok: true,
        value: {
          matches: false,
          mismatch: { kind: "snapshot-count", expected: replay.commands.length + 1, actual: replay.snapshots.length },
        },
      };
    }

    const reproducedEvents: ReplayEvent[] = [];
    for (const [index, recorded] of replay.commands.entries()) {
      if (recorded.index !== index) {
        return { ok: true, value: { matches: false, mismatch: { kind: "command-index", expected: index, actual: recorded.index } } };
      }
      const result = stepGame(state, recorded.command, rng);
      const actualOutcome: ReplayOutcome = result.ok ? { ok: true } : { ok: false, error: result.error };
      if (stableJson(recorded.outcome) !== stableJson(actualOutcome)) {
        return {
          ok: true,
          value: { matches: false, mismatch: { kind: "command-outcome", commandIndex: index, expected: recorded.outcome, actual: actualOutcome } },
        };
      }
      if (result.ok) {
        state = result.nextState;
        rng = result.nextRng;
        reproducedEvents.push(...result.events.map((event) => ({ commandIndex: index, event })));
      }

      const expectedSnapshot = replay.snapshots[index + 1];
      const actualSnapshot = { afterCommandCount: index + 1, state, rng };
      const snapshotMismatch = compareSnapshot(expectedSnapshot, actualSnapshot);
      if (snapshotMismatch !== null) {
        return {
          ok: true,
          value: { matches: false, mismatch: { kind: "snapshot", afterCommandCount: index + 1, detail: snapshotMismatch } },
        };
      }
    }

    if (stableJson(replay.domainEvents) !== stableJson(reproducedEvents)) {
      const commandIndex = firstDifferentEventIndex(replay.domainEvents, reproducedEvents);
      return {
        ok: true,
        value: { matches: false, mismatch: { kind: "domain-events", commandIndex, expected: replay.domainEvents, actual: reproducedEvents } },
      };
    }
    return {
      ok: true,
      value: { matches: true, commandsReplayed: replay.commands.length, finalState: state, finalRng: rng },
    };
  }
}

export type ReplayAuditResult =
  | { readonly matches: true; readonly commandsReplayed: number; readonly finalState: GameState; readonly finalRng: RngState }
  | { readonly matches: false; readonly mismatch: Readonly<Record<string, unknown>> };

const factionActionCommandSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("developCity"), cityId: z.string().min(1) }),
  z.object({ type: z.literal("improveCityCommerce"), cityId: z.string().min(1) }),
  z.object({ type: z.literal("improveCityIrrigation"), cityId: z.string().min(1) }),
  z.object({ type: z.literal("recruitTroops"), cityId: z.string().min(1), count: z.number().int() }),
  z.object({ type: z.literal("transportTroops"), sourceCityId: z.string().min(1), targetCityId: z.string().min(1), count: z.number().int() }),
  z.object({ type: z.literal("setCityDelegation"), cityId: z.string().min(1), policy: z.enum(["economy", "military", "balanced"]).nullable() }),
  z.object({ type: z.literal("searchGeneral"), cityId: z.string().min(1) }),
  z.object({ type: z.literal("recruitGeneral"), cityId: z.string().min(1), generalId: z.string().min(1) }),
  z.object({ type: z.literal("negotiate"), targetFactionId: z.string().min(1), objective: z.enum(["alliance", "truce"]) }),
  z.object({ type: z.literal("breakAlliance"), targetFactionId: z.string().min(1) }),
  z.object({ type: z.literal("march"), sourceCityId: z.string().min(1), targetCityId: z.string().min(1), generalId: z.string().min(1), troops: z.number().int() }),
]);

const replayCommandSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("developCity"), cityId: z.string().min(1) }),
  z.object({ type: z.literal("improveCityCommerce"), cityId: z.string().min(1) }),
  z.object({ type: z.literal("improveCityIrrigation"), cityId: z.string().min(1) }),
  z.object({ type: z.literal("recruitTroops"), cityId: z.string().min(1), count: z.number().int() }),
  z.object({ type: z.literal("transportTroops"), sourceCityId: z.string().min(1), targetCityId: z.string().min(1), count: z.number().int() }),
  z.object({ type: z.literal("setCityDelegation"), cityId: z.string().min(1), policy: z.enum(["economy", "military", "balanced"]).nullable() }),
  z.object({ type: z.literal("searchGeneral"), cityId: z.string().min(1) }),
  z.object({ type: z.literal("recruitGeneral"), cityId: z.string().min(1), generalId: z.string().min(1) }),
  z.object({ type: z.literal("negotiate"), targetFactionId: z.string().min(1), objective: z.enum(["alliance", "truce"]) }),
  z.object({ type: z.literal("breakAlliance"), targetFactionId: z.string().min(1) }),
  z.object({ type: z.literal("march"), sourceCityId: z.string().min(1), targetCityId: z.string().min(1), generalId: z.string().min(1), troops: z.number().int() }),
  z.object({ type: z.literal("moveBattleUnit"), generalId: z.string().min(1), destination: z.object({ q: z.number().int(), r: z.number().int() }) }),
  z.object({ type: z.literal("waitBattleUnit"), generalId: z.string().min(1) }),
  z.object({ type: z.literal("attackBattleUnit"), attackerGeneralId: z.string().min(1), targetGeneralId: z.string().min(1) }),
  z.object({ type: z.literal("useBattleTactic"), generalId: z.string().min(1), tactic: z.enum(["fire", "confuse", "rally"]), targetGeneralId: z.string().min(1).optional() }),
  z.object({ type: z.literal("endBattleTurn") }),
  z.object({ type: z.literal("retreatBattle") }),
  z.object({ type: z.literal("chooseEvent"), choiceId: z.string().min(1) }),
  z.object({ type: z.literal("delegatedAction"), cityId: z.string().min(1), command: factionActionCommandSchema }),
  z.object({ type: z.literal("aiAction"), factionId: z.string().min(1), command: factionActionCommandSchema }),
  z.object({ type: z.literal("endTurn") }),
]);
const replaySchema = z.object({
  formatVersion: z.literal(1),
  scenarioId: z.string().min(1),
  scenarioDigest: z.string().regex(/^[0-9a-f]{64}$/),
  seed: z.number().int().min(0).max(0xffff_ffff),
  activeFactionId: z.string().min(1),
  commands: z.array(z.object({
    index: z.number().int().nonnegative(),
    command: replayCommandSchema,
    outcome: z.union([
      z.object({ ok: z.literal(true) }),
      z.object({ ok: z.literal(false), error: z.unknown() }),
    ]),
  })),
  domainEvents: z.array(z.object({ commandIndex: z.number().int().nonnegative(), event: z.unknown() })),
  snapshots: z.array(z.object({
    afterCommandCount: z.number().int().nonnegative(),
    state: z.unknown(),
    rng: z.object({ seed: z.number().int().nonnegative(), cursor: z.number().int().nonnegative() }),
  })),
});

function compareSnapshot(expected: ReplaySnapshot | undefined, actual: ReplaySnapshot): string | null {
  if (expected === undefined) {
    return "Snapshot is missing.";
  }
  if (stableJson(expected) !== stableJson(actual)) {
    return `Expected snapshot ${expected.afterCommandCount} to match replayed state ${actual.afterCommandCount}.`;
  }
  return null;
}

function stableJson(value: unknown): string {
  return JSON.stringify(sortJson(value));
}

function sortJson(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(sortJson);
  }
  if (typeof value !== "object" || value === null) {
    return value;
  }
  return Object.fromEntries(
    Object.entries(value as Record<string, unknown>)
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([key, item]) => [key, sortJson(item)]),
  );
}

function firstDifferentEventIndex(expected: readonly ReplayEvent[], actual: readonly ReplayEvent[]): number {
  const sharedLength = Math.min(expected.length, actual.length);
  for (let index = 0; index < sharedLength; index += 1) {
    if (stableJson(expected[index]) !== stableJson(actual[index])) {
      return Math.min(expected[index]!.commandIndex, actual[index]!.commandIndex);
    }
  }
  return expected[sharedLength]?.commandIndex ?? actual[sharedLength]?.commandIndex ?? 0;
}
