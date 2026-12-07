import { absoluteMonth } from "./calendar.js";
import { ADVISOR_BALANCE_CONFIG, type AdvisorBalanceConfig } from "./advisor-balance-config.js";
import { advisorActive, canAskAdvisorDecision, decisiveBattle, requiresMarchApproval } from "./advisor-court.js";
import { courtDiplomacyPriority, courtDirectiveAllows, courtDirectiveFor, courtMarchCaution } from "./court-directive.js";
import { recaptureTarget } from "./recapture-memory.js";
import { assessStrategyPolicies, factionDecisionProfile } from "./strategy.js";
import { diminishingImprovementGain, trainingDamageMultiplier } from "./city-actions.js";
import { MODELING_CONFIG } from "./modeling-config.js";
import { cityAdministrativeEfficiency, cityCivicMorale } from "./economy.js";
import { chooseAiDiplomaticContractResponse } from "./diplomatic-contracts.js";
import { projectedTradeIncomeChange } from "./trade.js";
import { evaluateFactionThreat, identifyHegemon } from "./diplomacy.js";
import { canAcceptSupport, canFulfillSupport, previewSupportRequest, supportDebtBetween,
  supportRelationshipEligible } from "./support-contracts.js";
import { chooseCooperationMarch } from "./cooperation-contracts.js";
import { antiHegemonyAcceptanceScore, activeAntiHegemonyCoalitionForTarget, previewAntiHegemonyInvitation } from "./anti-hegemony-contracts.js";
import { previewSowDiscord } from "./intrigue.js";
import { previewPlantInfiltration } from "./infiltration.js";
import { ANTI_HEGEMONY_CONFIG } from "./anti-hegemony-config.js";
import { relationBetween } from "./relations.js";
import { SUPPORT_CONTRACT_CONFIG } from "./support-contract-config.js";
import { analyzeEnvelopment, assessMarchBattlefield, battlefieldArchetypesEnabled, battleTerrainMovementCost, coordinateKey, crossingArchetypeActive, findBattleObjectiveMove, findVictoryObjective, fortressArchetypeActive, hexDistance, isTacticalOutpost } from "./battle-map.js";
import { nextUnitFloat, normalizeDecisionScores, seededDecisionRng, selectWithTemperature, type ScoredCandidate } from "./rng.js";
import {
  REWARD_GENERAL_GOLD,
  advisorProfile,
  cityFrontPressure,
  defaultStrategyPolicy,
  estimateBattleAttackCasualties,
  estimateDiplomacySuccessChance,
  annexationAcceptanceScore,
  coercionAcceptanceScore,
  previewAnnexationOffer,
  previewCoercionOffer,
  estimatePrisonerRecruitChance,
  isGeneralActive,
  listDelegatedActions,
  listLegalCommands,
  planStrategyPolicy,
  stepGame,
  strategyAdvisor,
} from "./game.js";
import type {
  AdvisorDecisionOrder,
  AdvisorDecisionOption,
  BattleState,
  DomainError,
  DiplomacyObjective,
  CityId,
  AnnexationOffer,
  CoercionOffer,
  FactionActionCommand,
  FactionId,
  GameCommand,
  GameState,
  RngState,
} from "./model.js";

export { defaultStrategyPolicy, planStrategyPolicy, strategyAdvisor } from "./game.js";

export type AiPolicy = "auto" | "passive";
export type DefensePolicy = "automatic" | "player";

const MAX_AUTOMATED_BATTLE_COMMANDS = 40;

function decisionRng(state: GameState, factionId: FactionId, salt: string): RngState {
  const cityCount = Object.values(state.cities).filter((city) => city.factionId === factionId).length;
  return seededDecisionRng(state.year, state.month, `${factionId}:${salt}:${cityCount}`);
}

function tradeDiplomacyScore(
  state: GameState,
  factionId: FactionId,
  targetFactionId: FactionId,
  status: "allied" | "hostile" | "neutral",
): number {
  const settlementMonth = absoluteMonth(state.year, state.month) + 1;
  const expiresAtMonth = status === "neutral" ? settlementMonth + 1 : null;
  const trade = MODELING_CONFIG.economy.trade;
  const incomeChange = projectedTradeIncomeChange(
    state, factionId, targetFactionId, status, expiresAtMonth, settlementMonth,
  );
  return Math.max(-trade.advisorMaxScoreAdjustment, Math.min(
    trade.advisorMaxScoreAdjustment,
    Math.round(incomeChange / trade.advisorGoldPerScorePoint),
  ));
}

type DiplomaticPreferenceAction = "hostility" | "breakAlliance" | "alliance" | "truce";

/** Return a bounded soft score for an already-legal diplomatic candidate. */
export function diplomacyPreferenceScore(
  state: GameState,
  factionId: FactionId,
  command: FactionActionCommand,
): number {
  const faction = state.factions[factionId];
  if (faction?.diplomaticPreferences === undefined || faction.diplomaticPreferences.length === 0) return 0;

  const action: DiplomaticPreferenceAction | null = command.type === "declareHostility" ? "hostility"
    : command.type === "breakAlliance" ? "breakAlliance"
      : command.type === "negotiate" ? command.objective : null;
  if (action === null) return 0;

  const preferenceRules = MODELING_CONFIG.diplomacy.preferences;
  let score = faction.diplomaticPreferences.reduce((total, preference) =>
    total + preferenceRules.scoreByPreference[preference][action], 0);

  if (action === "hostility" && faction.diplomaticPreferences.includes("opportunism")) {
    const targetFactionId = command.type === "declareHostility" ? command.targetFactionId : null;
    const ownTroops = Object.values(state.cities).reduce((total, city) =>
      total + (city.factionId === factionId ? city.troops : 0), 0);
    const targetTroops = targetFactionId === null ? 0 : Object.values(state.cities).reduce((total, city) =>
      total + (city.factionId === targetFactionId ? city.troops : 0), 0);
    const ratio = ownTroops / Math.max(1, targetTroops);
    score += Math.min(preferenceRules.maxOpportunityStrengthBonus,
      Math.max(0, Math.round((ratio - 1) * preferenceRules.opportunityStrengthRatioPerPoint)));
  }

  if ((action === "alliance" || action === "truce") && faction.diplomaticPreferences.includes("legitimacy")) {
    const targetFactionId = command.type === "negotiate" ? command.targetFactionId : null;
    const targetReputation = targetFactionId === null
      ? MODELING_CONFIG.diplomacy.reputation.neutral
      : state.factions[targetFactionId]?.reputation ?? MODELING_CONFIG.diplomacy.reputation.neutral;
    score += Math.max(-preferenceRules.maxPartnerReputationBonus, Math.min(
      preferenceRules.maxPartnerReputationBonus,
      Math.round((targetReputation - MODELING_CONFIG.diplomacy.reputation.neutral) / preferenceRules.partnerReputationDivisor),
    ));
  }

  return Math.max(-preferenceRules.maxScoreAdjustment, Math.min(preferenceRules.maxScoreAdjustment, score));
}

function boundedRationalityTemperature(
  state: GameState,
  factionId: FactionId,
  balanceConfig: AdvisorBalanceConfig = ADVISOR_BALANCE_CONFIG,
): number {
  return factionDecisionProfile(state, factionId, balanceConfig).policyTemperature;
}

function selectBoundedCandidate<T>(
  state: GameState,
  factionId: FactionId,
  salt: string,
  candidates: readonly ScoredCandidate<T>[],
  balanceConfig: AdvisorBalanceConfig = ADVISOR_BALANCE_CONFIG,
): T {
  if (candidates.length === 1) return candidates[0]!.item;
  const normalized = normalizeDecisionScores(candidates);
  const temperature = boundedRationalityTemperature(state, factionId, balanceConfig);
  return selectWithTemperature(decisionRng(state, factionId, salt), normalized, temperature).value;
}

export type AutomaticActionsPlan =
  | {
      readonly ok: true;
      readonly commands: readonly GameCommand[];
      readonly nextState: GameState;
      readonly nextRng: RngState;
    }
  | {
      readonly ok: false;
      readonly command: GameCommand;
      readonly error: DomainError;
    };

export interface MonthProgress {
  readonly aiPolicy: AiPolicy;
  readonly defensePolicy: DefensePolicy;
  readonly factionIndex: number;
  readonly remainingCities: readonly CityId[] | null;
  readonly marched: boolean;
  readonly marches?: number;
  readonly battleCommands: number;
  readonly advisorStage?: number;
  readonly proposedMarchTarget?: CityId;
  readonly delegateRemaining?: true;
}

export function beginMonthClose(aiPolicy: AiPolicy, defensePolicy: DefensePolicy, delegateRemaining?: true): MonthProgress {
  return { aiPolicy, defensePolicy, factionIndex: 0, remainingCities: null, marched: false, battleCommands: 0, ...(delegateRemaining ? { delegateRemaining } : {}) };
}

interface MonthCommand {
  readonly command: GameCommand;
  readonly progress: MonthProgress | null;
}

