import { absoluteMonth } from "../../core/src/calendar.js";
import { equalJson } from "../../core/src/equal-json.js";
import { createHash } from "node:crypto";
import { z } from "zod/v4";
import { createRng } from "../../core/src/rng.js";
import { readCampaignCatalog } from "../../data/src/catalog-node.js";
import { withAuditAdvisor } from "../../core/src/advisor-balance-config.js";
import { createInitialState } from "../../core/src/state.js";
import { previewSupportRequest as previewCoreSupportRequest } from "../../core/src/support-contracts.js";
import { beginMonthClose, nextMonthCommand, nextOpponentBattleCommand, nextPlayerBattleCommand, nextRequestedAutoBattleCommand, type AiPolicy, type MonthProgress } from "../../core/src/automation.js";
import { estimatePrisonerRecruitChance, listLegalCommands as getLegalCommands, previewPlantInfiltration,
  stepGame } from "../../core/src/game.js";
import type {
  AdvisorStyle,
  CampaignDifficulty,
  CityId,
  FactionId,
  GameCommand,
  DomainEvent,
  GameState,
  GeneralId,
  RngState,
  ScenarioData,
} from "../../core/src/model.js";
import { advisorStyles, campaignDifficulties, courtObjectives, courtRiskLevels, recruitmentTerms, strategyPolicies } from "../../core/src/model.js";
import { compactReplay, replayBalanceConfig, replayStepOptions, siegeRulesActive, type ReplayCommand, type ReplayDocument, type ReplayEvent, type ReplayOutcome, type ReplaySnapshot } from "../../core/src/replay.js";

export interface ScenarioAsset {
  readonly scenario: ScenarioData;
  readonly digest: string;
  readonly previousRules?: readonly ScenarioAsset[];
}

type SessionReplay = Omit<ReplayDocument, "commands" | "domainEvents" | "snapshots"> & {
  commands: ReplayCommand[];
  domainEvents: ReplayEvent[];
  snapshots: ReplaySnapshot[];
};

interface GameSession {
  readonly id: string;
  readonly scenario: ScenarioData;
  readonly scenarioDigest: string;
  state: GameState;
  rng: RngState;
  replay: SessionReplay;
  monthProgress: MonthProgress | null;
}

interface AppliedCommand {
  readonly commandIndex: number;
  readonly outcome: ReplayOutcome;
  readonly state: GameState;
  readonly events: readonly DomainEvent[];
}

export type ServiceResult<Value> =
  | { readonly ok: true; readonly value: Value }
  | { readonly ok: false; readonly error: string };

