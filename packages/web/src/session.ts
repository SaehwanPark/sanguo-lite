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

export interface BrowserGameSession {
  readonly scenario: ScenarioData;
  readonly state: GameState;
  readonly rng: RngState;
  readonly replay: ReplayDocument;
}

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
  return { scenario, state, rng, replay };
}

export async function restoreBrowserSession(
  scenario: ScenarioData,
  scenarioSource: string,
  replay: ReplayDocument,
): Promise<BrowserGameSession | null> {
  try {
    if (!isReplayDocument(replay) || replay.commands.length === 0 || replay.scenarioId !== scenario.id) {
      return null;
    }
    if (replay.scenarioDigest !== await digestScenario(scenarioSource)) {
      return null;
    }

    let restored = await createBrowserSession(scenario, scenarioSource, replay.seed, replay.activeFactionId);
    for (const entry of replay.commands) {
      if (entry.index !== restored.replay.commands.length) {
        return null;
      }
      restored = appendCommand(restored, entry.command).session;
    }
    return JSON.stringify(restored.replay) === JSON.stringify(replay) ? restored : null;
  } catch {
    return null;
  }
}

export function applyBrowserCommand(session: BrowserGameSession, command: GameCommand): BrowserApplyResult {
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
    const plan = planAutomaticActions(current.state, current.rng, "auto");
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