/** Selects the next command at a committed boundary. Null means play stops for player input or an ending. */
export function nextMonthCommand(
  state: GameState,
  progress: MonthProgress,
  balanceConfig: AdvisorBalanceConfig = ADVISOR_BALANCE_CONFIG,
  siegeRules = true,
  strategicDecisions = false,
  battlefieldRules = true,
): MonthCommand | null {
  if (state.pendingDecision != null) return null;
  if (state.phase === "battle" && state.battle !== null) {
    const { defenderFactionId, formation } = state.battle;
    const courtBattle = state.campaignRules.advisorCourt !== undefined && advisorActive(state);
    if (courtBattle && progress.defensePolicy === "player" && decisiveBattle(state, state.battle)
      && formation?.control !== "automatic") {
      if (formation?.control === "pending") return null;
      const command = nextPlayerBattleCommand(state) ?? nextOpponentBattleCommand(state, balanceConfig, battlefieldRules);
      return command === null ? null : { command, progress };
    }
    if (!courtBattle && progress.defensePolicy === "player" && defenderFactionId === state.playerFactionId && formation?.control !== "automatic") {
      if (formation?.control === "pending") return null;
      const command = nextPlayerBattleCommand(state) ?? nextOpponentBattleCommand(state, balanceConfig, battlefieldRules);
      return command === null ? null : { command, progress };
    }
    const command = nextAutomatedBattleCommand(state, progress.battleCommands, balanceConfig, battlefieldRules);
    return command === null ? null : {
      command,
      progress: { ...progress, battleCommands: progress.battleCommands + 1 },
    };
  }
  if (state.phase !== "strategy") return null;

  if (state.campaignRules.advisorCourt !== undefined && progress.factionIndex === 0 && progress.remainingCities === null) {
    const selected = nextCourtOrder(state, progress, balanceConfig, siegeRules, strategicDecisions, battlefieldRules);
    if (selected !== null) return selected;
  }
  if (state.campaignRules.advisorCourt === undefined && progress.factionIndex === 0
    && progress.remainingCities === null && state.campaignRules.strategyBriefing !== undefined) {
    const policy = defaultStrategyPolicy(state, state.playerFactionId);
    if (policy !== null) return { command: { type: "approveStrategyPolicy", policy }, progress };
  }
  const delegated = listDelegatedActions(state)[0];
  if (progress.factionIndex === 0 && progress.remainingCities === null && delegated !== undefined) {
    return { command: delegated, progress };
  }
  if (progress.aiPolicy === "passive") return { command: { type: "endTurn" }, progress: null };

  const factionIds = Object.values(state.factions).map((faction) => faction.id)
    .sort().filter((factionId) => factionId !== state.playerFactionId);
  let { factionIndex, remainingCities, marched } = progress;
  let marches = (progress.advisorStage ?? 0) < 4 && state.campaignRules.advisorCourt !== undefined
    ? 0
    : (progress.marches ?? (marched ? 1 : 0));
  const realm = state.campaignRules.strategy === "realm";
  const sharedStrategy = state.campaignRules.strategyBriefing === "lookahead";
  for (; factionIndex < factionIds.length; factionIndex += 1) {
    const factionId = factionIds[factionIndex]!;
    const aiState = { ...state, activeFactionId: factionId };
    const aiCityCount = Object.values(state.cities).filter((city) => city.factionId === factionId).length;
    const aiMarchLimit = realm
      ? (state.campaignRules.advisorCourt !== undefined
        ? (state.difficulty === "hard"
          ? (aiCityCount >= 8 ? 3 : aiCityCount >= 3 ? 2 : 1)
          : state.difficulty === "normal"
            ? (aiCityCount >= 5 ? 2 : 1)
            : 1)
        : 2)
      : 1;
    const prisonerAction = chooseAiPrisonerAction(aiState, factionId);
    if (prisonerAction !== null) {
      return {
        command: { type: "aiAction", factionId, command: prisonerAction },
        progress: {
          ...progress,
          ...(state.campaignRules.advisorCourt === undefined ? {} : { advisorStage: 4 }),
          factionIndex,
          remainingCities,
          marched,
          battleCommands: 0,
          ...(realm ? { marches } : {}),
        },
      };
    }
    const rewardAction = chooseRewardGeneralAction(aiState, factionId);
    if (rewardAction !== null) {
      return {
        command: { type: "aiAction", factionId, command: rewardAction },
        progress: {
          ...progress,
          ...(state.campaignRules.advisorCourt === undefined ? {} : { advisorStage: 4 }),
          factionIndex,
          remainingCities,
          marched,
          battleCommands: 0,
          ...(realm ? { marches } : {}),
        },
      };
    }
    const legal = listLegalCommands(aiState, factionId, siegeRules);
    const annexationPriority = aiState.annexationRulesVersion === 1
      ? chooseAiAnnexationPriorityAction(aiState, factionId, legal) : null;
    if (annexationPriority !== null) {
      return {
        command: { type: "aiAction", factionId, command: annexationPriority },
        progress: { ...progress, ...(state.campaignRules.advisorCourt === undefined ? {} : { advisorStage: 4 }),
          factionIndex, remainingCities, marched, battleCommands: 0, ...(realm ? { marches } : {}) },
      };
    }
    const antiHegemonyPriority = aiState.antiHegemonyRulesVersion === 1
      ? chooseAiAntiHegemonyPriorityAction(aiState, factionId, legal) : null;
    if (antiHegemonyPriority !== null) {
      return {
        command: { type: "aiAction", factionId, command: antiHegemonyPriority },
        progress: { ...progress, ...(state.campaignRules.advisorCourt === undefined ? {} : { advisorStage: 4 }),
          factionIndex, remainingCities, marched, battleCommands: 0, ...(realm ? { marches } : {}) },
      };
    }
    const diplomaticContractPriority = aiState.diplomaticContractRulesVersion === 1
      ? chooseAiDiplomaticContractResponse(aiState, factionId) : null;
    if (diplomaticContractPriority !== null) {
      return {
        command: { type: "aiAction", factionId, command: diplomaticContractPriority },
        progress: { ...progress, ...(state.campaignRules.advisorCourt === undefined ? {} : { advisorStage: 4 }),
          factionIndex, remainingCities, marched, battleCommands: 0, ...(realm ? { marches } : {}) },
      };
    }
    const coercionPriority = aiState.coercionRulesVersion === 1
      ? chooseAiCoercionPriorityAction(aiState, factionId, legal) : null;
    if (coercionPriority !== null) {
      return {
        command: { type: "aiAction", factionId, command: coercionPriority },
        progress: { ...progress, ...(state.campaignRules.advisorCourt === undefined ? {} : { advisorStage: 4 }),
          factionIndex, remainingCities, marched, battleCommands: 0, ...(realm ? { marches } : {}) },
      };
    }
    const cooperationPriority = aiState.cooperationRulesVersion === 1
      ? chooseAiCooperationPriorityAction(aiState, factionId, legal) : null;
    if (cooperationPriority !== null) {
      return {
        command: { type: "aiAction", factionId, command: cooperationPriority },
        progress: { ...progress, ...(state.campaignRules.advisorCourt === undefined ? {} : { advisorStage: 4 }),
          factionIndex, remainingCities: null, marched: cooperationPriority.type === "march" || marched, battleCommands: 0,
          ...(realm ? { marches: marches + Number(cooperationPriority.type === "march") } : {}) },
      };
    }
    const supportPriority = aiState.supportContractsRulesVersion === 1
      ? chooseAiSupportPriorityAction(aiState, factionId) : null;
    if (supportPriority !== null) {
      return {
        command: { type: "aiAction", factionId, command: supportPriority },
        progress: { ...progress, ...(state.campaignRules.advisorCourt === undefined ? {} : { advisorStage: 4 }),
          factionIndex, remainingCities, marched, battleCommands: 0, ...(realm ? { marches } : {}) },
      };
    }
    const cityIds = remainingCities ?? Object.values(state.cities)
      .filter((city) => city.factionId === factionId)
      .map((city) => city.id)
      .sort();
    for (const [index, cityId] of cityIds.entries()) {
      const eligible = realm && marches >= aiMarchLimit ? legal.filter((command) => command.type !== "march") : legal;
      const action = chooseAiCityAction(aiState, factionId, cityId, eligible, balanceConfig, battlefieldRules);
      if (action === null || (action.type === "march" ? marches >= aiMarchLimit : sharedStrategy)) continue;
      return {
        command: { type: "aiAction", factionId, command: flankOrders(aiState, action) },
        progress: {
          ...progress, ...(state.campaignRules.advisorCourt === undefined ? {} : { advisorStage: 4 }), factionIndex, remainingCities: cityIds.slice(index + 1),
          marched: marched || action.type === "march", battleCommands: 0,
          ...(realm ? { marches: marches + Number(action.type === "march") } : {}),
        },
      };
    }
    if (sharedStrategy && state.campaignRules.advisorStyles !== undefined) {
      const action = chooseAiDiplomacyAction(aiState, factionId, legal, balanceConfig);
      if (action !== null) return {
        command: { type: "aiAction", factionId, command: action },
        progress: { ...progress, ...(state.campaignRules.advisorCourt === undefined ? {} : { advisorStage: 4 }), factionIndex, remainingCities: [], marched, marches, battleCommands: 0 },
      };
    }
    if (sharedStrategy) {
      const assessments = assessStrategyPolicies(aiState, factionId, balanceConfig);
      const policy = assessments.length > 0
        ? selectBoundedCandidate(aiState, factionId, "ai-policy", assessments.map((entry) => ({ item: entry.policy, score: entry.score })), balanceConfig)
        : defaultStrategyPolicy(aiState, factionId);
      if (policy !== null) return {
        command: { type: "aiAction", factionId, command: { type: "approveStrategyPolicy", policy } },
        progress: { ...progress, ...(state.campaignRules.advisorCourt === undefined ? {} : { advisorStage: 4 }), factionIndex, remainingCities: [], marched, marches, battleCommands: 0 },
      };
    }
    const diplomacy = chooseAiDiplomacyAction(aiState, factionId, legal, balanceConfig);
    remainingCities = null;
    marched = false;
    marches = 0;
    if (diplomacy !== null) {
      return {
        command: { type: "aiAction", factionId, command: diplomacy },
        progress: { ...progress, ...(state.campaignRules.advisorCourt === undefined ? {} : { advisorStage: 4 }), factionIndex: factionIndex + 1, remainingCities, marched, battleCommands: 0, ...(realm ? { marches } : {}) },
      };
    }
    const supportRequest = aiState.supportContractsRulesVersion === 1
      ? chooseAiSupportRequest(aiState, factionId) : null;
    if (supportRequest !== null) {
      return {
        command: { type: "aiAction", factionId, command: supportRequest },
        progress: { ...progress, ...(state.campaignRules.advisorCourt === undefined ? {} : { advisorStage: 4 }),
          factionIndex: factionIndex + 1, remainingCities: null, marched: false, battleCommands: 0, ...(realm ? { marches: 0 } : {}) },
      };
    }
  }
  return { command: { type: "endTurn" }, progress: null };
}

function nextCourtOrder(
  state: GameState,
  progress: MonthProgress,
  balanceConfig: AdvisorBalanceConfig = ADVISOR_BALANCE_CONFIG,
  siegeRules = true,
  strategicDecisions = false,
  battlefieldRules = true,
): MonthCommand | null {
  const player = state.playerFactionId;
  const first = progress.advisorStage ?? 0;
  if (first >= 4) return null;
  if (!advisorActive(state)) {
    if (progress.delegateRemaining && first === 0 && planStrategyPolicy(state, player, "stabilize", true, true, balanceConfig).commands.length > 0) {
      return { command: { type: "delegateRemaining", policy: "stabilize" }, progress: { ...progress, advisorStage: 4, marches: 0 } };
    }
    return null;
  }
  const directive = courtDirectiveFor(state, player);
  const rememberedCityId = recaptureTarget(state)?.cityId;
  const available = listLegalCommands(state, player, siegeRules);
  const legal = directive === undefined ? available : available.filter((order) => courtDirectiveAllows(state, order));
  const ask = canAskAdvisorDecision(state) && progress.defensePolicy === "player";
  const decisionProfile = factionDecisionProfile(state, player, balanceConfig);
  const ownCityCount = Object.values(state.cities).filter((city) => city.factionId === player).length;
  // One march is the reckless baseline. A second march is the planned siege. A third front
  // stalls a deep advisor, so lookahead never opens more than two.
  const playerMarchLimit = state.campaignRules.strategy === "realm"
    ? (decisionProfile.lookaheadDepth >= 2 && ownCityCount >= 6 ? 2 : 1)
    : 1;
  const playerMarches = first === 1 ? (progress.marches ?? 0) : 0;

  for (let stage = first; stage < 4; stage += 1) {
    let order: AdvisorDecisionOrder | undefined;
    let alternative: AdvisorDecisionOrder | undefined;
    let major = false;
    let stayInStage = false;
    let nextMarches = 0;
    let defenseChoice = false;

    if (stage === 0) {
      const defense = strategicDecisions && ask ? defendCourtFront(state, legal, balanceConfig) : undefined;
      if (defense !== undefined) {
        ({ order, alternative } = defense);
        major = true;
        defenseChoice = true;
      } else {
        const diplomatic = chooseAiDiplomacyAction(state, player, legal, balanceConfig);
        if (diplomatic?.type === "declareHostility" || diplomatic?.type === "breakAlliance" || diplomatic?.type === "negotiate") {
          order = diplomatic;
          major = true;
        }
      }
    } else if (stage === 1) {
      const cities = Object.values(state.cities).filter((city) => city.factionId === player && city.delegationPolicy !== null);
      const marchCandidates = cities.flatMap((city) => {
        const best = selectMarch(state, player, city.id, legal, balanceConfig, battlefieldRules);
        if (best === undefined || best.targetCityId === progress.proposedMarchTarget) return [];
        const target = state.cities[best.targetCityId]!;
        const capitalBonus = state.factions[target.factionId]?.capitalCityId === target.id ? 0.5 : 0;
        const focusBonus = directive?.rivalFactionId === target.factionId ? 0.45 : 0;
        const terrainFactor = assessMarchBattlefield(state, best.sourceCityId, best.targetCityId, battlefieldRules).defenseFactor;
        const score = best.troops / (Math.max(1_000, target.troops) * terrainFactor) + capitalBonus + focusBonus + (target.id === rememberedCityId ? 0.3 : 0);
        return [{ item: best, score }];
      }).sort((a, b) => b.score - a.score || a.item.targetCityId.localeCompare(b.item.targetCityId));
      const selected = marchCandidates.length === 0
        ? undefined
        : selectBoundedCandidate(state, player, `player-march-${playerMarches}`, marchCandidates, balanceConfig);
      if (selected !== undefined) {
        const planned = flankOrders(state, selected);
        if (planned.type === "march") order = planned;
        major = requiresMarchApproval(state, selected);
        if (strategicDecisions && major && progress.defensePolicy === "player") {
          const targetOwner = state.cities[selected.targetCityId]!.factionId;
          const otherHostile = Object.values(state.factions).find((other) =>
            other.id !== player && other.id !== targetOwner
            && relationBetween(state.diplomacy, player, other.id) === "hostile"
            && Object.values(state.cities).some((c) => c.factionId === other.id));
          alternative = (otherHostile === undefined ? undefined : courtTruce(state, legal, otherHostile.id))
            ?? courtReinforcements(state, selected.sourceCityId, balanceConfig);
        }
        if (playerMarches + 1 < playerMarchLimit) {
          stayInStage = true;
          nextMarches = playerMarches + 1;
        }
      }
    } else if (stage === 2) {
      const reward = chooseRewardGeneralAction(state, player);
      if (reward !== null) {
        return { command: reward, progress: { ...progress, advisorStage: stage, marches: 0, battleCommands: 0 } };
      }
      order = selectAdvisorRecruitment(state, player, legal);
      if (order?.type === "recruitGeneral") {
        const stats = state.generals[order.generalId]!.stats;
        major = Math.max(stats.intellect, stats.might, stats.charisma) >= 88;
        if (major && order.offer !== undefined && state.factions[player]!.gold >= 600) {
          alternative = { ...order, offer: { ...order.offer, terms: "honors" } };
        }
      }
    } else {
      const assessments = assessStrategyPolicies(state, player, balanceConfig);
      const [best, second] = assessments;
      if (ask && best !== undefined && second !== undefined && Math.abs(best.score - second.score) <= Math.max(1, Math.abs(best.score) * 0.004)) {
        order = { type: "approveStrategyPolicy", policy: best.policy };
        alternative = { type: "approveStrategyPolicy", policy: second.policy };
        major = true;
      } else if (assessments.length > 0) {
        const selectedPolicy = selectBoundedCandidate(
          state,
          player,
          "advisor-policy",
          assessments.map((entry) => ({ item: entry.policy, score: entry.score })),
          balanceConfig,
        );
        order = { type: "approveStrategyPolicy", policy: selectedPolicy };
      }
    }
    if (order === undefined) continue;
    const askAboutMarch = progress.defensePolicy === "player" && requiresMarchApproval(state, order);
    const choices = strategicDecisions && major && (ask || askAboutMarch)
      ? advisorDecisionOptions(state, player, legal, order, alternative)
      : undefined;
    const command: GameCommand = major && (ask || askAboutMarch)
      ? { type: "proposeAdvisorDecision", order, ...(alternative === undefined ? {} : { alternative }),
        ...(choices === undefined || choices.length < 2 ? {} : { choices }) }
      : directive === undefined ? order : { type: "executeAdvisorOrder", order };
    return {
      command,
      progress: {
        ...progress,
        advisorStage: defenseChoice ? 2 : stayInStage ? stage : stage + 1,
        marches: stayInStage ? nextMarches : 0,
        ...(askAboutMarch && order.type === "march" ? { proposedMarchTarget: order.targetCityId } : {}),
        battleCommands: 0,
      },
    };
  }
  return null;
}

type TruceOrder = Extract<AdvisorDecisionOrder, { type: "negotiate" }>;

function courtTruce(state: GameState, legal: readonly GameCommand[], factionId: FactionId): TruceOrder | undefined {
  if (diplomacyRetryOnCooldown(state, state.playerFactionId, factionId, "truce")) return undefined;
  const truce = legal.find((command): command is TruceOrder =>
    command.type === "negotiate" && command.objective === "truce" && command.targetFactionId === factionId);
  if (truce === undefined || (estimateDiplomacySuccessChance(state, factionId, "truce") ?? 0) < 40) return undefined;
  return truce;
}

