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
export type DiplomacyObjective = "alliance" | "truce";
export type DiplomacyRetryAfter = Readonly<Partial<Record<FactionId, Readonly<Partial<Record<DiplomacyObjective, number>>>>>>;
export type GamePhase = "strategy" | "battle" | "event" | "ended";
export const campaignDifficulties = ["easy", "normal", "hard"] as const;
export type CampaignDifficulty = typeof campaignDifficulties[number];

export const diplomaticPreferences = ["expansion", "statusQuo", "legitimacy", "opportunism"] as const;
export type DiplomaticPreference = typeof diplomaticPreferences[number];

export const strategyPolicies = ["stabilize", "arm", "muster"] as const;
export type StrategyPolicy = typeof strategyPolicies[number];

export type DelegationPolicy = "economy" | "military" | "balanced";
export const citySpecializations = ["farmingLogistics", "commercialTrade", "militaryFortress", "royalGovernance"] as const;
export type CitySpecialization = typeof citySpecializations[number];
export type CampaignResult = "victory" | "defeat";

export interface CampaignRules {
  readonly victoryCondition: "controlAllCities";
  readonly defeatCondition: "noOwnedCities";
  readonly strategy?: "realm";
  readonly aiPressure?: true;
  readonly strategyBriefing?: "directives" | "lookahead";
  readonly recruitment?: "envoys";
  readonly cityActions?: "ap5";
  readonly advisorStyles?: "styles-v1";
  readonly advisorCourt?: "court-v1";
  readonly battlefieldArchetypes?: "archetypes-v1" | "archetypes-v2" | "archetypes-v3";
  readonly tactics?: TacticalRules;
}

export interface CampaignOutcome {
  readonly result: CampaignResult;
  readonly cityId: CityId;
  readonly year: number;
  readonly month: number;
}

export interface GeneralStats {
  readonly might: number;
  readonly intellect: number;
  readonly charisma: number;
}

export const courtObjectives = ["discretion", "expand", "build", "preserve", "isolate"] as const;
export type CourtObjective = typeof courtObjectives[number];
export const courtRiskLevels = ["standard", "cautious", "bold"] as const;

export interface CourtDirective {
  readonly version: 1;
  readonly objective: CourtObjective;
  readonly risk: typeof courtRiskLevels[number];
  readonly rivalFactionId?: FactionId;
  readonly protectedFactionId?: FactionId;
}

export interface Faction {
  readonly id: FactionId;
  readonly name: string;
  readonly rulerGeneralId: GeneralId;
  readonly capitalCityId?: CityId | null;
  readonly color: string;
  readonly gold: number;
  readonly food: number;
  readonly delegatedCityIds: readonly CityId[];
  readonly approvedStrategyMonth?: number;
  readonly activeAdvisorId?: GeneralId | null;
  readonly courtDirective?: CourtDirective;
  readonly advisorCooldownTurns?: number;
  readonly lastAdvisorDecisionMonth?: number;
  readonly keyRetainerIds?: readonly GeneralId[];
  readonly executionCount?: number;
  readonly releaseCount?: number;
  readonly reputation?: number;
  readonly recentAggression?: number;
  readonly diplomacyUsedThisTurn: boolean;
  readonly truceReviewAfter?: number;
  readonly diplomacyRetryAfter?: DiplomacyRetryAfter;
  readonly diplomaticPreferences?: readonly DiplomaticPreference[];
}

export type FactionDefinition = Omit<
  Faction,
  | "delegatedCityIds"
  | "diplomacyUsedThisTurn"
  | "activeAdvisorId"
  | "courtDirective"
  | "advisorCooldownTurns"
  | "lastAdvisorDecisionMonth"
  | "keyRetainerIds"
  | "executionCount"
  | "releaseCount"
  | "reputation"
  | "recentAggression"
  | "diplomacyRetryAfter"
>;

export type CityAction = "developCity" | "improveCityCommerce" | "improveCityIrrigation"
  | "stabilizeCity"
  | "recruitTroops" | "trainTroops" | "transportTroops" | "moveGeneral" | "searchGeneral" | "recruitGeneral"
  | "march" | "negotiate" | "breakAlliance" | "declareHostility";

export interface City {
  readonly id: CityId;
  readonly name: string;
  readonly factionId: FactionId;
  readonly adjacentCityIds: readonly CityId[];
  readonly development: number;
  readonly commerce: number;
  readonly irrigation: number;
  readonly morale: number;
  /** Occupation civic stability (0..100). When present, administrative efficiency and stabilization use this instead of military morale. */
  readonly civicMorale?: number;
  readonly troops: number;
  readonly isSupplied: boolean;
  readonly delegationPolicy: DelegationPolicy | null;
  /** Current monthly assignment. Absent in historical saves that predate specialization rules. */
  readonly specialization?: CitySpecialization;
  readonly specializationPinned?: boolean;
  /** A requested assignment or null for automatic selection, applied at the next month boundary. */
  readonly pendingSpecialization?: CitySpecialization | null | undefined;
  readonly specializationChangeMonth?: number | undefined;
  readonly governorGeneralId?: GeneralId | null;
  readonly actionPoints?: number;
  readonly actionHistoryThisTurn?: readonly CityAction[];
  readonly training?: number;
  readonly actedThisTurn: boolean;
}

export type CityDefinition = Omit<City, "actedThisTurn" | "delegationPolicy" | "governorGeneralId" | "actionPoints" | "actionHistoryThisTurn">;

export const advisorStyles = ["offensive", "domestic", "defensive", "diplomatic", "balanced"] as const;
export type AdvisorStyle = typeof advisorStyles[number];
export type GeneralStatus = "active" | "captured" | "dead";
export type PrisonerDisposition = "recruit" | "execute" | "release";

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
  readonly status?: GeneralStatus;
  readonly capturedByFactionId?: FactionId | null;
  readonly originFactionId?: FactionId | null;
  readonly recruitRefused?: boolean;
  readonly rewardedThisTurn?: boolean;
  readonly honoredThisTurn?: boolean;
  readonly advisorStyle?: AdvisorStyle;
  readonly actedThisTurn: boolean;
  readonly appearance?: { readonly year: number; readonly month: number };
}

export type GeneralDefinition = Omit<
  General,
  "actedThisTurn" | "isKnown" | "status" | "capturedByFactionId" | "originFactionId" | "recruitRefused" | "rewardedThisTurn" | "honoredThisTurn"
> & { readonly isKnownAtStart: boolean };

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

export type SupportContractStatus = "pending" | "accepted" | "fulfilled" | "rejected" | "expired" | "cancelled";

export type DiplomaticContractKind = "truce" | "ultimatum";
export type DiplomaticContractStatus = "pending" | "countered" | "accepted-executed" | "rejected" | "expired" | "withdrawn";

export interface DiplomaticContractTerms {
  /** Positive = proposer pays target; negative = proposer demands from target. */
  readonly goldDelta: number;
  readonly foodDelta: number;
  readonly durationMonths: 3 | 6 | 12;
  /** Optional adjacent non-capital city ceded by its current owner. */
  readonly cedeCityId?: CityId;
}

export interface DiplomaticContract {
  readonly contractId: string;
  readonly kind: DiplomaticContractKind;
  readonly proposerFactionId: FactionId;
  readonly targetFactionId: FactionId;
  readonly revision: number;
  readonly counterCount: number;
  readonly status: DiplomaticContractStatus;
  readonly issuedAtMonth: number;
  readonly expiresAtMonth: number;
  readonly preexistingStatus: RelationStatus;
  readonly terms: DiplomaticContractTerms;
  readonly nonAggressionExpiresAtMonth?: number;
}

export type CooperationOperationStatus = "pending" | "accepted" | "fulfilled" | "rejected" | "expired" | "cancelled";

export interface CooperationOperation {
  readonly operationId: string;
  readonly requesterFactionId: FactionId;
  readonly providerFactionId: FactionId;
  readonly targetFactionId: FactionId;
  readonly requesterTargetCityId: CityId;
  readonly providerTargetCityId?: CityId;
  readonly status: CooperationOperationStatus;
  readonly requestedAtMonth: number;
  readonly expiresAtMonth: number;
  readonly requesterBattleId?: BattleId;
  readonly providerBattleId?: BattleId;
  /** Present only when this operation reserves the target for a shared anti-hegemony coalition. */
  readonly antiHegemonyCoalitionId?: string;
  readonly closedAtMonth?: number;
  readonly closeReason?: "requester-cancelled" | "rejected" | "expired" | "relationship-lost" | "faction-eliminated";
}

