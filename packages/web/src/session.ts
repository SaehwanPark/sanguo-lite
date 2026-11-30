import {
  planAutomaticActions,
  planAutomaticBattleTurn,
} from "../../core/src/automation.js";
import { listLegalCommands, stepGame } from "../../core/src/game.js";
import { createRng } from "../../core/src/rng.js";
import { createInitialState } from "../../core/src/state.js";
import type {
  DomainEvent,
  FactionId,
  GameCommand,
  GameState,
  RngState,
  ScenarioData,
} from "../../core/src/model.js";
import type { ReplayDocument, ReplayEvent, ReplayOutcome } from "../../core/src/replay.js";

const SAVED_REPLAY_KEY = "sanguo-lite:last-replay";
const SAVED_GAME_KEY = "sanguo-lite:current-game";
const SAVE_DATABASE_NAME = "sanguo-lite-saves";
const SAVE_DATABASE_VERSION = 1;
const CURRENT_GAME_KEY = "current";
const SAVED_REPLAY_IDB_KEY = "last";

export interface BrowserSessionPersistence {
  readonly sessionId: string;
  readonly revision: number;
  readonly allowReplacement: boolean;
}

export interface BrowserGameSession {
  readonly scenario: ScenarioData;
  readonly state: GameState;
  readonly rng: RngState;
  readonly replay: ReplayDocument;
  readonly persistence: BrowserSessionPersistence;
  readonly restoreMode: "new" | "replayed" | "checkpoint";
}

export interface SavedGameRecord {
  readonly schemaVersion: 1;
  readonly sessionId: string;
  readonly revision: number;
  readonly savedAt: string;
  readonly replay: ReplayDocument;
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
  | { readonly status: "recovery"; readonly raw: string; readonly reason: string }
  | { readonly status: "unavailable"; readonly reason: string };

export type PersistGameResult =
  | { readonly status: "saved"; readonly record: SavedGameRecord }
  | { readonly status: "conflict"; readonly latest: SavedGameRecord | null }
  | { readonly status: "failed"; readonly reason: string; readonly lastSaved: SavedGameRecord | null };

interface StoredGameRecord extends SavedGameRecord {
  readonly schemaVersion: 1;
}

const lastKnownRevisions = new Map<string, number>();
const gameSaveQueues = new Map<string, Promise<unknown>>();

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
): Promise<BrowserGameSession> {
  const scenarioDigest = await digestScenario(scenarioSource);
  const state = createInitialState(scenario, playerFactionId);
  const rng = createRng(seed);
  const replay: ReplayDocument = {
    formatVersion: 1,
    scenarioId: scenario.id,
    scenarioDigest,
    seed,
    activeFactionId: playerFactionId,
    commands: [],
    domainEvents: [],
    snapshots: [{ afterCommandCount: 0, state, rng }],
  };
  return { scenario, state, rng, replay, persistence, restoreMode: "new" };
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
    if (!isReplayDocument(replay) || replay.scenarioId !== scenario.id) {
      return null;
    }
    const scenarioMatches = replay.scenarioDigest === await digestScenario(scenarioSource);
    if (!scenarioMatches) {
      const checkpoint = replay.snapshots.at(-1);
      if (checkpoint === undefined || !isGameState(checkpoint.state) || !isRngState(checkpoint.rng)) {
        return null;
      }
      const base = await createBrowserSession(scenario, scenarioSource, replay.seed, replay.activeFactionId, persistence);
      return { ...base, state: checkpoint.state, rng: checkpoint.rng, replay, restoreMode: "checkpoint" };
    }

    let restored = await createBrowserSession(scenario, scenarioSource, replay.seed, replay.activeFactionId, persistence);
    for (const entry of replay.commands) {
      if (entry.index !== restored.replay.commands.length) {
        return null;
      }
      restored = appendCommand(restored, entry.command).session;
    }
    return JSON.stringify(restored.replay) === JSON.stringify(replay) ? { ...restored, restoreMode: "replayed" } : null;
  } catch {
    return null;
  }
}