function courtReinforcements(state: GameState, cityId: CityId, balanceConfig: AdvisorBalanceConfig): AdvisorDecisionOrder | undefined {
  const plan = planStrategyPolicy(state, state.playerFactionId, "muster", false, true, balanceConfig);
  const troops = state.cities[cityId]!.troops;
  return (plan.nextState.cities[cityId]?.troops ?? 0) - troops >= 1_000
    ? { type: "approveStrategyPolicy", policy: "muster" }
    : undefined;
}

function advisorDecisionOptions(
  state: GameState,
  factionId: FactionId,
  legal: readonly GameCommand[],
  order: AdvisorDecisionOrder,
  alternative: AdvisorDecisionOrder | undefined,
): readonly AdvisorDecisionOption[] | undefined {
  const candidates: AdvisorDecisionOption[] = [];
  const keyFor = (command: AdvisorDecisionOrder): string => {
    switch (command.type) {
      case "march": return `${command.type}-${command.targetCityId}-${command.troops}`;
      case "requestSupport": return `${command.type}-${command.providerFactionId}-${command.gold}-${command.food}-${command.strategicTargetFactionId ?? ""}`;
      case "requestCooperation": return `${command.type}-${command.providerFactionId}-${command.targetFactionId}-${command.requesterTargetCityId}`;
      case "transportTroops": return `${command.type}-${command.sourceCityId}-${command.targetCityId}-${command.count}`;
      case "negotiate": return `${command.type}-${command.objective}-${command.targetFactionId}`;
      case "breakAlliance":
      case "declareHostility": return `${command.type}-${command.targetFactionId}`;
      case "recruitGeneral": return `${command.type}-${command.generalId}-${command.offer?.terms ?? "standard"}`;
      case "approveStrategyPolicy": return `${command.type}-${command.policy}`;
    }
  };
  const kindFor = (command: AdvisorDecisionOrder): AdvisorDecisionOption["kind"] => {
    if (command.type === "march") return "solo";
    if (command.type === "requestSupport") return "support";
    if (command.type === "requestCooperation") return "cooperation";
    if (command.type === "transportTroops" || command.type === "approveStrategyPolicy" && command.policy === "muster") return "defense";
    if (command.type === "negotiate" && command.objective === "truce") return "truce";
    return "other";
  };
  const add = (candidate: AdvisorDecisionOrder | undefined) => {
    if (candidate === undefined || candidates.some((option) => JSON.stringify(option.order) === JSON.stringify(candidate))) return;
    const kind = kindFor(candidate);
    candidates.push({ id: `${kind}-${keyFor(candidate)}`, kind, order: candidate });
  };

  add(order);
  const marchTargetFactionId = order.type === "march" ? state.cities[order.targetCityId]?.factionId : undefined;
  if (alternative !== undefined && !(order.type === "march" && alternative.type === "negotiate" && alternative.objective === "truce" && alternative.targetFactionId === marchTargetFactionId)) {
    add(alternative);
  }

  const support = chooseAiSupportRequest(state, factionId);
  if (support !== null) add(support as AdvisorDecisionOrder);

  if (state.cooperationRulesVersion === 1 && !state.factions[factionId]?.diplomacyUsedThisTurn
    && (state.factions[factionId]?.gold ?? 0) >= 200) {
    const active = (state.cooperationOperations ?? []).filter((operation) => operation.status === "pending" || operation.status === "accepted");
    const marches = legal.filter((command): command is Extract<GameCommand, { type: "march" }> => command.type === "march");
    const partners = Object.values(state.factions).filter((partner) => partner.id !== factionId
      && relationBetween(state.diplomacy, factionId, partner.id) === "allied"
      && partner.capitalCityId != null && !partner.diplomacyUsedThisTurn
      && !active.some((operation) => operation.requesterFactionId === factionId || operation.providerFactionId === factionId
        || operation.requesterFactionId === partner.id || operation.providerFactionId === partner.id))
      .sort((left, right) => left.id.localeCompare(right.id));
    for (const partner of partners) {
      const partnerCapital = state.cities[partner.capitalCityId!];
      if (partnerCapital?.actionPoints !== undefined && partnerCapital.actionPoints < 3) continue;
      const partnerCommands = listLegalCommands({ ...state, activeFactionId: partner.id }, partner.id);
      for (const march of marches) {
        const targetFactionId = state.cities[march.targetCityId]?.factionId;
        if (targetFactionId === undefined || relationBetween(state.diplomacy, partner.id, targetFactionId) !== "hostile") continue;
        const otherFront = partnerCommands.some((command) => command.type === "march"
          && command.targetCityId !== march.targetCityId && state.cities[command.targetCityId]?.factionId === targetFactionId);
        if (!otherFront) continue;
        const operationId = `advisor-coop-${factionId}-${partner.id}-${targetFactionId}-${march.targetCityId}-${absoluteMonth(state.year, state.month)}`;
        if ((state.cooperationOperations ?? []).some((operation) => operation.operationId === operationId)) continue;
        add({ type: "requestCooperation", operationId, providerFactionId: partner.id,
          targetFactionId, requesterTargetCityId: march.targetCityId });
        break;
      }
      if (candidates.length >= 4) break;
    }
  }

  const front = Object.values(state.cities).filter((city) => city.factionId === factionId)
    .filter((city) => cityFrontPressure(state, city) >= Math.max(3_000, city.troops * 0.9))
    .sort((left, right) => cityFrontPressure(state, right) - cityFrontPressure(state, left) || left.id.localeCompare(right.id))[0];
  if (front !== undefined) {
    const reinforcement = legal.filter((command): command is Extract<GameCommand, { type: "transportTroops" }> =>
      command.type === "transportTroops" && command.targetCityId === front.id)
      .sort((left, right) => right.count - left.count || left.sourceCityId.localeCompare(right.sourceCityId))[0];
    if (reinforcement !== undefined) add(reinforcement);
  }

  const truceTargets = Object.values(state.factions).filter((target) => target.id !== factionId
    && relationBetween(state.diplomacy, factionId, target.id) === "hostile")
    .sort((left, right) => left.id.localeCompare(right.id));
  for (const target of truceTargets) {
    const truce = courtTruce(state, legal, target.id);
    if (truce !== undefined) {
      add(truce);
      break;
    }
  }

  if (candidates.length < 2) return undefined;
  return candidates.slice(0, 4);
}

function defendCourtFront(state: GameState, legal: readonly GameCommand[], balanceConfig: AdvisorBalanceConfig):
  { order: AdvisorDecisionOrder; alternative: AdvisorDecisionOrder } | undefined {
  const player = state.playerFactionId;
  const owned = Object.values(state.cities).filter((city) => city.factionId === player);
  const capital = state.factions[player]?.capitalCityId;
  const front = owned
    .filter((city) => (city.id === capital || owned.length <= 3) && cityFrontPressure(state, city) >= Math.max(4_000, city.troops * 1.25))
    .sort((left, right) => Number(right.id === capital) - Number(left.id === capital)
      || left.troops - right.troops || left.id.localeCompare(right.id))[0];
  if (front === undefined) return undefined;
  const rival = front.adjacentCityIds.map((id) => state.cities[id]!).filter((city) => hostile(state, player, city.factionId))
    .sort((left, right) => right.troops - left.troops || left.id.localeCompare(right.id))[0];
  if (rival === undefined) return undefined;
  const truce = courtTruce(state, legal, rival.factionId);
  const reinforce = courtReinforcements(state, front.id, balanceConfig);
  if (truce === undefined || reinforce === undefined) return undefined;
  const prefersDiplomacy = courtDirectiveFor(state, player)?.objective === "isolate" || advisorProfile(state, player).diplomacy > 1.1;
  return prefersDiplomacy ? { order: truce, alternative: reinforce } : { order: reinforce, alternative: truce };
}

function selectAdvisorRecruitment(state: GameState, factionId: FactionId, legal: readonly GameCommand[]) {
  const list = legal.filter((action): action is Extract<AdvisorDecisionOrder, { type: "recruitGeneral" }> =>
    action.type === "recruitGeneral" && state.cities[action.cityId]?.delegationPolicy !== null);
  const quality = (id: string) => {
    const { might, intellect, charisma } = state.generals[id]!.stats;
    return Math.max(might, intellect, charisma);
  };
  const profile = advisorProfile(state, factionId);
  const recruit = list.filter(({ generalId }) => quality(generalId) * profile.personnel >= 78)
    .sort((a, b) => quality(b.generalId) - quality(a.generalId) || a.generalId.localeCompare(b.generalId))[0];
  if (recruit === undefined) return undefined;
  const envoy = Object.values(state.generals).filter((general) => general.cityId === recruit.cityId
    && general.factionId === factionId && isGeneralActive(general) && !general.actedThisTurn).sort((a, b) => b.stats.charisma - a.stats.charisma || a.id.localeCompare(b.id))[0];
  return envoy === undefined ? recruit : { ...recruit, offer: { envoyId: envoy.id, terms: "standard" as const } };
}

export function nextPlayerBattleCommand(state: GameState): GameCommand | null {
  if (state.phase !== "battle" || state.battle?.activeFactionId !== state.playerFactionId
    || state.battle.formation?.control === "pending") return null;
  const legal = listLegalCommands(state, state.playerFactionId);
  return legal.length > 0 && !legal.some(isUnitBattleAction) ? { type: "endBattleTurn" } : null;
}

export function nextOpponentBattleCommand(
  state: GameState,
  balanceConfig: AdvisorBalanceConfig = ADVISOR_BALANCE_CONFIG,
  battlefieldRules = true,
): GameCommand | null {
  if (state.phase !== "battle" || state.battle === null) return null;
  const factionId = state.battle.activeFactionId;
  if (factionId === state.playerFactionId || state.battle.formation?.control === "pending") return null;
  if (state.battle.formation !== undefined) return chooseFormationCommand(state, factionId, balanceConfig, battlefieldRules);
  const legal = listLegalCommands(state, factionId);
  const hasActed = Object.values(state.battle.units).some((unit) => unit.factionId === factionId && unit.actedThisRound);
  return hasActed ? { type: "endBattleTurn" } : chooseAutomaticBattleCommand(state, factionId, legal, 0);
}

export function nextRequestedAutoBattleCommand(
  state: GameState,
  balanceConfig: AdvisorBalanceConfig = ADVISOR_BALANCE_CONFIG,
  battlefieldRules = true,
): GameCommand | null {
  return state.battle?.formation?.control === "automatic"
    ? nextAutomatedBattleCommand(state, 0, balanceConfig, battlefieldRules)
    : null;
}

function flankOrders(state: GameState, action: FactionActionCommand): FactionActionCommand {
  if (state.campaignRules.tactics === undefined || action.type !== "march" || action.troops < 4_000) return action;
  const officers = Object.values(state.generals).filter((general) => general.id !== action.generalId
    && general.cityId === action.sourceCityId && general.factionId === state.activeFactionId && isGeneralActive(general) && !general.actedThisTurn)
    .sort((a, b) => b.stats.might - a.stats.might || a.id.localeCompare(b.id)).slice(0, action.troops >= 9_000 ? 2 : 1);
  const share = Math.floor(action.troops / (officers.length + 1) / 1_000) * 1_000;
  return officers.length === 0 ? action : { ...action, wings: officers.map(({ id }) => ({ generalId: id, troops: share })) };
}

