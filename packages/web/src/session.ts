import { equalJson } from "../../core/src/equal-json.js";
import {
  beginMonthClose,
  nextMonthCommand,
  nextOpponentBattleCommand,
  nextPlayerBattleCommand,
  nextRequestedAutoBattleCommand,
  type MonthProgress,
} from "../../core/src/automation.js";
import { campaignDifficulties, type GeneralId } from "../../core/src/model.js";
import { stepGame } from "../../core/src/game.js";
import { createRng } from "../../core/src/rng.js";
import { createInitialState } from "../../core/src/state.js";
import type { AdvisorBalanceConfig } from "../../core/src/advisor-balance-config.js";
import { ADVISOR_BALANCE_CONFIG } from "../../core/src/advisor-balance-config.js";
import type {
  CampaignDifficulty,
  DomainEvent,
  FactionId,
  GameCommand,
  GameState,
  RngState,
  ScenarioData,
} from "../../core/src/model.js";
import { compactReplay, replayBalanceConfig, replayStepOptions, siegeRulesActive, type ReplayCommand, type ReplayDocument, type ReplayEvent, type ReplayOutcome, type ReplaySnapshot } from "../../core/src/replay.js";
import {
  deriveGameControlMode,
  type ControlOwner,
  type GameControlDataMode,
  type GameControlMode,
  type GameControlModeInput,
  type SystemPhase,
  type TimeFlow,
} from "./presentation.js";

export {
  deriveGameControlMode,
  type ControlOwner,
  type GameControlDataMode,
  type GameControlMode,
  type GameControlModeInput,
  type SystemPhase,
  type TimeFlow,
};

/** Returns true only when advisor delegation is active, auto-flow is running, and strategy turn is unblocked. */
export function canExecuteAutoTick(
  session: BrowserGameSession | null,
  mode: GameControlMode,
): boolean {
  return session !== null
    && mode.owner === "advisor"
    && mode.flow === "running"
    && !mode.blocked
    && mode.canAutoTick
    && session.state.phase === "strategy"
    && session.monthProgress === null;
}

const SAVED_REPLAY_KEY = "sanguo-lite:last-replay";
const SAVED_GAME_KEY = "sanguo-lite:current-game";
const SAVE_DATABASE_NAME = "sanguo-lite-saves";
const SAVE_DATABASE_VERSION = 2;
const RULESET_VERSION = 1;
const RNG_VERSION = 1;
const CURRENT_GAME_KEY = "current";
const LEGACY_GAME_BACKUP_KEY = "pre-m6";
const SAVED_REPLAY_IDB_KEY = "last";
const COMPLETED_REPLAY_IDB_KEY = "completed";

type SaveSlotIdentity = { readonly sessionId: string; readonly revision: number } | { readonly raw: string };

export interface BrowserSessionPersistence {
  readonly sessionId: string;
  readonly revision: number;
  readonly allowReplacement: boolean;
  readonly replacementOf?: SaveSlotIdentity;
  readonly monthProgress?: MonthProgress | null;
  readonly formatVersion?: 2;
}

export interface BrowserGameSession {
  readonly scenario: ScenarioData;
  readonly state: GameState;
  readonly rng: RngState;
  readonly replay: ReplayDocument;
  readonly persistence: BrowserSessionPersistence;
  readonly monthProgress: MonthProgress | null;
  readonly commitId: string;
  readonly restoreMode: "new" | "replayed" | "checkpoint";
}

export interface SavedGameRecord {
  readonly sessionId: string;
  readonly revision: number;
  readonly savedAt: string;
  readonly checkpoint: ReplaySnapshot;
  readonly commandCount: number;
}

interface LegacyGameRecord {
  readonly schemaVersion: 1;
  readonly sessionId: string;
  readonly revision: number;
  readonly savedAt: string;
  readonly replay: ReplayDocument;
}

interface StoredGameRecord extends SavedGameRecord {
  readonly schemaVersion: 2;
  readonly rulesetVersion: typeof RULESET_VERSION;
  readonly rngVersion: typeof RNG_VERSION;
  readonly commitId: string;
  readonly initial: ReplaySnapshot;
  readonly replay: Omit<ReplayDocument, "commands" | "domainEvents" | "snapshots">;
  readonly monthProgress: MonthProgress | null;
}

interface StoredCommand {
  readonly entry: ReplayCommand;
  readonly events: readonly ReplayEvent[];
}

export type SavedGameLoadResult =
  | { readonly status: "empty" }
  | {
      readonly status: "ready";
      readonly replay: ReplayDocument;
      readonly persistence: BrowserSessionPersistence;
      readonly savedAt: string;
      readonly source: "indexeddb" | "legacy";
    }
  | { readonly status: "recovery"; readonly raw: string; readonly reason: string; readonly replacementOf?: SaveSlotIdentity }
  | { readonly status: "unavailable"; readonly reason: string };

export type PersistGameResult =
  | { readonly status: "saved"; readonly record: SavedGameRecord }
  | { readonly status: "conflict"; readonly latest: SavedGameRecord | null }
  | { readonly status: "failed"; readonly reason: string; readonly lastSaved: SavedGameRecord | null };

export type BrowserApplyResult =
  | {
      readonly ok: true;
      readonly session: BrowserGameSession;
      readonly commandIndex: number;
      readonly outcome: ReplayOutcome;
      readonly events: readonly DomainEvent[];
      readonly automaticCommands: readonly GameCommand[];
    }
  | {
      readonly ok: false;
      readonly session: BrowserGameSession;
      readonly error: string;
      readonly events: readonly DomainEvent[];
      readonly automaticCommands: readonly GameCommand[];
    };