export type AntiHegemonyInvitationStatus = "pending" | "accepted" | "rejected" | "expired" | "cancelled";
export type AntiHegemonyCoalitionStatus = "active" | "expired" | "dissolved";
export type AntiHegemonyCoalitionCloseReason = "expired" | "leader-eliminated" | "target-eliminated" | "too-few-members";
export type AntiHegemonyRenewalStatus = "pending" | "accepted" | "rejected" | "expired" | "cancelled";

export interface AntiHegemonyInvitation {
  readonly invitationId: string;
  readonly coalitionId: string;
  readonly proposerFactionId: FactionId;
  readonly inviteeFactionId: FactionId;
  readonly targetFactionId: FactionId;
  readonly requestedAtMonth: number;
  readonly responseDueMonth: number;
  readonly status: AntiHegemonyInvitationStatus;
  readonly closedAtMonth?: number;
  readonly closeReason?: "rejected" | "expired" | "eligibility-lost" | "faction-eliminated";
}

export interface AntiHegemonyCoalition {
  readonly coalitionId: string;
  readonly leaderFactionId: FactionId;
  readonly targetFactionId: FactionId;
  readonly memberFactionIds: readonly FactionId[];
  readonly formedAtMonth: number;
  readonly expiresAtMonth: number;
  readonly status: AntiHegemonyCoalitionStatus;
  readonly closedAtMonth?: number;
  readonly closeReason?: AntiHegemonyCoalitionCloseReason;
}

export interface AntiHegemonyRenewal {
  readonly renewalId: string;
  readonly coalitionId: string;
  readonly proposerFactionId: FactionId;
  readonly requiredFactionIds: readonly FactionId[];
  readonly acceptedByFactionIds: readonly FactionId[];
  readonly proposedAtMonth: number;
  readonly responseDueMonth: number;
  readonly status: AntiHegemonyRenewalStatus;
  readonly closedAtMonth?: number;
}

export interface AntiHegemonyCooldown {
  readonly factionId: FactionId;
  readonly targetFactionId: FactionId;
  readonly expiresAtMonth: number;
}

export interface IntrigueCooldown {
  readonly factionA: FactionId;
  readonly factionB: FactionId;
  readonly retryAfterMonth: number;
}

export interface InfiltrationOperation {
  readonly operationId: string;
  readonly infiltratorFactionId: FactionId;
  readonly targetCityId: CityId;
  readonly targetFactionId: FactionId;
  readonly vulnerableGeneralId: GeneralId;
  readonly expiresAtMonth: number;
  readonly defenderMoralePenalty: number;
}

export interface InfiltrationCooldown {
  readonly infiltratorFactionId: FactionId;
  readonly targetCityId: CityId;
  readonly retryAfterMonth: number;
}

export type CoercionOfferStatus = "pending" | "accepted" | "rejected" | "expired" | "cancelled";

/** A one-time tribute paired with a time-limited bilateral non-aggression promise. */
export interface CoercionOffer {
  readonly offerId: string;
  readonly proposerFactionId: FactionId;
  readonly targetFactionId: FactionId;
  readonly powerRatioAtOffer: number;
  readonly tributeGold: number;
  readonly requestedAtMonth: number;
  readonly responseDueMonth: number;
  readonly status: CoercionOfferStatus;
  readonly acceptedAtMonth?: number;
  readonly expiresAtMonth?: number;
  /** A hostile relation is restored at expiry only if the pair is still neutral. */
  readonly restoreHostilityAtExpiry?: boolean;
  readonly closedAtMonth?: number;
  readonly closeReason?: "rejected" | "offer-expired" | "agreement-expired" | "faction-eliminated" | "alliance-formed";
}

export type AnnexationOfferStatus = "pending" | "accepted" | "rejected" | "expired" | "cancelled";

/** A time-limited proposal to peacefully absorb an isolated faction. */
export interface AnnexationOffer {
  readonly offerId: string;
  readonly proposerFactionId: FactionId;
  readonly targetFactionId: FactionId;
  readonly powerRatioAtOffer: number;
  readonly requestedAtMonth: number;
  readonly responseDueMonth: number;
  readonly status: AnnexationOfferStatus;
  readonly acceptedAtMonth?: number;
  readonly closedAtMonth?: number;
  readonly closeReason?: "rejected" | "offer-expired" | "faction-eliminated" | "eligibility-lost" | "annexation-accepted";
}

export interface SupportContract {
  readonly requestId: string;
  readonly requesterFactionId: FactionId;
  readonly providerFactionId: FactionId;
  /** The public rival named in a P4C support request. */
  readonly strategicTargetFactionId?: FactionId;
  readonly gold: number;
  readonly food: number;
  readonly status: SupportContractStatus;
  readonly requestedAtMonth: number;
  readonly expiresAtMonth: number;
  readonly acceptedAtMonth?: number;
  readonly closedAtMonth?: number;
  readonly cancelReason?: "requester-cancelled" | "relationship-lost" | "faction-eliminated";
}

/** An outstanding promise from debtor to creditor, measured in support value units. */
export interface SupportDebt {
  readonly debtorFactionId: FactionId;
  readonly creditorFactionId: FactionId;
  readonly amount: number;
}

export interface HexCoordinate {
  readonly q: number;
  readonly r: number;
}

export type BattleTerrain = "plain" | "forest" | "hill" | "river" | "fort";

export type BattlefieldKind = "plain" | "mountain" | "crossing" | "fortress";
export type BattleControl = "manual" | "automatic";

export interface BattlefieldObjective {
  readonly q: number;
  readonly r: number;
  readonly kind: "castle" | "outpost";
  readonly isVictoryObjective: boolean;
}

export interface BattlefieldLayout {
  readonly kind: BattlefieldKind;
  readonly objective: HexCoordinate;
  readonly stronghold?: HexCoordinate;
  readonly objectives?: readonly BattlefieldObjective[];
  readonly attacker: readonly HexCoordinate[];
  readonly defender: readonly HexCoordinate[];
  readonly terrain: readonly (HexCoordinate & { readonly terrain: BattleTerrain })[];
}

export interface TacticalRules {
  readonly layouts: readonly BattlefieldLayout[];
  readonly roadKinds: Readonly<Record<string, BattlefieldKind>>;
}

export interface BattleAssignment {
  readonly generalId: GeneralId;
  readonly troops: number;
}

export interface TroopContribution {
  readonly cityId: CityId;
  readonly troops: number;
}

export interface FormationBattle {
  readonly kind: BattlefieldKind;
  readonly objective: HexCoordinate;
  readonly stronghold?: HexCoordinate;
  readonly objectives?: readonly BattlefieldObjective[];
  readonly control: "pending" | BattleControl;
  readonly attackerHeld: boolean;
}

export interface BattleTile {
  readonly position: HexCoordinate;
  readonly terrain: BattleTerrain;
}

export interface BattleUnit {
  readonly generalId: GeneralId;
  readonly factionId: FactionId;
  readonly troops: number;
  readonly morale: number;
  readonly position: HexCoordinate;
  readonly actedThisRound: boolean;
  readonly training?: number;
  readonly confusedUntilRound: number | null;
}

export interface BattleState {
  readonly id: BattleId;
  readonly sourceCityId: CityId;
  readonly targetCityId: CityId;
  readonly attackerFactionId: FactionId;
  readonly defenderFactionId: FactionId;
  readonly activeFactionId: FactionId;
  readonly attackerGeneralId: GeneralId;
  readonly defenderGeneralId: GeneralId;
  readonly garrisonDefender?: true;
  readonly formation?: FormationBattle;
  readonly initialAttackerTroops: number;
  readonly initialDefenderTroops: number;
  /** Cities that fielded the attacker, in return order. Absent when the march left a single city. */
  readonly musterContributions?: readonly TroopContribution[];
  readonly expeditionExcessHops?: number;
  readonly carryoverMonths?: number;
  readonly round: number;
  readonly tiles: readonly BattleTile[];
  readonly units: Readonly<Record<string, BattleUnit>>;
}

export type BattleOutcomeKind = "capture" | "defense" | "defeat" | "retreat" | "carryover";

export interface BattleGeneralFate {
  readonly generalId: GeneralId;
  readonly factionId: FactionId;
  readonly fate: "escaped" | "captured" | "kia";
}