function chooseFormationCommand(
  state: GameState,
  factionId: FactionId,
  balanceConfig: AdvisorBalanceConfig = ADVISOR_BALANCE_CONFIG,
  battlefieldRules = true,
): GameCommand {
  const battle = state.battle!;
  const formation = battle.formation!;
  const objective = findVictoryObjective(formation) ?? formation.objective;
  const legal = listLegalCommands(state, factionId);
  const skill = factionDecisionProfile(state, factionId, balanceConfig).tacticalSkill;
  const isAttacker = factionId === battle.attackerFactionId;
  // Deterministic clock pressure. Formation sieges end at round 12, so an attacker that keeps
  // skirmishing instead of pressing the castle runs out of time. Pressure ramps from round 3
  // and linearly shifts evaluation toward the victory hex and the stronghold garrison.
  const clockPressure = isAttacker ? Math.max(0, Math.min(1, (battle.round - 3) / 9)) : 0;
  // Better advisors convert the clock into deliberate assault; weaker ones still dawdle and time out,
  // which keeps intellect differentiation instead of making every band equally lethal.
  const roundPressure = clockPressure * skill;

  const ownUnits = Object.values(battle.units).filter((unit) => unit.factionId === factionId && unit.troops > 0 && unit.morale > 0);
  const enemies = Object.values(battle.units).filter((unit) => unit.factionId !== factionId && unit.troops > 0 && unit.morale > 0);
  const ownTroops = ownUnits.reduce((sum, unit) => sum + unit.troops, 0);
  const enemyTroops = enemies.reduce((sum, unit) => sum + unit.troops, 0);
  const objectiveTaken = ownUnits.some((unit) => hexDistance(unit.position, objective) === 0);

  if (factionId === battle.attackerFactionId && battle.round >= 8 && !objectiveTaken
    && ownTroops < enemyTroops * 0.18
    && legal.some((candidate) => candidate.type === "retreatBattle")) {
    return { type: "retreatBattle" };
  }

  const archetypesActive = battlefieldArchetypesEnabled(state, battlefieldRules);
  const crossingActive = crossingArchetypeActive(state, battlefieldRules);
  const fortressActive = fortressArchetypeActive(state, battlefieldRules);
  const fortified = formation.stronghold !== undefined;
  const isPassBattle = archetypesActive && formation.kind === "mountain";
  const isCrossingBattle = crossingActive && formation.kind === "crossing";
  const isFortressBattle = fortressActive && formation.kind === "fortress";
  const isChokepointOutpostBattle = isPassBattle || isCrossingBattle || isFortressBattle;
  const tileByKey = new Map(battle.tiles.map((tile) => [coordinateKey(tile.position), tile.terrain]));
  const rawMoves = legal.filter((candidate): candidate is Extract<GameCommand, { type: "moveBattleUnit" }> =>
    candidate.type === "moveBattleUnit");
  const objectiveMove = factionId === battle.attackerFactionId && !objectiveTaken
    ? findBattleObjectiveMove(battle, rawMoves)
    : undefined;
  const occupiedKeys = new Set(
    [...ownUnits, ...enemies].map((unit) => coordinateKey(unit.position)),
  );
  const openObjectiveRing = battle.tiles
    .filter((tile) => hexDistance(tile.position, objective) === 1
      && tile.terrain !== "river"
      && (!archetypesActive || Number.isFinite(battleTerrainMovementCost(tile.terrain, fortified)))
      && !occupiedKeys.has(coordinateKey(tile.position)))
    .map((tile) => tile.position);
  const attackerAdjacentToObjective = ownUnits.some((unit) => hexDistance(unit.position, objective) <= 1);
  const attackerAdvanceDist = ownUnits.length === 0 ? 0 : Math.min(...ownUnits.map((unit) => hexDistance(unit.position, objective)));
  const passGateDefender = isChokepointOutpostBattle && factionId === battle.attackerFactionId
    ? enemies.find((enemy) => isTacticalOutpost(formation, enemy.position))
    : undefined;
  const defenderCastleHeld = factionId === battle.defenderFactionId
    && ownUnits.some((ally) => hexDistance(ally.position, objective) === 0);
  const effectiveTargetCost = (unit: (typeof enemies)[number]): number => {
    const distToObj = hexDistance(unit.position, objective);
    if (passGateDefender !== undefined && unit.generalId === passGateDefender.generalId && !attackerAdjacentToObjective) {
      return unit.troops - 1_600 - roundPressure * 1_400;
    }
    if (skill >= 0.50 && factionId === battle.attackerFactionId) {
      if (distToObj === 0) {
        // High-tier strategists pivot the entire army cleanly onto the objective once threatened.
        const ringBonus = skill >= 0.82 && attackerAdjacentToObjective ? 2_200 : attackerAdjacentToObjective ? 600 : 0;
        // Late-round pressure makes the stronghold garrison the primary target, not a distraction.
        return unit.troops * (skill >= 0.82 ? 1.00 : 1.25) - ringBonus - roundPressure * 2_500;
      }
      const blockerPenalty = distToObj <= 1 && !attackerAdjacentToObjective
        && hexDistance(unit.position, ownUnits[0]!.position) <= attackerAdvanceDist ? 400 : 1_800;
      const terrain = tileByKey.get(coordinateKey(unit.position));
      const terrainFactor = terrain === "fort" ? 1.35 : 1.00;
      return unit.troops * terrainFactor + blockerPenalty + distToObj * 400;
    }
    return unit.troops + distToObj * 900;
  };
  const primaryTarget = [...enemies].sort((a, b) =>
    effectiveTargetCost(a) - effectiveTargetCost(b)
    || a.generalId.localeCompare(b.generalId))[0];
  const primaryOnObjective = primaryTarget !== undefined && hexDistance(primaryTarget.position, objective) === 0;

  const moveCandidates = rawMoves.flatMap((candidate) => {
    const unit = battle.units[candidate.generalId]!;
    if (hexDistance(unit.position, objective) === 0) return [];
    const stronghold = formation.stronghold;
    if (factionId === battle.defenderFactionId && stronghold !== undefined
      && hexDistance(unit.position, stronghold) === 0 && hexDistance(stronghold, objective) <= 2) return [];
    // A defender already holding the mountain pass gate, river bridgehead, or fortress barbican holds the line while the castle stands.
    if (isChokepointOutpostBattle && factionId === battle.defenderFactionId && defenderCastleHeld
      && isTacticalOutpost(formation, unit.position)) return [];
    // Crossing and fortress defenders hold the fortified bank/walls instead of wading into river/moat or sallying onto open plains while the castle holds.
    if ((isCrossingBattle || isFortressBattle) && factionId === battle.defenderFactionId && defenderCastleHeld
      && (tileByKey.get(coordinateKey(candidate.destination)) === "river" || (isFortressBattle && candidate.destination.q < 4))) return [];
    // Fortress bastion defenders keep their fort ramparts unless moving to seal an open barbican gate.
    if (isFortressBattle && factionId === battle.defenderFactionId && defenderCastleHeld
      && tileByKey.get(coordinateKey(unit.position)) === "fort"
      && !isTacticalOutpost(formation, candidate.destination)) return [];

    if (factionId === battle.attackerFactionId && hexDistance(candidate.destination, objective) === 0) {
      return [{ candidate, score: 4_500 + skill * 2_000 + roundPressure * 3_000 }];
    }

    const distance = (position: typeof objective) => objectiveTaken
      ? Math.min(...enemies.map((enemy) => hexDistance(position, enemy.position)))
      : hexDistance(position, objective);
    const remaining = distance(candidate.destination);
    const gain = distance(unit.position) - remaining;
    // Defenders with tactical skill hold a tight perimeter around the castle instead of charging out onto plains.
    if (factionId === battle.defenderFactionId && remaining > 2 && hexDistance(unit.position, objective) <= 2) {
      return [];
    }
    // Non-stronghold defenders proactively seal a vacant mountain pass gate, river bridgehead, or fortress barbican before skirmishing.
    if (isChokepointOutpostBattle && factionId === battle.defenderFactionId && defenderCastleHeld && remaining <= 2
      && isTacticalOutpost(formation, candidate.destination)) {
      const attackersWestOfGate = enemies.every((enemy) => enemy.position.q <= candidate.destination.q);
      return [{ candidate, score: (attackersWestOfGate ? 3_600 : 360) + skill * 800 + unit.troops / 1_000 }];
    }
    const enemyDistBefore = enemies.length === 0 ? 0 : Math.min(...enemies.map((enemy) => hexDistance(unit.position, enemy.position)));
    const enemyDistAfter = enemies.length === 0 ? 0 : Math.min(...enemies.map((enemy) => hexDistance(candidate.destination, enemy.position)));
    const enemyGain = enemyDistBefore - enemyDistAfter;
    const ringGain = factionId === battle.attackerFactionId && skill >= 0.60 && !objectiveTaken
      && hexDistance(unit.position, objective) > 1 && openObjectiveRing.length > 0
      ? Math.min(...openObjectiveRing.map((hex) => hexDistance(unit.position, hex)))
        - Math.min(...openObjectiveRing.map((hex) => hexDistance(candidate.destination, hex)))
      : 0;
    const otherAllies = ownUnits.filter((ally) => ally.generalId !== unit.generalId);
    const spreadBonus = factionId === battle.attackerFactionId && skill >= 0.60 && otherAllies.length > 0
      ? Math.min(2, Math.min(...otherAllies.map((ally) => hexDistance(candidate.destination, ally.position)))) * (18 * skill)
      : 0;
    const pathBonus = objectiveMove !== undefined && JSON.stringify(objectiveMove) === JSON.stringify(candidate) ? 45 + skill * 40 : 0;
    const outpostBonus = isTacticalOutpost(formation, candidate.destination) ? 20 + skill * 25 : 0;
    const terrain = tileByKey.get(coordinateKey(candidate.destination));
    const terrainBonus = (terrain === "fort" ? 30 : terrain === "forest" ? 15 : terrain === "river" ? -25 : 0) * skill;

    let flankBonus = 0;
    const flankTarget = (skill >= 0.65 && factionId === battle.attackerFactionId && enemies.some((e) => hexDistance(e.position, objective) === 0) && hexDistance(candidate.destination, objective) === 1)
      ? enemies.find((e) => hexDistance(e.position, objective) === 0)
      : primaryTarget;
    if (skill >= 0.55 && factionId === battle.attackerFactionId && flankTarget !== undefined
      && hexDistance(candidate.destination, flankTarget.position) === 1) {
      const beforeEnv = analyzeEnvelopment(battle, flankTarget.position, factionId);
      const movedBattle: BattleState = {
        ...battle,
        units: { ...battle.units, [unit.generalId]: { ...unit, position: candidate.destination } },
      };
      const afterEnv = analyzeEnvelopment(movedBattle, flankTarget.position, factionId);
      if (afterEnv.directions > beforeEnv.directions) {
        flankBonus = (afterEnv.kind === "surround" ? 950 : afterEnv.kind === "flank" ? 500 : 180) * skill;
      }
    }
    const gateApproachBonus = passGateDefender !== undefined && !attackerAdjacentToObjective
      && hexDistance(candidate.destination, passGateDefender.position) === 1
      ? 140 + skill * 80
      : 0;
    // Attackers caught on river tiles in a crossing battle push off the water onto the east bank.
    const unitOnRiver = tileByKey.get(coordinateKey(unit.position)) === "river";
    const bankLandingBonus = isCrossingBattle && factionId === battle.attackerFactionId
      && unitOnRiver && terrain !== "river" && candidate.destination.q > unit.position.q
      ? 220 + skill * 120
      : 0;

    if (gain < 1 && ringGain < 1 && pathBonus === 0 && flankBonus === 0 && gateApproachBonus === 0 && bankLandingBonus === 0
      && !((skill >= 0.55 || passGateDefender !== undefined) && factionId === battle.attackerFactionId && enemyGain >= 1)) {
      return [];
    }
    const effectiveGain = Math.max(gain, ringGain * 0.9);
    // Late rounds make advancing on the castle urgent; standing and skirmishing loses the clock.
    const advanceUrgency = factionId === battle.attackerFactionId
      ? (0.5 + 0.65 * skill) * (1 + roundPressure)
      : 0.8;
    const score = (effectiveGain * 110 + enemyGain * (65 * skill) + spreadBonus - remaining * 12 + pathBonus + outpostBonus + terrainBonus + flankBonus + gateApproachBonus + bankLandingBonus)
      * advanceUrgency + unit.troops / 1_000;
    return [{ candidate, score }];
  });

  const canAdvanceToEngage = new Set(
    moveCandidates.filter((entry) => entry.score >= 115).map((entry) => entry.candidate.generalId),
  );

  const offensiveOptions = legal.flatMap<{ readonly candidate: GameCommand; readonly score: number }>((candidate) => {
    if (candidate.type === "attackBattleUnit") {
      const attacker = battle.units[candidate.attackerGeneralId]!;
      const target = battle.units[candidate.targetGeneralId]!;
      const damage = estimateBattleAttackCasualties(state, candidate.attackerGeneralId, candidate.targetGeneralId, false, battlefieldRules);
      const expectedDamage = damage === null ? 0 : (damage.minimum + damage.maximum) / 2;
      const focusBonus = skill >= 0.60 && primaryTarget?.generalId === target.generalId ? 2_200 * skill : 0;
      const gateBreachBonus = passGateDefender !== undefined && !attackerAdjacentToObjective && target.generalId === passGateDefender.generalId
        ? 1_200 + skill * 600 + roundPressure * 1_200
        : 0;
      // Holding the victory hex wins the siege. Higher skill presses that hex harder
      // and still receives the flank and focus bonuses below.
      // As the round clock runs down the objective and stronghold garrison weigh more,
      // so even a cautious advisor commits instead of timing out.
      const objectivePriority = hexDistance(target.position, objective) === 0
        ? 3_200 + skill * 800 + roundPressure * 2_400
        : isTacticalOutpost(formation, target.position)
          ? 250 + skill * 250
          : (primaryOnObjective && hexDistance(target.position, objective) <= 1 ? roundPressure * 900 : 0);
      const collapseBonus = (target.morale < 40 || expectedDamage >= target.troops * 0.85) ? skill * 1_500 : 0;
      const envelopment = skill >= 0.55 ? analyzeEnvelopment(battle, target.position, factionId) : { kind: "none" as const };
      const envelopmentBonus = envelopment.kind === "surround" ? 900 * skill : envelopment.kind === "flank" ? 450 * skill : 0;
      const unfavorableTrade = skill >= 0.65 && roundPressure < 0.4 && envelopment.kind === "none" && focusBonus === 0
        && gateBreachBonus === 0
        && hexDistance(target.position, objective) > 0 && target.troops > attacker.troops * 1.25 && target.morale >= 45;
      const tradeMultiplier = unfavorableTrade ? 0.65 : 1;
      return [{ candidate, score: (expectedDamage + focusBonus + gateBreachBonus + objectivePriority + collapseBonus + envelopmentBonus) * tradeMultiplier }];
    }
    if (candidate.type === "shootBattleUnit") {
      const attacker = battle.units[candidate.attackerGeneralId]!;
      const target = battle.units[candidate.targetGeneralId]!;
      const damage = estimateBattleAttackCasualties(state, candidate.attackerGeneralId, candidate.targetGeneralId, true, battlefieldRules);
      const expectedDamage = damage === null ? 0 : (damage.minimum + damage.maximum) / 2;
      const finishingBlow = expectedDamage >= target.troops * 0.75 || target.morale < 30;
      const focusBonus = skill >= 0.60 && primaryTarget?.generalId === target.generalId ? 1_600 * skill : 0;
      const riverVolleyBonus = isCrossingBattle && tileByKey.get(coordinateKey(target.position)) === "river"
        ? 300 * skill
        : 0;
      const gateBreachBonus = passGateDefender !== undefined && !attackerAdjacentToObjective && target.generalId === passGateDefender.generalId
        ? 900 + skill * 450 + roundPressure * 900
        : 0;
      const canStepNextToPrimary = moveCandidates.some((entry) =>
        entry.candidate.generalId === candidate.attackerGeneralId
        && hexDistance(entry.candidate.destination, target.position) === 1
        && entry.score >= 115);
      const shouldAdvance = factionId === battle.attackerFactionId && skill >= 0.55 && !finishingBlow
        && hexDistance(attacker.position, objective) > 1
        && canAdvanceToEngage.has(candidate.attackerGeneralId) && roundPressure < 0.35
        && (gateBreachBonus === 0 || canStepNextToPrimary)
        && (openObjectiveRing.length > 0 || !primaryOnObjective || primaryTarget?.generalId !== target.generalId || canStepNextToPrimary)
        && expectedDamage < target.troops * 0.40;
      if (shouldAdvance) {
        return [{ candidate, score: expectedDamage * (0.30 - 0.15 * skill) }];
      }
      const objectivePriority = hexDistance(target.position, objective) === 0
        ? 2_800 + skill * 700 + roundPressure * 2_000
        : isTacticalOutpost(formation, target.position)
          ? 250 + skill * 200
          : 0;
      const collapseBonus = finishingBlow ? skill * 1_400 : 0;
      return [{ candidate, score: expectedDamage + focusBonus + gateBreachBonus + objectivePriority + collapseBonus + riverVolleyBonus }];
    }
    if (candidate.type === "useBattleTactic" && candidate.tactic === "fire" && candidate.targetGeneralId !== undefined && skill >= 0.45) {
      const target = battle.units[candidate.targetGeneralId]!;
      const actor = state.generals[candidate.generalId];
      const targetGeneral = state.generals[candidate.targetGeneralId];
      const damage = estimateBattleAttackCasualties(state, candidate.generalId, candidate.targetGeneralId, true, battlefieldRules);
      const expectedDamage = damage === null ? 0 : (damage.minimum + damage.maximum) / 2;
      const successProb = Math.min(0.90, Math.max(0.10,
        (40 + Math.floor((actor?.stats.intellect ?? 50) / 2) - Math.floor((targetGeneral?.stats.might ?? 50) / 6)) / 100));
      const terrain = tileByKey.get(coordinateKey(target.position));
      const forestBonus = terrain === "forest" ? 450 * skill : 0;
      const riverFireBonus = isCrossingBattle && terrain === "river" ? 550 * skill : 0;
      const moraleBonus = target.morale < 45 ? 450 * skill : 0;
      const skirmishScale = factionId === battle.attackerFactionId && canAdvanceToEngage.has(candidate.generalId)
        && terrain !== "forest" && !(isCrossingBattle && terrain === "river") && target.morale >= 45 ? 0.35 : 0.65 + 0.45 * skill;
      return [{ candidate, score: expectedDamage * successProb * skirmishScale + forestBonus + riverFireBonus + moraleBonus }];
    }
    if (candidate.type === "useBattleTactic" && candidate.tactic === "confuse" && candidate.targetGeneralId !== undefined && skill >= 0.55) {
      const target = battle.units[candidate.targetGeneralId]!;
      const actor = state.generals[candidate.generalId];
      const targetGeneral = state.generals[candidate.targetGeneralId];
      if (target.confusedUntilRound === battle.round || (actor?.stats.intellect ?? 0) < 75) return [];
      const successProb = Math.min(0.90, Math.max(0.10,
        (35 + Math.floor((actor?.stats.intellect ?? 50) / 2) - Math.floor((targetGeneral?.stats.intellect ?? 50) / 3)) / 100));
      const otherReadyFriendly = ownUnits.some((other) => other.generalId !== candidate.generalId && !other.actedThisRound);
      if (!otherReadyFriendly && target.troops <= (battle.units[candidate.generalId]?.troops ?? 0) * 1.3) return [];
      const blockerBonus = hexDistance(target.position, objective) === 0 ? 220 * skill : 0;
      return [{ candidate, score: (Math.min(350, target.troops * 0.025) * skill + blockerBonus) * successProb }];
    }
    return [];
  });

  const rallyThreshold = 25 + Math.round(skill * 10);
  const rallyCandidates = legal.flatMap<{ readonly candidate: GameCommand; readonly score: number }>((candidate) => {
    if (candidate.type !== "useBattleTactic" || candidate.tactic !== "rally") return [];
    const unit = battle.units[candidate.generalId]!;
    if (unit.morale >= rallyThreshold) return [];
    // Rally outscores normal attacks only when unit cohesion is actually collapsing (< 25).
    const urgent = unit.morale < 25 ? 260 : 60;
    return [{ candidate, score: urgent + (rallyThreshold - unit.morale) * 12 }];
  });

  const combined = [...offensiveOptions, ...moveCandidates, ...rallyCandidates]
    .sort((a, b) => b.score - a.score);
  return combined[0]?.candidate ?? { type: "endBattleTurn" };
}

