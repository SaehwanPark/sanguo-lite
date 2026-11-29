export type Brand<Value, Name extends string> = Value & {
  readonly __brand: Name;
};

export type ScenarioId = Brand<string, "ScenarioId">;
export type FactionId = Brand<string, "FactionId">;
export type CityId = Brand<string, "CityId">;
export type GeneralId = Brand<string, "GeneralId">;
export type TraitId = Brand<string, "TraitId">;
export type EventId = Brand<string, "EventId">;
export type BattleId = Brand<string, "BattleId">;

export type RelationStatus = "allied" | "hostile" | "neutral";
export type GamePhase = "strategy" | "battle" | "event" | "ended";
export type DelegationPolicy = "economy" | "military" | "balanced";

export interface GeneralStats {
  readonly might: number;
  readonly intellect: number;
  readonly charisma: number;
}

export interface Faction {
  readonly id: FactionId;
  readonly name: string;
  readonly rulerGeneralId: GeneralId;
  readonly color: string;
  readonly gold: number;
  readonly food: number;
  readonly delegatedCityIds: readonly CityId[];
  readonly diplomacyUsedThisTurn: boolean;
}

export type FactionDefinition = Omit<Faction, "delegatedCityIds" | "diplomacyUsedThisTurn">;

export interface City {
  readonly id: CityId;
  readonly name: string;
  readonly factionId: FactionId;
  readonly adjacentCityIds: readonly CityId[];
  readonly development: number;
  readonly commerce: number;
  readonly irrigation: number;
  readonly morale: number;
  readonly troops: number;
  readonly isSupplied: boolean;
  readonly delegationPolicy: DelegationPolicy | null;
  readonly actedThisTurn: boolean;
}

export type CityDefinition = Omit<City, "actedThisTurn" | "delegationPolicy">;

export interface General {
  readonly id: GeneralId;
  readonly name: string;
  readonly stats: GeneralStats;
  readonly traitId: TraitId | null;
  readonly birthYear: number;
  readonly cityId: CityId;
  readonly factionId: FactionId | null;
  readonly loyalty: number;
  readonly isKnown: boolean;
  readonly actedThisTurn: boolean;
}

export type GeneralDefinition = Omit<General, "actedThisTurn" | "isKnown"> & { readonly isKnownAtStart: boolean };

export interface Trait {
  readonly id: TraitId;
  readonly name: string;
  readonly description: string;
  readonly effect: "development" | "commerce" | "recruitment" | "mobility" | "tactics";
  readonly bonus: number;
}

export interface DiplomacyRelation {
  readonly factionA: FactionId;
  readonly factionB: FactionId;
  readonly status: RelationStatus;
  readonly expiresAtMonth: number | null;
}

export type EventEffect =
  | { readonly type: "adjustFactionGold"; readonly factionId: FactionId; readonly delta: number }
  | { readonly type: "adjustGeneralLoyalty"; readonly generalId: GeneralId; readonly delta: number };

export interface EventChoice {
  readonly id: string;
  readonly label: string;
  readonly hint: string;
  readonly effects: readonly EventEffect[];
}

export interface GameEvent {
  readonly id: EventId;
  readonly title: string;
  readonly trigger: {
    readonly minYear: number | null;
    readonly maxYear: number | null;
    readonly month: number | null;
    readonly requiredCityOwner: { readonly cityId: CityId; readonly factionId: FactionId } | null;
    readonly requiredGeneralInCity: { readonly generalId: GeneralId; readonly cityId: CityId } | null;
    readonly onceOnly: boolean;
  };
  readonly narrative: string;
  readonly choices: readonly EventChoice[];
}

export interface ScenarioData {
  readonly id: ScenarioId;
  readonly title: string;
  readonly startYear: number;
  readonly startMonth: number;
  readonly factions: readonly FactionDefinition[];
  readonly cities: readonly CityDefinition[];
  readonly generals: readonly GeneralDefinition[];
  readonly traits: readonly Trait[];
  readonly diplomacy: readonly DiplomacyRelation[];
  readonly events: readonly GameEvent[];
}

export interface GameState {
  readonly scenarioId: ScenarioId;
  readonly year: number;
  readonly month: number;
  readonly activeFactionId: FactionId;
  readonly phase: GamePhase;
  readonly factions: Readonly<Record<string, Faction>>;
  readonly cities: Readonly<Record<string, City>>;
  readonly generals: Readonly<Record<string, General>>;
  readonly diplomacy: readonly DiplomacyRelation[];
  readonly traits: readonly Trait[];
  readonly events: readonly GameEvent[];
  readonly pendingEventId: EventId | null;
  readonly resolvedEventIds: readonly EventId[];
}

export interface RngState {
  readonly seed: number;
  readonly cursor: number;
}

export type GameCommand =
  | { readonly type: "developCity"; readonly cityId: CityId }
  | { readonly type: "improveCityCommerce"; readonly cityId: CityId }
  | { readonly type: "improveCityIrrigation"; readonly cityId: CityId }
  | { readonly type: "recruitTroops"; readonly cityId: CityId; readonly count: number }
  | { readonly type: "setCityDelegation"; readonly cityId: CityId; readonly policy: DelegationPolicy | null }
  | { readonly type: "searchGeneral"; readonly cityId: CityId }
  | { readonly type: "recruitGeneral"; readonly cityId: CityId; readonly generalId: GeneralId }
  | { readonly type: "negotiate"; readonly targetFactionId: FactionId; readonly objective: "alliance" | "truce" }
  | { readonly type: "endTurn" };