export interface BattleSummary {
  readonly battleId: BattleId;
  readonly sourceCityId: CityId;
  readonly targetCityId: CityId;
  readonly attackerFactionId: FactionId;
  readonly defenderFactionId: FactionId;
  readonly winnerFactionId: FactionId;
  readonly loserFactionId: FactionId;
  readonly cause: "routed" | "retreat" | "objective" | "timeLimit" | "attrition" | "empty";
  readonly outcomeForAttacker: BattleOutcomeKind;
  readonly carriedOver: boolean;
  readonly initialAttackerTroops: number;
  readonly remainingAttackerTroops: number;
  readonly initialDefenderTroops: number;
  readonly remainingDefenderTroops: number;
  readonly initialAttackerMorale: number;
  readonly attackerMorale: number;
  readonly initialDefenderMorale: number;
  readonly defenderMorale: number;
  readonly capturedCity: boolean;
  readonly generalFates: readonly BattleGeneralFate[];
}

export type EventEffect =
  | { readonly type: "adjustFactionGold"; readonly factionId: FactionId; readonly delta: number }
  | { readonly type: "adjustFactionFood"; readonly factionId: FactionId; readonly delta: number }
  | { readonly type: "adjustCityMorale" | "adjustCityCommerce"; readonly cityId: CityId; readonly delta: number }
  | { readonly type: "adjustGeneralLoyalty"; readonly generalId: GeneralId; readonly delta: number };

export interface EventChoice {
  readonly id: string;
  readonly label: string;
  readonly hint: string;
  readonly effects: readonly EventEffect[];
  readonly costsRequired?: true;
  readonly resultText?: string;
}

export interface GameEvent {
  readonly id: EventId;
  readonly title: string;
  readonly randomCityId?: CityId;
  readonly trigger: {
    readonly minYear: number | null;
    readonly maxYear: number | null;
    readonly month: number | null;
    readonly requiredPlayerFactionId: FactionId | null;
    readonly requiredCityOwner: { readonly cityId: CityId; readonly factionId: FactionId } | null;
    readonly requiredGeneralInCity: { readonly generalId: GeneralId; readonly cityId: CityId } | null;
    readonly onceOnly: boolean;
  };
  readonly narrative: string;
  readonly choices: readonly EventChoice[];
}

export interface CityEventTable {
  readonly quietWeight: number;
  readonly templates: readonly CityEventTemplate[];
}

export interface CityEventTemplate extends Pick<GameEvent, "id" | "title" | "narrative"> {
  readonly weight: number;
  readonly trigger: {
    readonly months?: readonly number[] | undefined;
    readonly minYear?: number | undefined;
    readonly maxYear?: number | undefined;
    readonly maxMorale?: number | undefined;
    readonly minRealmEconomyRulesVersion?: 1 | 2 | 3 | 4 | undefined;
    readonly frontier?: boolean | undefined;
    readonly supplied?: boolean | undefined;
  };
  readonly choices: readonly (Omit<EventChoice, "effects" | "costsRequired" | "resultText"> & {
    readonly costsRequired?: true | undefined;
    readonly resultText: string;
    readonly effects: readonly { readonly type: Exclude<EventEffect["type"], "adjustGeneralLoyalty">; readonly delta: number }[];
  })[];
}

export interface ScenarioData {
  readonly id: ScenarioId;
  readonly title: string;
  readonly startYear: number;
  readonly startMonth: number;
  readonly campaignRules: CampaignRules;
  readonly factions: readonly FactionDefinition[];
  readonly cities: readonly CityDefinition[];
  readonly generals: readonly GeneralDefinition[];
  readonly traits: readonly Trait[];
  readonly diplomacy: readonly DiplomacyRelation[];
  readonly events: readonly GameEvent[];
  readonly cityEvents?: CityEventTable;
}

export type AdvisorDecisionOrder = Extract<FactionActionCommand, {
  type: "march" | "negotiate" | "breakAlliance" | "declareHostility" | "recruitGeneral" | "approveStrategyPolicy"
    | "requestSupport" | "requestCooperation" | "transportTroops";
}>;

export type AdvisorDecisionOptionKind = "solo" | "support" | "cooperation" | "defense" | "truce" | "other";

export interface AdvisorDecisionOption {
  readonly id: string;
  readonly kind: AdvisorDecisionOptionKind;
  readonly order: AdvisorDecisionOrder;
}

export interface AdvisorDecisionGoal {
  readonly kind: "capture" | "defend" | "stabilize-front" | "recover";
  readonly label: string;
  readonly targetCityId?: CityId;
  readonly targetFactionId?: FactionId;
}

export type PendingDecision =
  | { readonly kind: "strategy"; readonly goal?: AdvisorDecisionGoal; readonly order: AdvisorDecisionOrder; readonly alternative?: AdvisorDecisionOrder; readonly choices?: readonly AdvisorDecisionOption[]; readonly agendaItemId?: string }
  | { readonly kind: "prisoners"; readonly cityId: CityId; readonly generalIds: readonly GeneralId[] };

export type CouncilOpinionRole = "front-governor" | "rear-governor" | "advisor" | "high-intellect";

export interface CouncilOpinion {
  readonly generalId: GeneralId;
  readonly role: CouncilOpinionRole;
  readonly cityId?: CityId;
  readonly optionId: string;
  readonly stance: "recommend" | "caution";
  readonly text: string;
}

export interface CouncilAgendaItem {
  readonly id: string;
  readonly kind: "intelligence-response" | "frontier-review" | "policy-review";
  readonly title: string;
  readonly context: string;
  readonly openedAtMonth: number;
  readonly expiresAtMonth: number;
  readonly status: "open" | "resolved" | "ignored" | "expired";
  readonly sourceReportId?: string;
  readonly subjectFactionId?: FactionId;
  readonly targetCityId?: CityId;
  readonly confidence?: number;
  readonly evidenceKind?: IntelligenceEvidenceKind;
  readonly options: readonly AdvisorDecisionOption[];
  readonly opinions: readonly CouncilOpinion[];
  readonly advisorSummary: string;
}

export interface QuarterlyBriefing {
  readonly year: number;
  readonly month: number;
  readonly orders: number;
  readonly trained: number;
  readonly newTroops: number;
  readonly citiesTaken: number;
  readonly strengthChange: number;
  readonly intent: "reinforce" | "develop" | "expand";
  readonly councilAgenda?: readonly CouncilAgendaItem[];
  readonly directiveReview?: CourtDirectivePeriod & { readonly observed: CourtDirectiveMetrics };
}

export interface CourtDirectiveMetrics {
  readonly cities: number;
  readonly troops: number;
  readonly gold: number;
  readonly food: number;
  readonly rivalFrontTroops?: number;
}

export interface CourtDirectivePeriod {
  readonly directive: CourtDirective;
  readonly sinceYear: number;
  readonly sinceMonth: number;
  readonly starting: CourtDirectiveMetrics;
  readonly delegatedMonths: number;
}

export interface AdvisorQuarter {
  readonly months: number;
  readonly startStrength: number;
  readonly orders: number;
  readonly trained: number;
  readonly newTroops: number;
  readonly citiesTaken: number;
  readonly intelligenceReports?: readonly IntelligenceReport[];
  readonly directiveReview?: CourtDirectivePeriod;
}

export type IntelligenceEvidenceKind = "garrison-buildup" | "troop-transfer" | "frontier-march" | "public-diplomacy" | "food-support-delivery";
export type IntelligenceAssessmentKind = "possible-march" | "march-observed" | "possible-diplomatic-pressure" | "supply-transfer-observed";
export type IntelligenceSourceEventType =
  | "troopsRecruited" | "troopsTransported" | "battleStarted" | "diplomacySucceeded" | "diplomacyFailed" | "hostilityDeclared"
  | "supportRequested" | "supportAccepted" | "supportRejected" | "supportFulfilled" | "supportExpired" | "supportCancelled"
  | "cooperationRequested" | "cooperationAccepted" | "cooperationRejected" | "cooperationFulfilled" | "cooperationExpired" | "cooperationCancelled"
  | "coercionOffered" | "coercionAccepted" | "coercionRejected" | "coercionExpired" | "coercionCancelled"
  | "intrigueResolved"
  | "annexationOffered" | "annexationRejected" | "annexationExpired" | "annexationCancelled" | "annexationAccepted"
  | "antiHegemonyInvitationSent" | "antiHegemonyInvitationAccepted" | "antiHegemonyInvitationRejected"
  | "antiHegemonyInvitationExpired" | "antiHegemonyMemberLeft" | "antiHegemonyCoalitionClosed"
  | "antiHegemonyRenewalProposed" | "antiHegemonyRenewalAccepted" | "antiHegemonyRenewalRejected" | "antiHegemonyRenewalExpired";