export function applyBrowserCommand(
  session: BrowserGameSession,
  command: GameCommand,
  options: { readonly manualPlayerDefense?: boolean } = {},
): BrowserApplyResult {
  if (session.state.phase === "ended") {
    return {
      ok: false,
      session,
      error: "캠페인이 종료되어 더 이상 명령을 실행할 수 없습니다.",
      events: [],
      automaticCommands: [],
    };
  }
  if (command.type === "aiAction" || command.type === "delegatedAction") {
    return {
      ok: false,
      session,
      error: "자동 행동은 턴 종료 정책이 생성합니다.",
      events: [],
      automaticCommands: [],
    };
  }

  let current = session;
  let automaticCommands: GameCommand[] = [];
  let events: DomainEvent[] = [];
  if (command.type === "endTurn") {
    const plan = planAutomaticActions(current.state, current.rng, "auto", options.manualPlayerDefense ? "player" : "automatic");
    if (!plan.ok) {
      return {
        ok: false,
        session,
        error: `자동 진행을 완료하지 못했습니다 ('${plan.command.type}', ${plan.error.code}). 현재 판은 그대로 보존했습니다. 화면에서 가능한 명령을 확인해 진행을 이어가세요.`,
        events: [],
        automaticCommands,
      };
    }
    for (const automaticCommand of plan.commands) {
      const recorded = appendCommand(current, automaticCommand);
      current = recorded.session;
      automaticCommands.push(automaticCommand);
      events = [...events, ...recorded.events];
      if (!recorded.outcome.ok) {
        return {
          ok: false,
          session: current,
          error: `자동 명령 '${automaticCommand.type}'이 거절되었습니다: ${recorded.outcome.error.code}`,
          events,
          automaticCommands,
        };
      }
    }
    if (current.state.phase === "ended") {
      const lastCommandIndex = current.replay.commands.at(-1)?.index ?? current.replay.commands.length - 1;
      return {
        ok: true,
        session: current,
        commandIndex: lastCommandIndex,
        outcome: { ok: true },
        events,
        automaticCommands,
      };
    }
    if (options.manualPlayerDefense
      && current.state.phase === "battle"
      && current.state.battle?.defenderFactionId === current.state.playerFactionId
      && current.state.battle.activeFactionId === current.state.playerFactionId) {
      return {
        ok: true,
        session: current,
        commandIndex: Math.max(0, current.replay.commands.length - 1),
        outcome: { ok: true },
        events,
        automaticCommands,
      };
    }
  }

  const commandIndex = current.replay.commands.length;
  const recorded = appendCommand(current, command);
  current = recorded.session;
  events = [...events, ...recorded.events];
  if (!recorded.outcome.ok) {
    return {
      ok: false,
      session: current,
      error: `명령이 거절되었습니다: ${recorded.outcome.error.code}`,
      events,
      automaticCommands,
    };
  }

  const isPlayerBattleAction = command.type === "moveBattleUnit"
    || command.type === "waitBattleUnit"
    || command.type === "attackBattleUnit"
    || command.type === "useBattleTactic";
  let shouldRunOpponentTurn = command.type === "endBattleTurn";
  if (recorded.outcome.ok && isPlayerBattleAction
    && session.state.phase === "battle"
    && session.state.battle?.activeFactionId === session.state.playerFactionId
    && current.state.phase === "battle"
    && current.state.battle?.activeFactionId === current.state.playerFactionId) {
    const remainingActions = listLegalCommands(current.state, current.state.playerFactionId).some((candidate) =>
      candidate.type === "moveBattleUnit"
      || candidate.type === "waitBattleUnit"
      || candidate.type === "attackBattleUnit"
      || candidate.type === "useBattleTactic");
    if (!remainingActions) {
      const automaticEndTurn = appendCommand(current, { type: "endBattleTurn" });
      current = automaticEndTurn.session;
      automaticCommands.push({ type: "endBattleTurn" });
      events = [...events, ...automaticEndTurn.events];
      if (!automaticEndTurn.outcome.ok) {
        return {
          ok: false,
          session: current,
          error: `자동 전술 명령 'endBattleTurn'이 거절되었습니다: ${automaticEndTurn.outcome.error.code}`,
          events,
          automaticCommands,
        };
      }
      shouldRunOpponentTurn = true;
    }
  }

  if (shouldRunOpponentTurn) {
    for (let turn = 0; turn < 2; turn += 1) {
      if (current.state.phase !== "battle" || current.state.battle?.activeFactionId === current.state.playerFactionId) {
        break;
      }
      const battlePlan = planAutomaticBattleTurn(current.state, current.rng);
      if (!battlePlan.ok) {
        return {
          ok: false,
          session: current,
          error: `자동 전술 명령 '${battlePlan.command.type}'이 거절되었습니다: ${battlePlan.error.code}`,
          events,
          automaticCommands,
        };
      }
      for (const automaticCommand of battlePlan.commands) {
        const automaticResult = appendCommand(current, automaticCommand);
        current = automaticResult.session;
        automaticCommands.push(automaticCommand);
        events = [...events, ...automaticResult.events];
        if (!automaticResult.outcome.ok) {
          return {
            ok: false,
            session: current,
            error: `자동 전술 명령 '${automaticCommand.type}'이 거절되었습니다: ${automaticResult.outcome.error.code}`,
            events,
            automaticCommands,
          };
        }
      }
    }
  }

  return {
    ok: true,
    session: current,
    commandIndex,
    outcome: recorded.outcome,
    events,
    automaticCommands,
  };
}