function isUnitBattleAction(command: GameCommand): boolean {
  return command.type === "shootBattleUnit" || command.type === "moveBattleUnit" || command.type === "waitBattleUnit"
    || command.type === "attackBattleUnit" || command.type === "useBattleTactic";
}

function nextAutomatedBattleCommand(
  state: GameState,
  index: number,
  balanceConfig: AdvisorBalanceConfig = ADVISOR_BALANCE_CONFIG,
  battlefieldRules = true,
): GameCommand | null {
  if (state.phase !== "battle" || state.battle === null) return null;
  const { activeFactionId, attackerFactionId, formation } = state.battle;
  if (formation !== undefined) return formation.control === "pending"
    ? { type: "setBattleControl", control: "automatic" } : chooseFormationCommand(state, activeFactionId, balanceConfig, battlefieldRules);
  if (index >= MAX_AUTOMATED_BATTLE_COMMANDS) {
    return activeFactionId === attackerFactionId ? { type: "retreatBattle" } : { type: "endBattleTurn" };
  }
  return chooseAutomaticBattleCommand(state, activeFactionId, listLegalCommands(state, activeFactionId), index);
}

export function planAutomaticActions(
  initialState: GameState,
  initialRng: RngState,
  aiPolicy: AiPolicy = "auto",
  defensePolicy: DefensePolicy = "automatic",
): AutomaticActionsPlan {
  let progress = beginMonthClose(aiPolicy, defensePolicy);
  return planCommands(initialState, initialRng, (state) => {
    const next = nextMonthCommand(state, progress);
    if (next === null || next.progress === null) return null;
    progress = next.progress;
    return next.command;
  });
}

export function planAutomaticBattleActions(initialState: GameState, initialRng: RngState): AutomaticActionsPlan {
  let index = 0;
  return planCommands(initialState, initialRng, (state) => nextAutomatedBattleCommand(state, index++));
}

function planCommands(
  initialState: GameState,
  initialRng: RngState,
  nextCommand: (state: GameState) => GameCommand | null,
): AutomaticActionsPlan {
  let state = initialState;
  let rng = initialRng;
  const commands: GameCommand[] = [];
  for (let command = nextCommand(state); command !== null; command = nextCommand(state)) {
    const result = stepGame(state, command, rng);
    if (!result.ok) return { ok: false, command, error: result.error };
    commands.push(command);
    state = result.nextState;
    rng = result.nextRng;
  }
  return { ok: true, commands, nextState: state, nextRng: rng };
}

function chooseAiCityAction(
  state: GameState,
  factionId: FactionId,
  cityId: CityId,
  legal: readonly GameCommand[],
  balanceConfig: AdvisorBalanceConfig = ADVISOR_BALANCE_CONFIG,
  battlefieldRules = true,
): FactionActionCommand | null {
  const city = state.cities[cityId];
  if (city === undefined || city.factionId !== factionId || city.actedThisTurn || city.delegationPolicy !== null) {
    return null;
  }
  const realm = state.campaignRules.strategy === "realm";
  const expansion = state.campaignRules.aiPressure === true;
  const aiCourt = state.campaignRules.advisorCourt !== undefined && factionId !== state.playerFactionId;
  const aiFrontierCap = aiCourt
    ? (state.difficulty === "easy" ? 6_500 : state.difficulty === "normal" ? 13_000 : 18_000)
    : (expansion ? 16_000 : realm ? 14_000 : 10_000);
  const aiReinforceCap = aiCourt ? aiFrontierCap - 1_000 : 15_000;
  const aiInteriorCap = aiCourt
    ? (state.difficulty === "easy" ? 4_000 : state.difficulty === "normal" ? 8_000 : 11_000)
    : (expansion ? 10_000 : 5_000);
  const enemyCities = realm ? city.adjacentCityIds.flatMap((id) => {
    const enemy = state.cities[id];
    return enemy !== undefined && hostile(state, factionId, enemy.factionId) ? [enemy] : [];
  }) : [];
  const pressure = Math.max(0, ...enemyCities.map(({ troops }) => troops));
  if (expansion && enemyCities.length === 0) {
    const threatens = (id: CityId) => state.cities[id]?.adjacentCityIds.some((neighbor) =>
      hostile(state, factionId, state.cities[neighbor]!.factionId)) ?? false;
    const officers = Object.values(state.generals).filter((general) =>
      general.cityId === cityId && general.factionId === factionId && isGeneralActive(general));
    const transfer = officers.length >= 2 && legal.find((command) => command.type === "moveGeneral" && command.sourceCityId === cityId
      && threatens(command.targetCityId) && !Object.values(state.generals).some((general) =>
        general.cityId === command.targetCityId && general.factionId === factionId && isGeneralActive(general)));
    if (transfer) return transfer as Extract<FactionActionCommand, { type: "moveGeneral" }>;
    const reinforce = city.troops >= 10_000 && legal.find((command) => command.type === "transportTroops"
      && command.sourceCityId === cityId && command.count === 4_000 && threatens(command.targetCityId)
      && state.cities[command.targetCityId]!.troops < aiReinforceCap);
    if (reinforce) return reinforce as Extract<FactionActionCommand, { type: "transportTroops" }>;
  }
  const totalMaintenance = Object.values(state.cities)
    .filter((owned) => owned.factionId === factionId)
    .reduce((sum, owned) => sum + Math.ceil(owned.troops / 10), 0);
  const canSustainRecruit = city.morale >= 35 && state.factions[factionId]!.food >= totalMaintenance + 2_000;
  if (realm && canSustainRecruit && pressure > city.troops * 1.3 && city.troops < aiFrontierCap) {
    const reserve = legal.find((action): action is Extract<FactionActionCommand, { type: "recruitTroops" }> =>
      action.type === "recruitTroops" && action.cityId === cityId && action.count === 2_000);
    if (reserve !== undefined) return reserve;
  }
  const march = selectMarch(state, factionId, cityId, legal, balanceConfig, battlefieldRules);
  if (march !== undefined) return march;

  if (realm && (state.realmEconomyRulesVersion ?? 0) >= 1
    && cityCivicMorale(city) < MODELING_CONFIG.economy.occupation.stabilizationPriorityMorale) {
    const stabilization = legal.find((command) => command.type === "stabilizeCity" && command.cityId === cityId);
    if (stabilization !== undefined) return stabilization as Extract<FactionActionCommand, { type: "stabilizeCity" }>;
  }

  if (canSustainRecruit && city.troops < (realm && pressure === 0 ? aiInteriorCap : aiFrontierCap)) {
    const recruitment = legal.find((command): command is Extract<FactionActionCommand, { readonly type: "recruitTroops" }> =>
      command.type === "recruitTroops" && command.cityId === cityId && command.count === 1_000);
    if (recruitment !== undefined) {
      return recruitment;
    }
  }
  const generalRecruitment = legal.find((command): command is Extract<FactionActionCommand, { readonly type: "recruitGeneral" }> =>
    command.type === "recruitGeneral" && command.cityId === cityId);
  if (generalRecruitment !== undefined) {
    return generalRecruitment;
  }
  const search = legal.find((command): command is Extract<FactionActionCommand, { readonly type: "searchGeneral" }> =>
    command.type === "searchGeneral" && command.cityId === cityId);
  if (search !== undefined) {
    return search;
  }
    const efficiency = cityAdministrativeEfficiency(state, city);
    const economyWeight = advisorProfile(state, factionId).economy;
    const improvementCandidates = legal.filter((command): command is Extract<FactionActionCommand, {
      readonly type: "developCity" | "improveCityCommerce" | "improveCityIrrigation"
    }> =>
      (command.type === "developCity" || command.type === "improveCityCommerce" || command.type === "improveCityIrrigation")
        && command.cityId === cityId)
      .sort((left, right) => left.type.localeCompare(right.type))
      .map((command) => {
        const statValue = cityStat(state, cityId, command.type);
        const gain = diminishingImprovementGain(city, statValue, efficiency);
        return { item: command, score: (gain * 25 + (100 - statValue) * 0.35) * economyWeight };
      });
  return improvementCandidates.length === 0
    ? null
    : selectBoundedCandidate(state, factionId, `city-${cityId}`, improvementCandidates, balanceConfig);
}

/** Returns the deterministic force estimates used when the advisor evaluates a march. */
export function estimateMarchStrength(
  state: GameState,
  order: Extract<AdvisorDecisionOrder, { type: "march" }>,
  battlefieldRules = true,
) {
  const city = state.cities[order.sourceCityId];
  const target = state.cities[order.targetCityId];
  const general = state.generals[order.generalId];
  if (city === undefined || target === undefined || general === undefined) return null;
  const defenseFactor = assessMarchBattlefield(state, order.sourceCityId, order.targetCityId, battlefieldRules).defenseFactor;
  const attack = order.troops * trainingDamageMultiplier(city.training) * (city.morale + 100) * (general.stats.might + 100);
  const defense = Math.max(1, target.troops) * trainingDamageMultiplier(target.training) * (target.morale + 100) * 195 * defenseFactor;
  return { attack, defense };
}