export type IntelligenceReasonTag =
  | "within-two-hops" | "adjacent-frontier" | "hostile-relationship" | "garrison-increase"
  | "troop-transfer" | "public-diplomacy-event" | "food-support" | "nearby-march" | "adviser-style-match";

export interface IntelligenceReport {
  readonly reportId: string;
  readonly observerFactionId: FactionId;
  readonly subjectFactionId: FactionId;
  readonly relatedFactionIds: readonly FactionId[];
  readonly observedAtMonth: number;
  readonly evidenceKind: IntelligenceEvidenceKind;
  readonly sourceEventType: IntelligenceSourceEventType;
  readonly locationCityId?: CityId;
  readonly sourceCityId?: CityId;
  readonly targetCityId?: CityId;
  readonly troopCount?: number;
  readonly foodCount?: number;
  readonly predictedTargetCityIds: readonly CityId[];
  readonly assessmentKind: IntelligenceAssessmentKind;
  readonly confidence: number;
  readonly rationale: readonly IntelligenceReasonTag[];
  readonly alternatives: readonly string[];
  readonly expiresAtMonth?: number;
}

export interface GameState {
  readonly recaptureMemory?: { readonly cityId: CityId; readonly lostAtMonth: number };
  readonly supplyEconomyRulesVersion?: 1;
  /** Older snapshots omit this marker; gate support commands and AI on it to preserve their diplomacy behavior. */
  readonly supportContractsRulesVersion?: 1;
  /** Absent in old saves; 1 enables time-bounded cooperative operations. */
  readonly cooperationRulesVersion?: 1;
  /** Absent in old saves; 1 enables asymmetrical diplomacy contracts. */
  readonly coercionRulesVersion?: 1;
  /** Absent in older saves; 1 enables peaceful annexation offers. */
  readonly annexationRulesVersion?: 1;
  /** Absent from old saves; 1 enables anti-hegemony coalition contracts. */
  readonly antiHegemonyRulesVersion?: 1;
  /** Absent from old saves; 1 enables observation-based intelligence reports. */
  readonly intelligenceRulesVersion?: 1;
  /** Absent from old saves; 1 enables quarterly council agendas. */
  readonly councilRulesVersion?: 1;
  /** Absent from old saves; 1 enables observation-grounded faction intrigue. */
  readonly intrigueRulesVersion?: 1;
  /** Absent from old saves; 1 enables time-bounded, city-specific infiltration. */
  readonly infiltrationRulesVersion?: 1;
  /** Realm-economy rules: 1 adds occupation, 2 agriculture, 3 trade, 4 city specialization; absent means historical behavior. */
  readonly realmEconomyRulesVersion?: 1 | 2 | 3 | 4;
  /** Post-capture military morale transfer and civic morale separation; absent means historical capture morale reset. */
  readonly moraleTransferRulesVersion?: 1;
  /** Contract-based truce, ultimatum, and territory ceding; absent means legacy probabilistic truce only. */
  readonly diplomaticContractRulesVersion?: 1;
  readonly difficulty?: CampaignDifficulty;
  readonly scenarioId: ScenarioId;
  readonly year: number;
  readonly month: number;
  readonly activeFactionId: FactionId;
  readonly playerFactionId: FactionId;
  readonly phase: GamePhase;
  readonly campaignRules: CampaignRules;
  readonly campaignOutcome: CampaignOutcome | null;
  readonly battle: BattleState | null;
  readonly factions: Readonly<Record<string, Faction>>;
  readonly cities: Readonly<Record<string, City>>;
  readonly generals: Readonly<Record<string, General>>;
  readonly diplomacy: readonly DiplomacyRelation[];
  /** Absent in older saves until a support contract is created. */
  readonly supportContracts?: readonly SupportContract[];
  readonly supportDebts?: readonly SupportDebt[];
  readonly cooperationOperations?: readonly CooperationOperation[];
  readonly coercionOffers?: readonly CoercionOffer[];
  readonly diplomaticContracts?: readonly DiplomaticContract[];
  readonly annexationOffers?: readonly AnnexationOffer[];
  readonly antiHegemonyInvitations?: readonly AntiHegemonyInvitation[];
  readonly antiHegemonyCoalitions?: readonly AntiHegemonyCoalition[];
  readonly antiHegemonyRenewals?: readonly AntiHegemonyRenewal[];
  readonly antiHegemonyCooldowns?: readonly AntiHegemonyCooldown[];
  readonly intrigueCooldowns?: readonly IntrigueCooldown[];
  /** Hidden pending infiltration assets; live client views expose only the observer's own operations. */
  readonly infiltrationOperations?: readonly InfiltrationOperation[];
  readonly infiltrationCooldowns?: readonly InfiltrationCooldown[];
  readonly traits: readonly Trait[];
  readonly events: readonly GameEvent[];
  readonly cityEvents?: CityEventTable;
  readonly pendingEventId: EventId | null;
  readonly pendingDecision?: PendingDecision | null;
  readonly expeditionCarryover?: Readonly<Record<string, { readonly months: number; readonly lastMonthKey: number }>>;
  readonly advisorQuarter?: AdvisorQuarter;
  readonly quarterlyBriefing?: QuarterlyBriefing;
  readonly resolvedEventIds: readonly EventId[];
  readonly triggeredEventIds: readonly EventId[];
}

export interface RngState {
  readonly seed: number;
  readonly cursor: number;
}

export type StrategyPolicyCommand = { readonly type: "approveStrategyPolicy"; readonly policy: StrategyPolicy };
export const recruitmentTerms = ["standard", "honors"] as const;
export type RecruitmentTerms = typeof recruitmentTerms[number];
export type RecruitGeneralCommand = {
  readonly type: "recruitGeneral";
  readonly cityId: CityId;
  readonly generalId: GeneralId;
  readonly offer?: { readonly envoyId: GeneralId; readonly terms: RecruitmentTerms };
};