export async function loadScenarioCatalog(): Promise<ReadonlyMap<string, ScenarioAsset>> {
  const campaigns = await readCampaignCatalog();
  const toAsset = ({ scenario, source }: { scenario: ScenarioData; source: string }): ScenarioAsset =>
    ({ scenario, digest: createHash("sha256").update(source).digest("hex") });
  return new Map([...campaigns].map(([id, campaign]) => [
    id, { ...toAsset(campaign), ...(campaign.previousRules === undefined ? {} : { previousRules: campaign.previousRules.map(toAsset) }) },
  ]));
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
    difficulty?: CampaignDifficulty,
    options: {
      readonly annexationRulesVersion?: 0 | 1;
      readonly antiHegemonyRulesVersion?: 0 | 1;
      readonly intelligenceRulesVersion?: 0 | 1;
      readonly councilRulesVersion?: 0 | 1;
      readonly intrigueRulesVersion?: 0 | 1;
      readonly infiltrationRulesVersion?: 0 | 1;
      readonly moraleTransferRulesVersion?: 0 | 1;
      readonly diplomaticContractRulesVersion?: 0 | 1;
      readonly initialAdvisorId?: GeneralId | null;
      readonly advisorOverride?: { readonly intellect: number; readonly style?: AdvisorStyle };
    } = {},
  ): ServiceResult<{ readonly sessionId: string; readonly state: GameState; readonly scenarioDigest: string; readonly advisorId?: GeneralId }> {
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

    const targetFactionId = factionId ?? asset.scenario.factions[0]!.id;
    const injectedAdvisor = options.advisorOverride === undefined
      ? null
      : withAuditAdvisor(asset.scenario, targetFactionId, options.advisorOverride.intellect, options.advisorOverride.style ?? "balanced");
    const effectiveScenario = injectedAdvisor?.scenario ?? asset.scenario;

    const realm = effectiveScenario.campaignRules.strategy === "realm";
    const state = createInitialState(effectiveScenario, factionId, difficulty, undefined, true, 4, 1,
      realm ? 1 : 0, realm ? 1 : 0, options.annexationRulesVersion ?? (realm ? 1 : 0),
      options.antiHegemonyRulesVersion ?? (realm ? 1 : 0), options.intelligenceRulesVersion ?? (realm ? 1 : 0),
      options.councilRulesVersion ?? (realm ? 1 : 0), options.intrigueRulesVersion ?? (realm ? 1 : 0),
      options.infiltrationRulesVersion ?? (realm ? 1 : 0), options.moraleTransferRulesVersion ?? (realm ? 1 : 0),
      options.initialAdvisorId, options.diplomaticContractRulesVersion ?? (realm ? 1 : 0));
    const rng = createRng(seed);
    const sessionId = `session-${this.nextSessionNumber++}`;
    const replay: SessionReplay = {
      formatVersion: 1,
      scenarioId: effectiveScenario.id,
      scenarioDigest: asset.digest,
      seed,
      activeFactionId: state.activeFactionId,
      ...(options.initialAdvisorId === undefined ? {} : { initialAdvisorId: options.initialAdvisorId }),
      ...(state.difficulty === undefined ? {} : { difficulty: state.difficulty }),
      ...(options.advisorOverride === undefined ? {} : {
        advisorOverride: {
          factionId: state.activeFactionId,
          intellect: options.advisorOverride.intellect,
          ...(options.advisorOverride.style === undefined ? {} : { style: options.advisorOverride.style }),
        },
      }),
      diplomacyRetryRulesVersion: 1,
      prisonerLoyaltyRulesVersion: 1,
      battleObjectiveRulesVersion: 1,
      simulationModelingRulesVersion: 2,
      advisorBalanceRulesVersion: 4,
      nestedCommandRulesVersion: 1,
      ...(state.supportContractsRulesVersion === 1 ? { supportContractsRulesVersion: 1 as const } : {}),
      ...(state.cooperationRulesVersion === 1 ? { cooperationRulesVersion: 1 as const } : {}),
      ...(state.coercionRulesVersion === 1 ? { coercionRulesVersion: 1 as const } : {}),
      ...(state.annexationRulesVersion === 1 ? { annexationRulesVersion: 1 as const } : {}),
      ...(state.antiHegemonyRulesVersion === 1 ? { antiHegemonyRulesVersion: 1 as const } : {}),
      ...(state.intelligenceRulesVersion === 1 ? { intelligenceRulesVersion: 1 as const } : {}),
      ...(state.councilRulesVersion === 1 ? { councilRulesVersion: 1 as const } : {}),
      ...(state.intrigueRulesVersion === 1 ? { intrigueRulesVersion: 1 as const } : {}),
      ...(state.infiltrationRulesVersion === 1 ? { infiltrationRulesVersion: 1 as const } : {}),
      ...(state.moraleTransferRulesVersion === 1 ? { moraleTransferRulesVersion: 1 as const } : {}),
      ...(state.diplomaticContractRulesVersion === 1 ? { diplomaticContractRulesVersion: 1 as const } : {}),
      strategicDecisionsRulesVersion: 1,
      recaptureMemoryRulesVersion: 1,
      battlefieldRulesVersion: 3,
      ...(state.supplyEconomyRulesVersion === 1 ? { supplyEconomyRulesVersion: 1 as const } : {}),
      ...(state.realmEconomyRulesVersion === undefined ? {} : { realmEconomyRulesVersion: state.realmEconomyRulesVersion }),
      commands: [],
      domainEvents: [],
      snapshots: [{ afterCommandCount: 0, state, rng }],
    };

    this.sessions.set(sessionId, {
      id: sessionId,
      scenario: effectiveScenario,
      scenarioDigest: asset.digest,
      state,
      rng,
      replay,
      monthProgress: null,
    });
    return {
      ok: true,
      value: {
        sessionId,
        state: visibleStateForPlayer(state),
        scenarioDigest: asset.digest,
        ...(injectedAdvisor === null ? {} : { advisorId: injectedAdvisor.advisorId }),
      },
    };
  }

  public getGameState(sessionId: string): ServiceResult<GameState> {
    const session = this.sessions.get(sessionId);
    return session === undefined
      ? { ok: false, error: `Unknown session '${sessionId}'.` }
      : { ok: true, value: visibleStateForPlayer(session.state) };
  }

  public previewSupportRequest(sessionId: string, providerFactionId: string, gold: number, food: number, strategicTargetFactionId?: string) {
    const session = this.sessions.get(sessionId);
    if (session === undefined) return { ok: false as const, error: `Unknown session '${sessionId}'.` };
    return { ok: true as const, value: previewCoreSupportRequest(session.state, session.state.activeFactionId,
      providerFactionId as FactionId, { gold, food }, strategicTargetFactionId as FactionId | undefined) };
  }

  public previewInfiltration(sessionId: string, targetCityId: string) {
    const session = this.sessions.get(sessionId);
    if (session === undefined) return { ok: false as const, error: `Unknown session '${sessionId}'.` };
    return { ok: true as const, value: previewPlantInfiltration(session.state, targetCityId as CityId) };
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
    if (factionId !== activeFactionId && !(session.state.battle?.formation?.control === "pending"
      && factionId === session.state.playerFactionId)) {
      return { ok: false, error: `Faction '${factionId}' is not active.` };
    }

    return { ok: true, value: getLegalCommands(session.state, factionId as FactionId) };
  }

  public listPrisoners(sessionId: string, factionId?: FactionId | undefined): ServiceResult<readonly {
    readonly generalId: string;
    readonly name: string;
    readonly capturedByFactionId: FactionId;
    readonly originFactionId: FactionId | null;
    readonly recruitRefused: boolean;
    readonly recruitChance: number | null;
    readonly stats: { readonly might: number; readonly intellect: number; readonly charisma: number };
  }[]> {
    const session = this.sessions.get(sessionId);
    if (session === undefined) {
      return { ok: false, error: `Unknown session '${sessionId}'.` };
    }
    if (factionId !== undefined && session.state.factions[factionId] === undefined) {
      return { ok: false, error: `Unknown faction '${factionId}'.` };
    }
    const targetFactionId = factionId ?? session.state.playerFactionId;
    const prisoners = Object.values(session.state.generals)
      .filter((general) => general.status === "captured" && general.capturedByFactionId === targetFactionId)
      .sort((left, right) => left.id.localeCompare(right.id))
      .map((general) => ({
        generalId: general.id,
        name: general.name,
        capturedByFactionId: targetFactionId,
        originFactionId: general.originFactionId ?? null,
        recruitRefused: general.recruitRefused ?? false,
        recruitChance: general.recruitRefused ? null : estimatePrisonerRecruitChance(session.state, targetFactionId, general.id),
        stats: general.stats,
      }));
    return { ok: true, value: prisoners };
  }

  public applyCommand(
    sessionId: string,
    command: GameCommand,
    options: { readonly manualPlayerDefense?: boolean | undefined; readonly playerBattleAutomation?: boolean | undefined } = {},
  ): ServiceResult<AppliedCommand> {
    const session = this.sessions.get(sessionId);
    if (session === undefined) return { ok: false, error: `Unknown session '${sessionId}'.` };
    if (command.type === "aiAction" || command.type === "delegatedAction" || command.type === "proposeAdvisorDecision"
      || command.type === "delegateRemaining" || command.type === "executeAdvisorOrder") {
      return { ok: false, error: "Automatic actions are generated by the turn policy." };
    }
    if (session.state.phase === "ended") return { ok: false, error: "The campaign has ended." };
    if (session.state.phase === "strategy") {
      if (command.type === "endTurn") {
        return publicAppliedResult(this.closeMonth(session, "auto", options.manualPlayerDefense, command.delegateRemaining));
      }
      if (session.monthProgress !== null && command.type !== "advisorDecision" && command.type !== "resolvePrisoner") {
        return { ok: false, error: "Resume month close before issuing strategy commands." };
      }
    }

    const applied = this.recordCommand(session, command);
    if (command.type === "advisorDecision" && applied.outcome.ok && session.monthProgress !== null) {
      const continued = this.closeMonth(session, session.monthProgress.aiPolicy);
      if (continued.ok) return { ok: true, value: publicApplied({ ...applied, state: session.state, events: [...applied.events, ...continued.value.events] }) };
      if (session.state.phase !== "battle" && session.state.pendingDecision == null) return continued;
      return { ok: true, value: publicApplied({ ...applied, state: session.state }) };
    }
    const autoSelected = command.type === "delegateBattle" || (command.type === "setBattleControl" && command.control === "automatic");
    if (!applied.outcome.ok || (!autoSelected && !options.playerBattleAutomation && session.monthProgress?.defensePolicy !== "player")) {
      return { ok: true, value: publicApplied(applied) };
    }
    const events = [...applied.events];
    for (let next = this.nextTacticalCommand(session); next !== null; next = this.nextTacticalCommand(session)) {
      const response = this.recordCommand(session, next);
      if (!response.outcome.ok) return { ok: false, error: `Automatic command '${next.type}' was rejected: ${response.outcome.error.code}` };
      events.push(...response.events);
    }
    if (autoSelected && session.monthProgress !== null && session.state.phase === "strategy" && session.state.pendingDecision == null) {
      const closed = this.closeMonth(session, "auto");
      if (!closed.ok) return closed;
      events.push(...closed.value.events);
    }
    return { ok: true, value: publicApplied({ ...applied, state: session.state, events }) };
  }

  private nextTacticalCommand(session: GameSession): GameCommand | null {
    const battlefieldRules = session.replay.battlefieldRulesVersion !== undefined;
    return nextRequestedAutoBattleCommand(session.state, undefined, battlefieldRules)
      ?? nextPlayerBattleCommand(session.state)
      ?? nextOpponentBattleCommand(session.state, undefined, battlefieldRules);
  }

  private recordCommand(session: GameSession, command: GameCommand): AppliedCommand {
    const commandIndex = session.replay.commands.length;
    const result = stepGame(session.state, command, session.rng, replayStepOptions(session.replay));
    const outcome: ReplayOutcome = result.ok ? { ok: true } : { ok: false, error: result.error };
    session.replay.commands.push({ index: commandIndex, command, outcome });
    if (result.ok) {
      session.state = result.nextState;
      if (session.state.phase === "ended") session.monthProgress = null;
      session.rng = result.nextRng;
      session.replay.domainEvents.push(...result.events.map((event) => ({ commandIndex, event })));
    }
    session.replay.snapshots.push({ afterCommandCount: commandIndex + 1, state: session.state, rng: session.rng });
    return { commandIndex, outcome, state: session.state, events: result.ok ? result.events : [] };
  }

  private closeMonth(session: GameSession, aiPolicy: AiPolicy, manualPlayerDefense?: boolean, delegateRemaining?: true): ServiceResult<AppliedCommand> {
    const defensePolicy = manualPlayerDefense === undefined
      ? session.monthProgress?.defensePolicy ?? "automatic"
      : manualPlayerDefense ? "player" : "automatic";
    let progress: MonthProgress | null = {
      ...(session.monthProgress ?? beginMonthClose(aiPolicy, defensePolicy, delegateRemaining)), defensePolicy,
    };
    let applied: AppliedCommand | null = null;
    const accumulatedEvents: DomainEvent[] = [];
    while (progress !== null) {
      const next = nextMonthCommand(session.state, progress, undefined, siegeRulesActive(session.replay.simulationModelingRulesVersion),
        session.replay.strategicDecisionsRulesVersion === 1, session.replay.battlefieldRulesVersion !== undefined);
      if (next === null) break;
      applied = this.recordCommand(session, next.command);
      if (!applied.outcome.ok) {
        return { ok: false, error: `Automatic command '${next.command.type}' was rejected: ${applied.outcome.error.code}` };
      }
      accumulatedEvents.push(...applied.events);
      progress = session.state.phase === "ended" ? null : next.progress;
      session.monthProgress = progress;
    }
    return applied === null
      ? { ok: false, error: "Month close is waiting for a player command." }
      : { ok: true, value: { ...applied, events: accumulatedEvents } };
  }

  public advanceTurns(sessionId: string, turns: number, aiPolicy: "auto" | "passive" = "auto"): ServiceResult<{
    readonly turnsAdvanced: number;
    readonly state: GameState;
    readonly events: readonly DomainEvent[];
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
    const collectedEvents: DomainEvent[] = [];
    for (let index = 0; index < turns; index += 1) {
      const currentSession = this.sessions.get(sessionId)!;
      if (currentSession.state.phase !== "strategy" || currentSession.state.pendingDecision != null) {
        break;
      }
      const before = absoluteMonth(currentSession.state.year, currentSession.state.month);
      const result = this.closeMonth(currentSession, aiPolicy);
      if (!result.ok) return { ok: false, error: `Turn ${index + 1} could not advance: ${result.error}` };
      collectedEvents.push(...result.value.events);
      if (result.value.state.phase === "ended" || result.value.state.phase === "battle") break;
      turnsAdvanced += Number(absoluteMonth(result.value.state.year, result.value.state.month) > before);
      if (result.value.state.phase !== "strategy" || result.value.state.pendingDecision != null) {
        break;
      }
    }
    const current = this.sessions.get(sessionId)!;
    const visibleState = visibleStateForPlayer(current.state);
    return {
      ok: true,
      value: {
        turnsAdvanced,
        state: visibleState,
        events: eventsVisibleToPlayer(collectedEvents, visibleState),
        replay: copyReplay(current.replay),
      },
    };
  }

  public exportReplay(sessionId: string, format: "full" | "compact" = "full"): ServiceResult<{ readonly replay: ReplayDocument; readonly json: string }> {
    const session = this.sessions.get(sessionId);
    if (session === undefined) {
      return { ok: false, error: `Unknown session '${sessionId}'.` };
    }
    const replay = format === "compact" ? copyReplay(compactReplay(session.replay)) : copyReplay(session.replay);
    return { ok: true, value: { replay, json: JSON.stringify(replay) } };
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

    const current = this.catalog.get(replay.scenarioId);
    if (current === undefined) {
      return { ok: false, error: `Replay references unknown scenario '${replay.scenarioId}'.` };
    }
    const asset = current.previousRules?.find(({ digest }) => digest === replay.scenarioDigest) ?? current;
    if (asset.digest !== replay.scenarioDigest) {
      return {
        ok: true,
        value: { matches: false, mismatch: { kind: "scenario-digest", expected: replay.scenarioDigest, actual: asset.digest } },
      };
    }
    if (!asset.scenario.factions.some((faction) => faction.id === replay.activeFactionId)) {
      return { ok: false, error: `Replay references unknown active faction '${replay.activeFactionId}'.` };
    }

    const effectiveScenario = replay.advisorOverride === undefined
      ? asset.scenario
      : withAuditAdvisor(asset.scenario, replay.advisorOverride.factionId, replay.advisorOverride.intellect, replay.advisorOverride.style ?? "balanced").scenario;

    let state = createInitialState(effectiveScenario, replay.activeFactionId, replay.difficulty, replayBalanceConfig(replay),
      replay.supplyEconomyRulesVersion === 1, replay.realmEconomyRulesVersion ?? 0,
      replay.supportContractsRulesVersion ?? 0, replay.cooperationRulesVersion ?? 0, replay.coercionRulesVersion ?? 0,
      replay.annexationRulesVersion ?? 0, replay.antiHegemonyRulesVersion ?? 0, replay.intelligenceRulesVersion ?? 0,
      replay.councilRulesVersion ?? 0, replay.intrigueRulesVersion ?? 0, replay.infiltrationRulesVersion ?? 0,
      replay.moraleTransferRulesVersion ?? 0, replay.initialAdvisorId, replay.diplomaticContractRulesVersion ?? 0);
    let rng = createRng(replay.seed);
    const initialMismatch = compareSnapshot(replay.snapshots[0], { afterCommandCount: 0, state, rng });
    if (initialMismatch !== null) {
      return { ok: true, value: { matches: false, mismatch: { kind: "snapshot", afterCommandCount: 0, detail: initialMismatch } } };
    }
    if (replay.formatVersion === 1 && replay.snapshots.length !== replay.commands.length + 1) {
      return {
        ok: true,
        value: {
          matches: false,
          mismatch: { kind: "snapshot-count", expected: replay.commands.length + 1, actual: replay.snapshots.length },
        },
      };
    }

    if (replay.formatVersion === 2 && (replay.snapshots.at(-1)?.afterCommandCount !== replay.commands.length
      || replay.snapshots.some((check, index) => index > 0 && check.afterCommandCount <= replay.snapshots[index - 1]!.afterCommandCount))) {
      return { ok: false, error: "Compact replay checkpoints must be strictly ordered through the last command." };
    }
    const checkpoints = new Map(replay.snapshots.map((snapshot) => [snapshot.afterCommandCount, snapshot]));
    const reproducedEvents: ReplayEvent[] = [];
    const rules = replayStepOptions(replay);
    for (const [index, recorded] of replay.commands.entries()) {
      if (recorded.index !== index) {
        return { ok: true, value: { matches: false, mismatch: { kind: "command-index", expected: index, actual: recorded.index } } };
      }
      const result = stepGame(state, recorded.command, rng, rules);
      const actualOutcome: ReplayOutcome = result.ok ? { ok: true } : { ok: false, error: result.error };
      if (!equalJson(recorded.outcome, actualOutcome)) {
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

      const expectedSnapshot = replay.formatVersion === 1 ? replay.snapshots[index + 1] : checkpoints.get(index + 1);
      const actualSnapshot = { afterCommandCount: index + 1, state, rng };
      const snapshotMismatch = replay.formatVersion === 2 && expectedSnapshot === undefined ? null : compareSnapshot(expectedSnapshot, actualSnapshot);
      if (snapshotMismatch !== null) {
        return {
          ok: true,
          value: { matches: false, mismatch: { kind: "snapshot", afterCommandCount: index + 1, detail: snapshotMismatch } },
        };
      }
    }

    if (!equalJson(replay.domainEvents, reproducedEvents)) {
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

function copyReplay(replay: ReplayDocument): ReplayDocument {
  return { ...replay, commands: [...replay.commands], domainEvents: [...replay.domainEvents], snapshots: [...replay.snapshots] };
}

export function visibleStateForPlayer(state: GameState): GameState {
  if (state.infiltrationOperations === undefined && state.infiltrationCooldowns === undefined) return state;
  return {
    ...state,
    ...(state.infiltrationOperations === undefined ? {} : {
      infiltrationOperations: state.infiltrationOperations.filter((operation) =>
        operation.infiltratorFactionId === state.playerFactionId),
    }),
    ...(state.infiltrationCooldowns === undefined ? {} : {
      infiltrationCooldowns: state.infiltrationCooldowns.filter((cooldown) =>
        cooldown.infiltratorFactionId === state.playerFactionId),
    }),
  };
}

export function eventsVisibleToPlayer(events: readonly DomainEvent[], state: GameState): readonly DomainEvent[] {
  return events.filter((event) => event.type !== "infiltrationResolved"
    || event.initiatorFactionId === state.playerFactionId
    || (event.outcome === "exposed" && state.cities[event.targetCityId]?.factionId === state.playerFactionId));
}

function publicApplied(applied: AppliedCommand): AppliedCommand {
  const state = visibleStateForPlayer(applied.state);
  return { ...applied, state, events: eventsVisibleToPlayer(applied.events, state) };
}

function publicAppliedResult(result: ServiceResult<AppliedCommand>): ServiceResult<AppliedCommand> {
  return result.ok ? { ...result, value: publicApplied(result.value) } : result;
}

export type ReplayAuditResult =
  | { readonly matches: true; readonly commandsReplayed: number; readonly finalState: GameState; readonly finalRng: RngState }
  | { readonly matches: false; readonly mismatch: Readonly<Record<string, unknown>> };

const approvalCommandSchema = z.object({
  type: z.literal("approveStrategyPolicy"), policy: z.enum(strategyPolicies),
});
export const recruitGeneralCommandSchema = z.object({ type: z.literal("recruitGeneral"), cityId: z.string().min(1), generalId: z.string().min(1),
  offer: z.object({ envoyId: z.string().min(1), terms: z.enum(recruitmentTerms) }).optional() });
export const resolvePrisonerSchema = z.object({
  type: z.literal("resolvePrisoner"),
  generalId: z.string().min(1),
  disposition: z.enum(["recruit", "execute", "release"]),
});
export const rewardGeneralSchema = z.object({
  type: z.literal("rewardGeneral"),
  generalId: z.string().min(1),
});
export const designateKeyRetainerSchema = z.object({
  type: z.literal("designateKeyRetainer"),
  generalId: z.string().min(1),
  role: z.enum(["retainer", "governor"]),
  assign: z.boolean().optional(),
});

const factionActionCommandSchema = z.discriminatedUnion("type", [
  approvalCommandSchema,
  z.object({ type: z.literal("moveGeneral"), sourceCityId: z.string().min(1), targetCityId: z.string().min(1), generalId: z.string().min(1) }),
  z.object({ type: z.literal("declareHostility"), targetFactionId: z.string().min(1) }),
  z.object({ type: z.literal("developCity"), cityId: z.string().min(1) }),
  z.object({ type: z.literal("improveCityCommerce"), cityId: z.string().min(1) }),
  z.object({ type: z.literal("improveCityIrrigation"), cityId: z.string().min(1) }),
  z.object({ type: z.literal("stabilizeCity"), cityId: z.string().min(1) }),
  z.object({ type: z.literal("trainTroops"), cityId: z.string().min(1) }),
  z.object({ type: z.literal("recruitTroops"), cityId: z.string().min(1), count: z.number().int() }),
  z.object({ type: z.literal("transportTroops"), sourceCityId: z.string().min(1), targetCityId: z.string().min(1), count: z.number().int() }),
  z.object({ type: z.literal("setCityDelegation"), cityId: z.string().min(1), policy: z.enum(["economy", "military", "balanced"]).nullable() }),
  z.object({ type: z.literal("searchGeneral"), cityId: z.string().min(1) }),
  recruitGeneralCommandSchema,
  resolvePrisonerSchema,
  rewardGeneralSchema,
  designateKeyRetainerSchema,
  z.object({ type: z.literal("negotiate"), targetFactionId: z.string().min(1), objective: z.enum(["alliance", "truce"]) }),
  z.object({ type: z.literal("breakAlliance"), targetFactionId: z.string().min(1) }),
  z.object({ type: z.literal("sowDiscord"), debtorFactionId: z.string().min(1), creditorFactionId: z.string().min(1) }),
  z.object({ type: z.literal("plantInfiltration"), targetCityId: z.string().min(1) }),
  z.object({ type: z.literal("requestSupport"), requestId: z.string().min(1).max(128), providerFactionId: z.string().min(1), gold: z.number().int().min(0), food: z.number().int().min(0), strategicTargetFactionId: z.string().min(1).optional() }),
  z.object({ type: z.literal("respondSupport"), requestId: z.string().min(1).max(128), response: z.enum(["accept", "reject"]) }),
  z.object({ type: z.literal("fulfillSupport"), requestId: z.string().min(1).max(128) }),
  z.object({ type: z.literal("requestCooperation"), operationId: z.string().min(1).max(128), providerFactionId: z.string().min(1), targetFactionId: z.string().min(1), requesterTargetCityId: z.string().min(1) }),
  z.object({ type: z.literal("respondCooperation"), operationId: z.string().min(1).max(128), response: z.enum(["accept", "reject"]) }),
  z.object({ type: z.literal("cancelCooperation"), operationId: z.string().min(1).max(128) }),
  z.object({ type: z.literal("requestCoercion"), offerId: z.string().min(1).max(128), targetFactionId: z.string().min(1) }),
  z.object({ type: z.literal("respondCoercion"), offerId: z.string().min(1).max(128), response: z.enum(["accept", "reject"]) }),
  z.object({
    type: z.literal("proposeDiplomaticContract"),
    contractId: z.string().min(1).max(128),
    targetFactionId: z.string().min(1),
    kind: z.enum(["truce", "ultimatum"]),
    terms: z.object({
      goldDelta: z.number().int().min(-100_000).max(100_000),
      foodDelta: z.number().int().min(-200_000).max(200_000),
      durationMonths: z.union([z.literal(3), z.literal(6), z.literal(12)]),
      cedeCityId: z.string().min(1).optional(),
    }),
  }),
  z.object({
    type: z.literal("respondDiplomaticContract"),
    contractId: z.string().min(1).max(128),
    response: z.enum(["accept", "reject", "counter", "withdraw"]),
    expectedRevision: z.number().int().positive().optional(),
    counterTerms: z.object({
      goldDelta: z.number().int().min(-100_000).max(100_000),
      foodDelta: z.number().int().min(-200_000).max(200_000),
      durationMonths: z.union([z.literal(3), z.literal(6), z.literal(12)]),
      cedeCityId: z.string().min(1).optional(),
    }).optional(),
  }),
  z.object({ type: z.literal("requestAnnexation"), offerId: z.string().min(1).max(128), targetFactionId: z.string().min(1) }),
  z.object({ type: z.literal("respondAnnexation"), offerId: z.string().min(1).max(128), response: z.enum(["accept", "reject"]) }),
  z.object({ type: z.literal("inviteAntiHegemony"), invitationId: z.string().min(1).max(128), inviteeFactionId: z.string().min(1), targetFactionId: z.string().min(1) }),
  z.object({ type: z.literal("respondAntiHegemonyInvitation"), invitationId: z.string().min(1).max(128), response: z.enum(["accept", "reject"]) }),
  z.object({ type: z.literal("leaveAntiHegemonyCoalition"), coalitionId: z.string().min(1).max(128) }),
  z.object({ type: z.literal("proposeAntiHegemonyRenewal"), renewalId: z.string().min(1).max(128), coalitionId: z.string().min(1).max(128) }),
  z.object({ type: z.literal("respondAntiHegemonyRenewal"), renewalId: z.string().min(1).max(128), response: z.enum(["accept", "reject"]) }),
  z.object({ type: z.literal("march"), sourceCityId: z.string().min(1), targetCityId: z.string().min(1), generalId: z.string().min(1), troops: z.number().int(), wings: z.array(z.object({ generalId: z.string().min(1), troops: z.number().int() })).max(2).optional(), reinforcements: z.array(z.object({ cityId: z.string().min(1), troops: z.number().int().positive() })).max(12).optional() }),
]);

export const assignAdvisorSchema = z.object({ type: z.literal("assignAdvisor"), generalId: z.string().min(1) });
export const dismissAdvisorSchema = z.object({ type: z.literal("dismissAdvisor") });
export const setCourtDirectiveSchema = z.object({
  type: z.literal("setCourtDirective"),
  directive: z.object({
    version: z.literal(1),
    objective: z.enum(courtObjectives),
    risk: z.enum(courtRiskLevels),
    rivalFactionId: z.string().min(1).optional(),
    protectedFactionId: z.string().min(1).optional(),
  }).nullable(),
});
export const advisorDecisionSchema = z.object({ type: z.literal("advisorDecision"), choice: z.enum(["approve", "alternative", "decline", "release", "invite", "select", "delegate"]), optionId: z.string().min(1).max(128).optional() });
export const endTurnSchema = z.object({ type: z.literal("endTurn"), delegateRemaining: z.literal(true).optional() });
export const requestSupportCommandSchema = z.object({ type: z.literal("requestSupport"), requestId: z.string().min(1).max(128), providerFactionId: z.string().min(1), gold: z.number().int().min(0), food: z.number().int().min(0), strategicTargetFactionId: z.string().min(1).optional() });
export const respondSupportCommandSchema = z.object({ type: z.literal("respondSupport"), requestId: z.string().min(1).max(128), response: z.enum(["accept", "reject"]) });
export const fulfillSupportCommandSchema = z.object({ type: z.literal("fulfillSupport"), requestId: z.string().min(1).max(128) });
export const cancelSupportCommandSchema = z.object({ type: z.literal("cancelSupport"), requestId: z.string().min(1).max(128) });
export const requestCooperationCommandSchema = z.object({ type: z.literal("requestCooperation"), operationId: z.string().min(1).max(128), providerFactionId: z.string().min(1), targetFactionId: z.string().min(1), requesterTargetCityId: z.string().min(1) });
export const respondCooperationCommandSchema = z.object({ type: z.literal("respondCooperation"), operationId: z.string().min(1).max(128), response: z.enum(["accept", "reject"]) });
export const cancelCooperationCommandSchema = z.object({ type: z.literal("cancelCooperation"), operationId: z.string().min(1).max(128) });
export const requestCoercionCommandSchema = z.object({ type: z.literal("requestCoercion"), offerId: z.string().min(1).max(128), targetFactionId: z.string().min(1) });
export const respondCoercionCommandSchema = z.object({ type: z.literal("respondCoercion"), offerId: z.string().min(1).max(128), response: z.enum(["accept", "reject"]) });
const diplomaticContractTermsSchema = z.object({
  goldDelta: z.number().int().min(-100_000).max(100_000),
  foodDelta: z.number().int().min(-200_000).max(200_000),
  durationMonths: z.union([z.literal(3), z.literal(6), z.literal(12)]),
  cedeCityId: z.string().min(1).optional(),
});
export const proposeDiplomaticContractCommandSchema = z.object({
  type: z.literal("proposeDiplomaticContract"),
  contractId: z.string().min(1).max(128),
  targetFactionId: z.string().min(1),
  kind: z.enum(["truce", "ultimatum"]),
  terms: diplomaticContractTermsSchema,
});
export const respondDiplomaticContractCommandSchema = z.object({
  type: z.literal("respondDiplomaticContract"),
  contractId: z.string().min(1).max(128),
  response: z.enum(["accept", "reject", "counter", "withdraw"]),
  expectedRevision: z.number().int().positive().optional(),
  counterTerms: diplomaticContractTermsSchema.optional(),
});
export const requestAnnexationCommandSchema = z.object({ type: z.literal("requestAnnexation"), offerId: z.string().min(1).max(128), targetFactionId: z.string().min(1) });
export const respondAnnexationCommandSchema = z.object({ type: z.literal("respondAnnexation"), offerId: z.string().min(1).max(128), response: z.enum(["accept", "reject"]) });
export const inviteAntiHegemonyCommandSchema = z.object({ type: z.literal("inviteAntiHegemony"), invitationId: z.string().min(1).max(128), inviteeFactionId: z.string().min(1), targetFactionId: z.string().min(1) });
export const respondAntiHegemonyInvitationCommandSchema = z.object({ type: z.literal("respondAntiHegemonyInvitation"), invitationId: z.string().min(1).max(128), response: z.enum(["accept", "reject"]) });
export const leaveAntiHegemonyCoalitionCommandSchema = z.object({ type: z.literal("leaveAntiHegemonyCoalition"), coalitionId: z.string().min(1).max(128) });
export const proposeAntiHegemonyRenewalCommandSchema = z.object({ type: z.literal("proposeAntiHegemonyRenewal"), renewalId: z.string().min(1).max(128), coalitionId: z.string().min(1).max(128) });
export const respondAntiHegemonyRenewalCommandSchema = z.object({ type: z.literal("respondAntiHegemonyRenewal"), renewalId: z.string().min(1).max(128), response: z.enum(["accept", "reject"]) });
const decisionOrderSchema = factionActionCommandSchema.refine((order) =>
  ["march", "negotiate", "breakAlliance", "declareHostility", "recruitGeneral", "approveStrategyPolicy", "requestSupport", "requestCooperation", "transportTroops"].includes(order.type));

const replayCommandSchema = z.discriminatedUnion("type", [
  assignAdvisorSchema, dismissAdvisorSchema, advisorDecisionSchema, setCourtDirectiveSchema,
  z.object({ type: z.literal("executeAdvisorOrder"), order: decisionOrderSchema }),
  z.object({ type: z.literal("proposeCourtAgendaDecision"), agendaItemId: z.string().min(1).max(256) }),
  z.object({ type: z.literal("proposeAdvisorDecision"), order: decisionOrderSchema, alternative: decisionOrderSchema.optional(),
    choices: z.array(z.object({ id: z.string().min(1).max(128), kind: z.enum(["solo", "support", "cooperation", "defense", "truce", "other"]), order: decisionOrderSchema })).min(2).max(4).optional() }),
  z.object({ type: z.literal("delegateRemaining"), policy: z.enum(strategyPolicies) }),
  approvalCommandSchema,
  z.object({ type: z.literal("delegateBattle") }),
  z.object({ type: z.literal("setBattleControl"), control: z.enum(["manual", "automatic"]), defenders: z.array(z.string().min(1)).min(1).max(3).optional() }),
  z.object({ type: z.literal("shootBattleUnit"), attackerGeneralId: z.string().min(1), targetGeneralId: z.string().min(1) }),
  z.object({ type: z.literal("moveGeneral"), sourceCityId: z.string().min(1), targetCityId: z.string().min(1), generalId: z.string().min(1) }),
  z.object({ type: z.literal("declareHostility"), targetFactionId: z.string().min(1) }),
  z.object({ type: z.literal("sowDiscord"), debtorFactionId: z.string().min(1), creditorFactionId: z.string().min(1) }),
  z.object({ type: z.literal("plantInfiltration"), targetCityId: z.string().min(1) }),
  z.object({ type: z.literal("setCitiesDelegation"), cityIds: z.array(z.string().min(1)).min(1).max(40), policy: z.enum(["economy", "military", "balanced"]).nullable() }),
  z.object({ type: z.literal("developCity"), cityId: z.string().min(1) }),
  z.object({ type: z.literal("improveCityCommerce"), cityId: z.string().min(1) }),
  z.object({ type: z.literal("improveCityIrrigation"), cityId: z.string().min(1) }),
  z.object({ type: z.literal("stabilizeCity"), cityId: z.string().min(1) }),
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
  requestSupportCommandSchema, respondSupportCommandSchema, fulfillSupportCommandSchema, cancelSupportCommandSchema,
  requestCooperationCommandSchema, respondCooperationCommandSchema, cancelCooperationCommandSchema,
  requestCoercionCommandSchema, respondCoercionCommandSchema, proposeDiplomaticContractCommandSchema, respondDiplomaticContractCommandSchema, requestAnnexationCommandSchema, respondAnnexationCommandSchema,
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
  z.object({ type: z.literal("delegatedAction"), cityId: z.string().min(1), command: factionActionCommandSchema }),
  z.object({ type: z.literal("aiAction"), factionId: z.string().min(1), command: factionActionCommandSchema }),
  endTurnSchema,
]);
const replaySchema = z.object({
  formatVersion: z.union([z.literal(1), z.literal(2)]),
  scenarioId: z.string().min(1),
  scenarioDigest: z.string().regex(/^[0-9a-f]{64}$/),
  seed: z.number().int().min(0).max(0xffff_ffff),
  activeFactionId: z.string().min(1),
  initialAdvisorId: z.string().min(1).nullable().optional(),
  difficulty: z.enum(campaignDifficulties).optional(),
  advisorOverride: z.object({
    factionId: z.string().min(1),
    intellect: z.number().int().min(0).max(100),
    style: z.enum(advisorStyles).optional(),
  }).optional(),
  diplomacyRetryRulesVersion: z.literal(1).optional(),
  prisonerLoyaltyRulesVersion: z.literal(1).optional(),
  battleObjectiveRulesVersion: z.literal(1).optional(),
  simulationModelingRulesVersion: z.union([z.literal(1), z.literal(2)]).optional(),
  nestedCommandRulesVersion: z.literal(1).optional(),
  supplyEconomyRulesVersion: z.literal(1).optional(),
  supportContractsRulesVersion: z.literal(1).optional(),
  cooperationRulesVersion: z.literal(1).optional(),
  coercionRulesVersion: z.literal(1).optional(),
  annexationRulesVersion: z.literal(1).optional(),
  antiHegemonyRulesVersion: z.literal(1).optional(),
  intelligenceRulesVersion: z.literal(1).optional(),
  councilRulesVersion: z.literal(1).optional(),
  intrigueRulesVersion: z.literal(1).optional(),
  infiltrationRulesVersion: z.literal(1).optional(),
  moraleTransferRulesVersion: z.literal(1).optional(),
  diplomaticContractRulesVersion: z.literal(1).optional(),
  realmEconomyRulesVersion: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4)]).optional(),
  strategicDecisionsRulesVersion: z.literal(1).optional(),
  recaptureMemoryRulesVersion: z.literal(1).optional(),
  battlefieldRulesVersion: z.union([z.literal(1), z.literal(2), z.literal(3)]).optional(),
  advisorBalanceRulesVersion: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4)]).optional(),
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
  if (!equalJson(expected, actual)) {
    return `Expected snapshot ${expected.afterCommandCount} to match replayed state ${actual.afterCommandCount}.`;
  }
  return null;
}

function firstDifferentEventIndex(expected: readonly ReplayEvent[], actual: readonly ReplayEvent[]): number {
  const sharedLength = Math.min(expected.length, actual.length);
  for (let index = 0; index < sharedLength; index += 1) {
    if (!equalJson(expected[index], actual[index])) {
      return Math.min(expected[index]!.commandIndex, actual[index]!.commandIndex);
    }
  }
  return expected[sharedLength]?.commandIndex ?? actual[sharedLength]?.commandIndex ?? 0;
}