function selectMarch(
  state: GameState,
  factionId: FactionId,
  cityId: CityId,
  legal: readonly GameCommand[],
  balanceConfig: AdvisorBalanceConfig = ADVISOR_BALANCE_CONFIG,
  battlefieldRules = true,
) {
  const city = state.cities[cityId]!;
  const realm = state.campaignRules.strategy === "realm";
  const expansion = state.campaignRules.aiPressure === true;
  const styled = state.campaignRules.advisorStyles !== undefined;
  const profile = advisorProfile(state, factionId);
  const decisionProfile = factionDecisionProfile(state, factionId, balanceConfig);
  const pressure = Math.max(0, ...city.adjacentCityIds.flatMap((id) => {
    const target = state.cities[id];
    return target !== undefined && hostile(state, factionId, target.factionId) ? [target.troops] : [];
  }));
  const delegated = state.campaignRules.advisorCourt !== undefined && factionId === state.playerFactionId && advisorActive(state);
  const directive = delegated ? courtDirectiveFor(state, factionId) : undefined;
  const rememberedCityId = delegated ? recaptureTarget(state)?.cityId : undefined;
  const caution = courtMarchCaution(directive);
  const troopsByFaction = styled ? Object.values(state.cities).reduce<Record<string, number>>((totals, item) => {
    totals[item.factionId] = (totals[item.factionId] ?? 0) + item.troops;
    return totals;
  }, {}) : {};
  const availableWingCount = state.campaignRules.tactics === undefined
    ? 0
    : Math.min(2, Object.values(state.generals).filter((general) =>
      general.cityId === cityId && general.factionId === factionId && isGeneralActive(general) && !general.actedThisTurn).length - 1);
  const reserve = realm && pressure > 0 ? Math.min(6_000, Math.max(1_000, Math.floor(pressure / 4))) : 0;

  const candidates = legal.filter((command): command is Extract<AdvisorDecisionOrder, { type: "march" }> =>
    command.type === "march" && command.sourceCityId === cityId).flatMap((command) => {
    const target = state.cities[command.targetCityId];
    if (target === undefined || (realm && !city.isSupplied)) return [];
    // A shallow advisor (depth 1) cannot coordinate a multi-city muster: it only marches what one
    // city can field, so a random high-temperature rush cannot pool the whole realm into one spearhead.
    const pooled = (command.reinforcements?.length ?? 0) > 0;
    if (decisionProfile.lookaheadDepth <= 1 && pooled) return [];
    if (styled && command.troops < 4_000 && target.troops >= 2_000) return [];
    const safeRear = city.adjacentCityIds.every((id) => {
      if (id === target.id) return true;
      const neighbor = state.cities[id]!;
      const rel = neighbor.factionId === factionId ? null
        : state.diplomacy.find((d) => (d.factionA === factionId && d.factionB === neighbor.factionId) || (d.factionB === factionId && d.factionA === neighbor.factionId));
      return !hostile(state, factionId, neighbor.factionId) && !(rel?.status === "neutral" && rel.expiresAtMonth !== null);
    });
    const exposedTroops = city.adjacentCityIds.reduce((total, id) => {
      const neighbor = state.cities[id];
      if (id === target.id || neighbor === undefined || neighbor.factionId === factionId) return total;
      if (hostile(state, factionId, neighbor.factionId)) return total + neighbor.troops;
      const rel = state.diplomacy.find((d) => (d.factionA === factionId && d.factionB === neighbor.factionId) || (d.factionB === factionId && d.factionA === neighbor.factionId));
      // Keep partial garrison vigilance along expiring temporary-truce borders so we are not sucker-punched when truce expires.
      return rel?.status === "neutral" && rel.expiresAtMonth !== null ? total + neighbor.troops * 0.65 : total;
    }, 0);
    const minExposedReserve = exposedTroops >= 5_000 ? 4_000 : 0;
    const defensiveReserve = (delegated || styled) && exposedTroops > 0
      ? Math.min(8_000, Math.max(minExposedReserve, Math.ceil(exposedTroops * 0.45 / 1_000) * 1_000)) : reserve;
    const ownCityCount = Object.keys(state.cities).filter((id) => state.cities[id]!.factionId === factionId).length;
    const isDelegatedWeakOpening = delegated && ownCityCount <= 2 && city.troops <= 16_000
      && decisionProfile.lookaheadDepth >= 2 && (target.troops <= command.troops * 0.85 || !target.isSupplied);
    const minKeep = styled && ownCityCount <= 4
      ? (safeRear
        ? Math.max(2_000, Math.min(defensiveReserve, 3_000))
        : (isDelegatedWeakOpening ? Math.min(defensiveReserve, 4_000) : Math.max(5_000, defensiveReserve)))
      : (safeRear ? Math.min(defensiveReserve, 2_000) : defensiveReserve);
    const reinforcementTroops = command.reinforcements?.reduce((sum, entry) => sum + entry.troops, 0) ?? 0;
    if (city.troops - (command.troops - reinforcementTroops) < minKeep) return [];
    if (!styled) {
      return command.troops >= target.troops * (expansion ? .73 : realm ? 1.05 : 1)
        ? [{ item: command, score: command.troops }]
        : [];
    }
    const wingFactor = command.troops >= 4_000 && availableWingCount > 0
      ? 1 + 0.04 * availableWingCount * decisionProfile.tacticalSkill
      : 1;
    const unsuppliedBonus = target.isSupplied ? 1 : 1 + 0.12 * decisionProfile.tacticalSkill;
    const { attack, defense } = estimateMarchStrength(state, command, battlefieldRules)!;
    const rawRatio = attack / (attack + defense);
    // Common safety filter blocks suicidal attacks even at low intellect.
    if (rawRatio < 0.415) return [];
    const effectiveAttack = attack * wingFactor * unsuppliedBonus;
    const winRatio = effectiveAttack / (effectiveAttack + defense);
    const styleOffset = (profile.marchChance - 0.56) * 0.4;
    const localSupport = safeRear && (troopsByFaction[factionId] ?? 0) >= 1.75 * (troopsByFaction[target.factionId] ?? Infinity);
    const weakTargetRelief = target.troops <= 5_000 ? 0.02 * decisionProfile.tacticalSkill : 0;
    // A single monotonic threshold formula for every intellect band; no depth-specific exception.
    const threshold = Math.max(0.515, Math.max(0.535,
      (localSupport ? balanceConfig.baseMarchThreshold - 0.025 : balanceConfig.baseMarchThreshold) - weakTargetRelief + styleOffset) + caution);

    // Symmetric estimation error causes lower-intellect advisors to both blunder into premature sieges and miss clean openings.
    const noiseDraw = nextUnitFloat(decisionRng(state, factionId, `march-eval-${cityId}-${command.targetCityId}`)).value;
    const perceivedRatio = winRatio + (noiseDraw * 2 - 1) * decisionProfile.attackMarginNoise;
    if (perceivedRatio < threshold) return [];
    const isCapital = state.factions[target.factionId]?.capitalCityId === target.id;
    // Depth 3 picks siege targets it can reinforce: a target bordering more than one own city is a
    // shorter supply line, so it is preferred over an equally winnable but isolated target.
    const supportCount = decisionProfile.lookaheadDepth >= 3
      ? target.adjacentCityIds.filter((id) => state.cities[id]?.factionId === factionId).length
      : 0;
    const score = (perceivedRatio - threshold) * 120
      + (isCapital ? 18 * decisionProfile.tacticalSkill : 0)
      + (!target.isSupplied ? 10 * decisionProfile.tacticalSkill : 0)
      + supportCount * 6
      + command.troops / 2_000 + (directive?.rivalFactionId === target.factionId ? 12 : 0)
      + (target.id === rememberedCityId ? 8 : 0);
    return [{ item: command, score }];
  }).sort((left, right) => right.score - left.score
    || right.item.troops - left.item.troops
    || (realm ? state.generals[right.item.generalId]!.stats.might - state.generals[left.item.generalId]!.stats.might : 0)
    || left.item.targetCityId.localeCompare(right.item.targetCityId));

  if (candidates.length === 0) return undefined;
  return candidates.length === 1 || !styled
    ? candidates[0]!.item
    : selectBoundedCandidate(state, factionId, `march-${cityId}`, candidates, balanceConfig);
}

function cityStat(
  state: GameState,
  cityId: CityId,
  commandType: "developCity" | "improveCityCommerce" | "improveCityIrrigation",
): number {
  const city = state.cities[cityId]!;
  if (commandType === "developCity") return city.development;
  if (commandType === "improveCityCommerce") return city.commerce;
  return city.irrigation;
}