export type DomainError =
  | { readonly code: "city-not-found"; readonly cityId: CityId }
  | { readonly code: "faction-not-found"; readonly factionId: FactionId }
  | { readonly code: "invalid-phase"; readonly phase: GamePhase }
  | { readonly code: "city-not-owned"; readonly cityId: CityId; readonly factionId: FactionId }
  | { readonly code: "city-already-acted"; readonly cityId: CityId }
  | { readonly code: "development-at-maximum"; readonly cityId: CityId }
  | { readonly code: "city-delegated"; readonly cityId: CityId }
  | { readonly code: "city-stat-at-maximum"; readonly cityId: CityId; readonly stat: "commerce" | "irrigation" }
  | { readonly code: "invalid-troop-count"; readonly count: number }
  | { readonly code: "city-troop-capacity-exceeded"; readonly cityId: CityId; readonly maximum: number }
  | { readonly code: "no-hidden-general"; readonly cityId: CityId }
  | { readonly code: "general-not-found"; readonly generalId: GeneralId }
  | { readonly code: "general-not-recruitable"; readonly generalId: GeneralId }
  | { readonly code: "no-general-recruiter"; readonly cityId: CityId }
  | { readonly code: "diplomacy-already-used"; readonly factionId: FactionId }
  | { readonly code: "diplomacy-objective-unavailable"; readonly factionId: FactionId; readonly targetFactionId: FactionId; readonly objective: "alliance" | "truce" }
  | { readonly code: "insufficient-food"; readonly required: number; readonly available: number }
  | { readonly code: "insufficient-gold"; readonly required: number; readonly available: number };

export type DomainEvent =
  | {
      readonly type: "cityDevelopmentImproved";
      readonly cityId: CityId;
      readonly factionId: FactionId;
      readonly previousDevelopment: number;
      readonly newDevelopment: number;
      readonly goldSpent: number;
    }
  | {
      readonly type: "cityCommerceImproved";
      readonly cityId: CityId;
      readonly factionId: FactionId;
      readonly previousCommerce: number;
      readonly newCommerce: number;
      readonly goldSpent: number;
    }
  | {
      readonly type: "cityIrrigationImproved";
      readonly cityId: CityId;
      readonly factionId: FactionId;
      readonly previousIrrigation: number;
      readonly newIrrigation: number;
      readonly goldSpent: number;
    }
  | {
      readonly type: "troopsRecruited";
      readonly cityId: CityId;
      readonly factionId: FactionId;
      readonly count: number;
      readonly goldSpent: number;
      readonly foodSpent: number;
    }
  | {
      readonly type: "delegationChanged";
      readonly cityId: CityId;
      readonly factionId: FactionId;
      readonly policy: DelegationPolicy | null;
    }
  | {
      readonly type: "generalSearchFailed";
      readonly cityId: CityId;
      readonly factionId: FactionId;
      readonly roll: number;
      readonly successChance: number;
      readonly goldSpent: number;
    }
  | {
      readonly type: "generalDiscovered";
      readonly cityId: CityId;
      readonly factionId: FactionId;
      readonly generalId: GeneralId;
      readonly roll: number;
      readonly successChance: number;
      readonly goldSpent: number;
    }
  | {
      readonly type: "generalRecruitmentFailed";
      readonly cityId: CityId;
      readonly factionId: FactionId;
      readonly generalId: GeneralId;
      readonly roll: number;
      readonly successChance: number;
      readonly goldSpent: number;
    }
  | {
      readonly type: "generalRecruited";
      readonly cityId: CityId;
      readonly factionId: FactionId;
      readonly generalId: GeneralId;
      readonly roll: number;
      readonly successChance: number;
      readonly goldSpent: number;
    }
  | {
      readonly type: "diplomacyFailed";
      readonly factionId: FactionId;
      readonly targetFactionId: FactionId;
      readonly objective: "alliance" | "truce";
      readonly roll: number;
      readonly successChance: number;
      readonly goldSpent: number;
    }
  | {
      readonly type: "diplomacySucceeded";
      readonly factionId: FactionId;
      readonly targetFactionId: FactionId;
      readonly objective: "alliance" | "truce";
      readonly relationStatus: RelationStatus;
      readonly expiresAtMonth: number | null;
      readonly roll: number;
      readonly successChance: number;
      readonly goldSpent: number;
    }
  | {
      readonly type: "truceExpired";
      readonly factionA: FactionId;
      readonly factionB: FactionId;
      readonly month: number;
    }
  | {
      readonly type: "turnAdvanced";
      readonly factionId: FactionId;
      readonly previousYear: number;
      readonly previousMonth: number;
      readonly year: number;
      readonly month: number;
    };

export type StepGameResult =
  | {
      readonly ok: true;
      readonly nextState: GameState;
      readonly nextRng: RngState;
      readonly events: readonly DomainEvent[];
    }
  | { readonly ok: false; readonly error: DomainError };