export async function createBrowserSession(
  scenario: ScenarioData,
  scenarioSource: string,
  seed: number,
  playerFactionId: FactionId,
  persistence: BrowserSessionPersistence = {
    sessionId: crypto.randomUUID(),
    revision: 0,
    allowReplacement: false,
  },
  difficulty?: CampaignDifficulty,
  balanceConfig: AdvisorBalanceConfig = ADVISOR_BALANCE_CONFIG,
  supplyEconomy = true,
  realmEconomyRulesVersion: 0 | 1 | 2 | 3 | 4 = 4,
  supportContractsRulesVersion: 0 | 1 = 1,
  cooperationRulesVersion: 0 | 1 = scenario.campaignRules.strategy === "realm" ? 1 : 0,
  coercionRulesVersion: 0 | 1 = scenario.campaignRules.strategy === "realm" ? 1 : 0,
  annexationRulesVersion: 0 | 1 = scenario.campaignRules.strategy === "realm" ? 1 : 0,
  antiHegemonyRulesVersion: 0 | 1 = scenario.campaignRules.strategy === "realm" ? 1 : 0,
  intelligenceRulesVersion: 0 | 1 = scenario.campaignRules.strategy === "realm" ? 1 : 0,
  councilRulesVersion: 0 | 1 = scenario.campaignRules.strategy === "realm" ? 1 : 0,
  intrigueRulesVersion: 0 | 1 = scenario.campaignRules.strategy === "realm" ? 1 : 0,
  infiltrationRulesVersion: 0 | 1 = scenario.campaignRules.strategy === "realm" ? 1 : 0,
  moraleTransferRulesVersion: 0 | 1 = scenario.campaignRules.strategy === "realm" ? 1 : 0,
  initialAdvisorId?: GeneralId | null,
  diplomaticContractRulesVersion: 0 | 1 = scenario.campaignRules.strategy === "realm" ? 1 : 0,
): Promise<BrowserGameSession> {
  const scenarioDigest = await digestScenario(scenarioSource);
  const state = createInitialState(scenario, playerFactionId, difficulty, balanceConfig, supplyEconomy,
    realmEconomyRulesVersion, supportContractsRulesVersion, cooperationRulesVersion, coercionRulesVersion,
    annexationRulesVersion, antiHegemonyRulesVersion, intelligenceRulesVersion, councilRulesVersion, intrigueRulesVersion,
    infiltrationRulesVersion, moraleTransferRulesVersion, initialAdvisorId, diplomaticContractRulesVersion);
  const rng = createRng(seed);
  const replay: ReplayDocument = {
    formatVersion: 1,
    scenarioId: scenario.id,
    scenarioDigest,
    seed,
    activeFactionId: playerFactionId,
    ...(initialAdvisorId === undefined ? {} : { initialAdvisorId }),
    ...(state.difficulty === undefined ? {} : { difficulty: state.difficulty }),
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
  return { scenario, state, rng, replay, persistence, monthProgress: persistence.monthProgress ?? null, commitId: crypto.randomUUID(), restoreMode: "new" };
}

export async function restoreBrowserSession(
  scenario: ScenarioData,
  scenarioSource: string,
  replay: ReplayDocument,
  persistence: BrowserSessionPersistence = {
    sessionId: crypto.randomUUID(),
    revision: 0,
    allowReplacement: false,
  },
): Promise<BrowserGameSession | null> {
  try {
    const compact = persistence.formatVersion === 2 || replay.formatVersion === 2;
    if (!isReplayDocument(replay, compact) || replay.scenarioId !== scenario.id) return null;
    const balanceConfig = replayBalanceConfig(replay);
    const base = await createBrowserSession(scenario, scenarioSource, replay.seed, replay.activeFactionId, persistence,
      replay.difficulty, balanceConfig, replay.supplyEconomyRulesVersion === 1, replay.realmEconomyRulesVersion ?? 0,
      replay.supportContractsRulesVersion ?? 0, replay.cooperationRulesVersion ?? 0, replay.coercionRulesVersion ?? 0,
      replay.annexationRulesVersion ?? 0, replay.antiHegemonyRulesVersion ?? 0, replay.intelligenceRulesVersion ?? 0,
      replay.councilRulesVersion ?? 0, replay.intrigueRulesVersion ?? 0, replay.infiltrationRulesVersion ?? 0,
      replay.moraleTransferRulesVersion ?? 0, replay.initialAdvisorId, replay.diplomaticContractRulesVersion ?? 0);
    const scenarioMatches = replay.scenarioDigest === base.replay.scenarioDigest;
    const initial = scenarioMatches ? base.replay.snapshots[0]! : replay.snapshots[0];
    if (!isSnapshot(initial) || initial.afterCommandCount !== 0 || initial.state.scenarioId !== replay.scenarioId
      || initial.state.playerFactionId !== replay.activeFactionId) return null;

    let { state, rng } = initial;
    const snapshots = [initial];
    const domainEvents: ReplayEvent[] = [];
    const rules = replayStepOptions(replay);
    for (const [index, entry] of replay.commands.entries()) {
      if (entry.index !== index) return null;
      const result = stepGame(state, entry.command, rng, rules);
      const outcome: ReplayOutcome = result.ok ? { ok: true } : { ok: false, error: result.error };
      if (!equalJson(outcome, entry.outcome)) return null;
      if (result.ok) {
        state = result.nextState;
        rng = result.nextRng;
        domainEvents.push(...result.events.map((event) => ({ commandIndex: index, event })));
      }
      snapshots.push({ afterCommandCount: index + 1, state, rng });
    }
    if (!equalJson(domainEvents, replay.domainEvents) || !replay.snapshots.every((snapshot) =>
      snapshot !== null && equalJson(snapshot, snapshots[snapshot.afterCommandCount]))) return null;
    const denseReplay: ReplayDocument = { ...replay, formatVersion: 1, snapshots };
    const monthProgress = compact
      ? persistence.monthProgress ?? null
      : persistence.monthProgress ?? (state.phase === "strategy" || state.phase === "battle"
        ? recoverLegacyMonthProgress(denseReplay) : null);
    if (monthProgress !== null && (!isMonthProgress(monthProgress) || !validProgressForState(monthProgress, state))) return null;
    return {
      ...base, state, rng, replay: denseReplay, monthProgress,
      restoreMode: scenarioMatches ? "replayed" : "checkpoint",
    };
  } catch {
    return null;
  }
}

function recoverLegacyMonthProgress(replay: ReplayDocument): MonthProgress | null {
  const lastSettlement = [...replay.commands].reverse().find((entry) => entry.outcome.ok && entry.command.type === "endTurn")?.index ?? -1;
  const start = [...replay.domainEvents].reverse().find((entry) => entry.commandIndex > lastSettlement
    && entry.event.type === "battleStarted" && entry.event.defenderFactionId === replay.activeFactionId);
  if (start?.event.type !== "battleStarted") return null;
  const attacker = start.event.attackerFactionId;
  const march = replay.commands[start.commandIndex]?.command;
  if (march?.type !== "aiAction" || march.command.type !== "march") return null;
  const source = march.command.sourceCityId;
  const firstAction = replay.commands.find(({ index, command }) => index > lastSettlement
    && command.type === "aiAction" && command.factionId === attacker);
  if (firstAction === undefined) return null;
  const before = replay.snapshots[firstAction.index]!.state;
  const factionIndex = Object.keys(before.factions).sort().filter((id) => id !== before.playerFactionId).indexOf(attacker);
  const remainingCities = Object.values(before.cities)
    .filter((city) => city.factionId === attacker && city.id > source)
    .map((city) => city.id).sort();
  return { ...beginMonthClose("auto", "player"), factionIndex, remainingCities, marched: true };
}

function validProgressForState(progress: MonthProgress, state: GameState): boolean {
  return (state.phase === "strategy" || state.phase === "battle")
    && progress.factionIndex <= Object.keys(state.factions).length - 1
    && (progress.remainingCities === null || progress.remainingCities.every((id) => state.cities[id] !== undefined));
}

export interface BrowserCommandBoundary {
  readonly session: BrowserGameSession;
  readonly command: GameCommand;
  readonly automatic: boolean;
  readonly outcome: ReplayOutcome;
  readonly events: readonly DomainEvent[];
}

/** The consumer commits each yielded result before advancing the iterator or publishing it. */
export function* advanceBrowserCommand(
  session: BrowserGameSession,
  command: GameCommand | null,
  options: { readonly manualPlayerDefense?: boolean } = {},
): Generator<BrowserCommandBoundary, string | null> {
  if (session.state.phase === "ended") return "캠페인이 종료되어 더 이상 명령을 실행할 수 없습니다.";
  if (command?.type === "aiAction" || command?.type === "delegatedAction" || command?.type === "proposeAdvisorDecision"
    || command?.type === "delegateRemaining" || command?.type === "executeAdvisorOrder") return "자동 행동은 턴 종료 정책이 생성합니다.";

  let current = session;
  const monthClosing = current.state.phase === "strategy"
    && (command?.type === "endTurn" || (command === null && session.monthProgress !== null));
  if (monthClosing) {
    const defensePolicy = options.manualPlayerDefense === undefined
      ? current.monthProgress?.defensePolicy ?? "automatic"
      : options.manualPlayerDefense ? "player" : "automatic";
    current = {
      ...current,
      monthProgress: { ...(current.monthProgress ?? beginMonthClose("auto", defensePolicy, command?.type === "endTurn" ? command.delegateRemaining : undefined)), defensePolicy },
    };
  } else if (command !== null) {
    if (current.monthProgress !== null && current.state.phase === "strategy"
      && command.type !== "advisorDecision" && command.type !== "resolvePrisoner") {
      return "월 마감을 이어간 뒤 다른 전략 명령을 실행할 수 있습니다.";
    }
    const result = applyBoundary(current, command, false, current.monthProgress);
    yield result;
    if (!result.outcome.ok) return `명령이 거절되었습니다: ${result.outcome.error.code}`;
    current = result.session;
  }

  const continueMonth = monthClosing
    || (command?.type === "advisorDecision" && session.monthProgress !== null)
    || ((command?.type === "delegateBattle" || (command?.type === "setBattleControl" && command.control === "automatic"))
      && session.monthProgress !== null)
    || (command === null && session.monthProgress !== null
    && (session.monthProgress.defensePolicy === "automatic" || session.state.battle?.formation?.control === "automatic"
      || (session.state.phase === "battle" && session.state.battle?.defenderFactionId !== session.state.playerFactionId)));
  while (true) {
    const progress = current.monthProgress;
    const battlefieldRules = current.replay.battlefieldRulesVersion !== undefined;
    const month = continueMonth && progress !== null
      ? nextMonthCommand(current.state, progress, undefined, siegeRulesActive(current.replay.simulationModelingRulesVersion),
        current.replay.strategicDecisionsRulesVersion === 1, battlefieldRules)
      : null;
    const next = month?.command ?? (continueMonth ? null
      : nextRequestedAutoBattleCommand(current.state, undefined, battlefieldRules)
        ?? nextPlayerBattleCommand(current.state)
        ?? nextOpponentBattleCommand(current.state, undefined, battlefieldRules));
    if (next === null) return null;
    const result = applyBoundary(current, next, next.type !== "endTurn", month === null ? progress : month.progress);
    if (!result.outcome.ok) return `자동 명령 '${next.type}'이 거절되었습니다: ${result.outcome.error.code}`;
    yield result;
    current = result.session;
  }
}

function applyBoundary(
  session: BrowserGameSession,
  command: GameCommand,
  automatic: boolean,
  progress: MonthProgress | null,
): BrowserCommandBoundary {
  const recorded = appendCommand(session, command);
  const nextProgress = recorded.session.state.phase === "ended" ? null : progress;
  return {
    ...recorded,
    command,
    automatic,
    session: { ...recorded.session, monthProgress: nextProgress, commitId: crypto.randomUUID() },
  };
}

export function applyBrowserCommand(
  session: BrowserGameSession,
  command: GameCommand,
  options: { readonly manualPlayerDefense?: boolean } = {},
): BrowserApplyResult {
  const actions = advanceBrowserCommand(session, command, options);
  const automaticCommands: GameCommand[] = [];
  const events: DomainEvent[] = [];
  let current = session;
  let commandIndex = session.replay.commands.length;
  for (let step = actions.next(); ; step = actions.next()) {
    if (step.done) {
      return step.value === null
        ? { ok: true, session: current, commandIndex, outcome: { ok: true }, events, automaticCommands }
        : { ok: false, session: current, error: step.value, events, automaticCommands };
    }
    current = step.value.session;
    events.push(...step.value.events);
    if (step.value.automatic) automaticCommands.push(step.value.command);
    if (!step.value.automatic || command.type === "endTurn") commandIndex = current.replay.commands.length - 1;
  }
}

function appendCommand(
  session: BrowserGameSession,
  command: GameCommand,
): { readonly session: BrowserGameSession; readonly outcome: ReplayOutcome; readonly events: readonly DomainEvent[] } {
  const commandIndex = session.replay.commands.length;
  const result = stepGame(session.state, command, session.rng, replayStepOptions(session.replay));
  const outcome: ReplayOutcome = result.ok ? { ok: true } : { ok: false, error: result.error };
  const nextState = result.ok ? result.nextState : session.state;
  const nextRng = result.ok ? result.nextRng : session.rng;
  const nextEvents = result.ok
    ? result.events.map((event): ReplayEvent => ({ commandIndex, event }))
    : [];
  const replay: ReplayDocument = {
    ...session.replay,
    commands: [...session.replay.commands, { index: commandIndex, command, outcome }],
    domainEvents: [...session.replay.domainEvents, ...nextEvents],
    snapshots: [
      ...session.replay.snapshots,
      { afterCommandCount: commandIndex + 1, state: nextState, rng: nextRng },
    ],
  };
  return {
    session: { ...session, state: nextState, rng: nextRng, replay },
    outcome,
    events: result.ok ? result.events : [],
  };
}

export async function loadSavedGameSession(): Promise<SavedGameLoadResult> {
  try {
    const { head, commands } = await readCampaign();
    if (isStoredGameRecord(head) && commands.every(isStoredCommand)) {
      const replay = {
        ...head.replay,
        commands: commands.map((item) => item.entry),
        domainEvents: commands.flatMap((item) => item.events),
        snapshots: head.commandCount === 0 ? [head.initial] : [head.initial, head.checkpoint],
      };
      if (commands.length === head.commandCount && isReplayDocument(replay, true)) {
        return {
          status: "ready", replay, savedAt: head.savedAt, source: "indexeddb",
          persistence: {
            sessionId: head.sessionId, revision: head.revision, allowReplacement: false,
            monthProgress: head.monthProgress, formatVersion: 2,
          },
        };
      }
    }
    if (isLegacyGameRecord(head)) {
      return {
        status: "ready", replay: head.replay, savedAt: head.savedAt, source: "indexeddb",
        persistence: { sessionId: head.sessionId, revision: head.revision, allowReplacement: false },
      };
    }
    if (head !== undefined) {
      return {
        status: "recovery", raw: serializeForRecovery({ head, commands }),
        reason: "저장 버전이나 명령 기록을 확인할 수 없습니다.",
        replacementOf: { raw: serializeForRecovery(head) },
      };
    }
  } catch (error) {
    const legacy = readLegacySavedGame();
    if (legacy !== null) return legacy;
    return { status: "unavailable", reason: describeError(error) };
  }
  return readLegacySavedGame() ?? { status: "empty" };
}

function campaignLogRange(sessionId: string): IDBKeyRange {
  return IDBKeyRange.bound([sessionId, 0], [sessionId, Number.MAX_SAFE_INTEGER]);
}

async function readCampaign(): Promise<{ readonly head: unknown; readonly commands: StoredCommand[] }> {
  const database = await openSaveDatabase();
  return new Promise((resolve, reject) => {
    let head: unknown;
    let commands: StoredCommand[] = [];
    const transaction = database.transaction(["sessions", "commands"], "readonly");
    const read = transaction.objectStore("sessions").get(CURRENT_GAME_KEY);
    read.onsuccess = () => {
      head = read.result;
      const sessionId = typeof head === "object" && head !== null && "sessionId" in head ? head.sessionId : null;
      if (typeof sessionId !== "string") return;
      const readLog = transaction.objectStore("commands").getAll(campaignLogRange(sessionId));
      readLog.onsuccess = () => { commands = readLog.result; };
    };
    transaction.oncomplete = () => {
      database.close();
      resolve({ head, commands });
    };
    transaction.onabort = () => {
      database.close();
      reject(transaction.error ?? new Error("저장된 진행을 읽지 못했습니다."));
    };
  });
}

export async function persistBrowserSession(session: BrowserGameSession): Promise<PersistGameResult> {
  try {
    return await persistBrowserSessionNow(session);
  } catch (error) {
    return { status: "failed", reason: describeError(error), lastSaved: null };
  }
}

async function persistBrowserSessionNow(session: BrowserGameSession): Promise<PersistGameResult> {
  const database = await openSaveDatabase();
  const { sessionId, revision, allowReplacement, replacementOf } = session.persistence;
  return new Promise((resolve) => {
    const transaction = database.transaction(["sessions", "commands", "replays"], "readwrite");
    const sessions = transaction.objectStore("sessions");
    const log = transaction.objectStore("commands");
    const read = sessions.get(CURRENT_GAME_KEY);
    let lastSaved: SavedGameRecord | null = null;
    let result: PersistGameResult | null = null;
    let failure: string | null = null;
    read.onsuccess = () => {
      const raw: unknown = read.result;
      const current = isStoredGameRecord(raw) || isLegacyGameRecord(raw) ? raw : null;
      lastSaved = summarizeRecord(current);
      if (current?.schemaVersion === 2 && current.sessionId === sessionId && current.commitId === session.commitId) {
        result = { status: "saved", record: current };
        return;
      }
      const sameRevision = current?.sessionId === sessionId && current.revision === revision;
      const replacingConfirmed = allowReplacement && replacementOf !== undefined && (
        "raw" in replacementOf ? replacementOf.raw === serializeForRecovery(raw)
          : current?.sessionId === replacementOf.sessionId && current.revision === replacementOf.revision
      );
      const canStart = revision === 0 && (raw === undefined || replacingConfirmed);
      if (!sameRevision && !canStart) {
        result = { status: "conflict", latest: lastSaved };
        return;
      }

      const { commands, domainEvents, snapshots, ...replay } = session.replay;
      const commandCount = commands.length;
      const offset = sameRevision && current.schemaVersion === 2 ? current.commandCount : 0;
      if (sameRevision && commandCount !== (lastSaved?.commandCount ?? 0) + 1) {
        result = { status: "conflict", latest: lastSaved };
        return;
      }
      const stored: StoredGameRecord = {
        schemaVersion: 2, rulesetVersion: RULESET_VERSION, rngVersion: RNG_VERSION,
        sessionId, revision: sameRevision ? revision + 1 : 1, savedAt: new Date().toISOString(),
        commitId: session.commitId, replay, commandCount,
        initial: snapshots[0]!, checkpoint: snapshots.at(-1)!, monthProgress: session.monthProgress,
      };
      try {
        if (!sameRevision && raw !== undefined) log.clear();
        if (current?.schemaVersion === 1) sessions.put(current, LEGACY_GAME_BACKUP_KEY);
        if (raw === undefined) {
          const legacyCopy = readLegacyRawSave();
          if (legacyCopy !== null) sessions.put(legacyCopy, LEGACY_GAME_BACKUP_KEY);
        }
        const eventsByIndex = new Map<number, ReplayEvent[]>();
        for (let index = domainEvents.length - 1; index >= 0; index -= 1) {
          const event = domainEvents[index]!;
          if (event.commandIndex < offset) break;
          const group = eventsByIndex.get(event.commandIndex) ?? [];
          group.push(event);
          eventsByIndex.set(event.commandIndex, group);
        }
        for (const entry of commands.slice(offset)) {
          const row: StoredCommand = { entry, events: eventsByIndex.get(entry.index)?.reverse() ?? [] };
          log.add(row, [sessionId, entry.index]);
        }
        sessions.put(stored, CURRENT_GAME_KEY);
        if (session.state.phase === "ended") {
          transaction.objectStore("replays").put(compactReplay(session.replay), COMPLETED_REPLAY_IDB_KEY);
        }
        result = { status: "saved", record: stored };
      } catch (error) {
        failure = describeError(error);
        transaction.abort();
      }
    };
    transaction.oncomplete = () => {
      database.close();
      if (result?.status === "saved") {
        try {
          localStorage.removeItem(SAVED_GAME_KEY);
        } catch {
          // The IndexedDB commit remains available if legacy storage cannot be accessed.
        }
      }
      resolve(result ?? { status: "failed", reason: "저장 결과를 확인하지 못했습니다.", lastSaved });
    };
    transaction.onabort = () => {
      database.close();
      resolve({ status: "failed", reason: failure ?? transaction.error?.message ?? "저장 작업이 중단되었습니다.", lastSaved });
    };
  });
}

function summarizeRecord(record: StoredGameRecord | LegacyGameRecord | null): SavedGameRecord | null {
  if (record === null || record.schemaVersion === 2) return record;
  return {
    sessionId: record.sessionId, revision: record.revision, savedAt: record.savedAt,
    checkpoint: record.replay.snapshots.at(-1)!, commandCount: record.replay.commands.length,
  };
}

export async function loadSavedReplayDocument(): Promise<ReplayDocument | null> {
  try {
    const stored = await readIndexedStore<unknown>("replays", SAVED_REPLAY_IDB_KEY);
    if (isReplayDocument(stored)) return stored;
  } catch {
    // A legacy replay remains available in localStorage if IndexedDB cannot be opened.
  }
  return readSavedReplay();
}

function isCompletedReplay(value: unknown): value is ReplayDocument {
  return isReplayDocument(value) && value.snapshots.at(-1)?.state.campaignOutcome != null;
}

/** Migrate an older completed game only while the dedicated slot is empty. */
export async function loadCompletedReplayDocument(fallback?: ReplayDocument): Promise<ReplayDocument | null> {
  try {
    const database = await openSaveDatabase();
    return await new Promise((resolve, reject) => {
      const transaction = database.transaction("replays", "readwrite");
      const store = transaction.objectStore("replays");
      let result: ReplayDocument | null = null;
      const current = store.get(COMPLETED_REPLAY_IDB_KEY);
      current.onsuccess = () => {
        if (isCompletedReplay(current.result)) {
          result = current.result;
        } else if (isCompletedReplay(fallback)) {
          result = compactReplay(fallback);
          store.put(result, COMPLETED_REPLAY_IDB_KEY);
        }
      };
      transaction.oncomplete = () => { database.close(); resolve(result); };
      transaction.onabort = () => { database.close(); reject(transaction.error); };
    });
  } catch {
    return null;
  }
}

export async function persistReplayDocument(replay: ReplayDocument): Promise<boolean> {
  try {
    await writeIndexedStore("replays", SAVED_REPLAY_IDB_KEY, replay);
    try {
      localStorage.removeItem(SAVED_REPLAY_KEY);
    } catch {
      // The IndexedDB copy is already durable; an old duplicate may remain.
    }
    return true;
  } catch {
    return false;
  }
}

function readLegacyRawSave(): string | null {
  try {
    return localStorage.getItem(SAVED_GAME_KEY);
  } catch {
    return null;
  }
}

function readLegacySavedGame(): SavedGameLoadResult | null {
  try {
    const serialized = localStorage.getItem(SAVED_GAME_KEY);
    if (serialized === null) return null;
    let value: unknown;
    try {
      value = JSON.parse(serialized);
    } catch {
      return { status: "recovery", raw: serialized, reason: "저장된 JSON을 읽지 못했습니다. 원본을 보관한 뒤 새 게임을 선택할 수 있습니다." };
    }
    if (!isReplayDocument(value)) {
      return { status: "recovery", raw: serialized, reason: "저장 형식을 읽을 수 없습니다. 원본을 보관한 뒤 새 게임을 선택할 수 있습니다." };
    }
    const persistence: BrowserSessionPersistence = {
      sessionId: crypto.randomUUID(),
      revision: 0,
      allowReplacement: false,
    };
    return { status: "ready", replay: value, persistence, savedAt: "legacy", source: "legacy" };
  } catch (error) {
    return { status: "unavailable", reason: describeError(error) };
  }
}

function isLegacyGameRecord(value: unknown): value is LegacyGameRecord {
  if (typeof value !== "object" || value === null) return false;
  const record = value as Partial<LegacyGameRecord>;
  return record.schemaVersion === 1 && typeof record.sessionId === "string"
    && Number.isInteger(record.revision) && record.revision! >= 1 && typeof record.savedAt === "string"
    && isReplayDocument(record.replay);
}

function isStoredGameRecord(value: unknown): value is StoredGameRecord {
  if (typeof value !== "object" || value === null) return false;
  const record = value as Partial<StoredGameRecord>;
  return record.schemaVersion === 2 && record.rulesetVersion === RULESET_VERSION && record.rngVersion === RNG_VERSION
    && typeof record.sessionId === "string" && typeof record.commitId === "string"
    && Number.isInteger(record.revision) && record.revision! >= 1 && typeof record.savedAt === "string"
    && Number.isSafeInteger(record.commandCount) && record.commandCount! >= 0
    && isSnapshot(record.initial) && record.initial.afterCommandCount === 0
    && isSnapshot(record.checkpoint) && record.checkpoint.afterCommandCount === record.commandCount
    && typeof record.replay === "object" && record.replay !== null
    && (record.monthProgress === null || isMonthProgress(record.monthProgress));
}

function isSnapshot(value: unknown): value is ReplaySnapshot {
  if (typeof value !== "object" || value === null) return false;
  const snapshot = value as Partial<ReplaySnapshot>;
  return Number.isInteger(snapshot.afterCommandCount) && isGameState(snapshot.state) && isRngState(snapshot.rng);
}

function isStoredCommand(value: unknown): value is StoredCommand {
  if (typeof value !== "object" || value === null) return false;
  const row = value as Partial<StoredCommand>;
  return typeof row.entry === "object" && row.entry !== null
    && Number.isSafeInteger(row.entry.index) && Array.isArray(row.events);
}

function isMonthProgress(value: unknown): value is MonthProgress {
  if (typeof value !== "object" || value === null) return false;
  const progress = value as Partial<MonthProgress>;
  return (progress.aiPolicy === "auto" || progress.aiPolicy === "passive")
    && (progress.defensePolicy === "automatic" || progress.defensePolicy === "player")
    && Number.isInteger(progress.factionIndex) && progress.factionIndex! >= 0
    && (progress.remainingCities === null || (Array.isArray(progress.remainingCities)
      && progress.remainingCities.every((id) => typeof id === "string")))
    && typeof progress.marched === "boolean"
    && (progress.marches === undefined || [0, 1, 2].includes(progress.marches))
    && (progress.proposedMarchTarget === undefined || typeof progress.proposedMarchTarget === "string")
    && (progress.advisorStage === undefined || [0, 1, 2, 3, 4].includes(progress.advisorStage))
    && (progress.delegateRemaining === undefined || progress.delegateRemaining === true)
    && Number.isInteger(progress.battleCommands) && progress.battleCommands! >= 0 && progress.battleCommands! <= 100;
}

function isGameState(value: unknown): value is GameState {
  if (typeof value !== "object" || value === null) return false;
  const state = value as Partial<GameState>;
  return typeof state.scenarioId === "string"
    && Number.isInteger(state.year)
    && Number.isInteger(state.month)
    && typeof state.activeFactionId === "string"
    && typeof state.playerFactionId === "string"
    && (state.phase === "strategy" || state.phase === "battle" || state.phase === "event" || state.phase === "ended")
    && typeof state.factions === "object"
    && state.factions !== null
    && typeof state.cities === "object"
    && state.cities !== null
    && typeof state.generals === "object"
    && state.generals !== null;
}

function isRngState(value: unknown): value is RngState {
  if (typeof value !== "object" || value === null) return false;
  const rng = value as Partial<RngState>;
  return Number.isInteger(rng.seed)
    && rng.seed! >= 0
    && rng.seed! <= 0xffff_ffff
    && Number.isInteger(rng.cursor)
    && rng.cursor! >= 0;
}

function serializeForRecovery(value: unknown): string {
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}

function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function openSaveDatabase(): Promise<IDBDatabase> {
  if (typeof indexedDB === "undefined") return Promise.reject(new Error("이 브라우저에서 IndexedDB를 사용할 수 없습니다."));
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(SAVE_DATABASE_NAME, SAVE_DATABASE_VERSION);
    request.onupgradeneeded = () => {
      const database = request.result;
      if (!database.objectStoreNames.contains("sessions")) database.createObjectStore("sessions");
      if (!database.objectStoreNames.contains("replays")) database.createObjectStore("replays");
      if (!database.objectStoreNames.contains("commands")) database.createObjectStore("commands");
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("저장소를 열지 못했습니다."));
    request.onblocked = () => reject(new Error("다른 탭에서 저장소 업데이트를 막고 있습니다."));
  });
}