function chooseAiDiplomacyAction(
  state: GameState,
  factionId: FactionId,
  legal: readonly GameCommand[],
  balanceConfig: AdvisorBalanceConfig = ADVISOR_BALANCE_CONFIG,
): FactionActionCommand | null {
  const preferenceAwareRules = state.factions[factionId]?.diplomaticPreferences !== undefined;
  // New preference data uses the court's protected-faction gate before ranking options; old saves keep their historical candidate set.
  const diplomacyLegal = preferenceAwareRules ? legal.filter((command) => courtDirectiveAllows(state, command)) : legal;
  if (state.campaignRules.strategy === "realm") {
    const cities = Object.values(state.cities);
    const own = cities.filter((city) => city.factionId === factionId);
    if (own.length === 0) return null;
    const borders = new Set(own.flatMap((city) => city.adjacentCityIds).map((id) => state.cities[id]!.factionId)
      .filter((neighbor) => neighbor !== factionId));
    const troopCount = (id: FactionId) => cities.filter((city) => city.factionId === id).reduce((total, city) => total + city.troops, 0);
    const strength = troopCount(factionId);
    const enemies = [...borders].filter((neighbor) => hostile(state, factionId, neighbor))
      .sort((a, b) => troopCount(b) - troopCount(a) || a.localeCompare(b));
    const diplomacyWeight = advisorProfile(state, factionId).diplomacy;
    const decisionProfile = factionDecisionProfile(state, factionId, balanceConfig);
    const hegemon = identifyHegemon(state, factionId);
    const expansion = state.campaignRules.aiPressure === true;
    const isCourtPlayer = state.campaignRules.advisorCourt !== undefined && factionId === state.playerFactionId;
    const directive = isCourtPlayer && advisorActive(state) ? courtDirectiveFor(state, factionId) : undefined;
    const activeAllyCount = state.diplomacy.filter((relation) =>
      relation.status === "allied" && (relation.factionA === factionId || relation.factionB === factionId)).length;
    const activeTruceCount = state.diplomacy.filter((relation) =>
      relation.status === "neutral" && relation.expiresAtMonth !== null
      && (relation.factionA === factionId || relation.factionB === factionId)).length;
    const factionGold = state.factions[factionId]!.gold;
    const capitalId = state.factions[factionId]!.capitalCityId;
    const capitalTroops = capitalId ? (state.cities[capitalId]?.troops ?? 0) : 0;
    const candidates: ScoredCandidate<FactionActionCommand>[] = [];

    if (isCourtPlayer && advisorActive(state) && directive?.objective !== "preserve" && directive?.objective !== "isolate"
      && (enemies.length === 0
        || own.length >= 22
        || (own.length >= Math.floor(cities.length * 0.35) && enemies.length <= 1))) {
      const ratioRequired = decisionProfile.lookaheadDepth >= 3 ? 0.85 : decisionProfile.lookaheadDepth >= 2 ? 1.00 : 1.35;
      const openings = diplomacyLegal.filter((command): command is Extract<AdvisorDecisionOrder, { type: "declareHostility" | "breakAlliance" }> =>
        (command.type === "declareHostility" || command.type === "breakAlliance") && borders.has(command.targetFactionId)
        && strength >= troopCount(command.targetFactionId) * ratioRequired
        && (enemies.length === 0 || own.length >= 20 || command.type === "declareHostility"));
      const rankedOpenings = openings.map((command) => ({
        command,
        score: (command.targetFactionId === directive?.rivalFactionId ? 100 : 0)
          + tradeDiplomacyScore(state, factionId, command.targetFactionId, "hostile")
          + diplomacyPreferenceScore(state, factionId, command),
      })).sort((left, right) => right.score - left.score
        || left.command.targetFactionId.localeCompare(right.command.targetFactionId));
      if (rankedOpenings[0] !== undefined) return rankedOpenings[0].command;
    }

    for (const command of diplomacyLegal) {
      if (command.type === "sowDiscord") {
        const preview = previewSowDiscord(state, command.debtorFactionId, command.creditorFactionId);
        if (!preview.available || preview.successChance === undefined || preview.exposureChance === undefined
          || preview.netSupportDebt === undefined || preview.successChance < 40) continue;
        const pairPressure = Number(hostile(state, factionId, command.debtorFactionId))
          + Number(hostile(state, factionId, command.creditorFactionId));
        candidates.push({ item: command,
          score: 45 + (preview.successChance - preview.exposureChance) * 0.5
            + Math.min(12, Math.floor(preview.netSupportDebt / 1_000) * 2) + pairPressure * 5 });
      } else if (command.type === "plantInfiltration") {
        const preview = previewPlantInfiltration(state, command.targetCityId);
        const targetCity = state.cities[command.targetCityId];
        if (!preview.available || preview.successChance === undefined || preview.exposureChance === undefined
          || targetCity === undefined || factionGold < 800 || preview.successChance < 40) continue;
        const frontPressure = own.filter((city) => city.adjacentCityIds.includes(targetCity.id))
          .reduce((sum, city) => sum + city.troops, 0);
        if (frontPressure < 5_000) continue;
        const troopValue = Math.min(16, Math.floor(targetCity.troops / 1_000));
        candidates.push({ item: command,
          score: 40 + (preview.successChance - preview.exposureChance) * 0.5 + troopValue
            + Math.min(10, Math.floor(frontPressure / 2_000)) });
      } else if (command.type === "requestCoercion") {
        const preview = previewCoercionOffer(state, factionId, command.targetFactionId);
        if (!preview.available || preview.powerRatio === undefined || preview.tributeGold === undefined
          || preview.responseDueMonth === undefined) continue;
        const offer: CoercionOffer = { offerId: command.offerId, proposerFactionId: factionId,
          targetFactionId: command.targetFactionId, powerRatioAtOffer: preview.powerRatio,
          tributeGold: preview.tributeGold, requestedAtMonth: absoluteMonth(state.year, state.month),
          responseDueMonth: preview.responseDueMonth, status: "pending" };
        const acceptance = coercionAcceptanceScore(state, offer);
        if (acceptance >= MODELING_CONFIG.diplomacy.coercion.aiAcceptanceThreshold) {
          candidates.push({ item: command, score: MODELING_CONFIG.diplomacy.coercion.aiPriorityBase
            + acceptance * MODELING_CONFIG.diplomacy.coercion.aiPriorityPerAcceptancePoint });
        }
      } else if (command.type === "requestAnnexation") {
        // The player court exposes actions as advisor decisions, which currently have no
        // annexation offer choice. Leave this command for direct player control there.
        if (isCourtPlayer) continue;
        const preview = previewAnnexationOffer(state, factionId, command.targetFactionId);
        if (!preview.available || preview.powerRatio === undefined || preview.responseDueMonth === undefined) continue;
        const offer: AnnexationOffer = { offerId: command.offerId, proposerFactionId: factionId,
          targetFactionId: command.targetFactionId, powerRatioAtOffer: preview.powerRatio,
          requestedAtMonth: absoluteMonth(state.year, state.month), responseDueMonth: preview.responseDueMonth, status: "pending" };
        const acceptance = annexationAcceptanceScore(state, offer);
        if (acceptance >= MODELING_CONFIG.diplomacy.annexation.aiAcceptanceThreshold) {
          candidates.push({ item: command, score: MODELING_CONFIG.diplomacy.annexation.aiPriorityBase
            + acceptance * MODELING_CONFIG.diplomacy.annexation.aiPriorityPerAcceptancePoint });
        }
      } else if (command.type === "negotiate" && command.objective === "alliance") {
        if (diplomacyRetryOnCooldown(state, factionId, command.targetFactionId, "alliance")) continue;
        if (hostile(state, factionId, command.targetFactionId)) continue;
        const currentRel = state.diplomacy.find((relation) =>
          (relation.factionA === factionId && relation.factionB === command.targetFactionId)
          || (relation.factionB === factionId && relation.factionA === command.targetFactionId));
        if (currentRel?.status === "neutral" && currentRel.expiresAtMonth !== null) continue;
        if (hegemon !== null && command.targetFactionId === hegemon.targetFactionId) continue;
        if (isCourtPlayer && (decisionProfile.lookaheadDepth < 2 || factionGold < 1_000 || capitalTroops < 7_000
          || activeAllyCount >= 1 || own.length > 4 || enemies.length >= 1)) continue;
        if (!isCourtPlayer && activeAllyCount >= 2) continue;
        const targetStrength = troopCount(command.targetFactionId);
        const worthAllying = isCourtPlayer ? (!borders.has(command.targetFactionId) && targetStrength >= strength * 0.8) : targetStrength >= strength * 0.45;
        if (!worthAllying) continue;
        const chance = estimateDiplomacySuccessChance({ ...state, activeFactionId: factionId }, command.targetFactionId, "alliance") ?? 0;
        if (isCourtPlayer) {
          if (chance < 45) continue;
        }
        const tradeBonus = Math.round(tradeDiplomacyScore(state, factionId, command.targetFactionId, "allied") * chance / 100);
        if (hegemon !== null && (isCourtPlayer || hegemon.score >= 74)) {
          const targetThreatToHegemon = evaluateFactionThreat(state, command.targetFactionId, hegemon.targetFactionId);
          if (targetThreatToHegemon.isHegemon || borders.has(command.targetFactionId)) {
            candidates.push({
              item: command,
              score: (70 + (hegemon.score - 65) * 0.9 + (targetThreatToHegemon.isHegemon ? 18 : 0) + (borders.has(command.targetFactionId) ? 10 : 0))
                * diplomacyWeight + tradeBonus,
            });
          }
        } else if (state.campaignRules.advisorCourt !== undefined && enemies.length > 1 && strength < troopCount(enemies[0]!) * 2
          && borders.has(command.targetFactionId) && !enemies.includes(command.targetFactionId)
          && targetStrength >= strength / diplomacyWeight) {
          candidates.push({ item: command, score: 74 * diplomacyWeight + tradeBonus });
        }
      } else if (command.type === "negotiate" && command.objective === "truce") {
        if (diplomacyRetryOnCooldown(state, factionId, command.targetFactionId, "truce")) continue;
        if (expansion && (state.factions[factionId]!.truceReviewAfter ?? 0) > absoluteMonth(state.year, state.month)) continue;
        const supply = MODELING_CONFIG.economy.supplyEconomy;
        if (state.supplyEconomyRulesVersion === 1 && own.length <= supply.emergencyCityCount
          && activeTruceCount === 0 && capitalId != null && enemies.includes(command.targetFactionId)) {
          const directThreat = state.cities[capitalId]?.adjacentCityIds.some((id) => {
            const neighbor = state.cities[id];
            return neighbor?.factionId === command.targetFactionId && neighbor.troops > capitalTroops * supply.emergencyPressureRatio;
          });
          const chance = directThreat ? (estimateDiplomacySuccessChance({ ...state, activeFactionId: factionId }, command.targetFactionId, "truce") ?? 0) : 0;
          if (chance >= 55) {
            const tradeBonus = Math.round(tradeDiplomacyScore(state, factionId, command.targetFactionId, "neutral") * chance / 100);
            candidates.push({ item: command, score: 104 + (chance - 55) / 10 + tradeBonus });
            continue;
          }
        }
        // Low-intellect court advisors fail to execute proactive diplomatic survival/relief treaties,
        // while expanding major powers stop renewing self-handicapping truces once consolidated.
        if (isCourtPlayer && (decisionProfile.lookaheadDepth < 2 || factionGold < 1_000 || capitalTroops < 7_000
          || activeTruceCount >= 1 || own.length >= 12)) continue;
        const targetStrength = troopCount(command.targetFactionId);
        const targetCities = cities.filter((city) => city.factionId === command.targetFactionId).length;
        const secondaryFrontUnderHegemon = hegemon !== null && (isCourtPlayer || hegemon.score >= 74)
          && command.targetFactionId !== hegemon.targetFactionId
          && enemies.includes(command.targetFactionId);
        const multiFrontRelief = isCourtPlayer && decisionProfile.lookaheadDepth >= 2
          && (enemies.length >= 4 || (own.length <= 5 && enemies.length >= 2))
          && enemies.includes(command.targetFactionId)
          && command.targetFactionId !== enemies[0] && targetCities >= 3 && targetStrength <= strength * 1.8;
        const blockHoldoutSpam = !isCourtPlayer && state.campaignRules.advisorCourt !== undefined
          && targetCities >= Math.floor(cities.length * 0.55);
        const overwhelmedRatio = isCourtPlayer && own.length >= 3 ? 3.2 : (expansion ? 2.75 : 2);
        const overwhelmed = !blockHoldoutSpam && targetStrength >= strength * overwhelmedRatio / diplomacyWeight;
        const chance = estimateDiplomacySuccessChance({ ...state, activeFactionId: factionId }, command.targetFactionId, "truce") ?? 0;
        if (isCourtPlayer && chance < 55) continue;
        if (secondaryFrontUnderHegemon || overwhelmed || multiFrontRelief) {
          const baseScore = overwhelmed ? (isCourtPlayer ? 86 : 66)
            : secondaryFrontUnderHegemon ? 72
            : decisionProfile.lookaheadDepth >= 3 ? 74 : 62;
          const tradeBonus = Math.round(tradeDiplomacyScore(state, factionId, command.targetFactionId, "neutral") * chance / 100);
          candidates.push({
            item: command,
            score: baseScore + Math.min(20, targetStrength / Math.max(1, strength) * 6) + tradeBonus,
          });
        }
      } else if (command.type === "breakAlliance") {
        const targetCities = cities.filter((city) => city.factionId === command.targetFactionId).length;
        if (hegemon !== null && command.targetFactionId === hegemon.targetFactionId
          && hegemon.score >= 78 && strength >= troopCount(command.targetFactionId) * 0.5) {
          candidates.push({ item: command, score: 65 + tradeDiplomacyScore(state, factionId, command.targetFactionId, "hostile") });
        } else if ((enemies.length === 0 || (own.length >= 8 && targetCities <= 3))
          && (hegemon === null || hegemon.score < 74)
          && borders.has(command.targetFactionId) && strength >= troopCount(command.targetFactionId) * 0.85) {
          candidates.push({ item: command, score: 58 + tradeDiplomacyScore(state, factionId, command.targetFactionId, "hostile") });
        }
      } else if (command.type === "declareHostility") {
        if (!borders.has(command.targetFactionId)) continue;
        const targetStrength = troopCount(command.targetFactionId);
        if (hegemon !== null && command.targetFactionId === hegemon.targetFactionId
          && strength >= targetStrength * 0.85) {
          candidates.push({ item: command, score: 64 + (hegemon.score - 65) * 0.6
            + tradeDiplomacyScore(state, factionId, command.targetFactionId, "hostile") });
        } else if ((hegemon === null || command.targetFactionId === hegemon.targetFactionId || (enemies.length === 0 && hegemon.score < 74))
          && enemies.length === 0 && strength >= targetStrength * (decisionProfile.lookaheadDepth >= 2 ? 0.85 : 1.15)) {
          candidates.push({ item: command, score: 60 + Math.min(18, strength / Math.max(1, targetStrength) * 8)
            + tradeDiplomacyScore(state, factionId, command.targetFactionId, "hostile") });
        }
      }
    }

    if (candidates.length === 0) return null;
    const prioritized = directive === undefined ? candidates : candidates.map((candidate) => ({
      ...candidate,
      score: candidate.score + (candidate.item.type === "negotiate" || candidate.item.type === "declareHostility" || candidate.item.type === "breakAlliance"
        ? courtDiplomacyPriority(directive, candidate.item) : 0),
    }));
    const preferenceAdjusted = prioritized.map((candidate) => ({
      ...candidate,
      score: candidate.score + diplomacyPreferenceScore(state, factionId, candidate.item),
    }));
    preferenceAdjusted.sort((left, right) => right.score - left.score);
    return selectBoundedCandidate(state, factionId, "diplomacy", preferenceAdjusted, balanceConfig);
  }
  const ownTroops = Object.values(state.cities).filter((city) => city.factionId === factionId).reduce((sum, city) => sum + city.troops, 0);
  const playerTroops = Object.values(state.cities).filter((city) => city.factionId === state.playerFactionId).reduce((sum, city) => sum + city.troops, 0);
  if (ownTroops * 2 >= playerTroops) {
    return null;
  }
  if (diplomacyRetryOnCooldown(state, factionId, state.playerFactionId, "truce")) return null;
  return legal.find((command): command is Extract<FactionActionCommand, { readonly type: "negotiate" }> =>
    command.type === "negotiate" && command.objective === "truce" && command.targetFactionId === state.playerFactionId) ?? null;
}

function chooseAiSupportPriorityAction(state: GameState, factionId: FactionId): FactionActionCommand | null {
  const contracts = [...(state.supportContracts ?? [])].sort((left, right) =>
    left.requestedAtMonth - right.requestedAtMonth || left.requestId.localeCompare(right.requestId));
  for (const contract of contracts) {
    if (contract.providerFactionId === factionId && contract.status === "accepted"
      && canFulfillSupport(state, factionId, contract.requestId)) {
      return { type: "fulfillSupport", requestId: contract.requestId };
    }
  }

  const faction = state.factions[factionId];
  if (faction === undefined) return null;
  for (const contract of contracts) {
    if (contract.providerFactionId !== factionId || contract.status !== "pending") continue;
    if (canAcceptSupport(state, factionId, contract.requestId)) {
      return { type: "respondSupport", requestId: contract.requestId, response: "accept" };
    }
    const capital = faction.capitalCityId == null ? undefined : state.cities[faction.capitalCityId];
    if (faction.diplomacyUsedThisTurn || (capital?.actionPoints !== undefined && capital.actionPoints < 3)) continue;
    return { type: "respondSupport", requestId: contract.requestId, response: "reject" };
  }
  return null;
}

function chooseAiCoercionPriorityAction(
  state: GameState,
  factionId: FactionId,
  legalCommands: readonly GameCommand[],
): FactionActionCommand | null {
  const offers = [...(state.coercionOffers ?? [])].filter((offer) =>
    offer.targetFactionId === factionId && offer.status === "pending")
    .sort((left, right) => left.responseDueMonth - right.responseDueMonth || left.offerId.localeCompare(right.offerId));
  const offer = offers[0];
  if (offer === undefined) return null;
  const accept = legalCommands.find((command): command is Extract<GameCommand, { type: "respondCoercion" }> =>
    command.type === "respondCoercion" && command.offerId === offer.offerId && command.response === "accept");
  if (accept !== undefined
    && coercionAcceptanceScore(state, offer) >= MODELING_CONFIG.diplomacy.coercion.aiAcceptanceThreshold) return accept;
  return legalCommands.find((command): command is Extract<GameCommand, { type: "respondCoercion" }> =>
    command.type === "respondCoercion" && command.offerId === offer.offerId && command.response === "reject") ?? null;
}

function chooseAiAnnexationPriorityAction(
  state: GameState,
  factionId: FactionId,
  legalCommands: readonly GameCommand[],
): FactionActionCommand | null {
  const offers = [...(state.annexationOffers ?? [])].filter((offer) =>
    offer.targetFactionId === factionId && offer.status === "pending")
    .sort((left, right) => left.responseDueMonth - right.responseDueMonth || left.offerId.localeCompare(right.offerId));
  const offer = offers[0];
  if (offer === undefined) return null;
  const accept = legalCommands.find((command): command is Extract<GameCommand, { type: "respondAnnexation" }> =>
    command.type === "respondAnnexation" && command.offerId === offer.offerId && command.response === "accept");
  if (accept !== undefined
    && annexationAcceptanceScore(state, offer) >= MODELING_CONFIG.diplomacy.annexation.aiAcceptanceThreshold) return accept;
  return legalCommands.find((command): command is Extract<GameCommand, { type: "respondAnnexation" }> =>
    command.type === "respondAnnexation" && command.offerId === offer.offerId && command.response === "reject") ?? null;
}