function appendCommand(
  session: BrowserGameSession,
  command: GameCommand,
): { readonly session: BrowserGameSession; readonly outcome: ReplayOutcome; readonly events: readonly DomainEvent[] } {
  const commandIndex = session.replay.commands.length;
  const result = stepGame(session.state, command, session.rng);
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
    const stored = await readIndexedStore<unknown>("sessions", CURRENT_GAME_KEY);
    if (stored !== undefined) {
      if (!isStoredGameRecord(stored)) {
        return {
          status: "recovery",
          raw: serializeForRecovery(stored),
          reason: "저장 형식을 읽을 수 없습니다. 원본을 보관한 뒤 새 게임을 선택할 수 있습니다.",
        };
      }
      lastKnownRevisions.set(stored.sessionId, stored.revision);
      return {
        status: "ready",
        replay: stored.replay,
        persistence: { sessionId: stored.sessionId, revision: stored.revision, allowReplacement: false },
        savedAt: stored.savedAt,
        source: "indexeddb",
      };
    }
  } catch (error) {
    const legacy = readLegacySavedGame();
    if (legacy !== null) return legacy;
    return { status: "unavailable", reason: describeError(error) };
  }

  const legacy = readLegacySavedGame();
  return legacy ?? { status: "empty" };
}

export function persistBrowserSession(session: BrowserGameSession): Promise<PersistGameResult> {
  const sessionId = session.persistence.sessionId;
  const previousSave = gameSaveQueues.get(sessionId) ?? Promise.resolve();
  const queuedSave = previousSave
    .catch(() => undefined)
    .then(() => persistBrowserSessionNow(session))
    .catch(async (error): Promise<PersistGameResult> => ({
      status: "failed",
      reason: describeError(error),
      lastSaved: await readCurrentRecordSafely(),
    }));
  gameSaveQueues.set(sessionId, queuedSave);
  return queuedSave.finally(() => {
    if (gameSaveQueues.get(sessionId) === queuedSave) gameSaveQueues.delete(sessionId);
  });
}

