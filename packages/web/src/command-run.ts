import type { GameCommand, GameState } from "../../core/src/model.js";
import {
  advanceBrowserCommand,
  persistBrowserSession,
  type BrowserCommandBoundary,
  type BrowserGameSession,
  type PersistGameResult,
  type SavedGameRecord,
} from "./session.js";

type CommandCommit =
  | { readonly kind: "done"; readonly error: string | null }
  | {
    readonly kind: "saved";
    readonly before: GameState;
    readonly current: BrowserGameSession;
    readonly boundary: BrowserCommandBoundary;
    readonly record: SavedGameRecord;
  }
  | {
    readonly kind: "blocked";
    readonly candidate: BrowserGameSession;
    readonly save: Exclude<PersistGameResult, { status: "saved" }>;
  };

/** Advances one command only when its journal entry is committed. A failed write leaves that boundary pending. */
export function createBrowserCommandRun(
  initial: BrowserGameSession,
  command: GameCommand | null,
  options: { readonly manualPlayerDefense?: boolean } = {},
  persist = persistBrowserSession,
) {
  const actions = advanceBrowserCommand(initial, command, options);
  let current = initial;
  let pending: { boundary: BrowserCommandBoundary; candidate: BrowserGameSession } | null = null;
  let committing = false;
  let conflicted = false;
  return {
    async commitNext(): Promise<CommandCommit> {
      if (committing) throw new Error("A command boundary is already being saved.");
      if (conflicted) return { kind: "done", error: "현재 진행을 이어가기 전에 최신 저장을 다시 열어야 합니다." };
      if (pending === null) {
        const step = actions.next();
        if (step.done) return { kind: "done", error: step.value };
        pending = { boundary: step.value, candidate: { ...step.value.session, persistence: current.persistence } };
      }
      const { boundary, candidate } = pending;
      committing = true;
      try {
        const save = await persist(candidate);
        if (save.status !== "saved") {
          conflicted = save.status === "conflict";
          return { kind: "blocked", candidate, save };
        }
        const before = current.state;
        current = {
          ...candidate,
          persistence: { ...candidate.persistence, revision: save.record.revision, allowReplacement: false },
        };
        pending = null;
        return { kind: "saved", before, current, boundary, record: save.record };
      } finally {
        committing = false;
      }
    },
  };
}