function readIndexedStore<T>(storeName: string, key: IDBValidKey): Promise<T | undefined> {
  return openSaveDatabase().then((database) => new Promise((resolve, reject) => {
    const transaction = database.transaction(storeName, "readonly");
    const request = transaction.objectStore(storeName).get(key);
    request.onsuccess = () => resolve(request.result as T | undefined);
    request.onerror = () => reject(request.error ?? new Error("저장된 내용을 읽지 못했습니다."));
    transaction.oncomplete = () => database.close();
    transaction.onerror = () => database.close();
    transaction.onabort = () => database.close();
  }));
}

function writeIndexedStore(storeName: string, key: IDBValidKey, value: unknown): Promise<void> {
  return openSaveDatabase().then((database) => new Promise((resolve, reject) => {
    const transaction = database.transaction(storeName, "readwrite");
    transaction.objectStore(storeName).put(value, key);
    transaction.oncomplete = () => {
      database.close();
      resolve();
    };
    transaction.onerror = () => {
      database.close();
      reject(transaction.error ?? new Error("저장 작업에 실패했습니다."));
    };
    transaction.onabort = () => {
      database.close();
      reject(transaction.error ?? new Error("저장 작업이 중단되었습니다."));
    };
  }));
}

export function saveReplayDocument(replay: ReplayDocument): boolean {
  try {
    localStorage.setItem(SAVED_REPLAY_KEY, JSON.stringify(replay));
    return true;
  } catch {
    return false;
  }
}