export type GameCommand =
  | StrategyPolicyCommand
  | { readonly type: "assignAdvisor"; readonly generalId: GeneralId }
  | { readonly type: "dismissAdvisor" }
  | { readonly type: "setCourtDirective"; readonly directive: CourtDirective | null }
  | { readonly type: "executeAdvisorOrder"; readonly order: AdvisorDecisionOrder }
  | { readonly type: "proposeCourtAgendaDecision"; readonly agendaItemId: string }
  | { readonly type: "advisorDecision"; readonly choice: "approve" | "alternative" | "decline" | "release" | "invite" | "select" | "delegate"; readonly optionId?: string }
  | { readonly type: "proposeAdvisorDecision"; readonly order: AdvisorDecisionOrder; readonly alternative?: AdvisorDecisionOrder; readonly choices?: readonly AdvisorDecisionOption[] }
  | { readonly type: "delegateRemaining"; readonly policy: StrategyPolicy }
  | { readonly type: "delegateBattle" }
  | { readonly type: "setBattleControl"; readonly control: BattleControl; readonly defenders?: readonly GeneralId[] }
  | { readonly type: "shootBattleUnit"; readonly attackerGeneralId: GeneralId; readonly targetGeneralId: GeneralId }
  | { readonly type: "setCitiesDelegation"; readonly cityIds: readonly CityId[]; readonly policy: DelegationPolicy | null }
  | { readonly type: "setCitySpecialization"; readonly cityId: CityId; readonly specialization: CitySpecialization | null }
  | { readonly type: "moveGeneral"; readonly sourceCityId: CityId; readonly targetCityId: CityId; readonly generalId: GeneralId }
  | { readonly type: "declareHostility"; readonly targetFactionId: FactionId }
  | { readonly type: "developCity"; readonly cityId: CityId }
  | { readonly type: "improveCityCommerce"; readonly cityId: CityId }
  | { readonly type: "improveCityIrrigation"; readonly cityId: CityId }
  | { readonly type: "stabilizeCity"; readonly cityId: CityId }
  | { readonly type: "trainTroops"; readonly cityId: CityId }
  | { readonly type: "recruitTroops"; readonly cityId: CityId; readonly count: number }
  | { readonly type: "transportTroops"; readonly sourceCityId: CityId; readonly targetCityId: CityId; readonly count: number }
  | { readonly type: "setCityDelegation"; readonly cityId: CityId; readonly policy: DelegationPolicy | null }
  | { readonly type: "searchGeneral"; readonly cityId: CityId }
  | RecruitGeneralCommand
  | { readonly type: "negotiate"; readonly targetFactionId: FactionId; readonly objective: "alliance" | "truce" }
  | { readonly type: "breakAlliance"; readonly targetFactionId: FactionId }
  | { readonly type: "sowDiscord"; readonly debtorFactionId: FactionId; readonly creditorFactionId: FactionId }
  | { readonly type: "plantInfiltration"; readonly targetCityId: CityId }
  | { readonly type: "requestSupport"; readonly requestId: string; readonly providerFactionId: FactionId; readonly gold: number; readonly food: number; readonly strategicTargetFactionId?: FactionId }
  | { readonly type: "respondSupport"; readonly requestId: string; readonly response: "accept" | "reject" }
  | { readonly type: "fulfillSupport"; readonly requestId: string }
  | { readonly type: "cancelSupport"; readonly requestId: string }
  | { readonly type: "requestCooperation"; readonly operationId: string; readonly providerFactionId: FactionId; readonly targetFactionId: FactionId; readonly requesterTargetCityId: CityId }
  | { readonly type: "respondCooperation"; readonly operationId: string; readonly response: "accept" | "reject" }
  | { readonly type: "cancelCooperation"; readonly operationId: string }
  | { readonly type: "requestCoercion"; readonly offerId: string; readonly targetFactionId: FactionId }
  | { readonly type: "respondCoercion"; readonly offerId: string; readonly response: "accept" | "reject" }
  | { readonly type: "proposeDiplomaticContract"; readonly contractId: string; readonly targetFactionId: FactionId; readonly kind: DiplomaticContractKind; readonly terms: DiplomaticContractTerms }
  | { readonly type: "respondDiplomaticContract"; readonly contractId: string; readonly response: "accept" | "reject" | "counter" | "withdraw"; readonly expectedRevision?: number; readonly counterTerms?: DiplomaticContractTerms }
  | { readonly type: "requestAnnexation"; readonly offerId: string; readonly targetFactionId: FactionId }
  | { readonly type: "respondAnnexation"; readonly offerId: string; readonly response: "accept" | "reject" }
  | { readonly type: "inviteAntiHegemony"; readonly invitationId: string; readonly inviteeFactionId: FactionId; readonly targetFactionId: FactionId }
  | { readonly type: "respondAntiHegemonyInvitation"; readonly invitationId: string; readonly response: "accept" | "reject" }
  | { readonly type: "leaveAntiHegemonyCoalition"; readonly coalitionId: string }
  | { readonly type: "proposeAntiHegemonyRenewal"; readonly renewalId: string; readonly coalitionId: string }
  | { readonly type: "respondAntiHegemonyRenewal"; readonly renewalId: string; readonly response: "accept" | "reject" }
  | { readonly type: "march"; readonly sourceCityId: CityId; readonly targetCityId: CityId; readonly generalId: GeneralId; readonly troops: number; readonly wings?: readonly BattleAssignment[]; readonly reinforcements?: readonly TroopContribution[] }
  | { readonly type: "moveBattleUnit"; readonly generalId: GeneralId; readonly destination: HexCoordinate }
  | { readonly type: "waitBattleUnit"; readonly generalId: GeneralId }
  | { readonly type: "attackBattleUnit"; readonly attackerGeneralId: GeneralId; readonly targetGeneralId: GeneralId }
  | { readonly type: "useBattleTactic"; readonly generalId: GeneralId; readonly tactic: "fire" | "confuse" | "rally"; readonly targetGeneralId?: GeneralId }
  | { readonly type: "endBattleTurn" }
  | { readonly type: "retreatBattle" }
  | { readonly type: "resolvePrisoner"; readonly generalId: GeneralId; readonly disposition: PrisonerDisposition }
  | { readonly type: "rewardGeneral"; readonly generalId: GeneralId }
  | { readonly type: "designateKeyRetainer"; readonly generalId: GeneralId; readonly role: "retainer" | "governor"; readonly assign?: boolean }
  | { readonly type: "chooseEvent"; readonly choiceId: string }
  | { readonly type: "delegatedAction"; readonly cityId: CityId; readonly command: FactionActionCommand }
  | { readonly type: "aiAction"; readonly factionId: FactionId; readonly command: FactionActionCommand }
  | { readonly type: "endTurn"; readonly delegateRemaining?: true };

export type FactionActionCommand =
  | StrategyPolicyCommand
  | { readonly type: "moveGeneral"; readonly sourceCityId: CityId; readonly targetCityId: CityId; readonly generalId: GeneralId }
  | { readonly type: "declareHostility"; readonly targetFactionId: FactionId }
  | { readonly type: "developCity"; readonly cityId: CityId }
  | { readonly type: "improveCityCommerce"; readonly cityId: CityId }
  | { readonly type: "improveCityIrrigation"; readonly cityId: CityId }
  | { readonly type: "stabilizeCity"; readonly cityId: CityId }
  | { readonly type: "trainTroops"; readonly cityId: CityId }
  | { readonly type: "recruitTroops"; readonly cityId: CityId; readonly count: number }
  | { readonly type: "transportTroops"; readonly sourceCityId: CityId; readonly targetCityId: CityId; readonly count: number }
  | { readonly type: "setCityDelegation"; readonly cityId: CityId; readonly policy: DelegationPolicy | null }
  | { readonly type: "searchGeneral"; readonly cityId: CityId }
  | RecruitGeneralCommand
  | { readonly type: "resolvePrisoner"; readonly generalId: GeneralId; readonly disposition: PrisonerDisposition }
  | { readonly type: "rewardGeneral"; readonly generalId: GeneralId }
  | { readonly type: "designateKeyRetainer"; readonly generalId: GeneralId; readonly role: "retainer" | "governor"; readonly assign?: boolean }
  | { readonly type: "negotiate"; readonly targetFactionId: FactionId; readonly objective: "alliance" | "truce" }
  | { readonly type: "breakAlliance"; readonly targetFactionId: FactionId }
  | { readonly type: "sowDiscord"; readonly debtorFactionId: FactionId; readonly creditorFactionId: FactionId }
  | { readonly type: "plantInfiltration"; readonly targetCityId: CityId }
  | { readonly type: "requestSupport"; readonly requestId: string; readonly providerFactionId: FactionId; readonly gold: number; readonly food: number; readonly strategicTargetFactionId?: FactionId }
  | { readonly type: "respondSupport"; readonly requestId: string; readonly response: "accept" | "reject" }
  | { readonly type: "fulfillSupport"; readonly requestId: string }
  | { readonly type: "requestCooperation"; readonly operationId: string; readonly providerFactionId: FactionId; readonly targetFactionId: FactionId; readonly requesterTargetCityId: CityId }
  | { readonly type: "respondCooperation"; readonly operationId: string; readonly response: "accept" | "reject" }
  | { readonly type: "cancelCooperation"; readonly operationId: string }
  | { readonly type: "requestCoercion"; readonly offerId: string; readonly targetFactionId: FactionId }
  | { readonly type: "respondCoercion"; readonly offerId: string; readonly response: "accept" | "reject" }
  | { readonly type: "proposeDiplomaticContract"; readonly contractId: string; readonly targetFactionId: FactionId; readonly kind: DiplomaticContractKind; readonly terms: DiplomaticContractTerms }
  | { readonly type: "respondDiplomaticContract"; readonly contractId: string; readonly response: "accept" | "reject" | "counter" | "withdraw"; readonly expectedRevision?: number; readonly counterTerms?: DiplomaticContractTerms }
  | { readonly type: "requestAnnexation"; readonly offerId: string; readonly targetFactionId: FactionId }
  | { readonly type: "respondAnnexation"; readonly offerId: string; readonly response: "accept" | "reject" }
  | { readonly type: "inviteAntiHegemony"; readonly invitationId: string; readonly inviteeFactionId: FactionId; readonly targetFactionId: FactionId }
  | { readonly type: "respondAntiHegemonyInvitation"; readonly invitationId: string; readonly response: "accept" | "reject" }
  | { readonly type: "leaveAntiHegemonyCoalition"; readonly coalitionId: string }
  | { readonly type: "proposeAntiHegemonyRenewal"; readonly renewalId: string; readonly coalitionId: string }
  | { readonly type: "respondAntiHegemonyRenewal"; readonly renewalId: string; readonly response: "accept" | "reject" }
  | { readonly type: "march"; readonly sourceCityId: CityId; readonly targetCityId: CityId; readonly generalId: GeneralId; readonly troops: number; readonly wings?: readonly BattleAssignment[]; readonly reinforcements?: readonly TroopContribution[] };

