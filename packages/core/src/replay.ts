import { advisorBalanceConfigForReplay, type AdvisorBalanceConfig } from "./advisor-balance-config.js";
import type {
  CampaignDifficulty,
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
  readonly formatVersion: 1 | 2;
  readonly scenarioId: ScenarioId;
  readonly scenarioDigest: string;
  readonly seed: number;
  readonly activeFactionId: FactionId;
  readonly difficulty?: CampaignDifficulty;
  readonly diplomacyRetryRulesVersion?: 1;
  readonly prisonerLoyaltyRulesVersion?: 1;
  readonly battleObjectiveRulesVersion?: 1;
  readonly simulationModelingRulesVersion?: 1 | 2;
  /** Absent or 1 keeps the 1.23.0 advisor resource profile. 2 uses the 1.24.0 profile. 3 uses the 1.25.0 profile. */
  readonly advisorBalanceRulesVersion?: 1 | 2 | 3;
  readonly commands: readonly ReplayCommand[];
  readonly domainEvents: readonly ReplayEvent[];
  readonly snapshots: readonly ReplaySnapshot[];
}

export function modelingRulesActive(version: ReplayDocument["simulationModelingRulesVersion"]): boolean {
  return version === 1 || version === 2;
}

export function siegeRulesActive(version: ReplayDocument["simulationModelingRulesVersion"]): boolean {
  return version === 2;
}

export function replayBalanceConfig(replay: Pick<ReplayDocument, "advisorBalanceRulesVersion">): AdvisorBalanceConfig {
  return advisorBalanceConfigForReplay(replay.advisorBalanceRulesVersion);
}

export function compactReplay(replay: ReplayDocument, interval = 200): ReplayDocument {
  const last = replay.commands.length;
  return {
    ...replay,
    formatVersion: 2,
    snapshots: replay.snapshots.filter(({ afterCommandCount }) =>
      afterCommandCount === 0 || afterCommandCount === last || afterCommandCount % interval === 0),
  };
}