export function saveGameSession(replay: ReplayDocument): boolean {
  if (replay.commands.length === 0) {
    return false;
  }
  try {
    localStorage.setItem(SAVED_GAME_KEY, JSON.stringify(replay));
    return true;
  } catch {
    return false;
  }
}

export function readSavedGameSession(): ReplayDocument | null {
  try {
    const serialized = localStorage.getItem(SAVED_GAME_KEY);
    if (serialized === null) {
      return null;
    }
    const value: unknown = JSON.parse(serialized);
    return isReplayDocument(value) && value.commands.length > 0 ? value : null;
  } catch {
    return null;
  }
}

export function hasSavedGameSession(): boolean {
  try {
    return localStorage.getItem(SAVED_GAME_KEY) !== null;
  } catch {
    return false;
  }
}

export function clearSavedGameSession(): boolean {
  try {
    localStorage.removeItem(SAVED_GAME_KEY);
    return true;
  } catch {
    return false;
  }
}

export function readSavedReplay(): ReplayDocument | null {
  try {
    const serialized = localStorage.getItem(SAVED_REPLAY_KEY);
    if (serialized === null) {
      return null;
    }
    const value: unknown = JSON.parse(serialized);
    if (!isReplayDocument(value)) {
      return null;
    }
    return value;
  } catch {
    return null;
  }
}