export type DomainError =
  | { readonly code: "advisor-unavailable" }
  | { readonly code: "invalid-court-directive" }
  | { readonly code: "court-directive-prohibits-order" }
  | { readonly code: "advisor-cooldown"; readonly remaining: number }
  | { readonly code: "decision-pending" }
  | { readonly code: "decision-unavailable" }
  | { readonly code: "strategy-policy-unavailable" }
  | { readonly code: "invalid-formation" }
  | { readonly code: "battle-deployment-pending" }
  | { readonly code: "realm-command-unavailable" }
  | { readonly code: "invalid-city-selection" }
  | { readonly code: "hostility-unavailable"; readonly targetFactionId: FactionId }
  | { readonly code: "game-ended" }
  | { readonly code: "city-not-found"; readonly cityId: CityId }
  | { readonly code: "faction-not-found"; readonly factionId: FactionId }
  | { readonly code: "invalid-phase"; readonly phase: GamePhase }
  | { readonly code: "city-not-owned"; readonly cityId: CityId; readonly factionId: FactionId }
  | { readonly code: "city-action-repeated"; readonly cityId: CityId; readonly action: CityAction }
  | { readonly code: "insufficient-action-points"; readonly cityId: CityId; readonly required: number; readonly available: number }
  | { readonly code: "training-unavailable"; readonly cityId: CityId }
  | { readonly code: "city-already-acted"; readonly cityId: CityId }
  | { readonly code: "development-at-maximum"; readonly cityId: CityId }
  | { readonly code: "city-delegated"; readonly cityId: CityId }
  | { readonly code: "city-stat-at-maximum"; readonly cityId: CityId; readonly stat: "commerce" | "irrigation" }
  | { readonly code: "city-stabilization-unavailable"; readonly cityId: CityId }
  | { readonly code: "city-specialization-unavailable"; readonly cityId: CityId }
  | { readonly code: "city-specialization-change-throttled"; readonly cityId: CityId }
  | { readonly code: "invalid-troop-count"; readonly count: number }
  | { readonly code: "city-troop-capacity-exceeded"; readonly cityId: CityId; readonly maximum: number }
  | { readonly code: "no-hidden-general"; readonly cityId: CityId }
  | { readonly code: "general-not-found"; readonly generalId: GeneralId }
  | { readonly code: "general-already-acted"; readonly generalId: GeneralId }
  | { readonly code: "general-not-recruitable"; readonly generalId: GeneralId }
  | { readonly code: "no-general-recruiter"; readonly cityId: CityId }
  | { readonly code: "diplomacy-already-used"; readonly factionId: FactionId }
  | { readonly code: "invalid-recruitment-offer"; readonly cityId: CityId }
  | { readonly code: "general-search-unavailable"; readonly cityId: CityId }
  | { readonly code: "invalid-ai-faction"; readonly factionId: FactionId }
  | { readonly code: "delegated-action-unavailable"; readonly cityId: CityId }
  | { readonly code: "diplomacy-objective-unavailable"; readonly factionId: FactionId; readonly targetFactionId: FactionId; readonly objective: "alliance" | "truce" }
  | { readonly code: "city-not-adjacent"; readonly sourceCityId: CityId; readonly targetCityId: CityId }
  | { readonly code: "target-not-hostile"; readonly targetCityId: CityId }
  | { readonly code: "city-garrison-empty"; readonly cityId: CityId }
  | { readonly code: "invalid-army-size"; readonly troops: number }
  | { readonly code: "general-not-at-city"; readonly generalId: GeneralId; readonly cityId: CityId }
  | { readonly code: "no-defending-general"; readonly cityId: CityId }
  | { readonly code: "battle-not-active" }
  | { readonly code: "battle-unit-not-found"; readonly generalId: GeneralId }
  | { readonly code: "battle-unit-not-active"; readonly generalId: GeneralId }
  | { readonly code: "battle-unit-already-acted"; readonly generalId: GeneralId }
  | { readonly code: "battle-unit-confused"; readonly generalId: GeneralId }
  | { readonly code: "battle-destination-invalid"; readonly destination: HexCoordinate }
  | { readonly code: "battle-target-out-of-range"; readonly generalId: GeneralId }
  | { readonly code: "battle-tactic-target-required"; readonly tactic: "fire" | "confuse" }
  | { readonly code: "battle-retreat-unavailable" }
  | { readonly code: "event-not-pending" }
  | { readonly code: "event-choice-not-found"; readonly choiceId: string }
  | { readonly code: "general-not-prisoner"; readonly generalId: GeneralId }
  | { readonly code: "prisoner-recruit-refused"; readonly generalId: GeneralId }
  | { readonly code: "general-reward-unavailable"; readonly generalId: GeneralId }
  | { readonly code: "key-retainer-limit-reached"; readonly limit: number }
  | { readonly code: "key-retainer-unavailable"; readonly generalId: GeneralId }
  | { readonly code: "insufficient-food"; readonly required: number; readonly available: number }
  | { readonly code: "insufficient-gold"; readonly required: number; readonly available: number }
  | { readonly code: "support-request-unavailable"; readonly reason: "phase" | "faction" | "relationship" | "amount" | "request-id" | "active-contract" | "cooldown" | "debt-limit" | "diplomacy-action" | "strategic-target" | "rules" }
  | { readonly code: "support-contract-unavailable"; readonly requestId: string }
  | { readonly code: "support-contract-state"; readonly requestId: string; readonly status: SupportContractStatus }
  | { readonly code: "support-transfer-unaffordable"; readonly requestId: string; readonly goldAvailable: number; readonly foodAvailable: number }
  | { readonly code: "support-request-id-conflict"; readonly requestId: string }
  | { readonly code: "intrigue-unavailable"; readonly reason: "rules" | "phase" | "faction" | "relationship" | "evidence" | "burden" | "active-contract" | "cooldown" | "diplomacy-action" | "gold" }
  | { readonly code: "infiltration-unavailable"; readonly reason: "rules" | "phase" | "faction" | "target" | "relationship" | "vulnerability" | "active-operation" | "cooldown" | "diplomacy-action" | "gold" }
  | { readonly code: "cooperation-request-unavailable"; readonly reason: "phase" | "faction" | "relationship" | "front" | "operation-id" | "active-operation" | "diplomacy-action" | "rules" }
  | { readonly code: "cooperation-operation-unavailable"; readonly operationId: string }
  | { readonly code: "cooperation-operation-state"; readonly operationId: string; readonly status: CooperationOperationStatus }
  | { readonly code: "cooperation-operation-id-conflict"; readonly operationId: string }
  | { readonly code: "coercion-offer-unavailable"; readonly reason: "phase" | "faction" | "relationship" | "power" | "offer-id" | "active-offer" | "cooldown" | "diplomacy-action" | "rules" | "response-expired" }
  | { readonly code: "coercion-offer-id-conflict"; readonly offerId: string }
  | { readonly code: "coercion-offer-state"; readonly offerId: string; readonly status: CoercionOfferStatus }
  | { readonly code: "coercion-transfer-unaffordable"; readonly offerId: string; readonly required: number; readonly available: number }
  | { readonly code: "coercion-hostility-restrained"; readonly targetFactionId: FactionId; readonly untilMonth: number }
  | { readonly code: "annexation-offer-unavailable"; readonly reason: "phase" | "faction" | "power" | "isolation" | "safety" | "offer-id" | "active-offer" | "cooldown" | "diplomacy-action" | "rules" | "response-expired" | "references" }
  | { readonly code: "annexation-offer-state"; readonly offerId: string; readonly status: AnnexationOfferStatus }
  | { readonly code: "anti-hegemony-contract-unavailable"; readonly reason: "rules" | "phase" | "faction" | "target" | "threat" | "distance" | "relationship" | "diplomacy-action" | "active-coalition" | "active-invitation" | "cooldown" | "invitation-id" | "response-expired" | "coalition" | "membership" | "renewal" }
  | { readonly code: "anti-hegemony-contract-state"; readonly contractId: string; readonly status: AntiHegemonyInvitationStatus | AntiHegemonyRenewalStatus }
  | { readonly code: "diplomatic-contract-unavailable"; readonly reason: string }
  | { readonly code: "diplomatic-contract-not-found"; readonly contractId: string }
  | { readonly code: "diplomatic-contract-stale-revision"; readonly contractId: string; readonly expectedRevision: number; readonly currentRevision: number };


