import { advisorBalanceConfigForReplay, type AdvisorBalanceConfig } from "./advisor-balance-config.js";
import type { StepGameOptions } from "./game.js";
import type {
  AdvisorStyle,
  CampaignDifficulty,
  DomainError,
  DomainEvent,
  GameCommand,
  GameState,
  GeneralId,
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
  readonly initialAdvisorId?: GeneralId | null;
  readonly difficulty?: CampaignDifficulty;
  readonly advisorOverride?: { readonly factionId: FactionId; readonly intellect: number; readonly style?: AdvisorStyle };
  readonly diplomacyRetryRulesVersion?: 1;
  readonly prisonerLoyaltyRulesVersion?: 1;
  readonly battleObjectiveRulesVersion?: 1;
  readonly simulationModelingRulesVersion?: 1 | 2;
  /** Absent or 1 keeps the 1.23.0 advisor profile. 2 is 1.24.0, 3 is 1.25.0, 4 is 1.26.0. */
  readonly advisorBalanceRulesVersion?: 1 | 2 | 3 | 4;
  readonly nestedCommandRulesVersion?: 1;
  readonly supplyEconomyRulesVersion?: 1;
  readonly supportContractsRulesVersion?: 1;
  readonly cooperationRulesVersion?: 1;
  readonly coercionRulesVersion?: 1;
  readonly annexationRulesVersion?: 1;
  readonly antiHegemonyRulesVersion?: 1;
  readonly intelligenceRulesVersion?: 1;
  readonly councilRulesVersion?: 1;
  readonly intrigueRulesVersion?: 1;
  readonly infiltrationRulesVersion?: 1;
  readonly realmEconomyRulesVersion?: 1 | 2 | 3 | 4;
  readonly moraleTransferRulesVersion?: 1;
  readonly diplomaticContractRulesVersion?: 1;
  readonly strategicDecisionsRulesVersion?: 1;
  readonly recaptureMemoryRulesVersion?: 1;
  readonly battlefieldRulesVersion?: 1 | 2 | 3;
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

export function replayStepOptions(replay: ReplayDocument): StepGameOptions {
  return {
    recaptureMemory: replay.recaptureMemoryRulesVersion === 1,
    diplomacyRetryCooldown: replay.diplomacyRetryRulesVersion === 1,
    prisonerLoyaltyRules: replay.prisonerLoyaltyRulesVersion === 1,
    battleObjectiveRules: replay.battleObjectiveRulesVersion === 1,
    simulationModelingRules: modelingRulesActive(replay.simulationModelingRulesVersion),
    siegeRules: siegeRulesActive(replay.simulationModelingRulesVersion),
    advisorBalanceConfig: replayBalanceConfig(replay),
    legacyNestedRules: replay.nestedCommandRulesVersion !== 1,
    battlefieldRules: replay.battlefieldRulesVersion !== undefined,
    battlefieldRulesVersion: replay.battlefieldRulesVersion ?? 0,
  };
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