async function persistBrowserSessionNow(session: BrowserGameSession): Promise<PersistGameResult> {
  let database: IDBDatabase;
  try {
    database = await openSaveDatabase();
  } catch (error) {
    return { status: "failed", reason: describeError(error), lastSaved: await readCurrentRecordSafely() };
  }

  const expectedRevision = lastKnownRevisions.get(session.persistence.sessionId) ?? session.persistence.revision;
  return new Promise((resolve) => {
    let conflictRecord: SavedGameRecord | null = null;
    let lastSaved: SavedGameRecord | null = null;
    let failedReason: string | null = null;
    const transaction = database.transaction("sessions", "readwrite");
    const sessions = transaction.objectStore("sessions");
    const readCurrent = sessions.get(CURRENT_GAME_KEY);

    readCurrent.onsuccess = () => {
      const currentValue: unknown = readCurrent.result;
      const current = currentValue === undefined ? null : isStoredGameRecord(currentValue) ? currentValue : null;
      lastSaved = current;
      const currentExists = currentValue !== undefined;
      const isSameRevision = current !== null
        && current.sessionId === session.persistence.sessionId
        && current.revision === expectedRevision;
      const isFirstSave = !currentExists && expectedRevision === 0;
      const canReplaceDifferentGame = currentExists
        && session.persistence.allowReplacement
        && (current === null || current.sessionId !== session.persistence.sessionId);

      if (!(isSameRevision || isFirstSave || canReplaceDifferentGame)) {
        conflictRecord = current;
        failedReason = current === null ? "저장된 진행의 형식을 읽을 수 없습니다." : null;
        transaction.abort();
        return;
      }

      const revision = isSameRevision ? expectedRevision + 1 : 1;
      const record: StoredGameRecord = {
        schemaVersion: 1,
        sessionId: session.persistence.sessionId,
        revision,
        savedAt: new Date().toISOString(),
        replay: session.replay,
      };
      sessions.put(record, CURRENT_GAME_KEY);
      transaction.oncomplete = () => {
        database.close();
        lastKnownRevisions.set(record.sessionId, record.revision);
        try {
          localStorage.removeItem(SAVED_GAME_KEY);
        } catch {
          // A durable IndexedDB save is already available if legacy cleanup fails.
        }
        resolve({ status: "saved", record });
      };
    };

    readCurrent.onerror = () => {
      failedReason = readCurrent.error?.message ?? "저장된 진행을 읽지 못했습니다.";
      transaction.abort();
    };

    transaction.onabort = () => {
      database.close();
      if (conflictRecord !== null || failedReason === "저장된 진행의 형식을 읽을 수 없습니다.") {
        resolve({ status: "conflict", latest: conflictRecord });
        return;
      }
      resolve({ status: "failed", reason: failedReason ?? transaction.error?.message ?? "저장 작업이 중단되었습니다.", lastSaved });
    };

    transaction.onerror = () => {
      failedReason ??= transaction.error?.message ?? "저장 작업에 실패했습니다.";
    };
  });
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
    lastKnownRevisions.set(persistence.sessionId, 0);
    return { status: "ready", replay: value, persistence, savedAt: "legacy", source: "legacy" };
  } catch (error) {
    return { status: "unavailable", reason: describeError(error) };
  }
}

function isStoredGameRecord(value: unknown): value is StoredGameRecord {
  if (typeof value !== "object" || value === null) return false;
  const record = value as Partial<StoredGameRecord>;
  return record.schemaVersion === 1
    && typeof record.sessionId === "string"
    && Number.isInteger(record.revision)
    && typeof record.savedAt === "string"
    && isReplayDocument(record.replay);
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

async function readCurrentRecordSafely(): Promise<SavedGameRecord | null> {
  try {
    const record = await readIndexedStore<unknown>("sessions", CURRENT_GAME_KEY);
    return isStoredGameRecord(record) ? record : null;
  } catch {
    return null;
  }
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

function isReplayDocument(value: unknown): value is ReplayDocument {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const replay = value as Partial<ReplayDocument>;
  return replay.formatVersion === 1
    && typeof replay.scenarioId === "string"
    && typeof replay.scenarioDigest === "string"
    && typeof replay.seed === "number"
    && typeof replay.activeFactionId === "string"
    && Array.isArray(replay.commands)
    && Array.isArray(replay.domainEvents)
    && Array.isArray(replay.snapshots)
    && replay.snapshots.length === replay.commands.length + 1;
}

async function digestScenario(scenarioSource: string): Promise<string> {
  const digestBuffer = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(scenarioSource));
  return [...new Uint8Array(digestBuffer)]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}