function isReplayDocument(value: unknown, compact = false): value is ReplayDocument {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const replay = value as Partial<ReplayDocument>;
  return (replay.formatVersion === 1 || replay.formatVersion === 2)
    && typeof replay.scenarioId === "string"
    && typeof replay.scenarioDigest === "string"
    && typeof replay.seed === "number"
    && typeof replay.activeFactionId === "string"
    && (replay.difficulty === undefined || campaignDifficulties.includes(replay.difficulty))
    && (replay.diplomacyRetryRulesVersion === undefined || replay.diplomacyRetryRulesVersion === 1)
    && (replay.prisonerLoyaltyRulesVersion === undefined || replay.prisonerLoyaltyRulesVersion === 1)
    && (replay.battleObjectiveRulesVersion === undefined || replay.battleObjectiveRulesVersion === 1)
    && (replay.simulationModelingRulesVersion === undefined || replay.simulationModelingRulesVersion === 1 || replay.simulationModelingRulesVersion === 2)
    && (replay.advisorBalanceRulesVersion === undefined || replay.advisorBalanceRulesVersion === 1 || replay.advisorBalanceRulesVersion === 2 || replay.advisorBalanceRulesVersion === 3 || replay.advisorBalanceRulesVersion === 4)
    && (replay.nestedCommandRulesVersion === undefined || replay.nestedCommandRulesVersion === 1)
    && (replay.supplyEconomyRulesVersion === undefined || replay.supplyEconomyRulesVersion === 1)
    && (replay.supportContractsRulesVersion === undefined || replay.supportContractsRulesVersion === 1)
    && (replay.cooperationRulesVersion === undefined || replay.cooperationRulesVersion === 1)
    && (replay.coercionRulesVersion === undefined || replay.coercionRulesVersion === 1)
    && (replay.annexationRulesVersion === undefined || replay.annexationRulesVersion === 1)
    && (replay.antiHegemonyRulesVersion === undefined || replay.antiHegemonyRulesVersion === 1)
    && (replay.intelligenceRulesVersion === undefined || replay.intelligenceRulesVersion === 1)
    && (replay.councilRulesVersion === undefined || replay.councilRulesVersion === 1)
    && (replay.intrigueRulesVersion === undefined || replay.intrigueRulesVersion === 1)
    && (replay.initialAdvisorId === undefined || replay.initialAdvisorId === null || typeof replay.initialAdvisorId === "string")
    && (replay.infiltrationRulesVersion === undefined || replay.infiltrationRulesVersion === 1)
    && (replay.moraleTransferRulesVersion === undefined || replay.moraleTransferRulesVersion === 1)
    && (replay.diplomaticContractRulesVersion === undefined || replay.diplomaticContractRulesVersion === 1)
    && (replay.realmEconomyRulesVersion === undefined || replay.realmEconomyRulesVersion === 1
      || replay.realmEconomyRulesVersion === 2 || replay.realmEconomyRulesVersion === 3 || replay.realmEconomyRulesVersion === 4)
    && (replay.strategicDecisionsRulesVersion === undefined || replay.strategicDecisionsRulesVersion === 1)
    && (replay.recaptureMemoryRulesVersion === undefined || replay.recaptureMemoryRulesVersion === 1)
    && (replay.battlefieldRulesVersion === undefined || replay.battlefieldRulesVersion === 1 || replay.battlefieldRulesVersion === 2 || replay.battlefieldRulesVersion === 3)
    && Array.isArray(replay.commands)
    && Array.isArray(replay.domainEvents)
    && Array.isArray(replay.snapshots)
    && (compact || replay.formatVersion === 2
      ? replay.snapshots[0]?.afterCommandCount === 0 && replay.snapshots.at(-1)?.afterCommandCount === replay.commands.length
        && replay.snapshots.every((snapshot, index) => index === 0 || snapshot.afterCommandCount > replay.snapshots![index - 1]!.afterCommandCount)
      : replay.snapshots.length === replay.commands.length + 1);
}

