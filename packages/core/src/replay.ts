import type {
  DomainError,
  DomainEvent,
  GameCommand,
  GameState,
  RngState,
  ScenarioId,
  FactionId,
} from "./model.js";

export type ReplayOutcome =
  | { readonly ok: true }
  | { readonly ok: false; readonly error: DomainError };

export interface ReplayCommand {
  readonly index: number;
  readonly command: GameCommand;
  readonly outcome: ReplayOutcome;
}

export interface ReplayEvent {
  readonly commandIndex: number;
  readonly event: DomainEvent;
}

export interface ReplaySnapshot {
  readonly afterCommandCount: number;
  readonly state: GameState;
  readonly rng: RngState;
}

export interface ReplayDocument {
  readonly formatVersion: 1;
  readonly scenarioId: ScenarioId;
  readonly scenarioDigest: string;
  readonly seed: number;
  readonly activeFactionId: FactionId;
  readonly commands: readonly ReplayCommand[];
  readonly domainEvents: readonly ReplayEvent[];
  readonly snapshots: readonly ReplaySnapshot[];
}