export type DomainEvent =
  | { readonly type: "advisorChanged"; readonly factionId: FactionId; readonly generalId: GeneralId | null }
  | { readonly type: "courtDirectiveChanged"; readonly factionId: FactionId; readonly directive: CourtDirective | null }
  | { readonly type: "advisorDecisionProposed"; readonly factionId: FactionId; readonly decision: PendingDecision }
  | { readonly type: "advisorDecisionResolved"; readonly factionId: FactionId; readonly choice: Extract<GameCommand, { type: "advisorDecision" }>["choice"]; readonly optionId?: string }
  | { readonly type: "advisorAgendaResolved"; readonly factionId: FactionId; readonly agendaItemId: string; readonly outcome: "resolved" | "ignored" | "expired"; readonly optionId?: string }
  | { readonly type: "quarterlyBriefed"; readonly factionId: FactionId; readonly briefing: QuarterlyBriefing }
  | { readonly type: "troopsTrained"; readonly cityId: CityId; readonly factionId: FactionId; readonly previousTraining: number; readonly newTraining: number; readonly goldSpent: number }
  | { readonly type: "strategyPolicyApproved"; readonly factionId: FactionId; readonly policy: StrategyPolicy; readonly actionCount: number; readonly orders?: readonly FactionActionCommand[] }
  | { readonly type: "battleDelegated"; readonly battleId: BattleId; readonly factionId: FactionId }
  | { readonly type: "battleDeploymentConfirmed"; readonly battleId: BattleId; readonly control: BattleControl }
  | { readonly type: "generalMoved"; readonly factionId: FactionId; readonly generalId: GeneralId; readonly sourceCityId: CityId; readonly targetCityId: CityId }
  | { readonly type: "hostilityDeclared"; readonly factionId: FactionId; readonly targetFactionId: FactionId }
  | { readonly type: "supportRequested"; readonly requestId: string; readonly requesterFactionId: FactionId; readonly providerFactionId: FactionId; readonly gold: number; readonly food: number; readonly expiresAtMonth: number; readonly strategicTargetFactionId?: FactionId; readonly goldSpent?: number }
  | { readonly type: "intrigueResolved"; readonly factionA: FactionId; readonly factionB: FactionId; readonly initiatorFactionId?: FactionId; readonly outcome: "alliance-weakened" | "failed" | "exposed"; readonly netSupportDebt: number; readonly roll: number; readonly successChance: number; readonly exposureChance: number; readonly goldSpent: number; readonly reputationCost: number }
  | { readonly type: "infiltrationResolved"; readonly targetCityId: CityId; readonly initiatorFactionId?: FactionId; readonly outcome: "planted" | "failed" | "exposed"; readonly roll: number; readonly successChance: number; readonly exposureChance: number; readonly goldSpent: number; readonly reputationCost: number; readonly expiresAtMonth?: number }
  | { readonly type: "infiltrationEffectApplied"; readonly targetCityId: CityId; readonly attackerFactionId: FactionId; readonly defenderMoraleLoss: number }
  | { readonly type: "supportAccepted"; readonly requestId: string; readonly requesterFactionId: FactionId; readonly providerFactionId: FactionId }
  | { readonly type: "supportRejected"; readonly requestId: string; readonly requesterFactionId: FactionId; readonly providerFactionId: FactionId; readonly reputationCost: number }
  | { readonly type: "supportFulfilled"; readonly requestId: string; readonly providerFactionId: FactionId; readonly requesterFactionId: FactionId; readonly gold: number; readonly food: number; readonly debtRepaid: number; readonly debtAdded: number }
  | { readonly type: "supportExpired"; readonly requestId: string; readonly requesterFactionId: FactionId; readonly providerFactionId: FactionId; readonly reputationCost: number }
  | { readonly type: "supportCancelled"; readonly requestId: string; readonly requesterFactionId: FactionId; readonly providerFactionId: FactionId; readonly reason: "requester-cancelled" | "relationship-lost" | "faction-eliminated" }
  | { readonly type: "cooperationRequested"; readonly operationId: string; readonly requesterFactionId: FactionId; readonly providerFactionId: FactionId; readonly targetFactionId: FactionId; readonly requesterTargetCityId: CityId; readonly expiresAtMonth: number }
  | { readonly type: "cooperationAccepted"; readonly operationId: string; readonly requesterFactionId: FactionId; readonly providerFactionId: FactionId; readonly providerTargetCityId: CityId }
  | { readonly type: "cooperationRejected"; readonly operationId: string; readonly requesterFactionId: FactionId; readonly providerFactionId: FactionId; readonly reputationCost: number }
  | { readonly type: "cooperationFulfilled"; readonly operationId: string; readonly requesterFactionId: FactionId; readonly providerFactionId: FactionId; readonly targetFactionId: FactionId; readonly requesterBattleId: BattleId; readonly providerBattleId: BattleId }
  | { readonly type: "cooperationExpired"; readonly operationId: string; readonly requesterFactionId: FactionId; readonly providerFactionId: FactionId; readonly missingFactionIds: readonly FactionId[] }
  | { readonly type: "cooperationCancelled"; readonly operationId: string; readonly requesterFactionId: FactionId; readonly providerFactionId: FactionId; readonly reason: "requester-cancelled" | "relationship-lost" | "faction-eliminated" }
  | { readonly type: "coercionOffered"; readonly offerId: string; readonly proposerFactionId: FactionId; readonly targetFactionId: FactionId; readonly powerRatio: number; readonly tributeGold: number; readonly responseDueMonth: number }
  | { readonly type: "coercionAccepted"; readonly offerId: string; readonly proposerFactionId: FactionId; readonly targetFactionId: FactionId; readonly tributeGold: number; readonly expiresAtMonth: number }
  | { readonly type: "coercionRejected"; readonly offerId: string; readonly proposerFactionId: FactionId; readonly targetFactionId: FactionId }
  | { readonly type: "coercionExpired"; readonly offerId: string; readonly proposerFactionId: FactionId; readonly targetFactionId: FactionId; readonly phase: "offer" | "agreement" }
  | { readonly type: "coercionCancelled"; readonly offerId: string; readonly proposerFactionId: FactionId; readonly targetFactionId: FactionId; readonly reason: "faction-eliminated" | "alliance-formed" }
  | { readonly type: "diplomaticContractProposed"; readonly contractId: string; readonly kind: DiplomaticContractKind; readonly proposerFactionId: FactionId; readonly targetFactionId: FactionId; readonly revision: number; readonly terms: DiplomaticContractTerms; readonly expiresAtMonth: number }
  | { readonly type: "diplomaticContractResolved"; readonly contractId: string; readonly kind: DiplomaticContractKind; readonly proposerFactionId: FactionId; readonly targetFactionId: FactionId; readonly status: Exclude<DiplomaticContractStatus, "pending">; readonly revision: number; readonly terms: DiplomaticContractTerms }
  | { readonly type: "annexationOffered"; readonly offerId: string; readonly proposerFactionId: FactionId; readonly targetFactionId: FactionId; readonly powerRatio: number; readonly responseDueMonth: number }
  | { readonly type: "annexationRejected"; readonly offerId: string; readonly proposerFactionId: FactionId; readonly targetFactionId: FactionId }
  | { readonly type: "annexationExpired"; readonly offerId: string; readonly proposerFactionId: FactionId; readonly targetFactionId: FactionId }
  | { readonly type: "annexationCancelled"; readonly offerId: string; readonly proposerFactionId: FactionId; readonly targetFactionId: FactionId; readonly reason: "faction-eliminated" | "eligibility-lost" }
  | { readonly type: "annexationAccepted"; readonly offerId: string; readonly proposerFactionId: FactionId; readonly targetFactionId: FactionId; readonly capitalCityId: CityId; readonly cityIds: readonly CityId[]; readonly goldTransferred: number; readonly foodTransferred: number; readonly troopsTransferred: number; readonly generalsRetained: number; readonly captivesTransferred: number; readonly supportDebtInherited: number; readonly supportDebtExtinguished: number }
  | { readonly type: "antiHegemonyInvitationSent"; readonly invitationId: string; readonly coalitionId: string; readonly proposerFactionId: FactionId; readonly inviteeFactionId: FactionId; readonly targetFactionId: FactionId; readonly responseDueMonth: number }
  | { readonly type: "antiHegemonyInvitationAccepted"; readonly invitationId: string; readonly coalitionId: string; readonly leaderFactionId: FactionId; readonly inviteeFactionId: FactionId; readonly targetFactionId: FactionId; readonly expiresAtMonth: number; readonly formed: boolean }
  | { readonly type: "antiHegemonyInvitationRejected"; readonly invitationId: string; readonly proposerFactionId: FactionId; readonly inviteeFactionId: FactionId; readonly targetFactionId: FactionId }
  | { readonly type: "antiHegemonyInvitationExpired"; readonly invitationId: string; readonly proposerFactionId: FactionId; readonly inviteeFactionId: FactionId; readonly targetFactionId: FactionId }
  | { readonly type: "antiHegemonyMemberLeft"; readonly coalitionId: string; readonly factionId: FactionId; readonly leaderFactionId: FactionId; readonly dissolved: boolean }
  | { readonly type: "antiHegemonyCoalitionClosed"; readonly coalitionId: string; readonly targetFactionId: FactionId; readonly reason: AntiHegemonyCoalitionCloseReason }
  | { readonly type: "antiHegemonyRenewalProposed"; readonly renewalId: string; readonly coalitionId: string; readonly proposerFactionId: FactionId; readonly requiredFactionIds: readonly FactionId[]; readonly responseDueMonth: number }
  | { readonly type: "antiHegemonyRenewalAccepted"; readonly renewalId: string; readonly coalitionId: string; readonly expiresAtMonth: number }
  | { readonly type: "antiHegemonyRenewalRejected"; readonly renewalId: string; readonly coalitionId: string; readonly factionId: FactionId }
  | { readonly type: "antiHegemonyRenewalExpired"; readonly renewalId: string; readonly coalitionId: string }
  | { readonly type: "intelligenceReportRecorded"; readonly report: IntelligenceReport }
  | { readonly type: "capitalRelocated"; readonly factionId: FactionId; readonly previousCityId: CityId; readonly cityId: CityId }
  | { readonly type: "factionEliminated"; readonly factionId: FactionId; readonly cityId: CityId }
  | {
      readonly type: "campaignEnded";
      readonly result: CampaignResult;
      readonly playerFactionId: FactionId;
      readonly cityId: CityId;
      readonly year: number;
      readonly month: number;
    }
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
      readonly type: "cityStabilized";
      readonly cityId: CityId;
      readonly factionId: FactionId;
      readonly previousMorale: number;
      readonly newMorale: number;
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
      readonly type: "troopsTransported";
      readonly sourceCityId: CityId;
      readonly targetCityId: CityId;
      readonly factionId: FactionId;
      readonly count: number;
    }
  | {
      readonly type: "delegationChanged";
      readonly cityId: CityId;
      readonly factionId: FactionId;
      readonly policy: DelegationPolicy | null;
    }
  | {
      readonly type: "citySpecializationScheduled";
      readonly cityId: CityId;
      readonly factionId: FactionId;
      readonly specialization: CitySpecialization | null;
      readonly effectiveAtMonth: number;
    }
  | {
      readonly type: "citySpecializationApplied";
      readonly cityId: CityId;
      readonly factionId: FactionId;
      readonly specialization: CitySpecialization;
      readonly pinned: boolean;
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
      readonly type: "generalAppeared";
      readonly cityId: CityId;
      readonly generalId: GeneralId;
    }
  | {
      readonly type: "generalRecruitmentFailed";
      readonly cityId: CityId;
      readonly factionId: FactionId;
      readonly generalId: GeneralId;
      readonly roll: number;
      readonly successChance: number;
      readonly goldSpent: number;
      readonly envoyId?: GeneralId;
    }
  | {
      readonly type: "generalRecruited";
      readonly cityId: CityId;
      readonly factionId: FactionId;
      readonly generalId: GeneralId;
      readonly roll: number;
      readonly successChance: number;
      readonly goldSpent: number;
      readonly envoyId?: GeneralId;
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
      readonly type: "allianceCancelled";
      readonly factionId: FactionId;
      readonly targetFactionId: FactionId;
      readonly goldSpent: number;
    }
  | {
      readonly type: "truceExpired";
      readonly factionA: FactionId;
      readonly factionB: FactionId;
      readonly month: number;
    }
  | {
      readonly type: "battleStarted";
      readonly battleId: BattleId;
      readonly sourceCityId: CityId;
      readonly targetCityId: CityId;
      readonly attackerFactionId: FactionId;
      readonly defenderFactionId: FactionId;
      readonly attackerGeneralId: GeneralId;
      readonly defenderGeneralId: GeneralId;
      readonly attackerTroops: number;
      readonly defenderTroops: number;
    }
  | {
      readonly type: "battleUnitMoved";
      readonly battleId: BattleId;
      readonly generalId: GeneralId;
      readonly from: HexCoordinate;
      readonly to: HexCoordinate;
    }
  | {
      readonly type: "battleUnitWaited";
      readonly battleId: BattleId;
      readonly generalId: GeneralId;
    }
  | {
      readonly type: "battleAttackResolved";
      readonly battleId: BattleId;
      readonly attackerGeneralId: GeneralId;
      readonly targetGeneralId: GeneralId;
      readonly casualties: number;
      readonly moraleLoss: number;
      readonly roll: number;
      readonly ranged?: true;
      readonly counterCasualties?: number;
      readonly counterMoraleLoss?: number;
    }
  | {
      readonly type: "battleTacticResolved";
      readonly battleId: BattleId;
      readonly generalId: GeneralId;
      readonly targetGeneralId: GeneralId | null;
      readonly tactic: "fire" | "confuse" | "rally";
      readonly success: boolean;
      readonly casualties: number;
      readonly moraleChange: number;
      readonly roll: number | null;
      readonly powerRoll: number | null;
    }
  | {
      readonly type: "battleResolved";
      readonly battleId: BattleId;
      readonly winnerFactionId: FactionId;
      readonly loserFactionId: FactionId;
      readonly targetCityId: CityId;
      readonly cause: "routed" | "retreat" | "objective" | "timeLimit" | "attrition" | "empty";
      readonly attackerSurvivors?: number;
      readonly defenderSurvivors?: number;
      readonly defenderRetreatCityId?: CityId;
    }
  | {
      readonly type: "cityCaptured";
      readonly cityId: CityId;
      readonly previousFactionId: FactionId;
      readonly newFactionId: FactionId;
      readonly survivingTroops: number;
    }
  | {
      readonly type: "eventTriggered";
      readonly eventId: EventId;
      readonly title: string;
      readonly cityId?: CityId;
    }
  | {
      readonly type: "eventChoiceResolved";
      readonly eventId: EventId;
      readonly choiceId: string;
      readonly cityId?: CityId;
      readonly resultText?: string;
    }
  | {
      readonly type: "citySupplyChanged";
      readonly cityId: CityId;
      readonly factionId: FactionId;
      readonly isSupplied: boolean;
    }
  | {
      readonly type: "monthlySettlement";
      readonly factionId: FactionId;
      readonly goldIncome: number;
      readonly foodIncome: number;
      readonly maintenance: number;
      readonly foodShortage: number;
      readonly harvestLoss?: number;
      readonly spoiledFood?: number;
      readonly tradeGoldIncome?: number;
      readonly tradeRouteCount?: number;
      readonly troopAttrition: number;
    }
  | {
      readonly type: "battleRetreated";
      readonly battleId: BattleId;
      readonly factionId: FactionId;
      readonly survivors: number;
      readonly destinationCityId?: CityId;
      readonly casualties: number;
    }
  | {
      readonly type: "generalFateResolved";
      readonly battleId: BattleId;
      readonly generalId: GeneralId;
      readonly factionId: FactionId;
      readonly winnerFactionId: FactionId;
      readonly fate: "escaped" | "captured" | "kia";
      readonly destinationCityId?: CityId;
    }
  | {
      readonly type: "prisonerResolved";
      readonly factionId: FactionId;
      readonly generalId: GeneralId;
      readonly disposition: PrisonerDisposition;
      readonly success: boolean;
      readonly roll?: number;
      readonly successChance?: number;
      readonly newLoyalty?: number;
    }
  | {
      readonly type: "rulerSucceeded";
      readonly factionId: FactionId;
      readonly previousRulerId: GeneralId;
      readonly newRulerId: GeneralId;
    }
  | {
      readonly type: "generalRewarded";
      readonly factionId: FactionId;
      readonly generalId: GeneralId;
      readonly goldSpent: number;
      readonly previousLoyalty: number;
      readonly newLoyalty: number;
    }
  | {
      readonly type: "keyRetainerDesignated";
      readonly factionId: FactionId;
      readonly generalId: GeneralId;
      readonly role: "retainer" | "governor";
      readonly assigned: boolean;
      readonly cityId?: CityId;
      readonly previousLoyalty: number;
      readonly newLoyalty: number;
    }
  | {
      readonly type: "generalLoyaltyAdjusted";
      readonly factionId: FactionId;
      readonly generalId: GeneralId;
      readonly previousLoyalty: number;
      readonly newLoyalty: number;
      readonly reason: "quarterly-honor" | "unsupplied-neglect";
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