async function digestScenario(scenarioSource: string): Promise<string> {
  const digestBuffer = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(scenarioSource));
  return [...new Uint8Array(digestBuffer)]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

export const manualSaveSlotIds = [1, 2, 3] as const;
export type ManualSaveSlotId = typeof manualSaveSlotIds[number];

export interface ManualSaveSummary {
  readonly slot: ManualSaveSlotId;
  readonly revision: number;
  readonly name: string;
  readonly scenarioId: ReplayDocument["scenarioId"];
  readonly factionId: FactionId;
  readonly year: number;
  readonly month: number;
  readonly savedAt: string;
}

interface ManualSaveRecord {
  readonly schemaVersion: 2;
  readonly rulesetVersion: typeof RULESET_VERSION;
  readonly rngVersion: typeof RNG_VERSION;
  readonly summary: ManualSaveSummary;
  readonly replay: ReplayDocument;
  readonly monthProgress: MonthProgress | null;
}

export function canSaveManually(session: BrowserGameSession): boolean {
  const { state, monthProgress } = session;
  if (state.phase === "strategy") return monthProgress === null || state.pendingDecision != null;
  if (state.phase === "event") return true;
  if (state.battle?.formation?.control === "pending") return state.battle.attackerFactionId === state.playerFactionId
    || (state.battle.defenderFactionId === state.playerFactionId && monthProgress?.defensePolicy === "player");
  return state.phase === "battle" && state.battle?.activeFactionId === state.playerFactionId
    && nextPlayerBattleCommand(state) === null
    && (monthProgress === null || monthProgress.defensePolicy === "player");
}