function chooseAiCooperationPriorityAction(
  state: GameState,
  factionId: FactionId,
  legalCommands: readonly GameCommand[],
): FactionActionCommand | null {
  const operations = [...(state.cooperationOperations ?? [])].sort((left, right) =>
    left.expiresAtMonth - right.expiresAtMonth || left.operationId.localeCompare(right.operationId));
  for (const operation of operations) {
    if (operation.status === "pending" && operation.providerFactionId === factionId) {
      const accept = legalCommands.find((command): command is Extract<GameCommand, { type: "respondCooperation" }> =>
        command.type === "respondCooperation" && command.operationId === operation.operationId && command.response === "accept");
      if (accept !== undefined) return accept;
      const reject = legalCommands.find((command): command is Extract<GameCommand, { type: "respondCooperation" }> =>
        command.type === "respondCooperation" && command.operationId === operation.operationId && command.response === "reject");
      if (reject !== undefined) return reject;
    }
    if (operation.status === "accepted"
      && (operation.requesterFactionId === factionId && operation.requesterBattleId === undefined
        || operation.providerFactionId === factionId && operation.providerBattleId === undefined)) {
      return chooseCooperationMarch(state, factionId, legalCommands);
    }
  }
  return null;
}

function chooseAiAntiHegemonyPriorityAction(
  state: GameState,
  factionId: FactionId,
  legalCommands: readonly GameCommand[],
): FactionActionCommand | null {
  const invitations = [...(state.antiHegemonyInvitations ?? [])].filter((item) => item.status === "pending"
    && item.inviteeFactionId === factionId).sort((left, right) => left.responseDueMonth - right.responseDueMonth
      || left.invitationId.localeCompare(right.invitationId));
  for (const invitation of invitations) {
    const accept = legalCommands.find((command): command is Extract<GameCommand, { type: "respondAntiHegemonyInvitation" }> =>
      command.type === "respondAntiHegemonyInvitation" && command.invitationId === invitation.invitationId && command.response === "accept");
    if (accept !== undefined && antiHegemonyAcceptanceScore(state, factionId, invitation.targetFactionId,
      invitation.proposerFactionId) >= ANTI_HEGEMONY_CONFIG.aiAcceptanceThreshold) return accept;
    const reject = legalCommands.find((command): command is Extract<GameCommand, { type: "respondAntiHegemonyInvitation" }> =>
      command.type === "respondAntiHegemonyInvitation" && command.invitationId === invitation.invitationId && command.response === "reject");
    if (reject !== undefined) return reject;
  }
  const renewals = [...(state.antiHegemonyRenewals ?? [])].filter((item) => item.status === "pending"
    && item.requiredFactionIds.includes(factionId)).sort((left, right) => left.responseDueMonth - right.responseDueMonth
      || left.renewalId.localeCompare(right.renewalId));
  for (const renewal of renewals) {
    const coalition = (state.antiHegemonyCoalitions ?? []).find((item) => item.coalitionId === renewal.coalitionId
      && item.status === "active");
    const threat = coalition === undefined ? 0 : coalition.memberFactionIds.reduce((sum, memberId) =>
      sum + evaluateFactionThreat(state, memberId, coalition.targetFactionId).score, 0) / coalition.memberFactionIds.length;
    const accept = legalCommands.find((command): command is Extract<GameCommand, { type: "respondAntiHegemonyRenewal" }> =>
      command.type === "respondAntiHegemonyRenewal" && command.renewalId === renewal.renewalId && command.response === "accept");
    if (accept !== undefined && threat >= ANTI_HEGEMONY_CONFIG.aiRenewalThreshold) return accept;
    const reject = legalCommands.find((command): command is Extract<GameCommand, { type: "respondAntiHegemonyRenewal" }> =>
      command.type === "respondAntiHegemonyRenewal" && command.renewalId === renewal.renewalId && command.response === "reject");
    if (reject !== undefined) return reject;
  }
  for (const invite of legalCommands) {
    if (invite.type !== "inviteAntiHegemony") continue;
    const preview = previewAntiHegemonyInvitation(state, factionId, invite.inviteeFactionId, invite.targetFactionId);
    if (preview.available && preview.acceptanceScore >= ANTI_HEGEMONY_CONFIG.aiAcceptanceThreshold) return invite;
  }
  for (const renew of legalCommands) {
    if (renew.type !== "proposeAntiHegemonyRenewal") continue;
    const coalition = activeAntiHegemonyCoalitionForTarget(state, (state.antiHegemonyCoalitions ?? [])
      .find((item) => item.coalitionId === renew.coalitionId)?.targetFactionId ?? factionId);
    if (coalition !== undefined && coalition.memberFactionIds.reduce((sum, memberId) =>
      sum + evaluateFactionThreat(state, memberId, coalition.targetFactionId).score, 0) / coalition.memberFactionIds.length
      >= ANTI_HEGEMONY_CONFIG.aiRenewalThreshold) return renew;
  }
  const membership = (state.antiHegemonyCoalitions ?? []).find((item) => item.status === "active"
    && item.memberFactionIds.includes(factionId));
  if (membership !== undefined && evaluateFactionThreat(state, factionId, membership.targetFactionId).score < 50) {
    return legalCommands.find((command): command is Extract<GameCommand, { type: "leaveAntiHegemonyCoalition" }> =>
      command.type === "leaveAntiHegemonyCoalition" && command.coalitionId === membership.coalitionId) ?? null;
  }
  return null;
}

function chooseAiSupportRequest(state: GameState, factionId: FactionId): FactionActionCommand | null {
  const faction = state.factions[factionId];
  if (faction === undefined || faction.diplomacyUsedThisTurn || (state.supportContracts ?? []).some((contract) =>
    contract.requesterFactionId === factionId && (contract.status === "pending" || contract.status === "accepted"))) return null;

  const gold = Math.max(0, Math.min(1_000, 1_500 - faction.gold));
  const food = Math.max(0, Math.min(10_000, 15_000 - faction.food));
  if (gold === 0 && food < 5_000) return null;

  const candidates: { readonly providerId: FactionId; readonly strategicTargetFactionId?: FactionId; readonly score: number }[] = [];
  for (const provider of Object.values(state.factions)) {
    if (provider.id === factionId || !supportRelationshipEligible(state, factionId, provider.id)
      || provider.gold < gold + 500 || provider.food < food + 5_000) continue;
    const sharedHostileTarget = state.intrigueRulesVersion === 1
      ? Object.values(state.factions).filter((target) => target.id !== factionId && target.id !== provider.id
        && target.capitalCityId != null && hostile(state, factionId, target.id) && hostile(state, provider.id, target.id))
        .sort((left, right) => left.id.localeCompare(right.id))[0]?.id
      : undefined;
    const targetedPreview = sharedHostileTarget === undefined ? undefined
      : previewSupportRequest(state, factionId, provider.id, { gold, food }, sharedHostileTarget);
    const strategicTargetFactionId = targetedPreview?.available ? sharedHostileTarget : undefined;
    const preview = strategicTargetFactionId === undefined ? previewSupportRequest(state, factionId, provider.id, { gold, food }) : targetedPreview!;
    if (!preview.available) continue;
    const relation = state.diplomacy.find((entry) =>
      (entry.factionA === factionId && entry.factionB === provider.id)
      || (entry.factionA === provider.id && entry.factionB === factionId))?.status ?? "neutral";
    const reserveValue = provider.gold + Math.ceil(provider.food / SUPPORT_CONTRACT_CONFIG.foodDebtValueDivisor);
    const requestValue = gold + Math.ceil(food / SUPPORT_CONTRACT_CONFIG.foodDebtValueDivisor);
    const headroom = Math.max(0, SUPPORT_CONTRACT_CONFIG.debtLimit - (preview.debtAfterFulfilment ?? 0));
    candidates.push({ providerId: provider.id, ...(strategicTargetFactionId === undefined ? {} : { strategicTargetFactionId }),
      score: (relation === "allied" ? 100 : 40)
      + Math.min(30, Math.floor((reserveValue - requestValue) / 1_000))
      + Math.min(20, Math.floor(headroom / 500)) + (strategicTargetFactionId === undefined ? 0 : 12) });
  }
  candidates.sort((left, right) => right.score - left.score || left.providerId.localeCompare(right.providerId));
  const providerId = candidates[0]?.providerId;
  const strategicTargetFactionId = candidates[0]?.strategicTargetFactionId;
  if (providerId === undefined || supportDebtBetween(state, factionId, providerId) >= SUPPORT_CONTRACT_CONFIG.debtLimit) return null;
  const requestId = `ai-support-${factionId}-${providerId}-${absoluteMonth(state.year, state.month)}${strategicTargetFactionId === undefined ? "" : `-${strategicTargetFactionId}`}`;
  return { type: "requestSupport", requestId, providerFactionId: providerId, gold, food,
    ...(strategicTargetFactionId === undefined ? {} : { strategicTargetFactionId }) };
}

function diplomacyRetryOnCooldown(
  state: GameState,
  factionId: FactionId,
  targetFactionId: FactionId,
  objective: DiplomacyObjective,
): boolean {
  const retryAfter = state.factions[factionId]?.diplomacyRetryAfter?.[targetFactionId]?.[objective];
  return retryAfter !== undefined && retryAfter > absoluteMonth(state.year, state.month);
}

function hostile(state: GameState, factionId: FactionId, other: FactionId): boolean {
  return state.diplomacy.some(({ factionA, factionB, status }) => status === "hostile"
    && ((factionA === factionId && factionB === other) || (factionA === other && factionB === factionId)));
}

export function chooseAutomaticBattleCommand(
  state: GameState,
  factionId: FactionId,
  legal: readonly GameCommand[],
  iteration: number,
): GameCommand {
  const battle = state.battle!;
  const unit = Object.values(battle.units).find((candidate) => candidate.factionId === factionId)!;
  const target = Object.values(battle.units).find((candidate) => candidate.factionId !== factionId)!;
  const distance = hexDistance(unit.position, target.position);
  const has = (command: GameCommand) => legal.some((candidate) => JSON.stringify(candidate) === JSON.stringify(command));
  if (factionId === battle.attackerFactionId && (unit.troops < target.troops * 0.25 || iteration >= 220)) {
    return { type: "retreatBattle" };
  }
  if (unit.morale < 35 && has({ type: "useBattleTactic", generalId: unit.generalId, tactic: "rally" })) {
    return { type: "useBattleTactic", generalId: unit.generalId, tactic: "rally" };
  }
  if (distance <= 1) {
    const attack = { type: "attackBattleUnit", attackerGeneralId: unit.generalId, targetGeneralId: target.generalId } as const;
    if (has(attack)) return attack;
  }
  if (distance <= 2) {
    const fire = { type: "useBattleTactic", generalId: unit.generalId, tactic: "fire", targetGeneralId: target.generalId } as const;
    if (has(fire)) return fire;
  }
  const moves = legal.filter((command): command is Extract<GameCommand, { readonly type: "moveBattleUnit" }> =>
    command.type === "moveBattleUnit" && command.generalId === unit.generalId)
    .sort((left, right) => hexDistance(left.destination, target.position) - hexDistance(right.destination, target.position)
      || left.destination.r - right.destination.r
      || left.destination.q - right.destination.q);
  if (moves[0] !== undefined && hexDistance(moves[0].destination, target.position) < distance) {
    return moves[0];
  }
  return { type: "endBattleTurn" };
}

function chooseAiPrisonerAction(state: GameState, factionId: FactionId): FactionActionCommand | null {
  const prisoners = Object.values(state.generals)
    .filter((general) => general.status === "captured" && general.capturedByFactionId === factionId)
    .sort((left, right) => {
      const rightBest = Math.max(right.stats.might, right.stats.intellect, right.stats.charisma);
      const leftBest = Math.max(left.stats.might, left.stats.intellect, left.stats.charisma);
      return rightBest - leftBest || left.id.localeCompare(right.id);
    });
  const prisoner = prisoners[0];
  if (prisoner === undefined) return null;
  const maxStat = Math.max(prisoner.stats.might, prisoner.stats.intellect, prisoner.stats.charisma);
  const recruitChance = estimatePrisonerRecruitChance(state, factionId, prisoner.id) ?? 0;
  if (!prisoner.recruitRefused && (maxStat >= 65 || recruitChance >= 45)) {
    return { type: "resolvePrisoner", generalId: prisoner.id, disposition: "recruit" };
  }
  const style = strategyAdvisor(state, factionId)?.advisorStyle;
  if (style === "offensive") {
    return { type: "resolvePrisoner", generalId: prisoner.id, disposition: "execute" };
  }
  return { type: "resolvePrisoner", generalId: prisoner.id, disposition: "release" };
}

function chooseRewardGeneralAction(
  state: GameState,
  factionId: FactionId,
): Extract<FactionActionCommand, { readonly type: "rewardGeneral" }> | null {
  const faction = state.factions[factionId];
  if (faction === undefined || faction.gold < REWARD_GENERAL_GOLD + 400) return null;
  const candidates = Object.values(state.generals)
    .filter((general) =>
      general.factionId === factionId
      && isGeneralActive(general)
      && general.id !== faction.rulerGeneralId
      && !general.rewardedThisTurn
      && general.loyalty < 75,
    )
    .sort((left, right) => {
      if (left.loyalty !== right.loyalty) return left.loyalty - right.loyalty;
      const rightBest = Math.max(right.stats.might, right.stats.intellect, right.stats.charisma);
      const leftBest = Math.max(left.stats.might, left.stats.intellect, left.stats.charisma);
      return rightBest - leftBest || left.id.localeCompare(right.id);
    });
  const target = candidates[0];
  return target === undefined ? null : { type: "rewardGeneral", generalId: target.id };
}