export async function listManualSaves(): Promise<readonly ManualSaveSummary[]> {
  const records = await Promise.all(manualSaveSlotIds.map(readManualRecord));
  return records.flatMap((record) => record === null ? [] : [record.summary]);
}

export async function readManualSave(
  slot: ManualSaveSlotId,
): Promise<{ replay: ReplayDocument; monthProgress: MonthProgress | null; summary: ManualSaveSummary } | null> {
  return readManualRecord(slot);
}

export async function saveManualCampaign(
  slot: ManualSaveSlotId,
  name: string,
  expectedRevision: number,
  session: BrowserGameSession,
): Promise<ManualSaveSummary | null> {
  if (!canSaveManually(session)) throw new Error("입력 차례에서 수동 저장을 할 수 있습니다.");
  const checkpoint = session.replay.snapshots.at(-1)!;
  const snapshots = checkpoint.afterCommandCount === 0 ? [checkpoint] : [session.replay.snapshots[0]!, checkpoint];
  const summary: ManualSaveSummary = {
    slot, name: name.trim().slice(0, 35) || `저장 ${slot}`, revision: expectedRevision + 1,
    scenarioId: session.state.scenarioId, factionId: session.state.playerFactionId,
    year: session.state.year, month: session.state.month, savedAt: new Date().toISOString(),
  };
  const record: ManualSaveRecord = {
    schemaVersion: 2, rulesetVersion: RULESET_VERSION, rngVersion: RNG_VERSION,
    summary, replay: { ...session.replay, snapshots }, monthProgress: session.monthProgress,
  };
  const database = await openSaveDatabase();
  return new Promise((resolve, reject) => {
    const transaction = database.transaction("sessions", "readwrite");
    const store = transaction.objectStore("sessions");
    const key = manualSaveKey(slot);
    const read = store.get(key);
    let result: ManualSaveSummary | null = null;
    read.onsuccess = () => {
      try {
        const revision = read.result === undefined ? 0 : manualRecord(read.result, slot).summary.revision;
        if (revision !== expectedRevision) return;
        store.put(record, key);
        result = summary;
      } catch (error) {
        transaction.abort();
        reject(error);
      }
    };
    transaction.oncomplete = () => {
      database.close();
      resolve(result);
    };
    transaction.onabort = () => {
      database.close();
      reject(transaction.error ?? new Error("수동 저장을 완료하지 못했습니다."));
    };
  });
}

function manualSaveKey(slot: ManualSaveSlotId): string {
  return `slot-${slot}`;
}

async function readManualRecord(slot: ManualSaveSlotId): Promise<ManualSaveRecord | null> {
  const stored = await readIndexedStore<unknown>("sessions", manualSaveKey(slot));
  return stored === undefined ? null : manualRecord(stored, slot);
}

function manualRecord(stored: unknown, slot: ManualSaveSlotId): ManualSaveRecord {
  if (typeof stored !== "object" || stored === null) throw new Error(`저장 ${slot}의 형식을 읽을 수 없습니다.`);
  const record = stored as Partial<ManualSaveRecord>;
  if (record.schemaVersion !== 2 || record.rulesetVersion !== RULESET_VERSION || record.rngVersion !== RNG_VERSION
    || record.summary?.slot !== slot || !Number.isSafeInteger(record.summary.revision) || record.summary.revision < 1
    || typeof record.summary.name !== "string" || !isReplayDocument(record.replay, true)
    || !record.replay.snapshots.every(isSnapshot) || (record.monthProgress !== null && !isMonthProgress(record.monthProgress))) {
    throw new Error(`저장 ${slot}의 형식을 읽을 수 없습니다.`);
  }
  return stored as ManualSaveRecord;
}
