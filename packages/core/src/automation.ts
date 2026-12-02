import { ADVISOR_BALANCE_CONFIG, type AdvisorBalanceConfig } from "./advisor-balance-config.js";
import { advisorActive, canAskAdvisorDecision, decisiveBattle } from "./advisor-court.js";
import { assessStrategyPolicies, factionDecisionProfile } from "./strategy.js";
import { diminishingImprovementGain, trainingDamageMultiplier } from "./city-actions.js";
import { cityAdministrativeEfficiency } from "./economy.js";
import { evaluateFactionThreat, identifyHegemon } from "./diplomacy.js";
import { analyzeEnvelopment, coordinateKey, findBattleObjectiveMove, findVictoryObjective, hexDistance, isTacticalOutpost } from "./battle-map.js";
import { createRng, selectWithTemperature, type ScoredCandidate } from "./rng.js";
import {
  REWARD_GENERAL_GOLD,
  advisorProfile,
  defaultStrategyPolicy,
  estimateBattleAttackCasualties,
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
  BattleState,
  DomainError,
  DiplomacyObjective,
  CityId,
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
  let hash = ((state.year * 37 + state.month) * 2654435761) >>> 0;
  const input = `${factionId}:${salt}:${Object.values(state.cities).filter((city) => city.factionId === factionId).length}`;
  for (let index = 0; index < input.length; index += 1) {
    hash = Math.imul(hash ^ input.charCodeAt(index), 0x45d9f3b) >>> 0;
  }
  return createRng(hash);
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
  const maxScore = Math.max(...candidates.map((candidate) => candidate.score));
  const minScore = Math.min(...candidates.map((candidate) => candidate.score));
  const denom = Math.max(1, Math.abs(maxScore), maxScore - minScore);
  const normalized = candidates.map((candidate) => ({
    item: candidate.item,
    score: 100 + (100 * (candidate.score - maxScore)) / denom,
  }));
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
): MonthCommand | null {
  if (state.pendingDecision != null) return null;
  if (state.phase === "battle" && state.battle !== null) {
    const { defenderFactionId, formation } = state.battle;
    const courtBattle = state.campaignRules.advisorCourt !== undefined && advisorActive(state);
    if (courtBattle && progress.defensePolicy === "player" && decisiveBattle(state, state.battle)
      && formation?.control !== "automatic") {
      if (formation?.control === "pending") return null;
      const command = nextPlayerBattleCommand(state) ?? nextOpponentBattleCommand(state, balanceConfig);
      return command === null ? null : { command, progress };
    }
    if (!courtBattle && progress.defensePolicy === "player" && defenderFactionId === state.playerFactionId && formation?.control !== "automatic") {
      if (formation?.control === "pending") return null;
      const command = nextPlayerBattleCommand(state) ?? nextOpponentBattleCommand(state, balanceConfig);
      return command === null ? null : { command, progress };
    }
    const command = nextAutomatedBattleCommand(state, progress.battleCommands, balanceConfig);
    return command === null ? null : {
      command,
      progress: { ...progress, battleCommands: progress.battleCommands + 1 },
    };
  }
  if (state.phase !== "strategy") return null;

  if (state.campaignRules.advisorCourt !== undefined && progress.factionIndex === 0 && progress.remainingCities === null) {
    const selected = nextCourtOrder(state, progress, balanceConfig);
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
  const marchLimit = realm ? 2 : 1;
  const sharedStrategy = state.campaignRules.strategyBriefing === "lookahead";
  for (; factionIndex < factionIds.length; factionIndex += 1) {
    const factionId = factionIds[factionIndex]!;
    const aiState = { ...state, activeFactionId: factionId };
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
    const legal = listLegalCommands(aiState, factionId);
    const cityIds = remainingCities ?? Object.values(state.cities)
      .filter((city) => city.factionId === factionId)
      .map((city) => city.id)
      .sort();
    for (const [index, cityId] of cityIds.entries()) {
      const eligible = realm && marches >= marchLimit ? legal.filter((command) => command.type !== "march") : legal;
      const action = chooseAiCityAction(aiState, factionId, cityId, eligible, balanceConfig);
      if (action === null || (action.type === "march" ? marches >= marchLimit : sharedStrategy)) continue;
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
  }
  return { command: { type: "endTurn" }, progress: null };
}

function nextCourtOrder(
  state: GameState,
  progress: MonthProgress,
  balanceConfig: AdvisorBalanceConfig = ADVISOR_BALANCE_CONFIG,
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
  const legal = listLegalCommands(state, player);
  const ask = canAskAdvisorDecision(state) && progress.defensePolicy === "player";
  const decisionProfile = factionDecisionProfile(state, player, balanceConfig);
  const playerMarchLimit = state.campaignRules.strategy === "realm" && decisionProfile.lookaheadDepth >= 2 ? 2 : 1;
  const playerMarches = first === 1 ? (progress.marches ?? 0) : 0;

  for (let stage = first; stage < 4; stage += 1) {
    let order: AdvisorDecisionOrder | undefined;
    let alternative: AdvisorDecisionOrder | undefined;
    let major = false;
    let stayInStage = false;
    let nextMarches = 0;

    if (stage === 0) {
      const diplomatic = chooseAiDiplomacyAction(state, player, legal, balanceConfig);
      if (diplomatic?.type === "declareHostility" || diplomatic?.type === "breakAlliance" || diplomatic?.type === "negotiate") {
        order = diplomatic;
        major = true;
      }
    } else if (stage === 1) {
      const cities = Object.values(state.cities).filter((city) => city.factionId === player && city.delegationPolicy !== null);
      const marchCandidates = cities.flatMap((city) => {
        const best = selectMarch(state, player, city.id, legal, balanceConfig);
        if (best === undefined) return [];
        const target = state.cities[best.targetCityId]!;
        const capitalBonus = state.factions[target.factionId]?.capitalCityId === target.id ? 0.5 : 0;
        const score = best.troops / Math.max(1_000, target.troops) + capitalBonus;
        return [{ item: best, score }];
      }).sort((a, b) => b.score - a.score || a.item.targetCityId.localeCompare(b.item.targetCityId));
      const selected = marchCandidates.length === 0
        ? undefined
        : selectBoundedCandidate(state, player, `player-march-${playerMarches}`, marchCandidates, balanceConfig);
      if (selected !== undefined) {
        const planned = flankOrders(state, selected);
        if (planned.type === "march") order = planned;
        const target = state.cities[selected.targetCityId]!;
        major = selected.troops >= 12_000 || state.factions[target.factionId]?.capitalCityId === target.id;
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
    const command: GameCommand = major && ask
      ? { type: "proposeAdvisorDecision", order, ...(alternative === undefined ? {} : { alternative }) } : order;
    return {
      command,
      progress: {
        ...progress,
        advisorStage: stayInStage ? stage : stage + 1,
        marches: stayInStage ? nextMarches : 0,
        battleCommands: 0,
      },
    };
  }
  return null;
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
): GameCommand | null {
  if (state.phase !== "battle" || state.battle === null) return null;
  const factionId = state.battle.activeFactionId;
  if (factionId === state.playerFactionId || state.battle.formation?.control === "pending") return null;
  if (state.battle.formation !== undefined) return chooseFormationCommand(state, factionId, balanceConfig);
  const legal = listLegalCommands(state, factionId);
  const hasActed = Object.values(state.battle.units).some((unit) => unit.factionId === factionId && unit.actedThisRound);
  return hasActed ? { type: "endBattleTurn" } : chooseAutomaticBattleCommand(state, factionId, legal, 0);
}

export function nextRequestedAutoBattleCommand(
  state: GameState,
  balanceConfig: AdvisorBalanceConfig = ADVISOR_BALANCE_CONFIG,
): GameCommand | null {
  return state.battle?.formation?.control === "automatic" ? nextAutomatedBattleCommand(state, 0, balanceConfig) : null;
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
): GameCommand {
  const battle = state.battle!;
  const formation = battle.formation!;
  const objective = findVictoryObjective(formation) ?? formation.objective;
  const legal = listLegalCommands(state, factionId);
  const skill = factionDecisionProfile(state, factionId, balanceConfig).tacticalSkill;

  const ownUnits = Object.values(battle.units).filter((unit) => unit.factionId === factionId && unit.troops > 0 && unit.morale > 0);
  const enemies = Object.values(battle.units).filter((unit) => unit.factionId !== factionId && unit.troops > 0 && unit.morale > 0);
  const ownTroops = ownUnits.reduce((sum, unit) => sum + unit.troops, 0);
  const enemyTroops = enemies.reduce((sum, unit) => sum + unit.troops, 0);
  const objectiveTaken = ownUnits.some((unit) => hexDistance(unit.position, objective) === 0);

  if (factionId === battle.attackerFactionId && battle.round >= 5 && !objectiveTaken
    && ownTroops < enemyTroops * (0.20 + 0.18 * skill)
    && legal.some((candidate) => candidate.type === "retreatBattle")) {
    return { type: "retreatBattle" };
  }

  const tileByKey = new Map(battle.tiles.map((tile) => [coordinateKey(tile.position), tile.terrain]));
  const offensiveOptions = legal.flatMap<{ readonly candidate: GameCommand; readonly score: number }>((candidate) => {
    if (candidate.type === "attackBattleUnit" || candidate.type === "shootBattleUnit") {
      const target = battle.units[candidate.targetGeneralId]!;
      const damage = estimateBattleAttackCasualties(state, candidate.attackerGeneralId, candidate.targetGeneralId, candidate.type === "shootBattleUnit");
      const expectedDamage = damage === null ? 0 : (damage.minimum + damage.maximum) / 2;
      const objectivePriority = hexDistance(target.position, objective) === 0
        ? 3_200 + skill * 1_400
        : isTacticalOutpost(formation, target.position)
          ? 250 + skill * 250
          : 0;
      const collapseBonus = (target.morale < 40 || expectedDamage >= target.troops * 0.85) ? skill * 1_500 : 0;
      const envelopment = skill >= 0.55 ? analyzeEnvelopment(battle, target.position, factionId) : { kind: "none" as const };
      const envelopmentBonus = envelopment.kind === "surround" ? 900 * skill : envelopment.kind === "flank" ? 450 * skill : 0;
      return [{ candidate, score: expectedDamage + objectivePriority + collapseBonus + envelopmentBonus }];
    }
    if (candidate.type === "useBattleTactic" && candidate.tactic === "fire" && candidate.targetGeneralId !== undefined && skill >= 0.45) {
      const target = battle.units[candidate.targetGeneralId]!;
      const actor = state.generals[candidate.generalId];
      const targetGeneral = state.generals[candidate.targetGeneralId];
      const damage = estimateBattleAttackCasualties(state, candidate.generalId, candidate.targetGeneralId, true);
      const expectedDamage = damage === null ? 0 : (damage.minimum + damage.maximum) / 2;
      const successProb = Math.min(0.90, Math.max(0.10,
        (40 + Math.floor((actor?.stats.intellect ?? 50) / 2) - Math.floor((targetGeneral?.stats.might ?? 50) / 6)) / 100));
      const terrain = tileByKey.get(coordinateKey(target.position));
      const forestBonus = terrain === "forest" ? 450 * skill : 0;
      const moraleBonus = target.morale < 45 ? 450 * skill : 0;
      return [{ candidate, score: expectedDamage * successProb * (0.55 + 0.45 * skill) + forestBonus + moraleBonus }];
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
      const blockerBonus = hexDistance(target.position, objective) === 0 ? 350 * skill : 0;
      return [{ candidate, score: (Math.min(500, target.troops * 0.03) * skill + blockerBonus) * successProb }];
    }
    return [];
  }).sort((a, b) => b.score - a.score);
  if (offensiveOptions[0] !== undefined && offensiveOptions[0].score > 0) {
    return offensiveOptions[0].candidate;
  }

  const rallyThreshold = 30 + Math.round(skill * 16);
  const rally = legal.find((candidate) => candidate.type === "useBattleTactic" && candidate.tactic === "rally"
    && battle.units[candidate.generalId]!.morale < rallyThreshold);

  const rawMoves = legal.filter((candidate): candidate is Extract<GameCommand, { type: "moveBattleUnit" }> =>
    candidate.type === "moveBattleUnit");
  const objectiveMove = factionId === battle.attackerFactionId && !objectiveTaken
    ? findBattleObjectiveMove(battle, rawMoves)
    : undefined;
  const primaryTarget = [...enemies].sort((a, b) =>
    hexDistance(a.position, objective) - hexDistance(b.position, objective) || a.troops - b.troops)[0];

  const moves = rawMoves.flatMap((candidate) => {
    const unit = battle.units[candidate.generalId]!;
    if (hexDistance(unit.position, objective) === 0) return [];
    const stronghold = formation.stronghold;
    if (factionId === battle.defenderFactionId && stronghold !== undefined
      && hexDistance(unit.position, stronghold) === 0 && hexDistance(stronghold, objective) <= 2) return [];

    if (factionId === battle.attackerFactionId && hexDistance(candidate.destination, objective) === 0) {
      return [{ candidate, score: 4_000 + skill * 2_000 }];
    }

    const distance = (position: typeof objective) => (objectiveTaken || enemies.length > 0 && skill >= 0.65 && factionId === battle.defenderFactionId)
      ? Math.min(...enemies.map((enemy) => hexDistance(position, enemy.position)))
      : hexDistance(position, objective);
    const remaining = distance(candidate.destination);
    const gain = distance(unit.position) - remaining;
    const enemyDistBefore = enemies.length === 0 ? 0 : Math.min(...enemies.map((enemy) => hexDistance(unit.position, enemy.position)));
    const enemyDistAfter = enemies.length === 0 ? 0 : Math.min(...enemies.map((enemy) => hexDistance(candidate.destination, enemy.position)));
    const enemyGain = enemyDistBefore - enemyDistAfter;
    const pathBonus = objectiveMove !== undefined && JSON.stringify(objectiveMove) === JSON.stringify(candidate) ? 30 + skill * 25 : 0;
    const outpostBonus = isTacticalOutpost(formation, candidate.destination) ? 15 + skill * 20 : 0;
    const terrain = tileByKey.get(coordinateKey(candidate.destination));
    const terrainBonus = (terrain === "fort" ? 25 : terrain === "forest" ? 12 : terrain === "river" ? -25 : 0) * skill;

    let flankBonus = 0;
    if (skill >= 0.55 && primaryTarget !== undefined && hexDistance(candidate.destination, primaryTarget.position) === 1) {
      const beforeEnv = analyzeEnvelopment(battle, primaryTarget.position, factionId);
      const movedBattle: BattleState = {
        ...battle,
        units: { ...battle.units, [unit.generalId]: { ...unit, position: candidate.destination } },
      };
      const afterEnv = analyzeEnvelopment(movedBattle, primaryTarget.position, factionId);
      if (afterEnv.directions > beforeEnv.directions) {
        flankBonus = (afterEnv.kind === "surround" ? 900 : afterEnv.kind === "flank" ? 450 : 120) * skill;
      }
    }

    if (gain < 1 && pathBonus === 0 && flankBonus === 0 && !(skill >= 0.50 && enemyGain >= 1)) {
      return [];
    }
    const score = gain * 40 + enemyGain * (25 * skill) - remaining * 10 + pathBonus + outpostBonus + terrainBonus + flankBonus + unit.troops / 1_000;
    return [{ candidate, score }];
  }).sort((a, b) => b.score - a.score);
  return rally ?? moves[0]?.candidate ?? { type: "endBattleTurn" };
}

function isUnitBattleAction(command: GameCommand): boolean {
  return command.type === "shootBattleUnit" || command.type === "moveBattleUnit" || command.type === "waitBattleUnit"
    || command.type === "attackBattleUnit" || command.type === "useBattleTactic";
}

function nextAutomatedBattleCommand(
  state: GameState,
  index: number,
  balanceConfig: AdvisorBalanceConfig = ADVISOR_BALANCE_CONFIG,
): GameCommand | null {
  if (state.phase !== "battle" || state.battle === null) return null;
  const { activeFactionId, attackerFactionId, formation } = state.battle;
  if (formation !== undefined) return formation.control === "pending"
    ? { type: "setBattleControl", control: "automatic" } : chooseFormationCommand(state, activeFactionId, balanceConfig);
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
): FactionActionCommand | null {
  const city = state.cities[cityId];
  if (city === undefined || city.factionId !== factionId || city.actedThisTurn || city.delegationPolicy !== null) {
    return null;
  }
  const realm = state.campaignRules.strategy === "realm";
  const expansion = state.campaignRules.aiPressure === true;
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
    const reinforce = city.troops >= 12_000 && legal.find((command) => command.type === "transportTroops"
      && command.sourceCityId === cityId && command.count === 4_000 && threatens(command.targetCityId)
      && state.cities[command.targetCityId]!.troops < 15_000);
    if (reinforce) return reinforce as Extract<FactionActionCommand, { type: "transportTroops" }>;
  }
  const totalMaintenance = Object.values(state.cities)
    .filter((owned) => owned.factionId === factionId)
    .reduce((sum, owned) => sum + Math.ceil(owned.troops / 10), 0);
  const canSustainRecruit = city.morale >= 35 && state.factions[factionId]!.food >= totalMaintenance + 2_000;
  if (realm && canSustainRecruit && pressure > city.troops * 1.3 && city.troops < 16_000) {
    const reserve = legal.find((action): action is Extract<FactionActionCommand, { type: "recruitTroops" }> =>
      action.type === "recruitTroops" && action.cityId === cityId && action.count === 2_000);
    if (reserve !== undefined) return reserve;
  }
  const march = selectMarch(state, factionId, cityId, legal, balanceConfig);
  if (march !== undefined) return march;

  if (canSustainRecruit && city.troops < (realm && pressure === 0 ? (expansion ? 10_000 : 5_000) : expansion ? 16_000 : 10_000)) {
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
  const improvementCandidates = legal.filter((command): command is Extract<FactionActionCommand, {
    readonly type: "developCity" | "improveCityCommerce" | "improveCityIrrigation"
  }> =>
    (command.type === "developCity" || command.type === "improveCityCommerce" || command.type === "improveCityIrrigation")
      && command.cityId === cityId)
    .sort((left, right) => left.type.localeCompare(right.type))
    .map((command) => {
      const statValue = cityStat(state, cityId, command.type);
      const gain = diminishingImprovementGain(city, statValue, efficiency);
      return { item: command, score: gain * 25 + (100 - statValue) * 0.35 };
    });
  return improvementCandidates.length === 0
    ? null
    : selectBoundedCandidate(state, factionId, `city-${cityId}`, improvementCandidates, balanceConfig);
}

function selectMarch(
  state: GameState,
  factionId: FactionId,
  cityId: CityId,
  legal: readonly GameCommand[],
  balanceConfig: AdvisorBalanceConfig = ADVISOR_BALANCE_CONFIG,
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
  const troopsByFaction = styled ? Object.values(state.cities).reduce<Record<string, number>>((totals, item) => {
    totals[item.factionId] = (totals[item.factionId] ?? 0) + item.troops;
    return totals;
  }, {}) : {};
  const availableWingCount = state.campaignRules.tactics === undefined
    ? 0
    : Math.min(2, Object.values(state.generals).filter((general) =>
      general.cityId === cityId && general.factionId === factionId && isGeneralActive(general) && !general.actedThisTurn).length - 1);
  const reserve = realm && pressure > 0 ? Math.min(6_000, Math.max(1_000, Math.floor(pressure / 4))) : 0;
  const reserveRatio = 0.65 - 0.30 * decisionProfile.tacticalSkill;

  const candidates = legal.filter((command): command is Extract<AdvisorDecisionOrder, { type: "march" }> =>
    command.type === "march" && command.sourceCityId === cityId).flatMap((command) => {
    const target = state.cities[command.targetCityId];
    if (target === undefined || (realm && !city.isSupplied)) return [];
    const safeRear = city.adjacentCityIds.every((id) => id === target.id || !hostile(state, factionId, state.cities[id]!.factionId));
    const exposedTroops = city.adjacentCityIds.reduce((total, id) => {
      const neighbor = state.cities[id];
      return id !== target.id && neighbor !== undefined && hostile(state, factionId, neighbor.factionId)
        ? total + neighbor.troops : total;
    }, 0);
    const defensiveReserve = (delegated || styled) && exposedTroops > 0
      ? Math.ceil(exposedTroops * reserveRatio / 1_000) * 1_000 : reserve;
    if (city.troops - command.troops < (safeRear ? Math.min(defensiveReserve, 2_000) : defensiveReserve)) return [];
    if (!styled) {
      return command.troops >= target.troops * (expansion ? .73 : realm ? 1.05 : 1)
        ? [{ item: command, score: command.troops }]
        : [];
    }
    const general = state.generals[command.generalId]!;
    const wingFactor = command.troops >= 4_000 && availableWingCount > 0
      ? 1 + 0.08 * availableWingCount * decisionProfile.tacticalSkill
      : 1;
    const unsuppliedBonus = target.isSupplied ? 1 : 1 + 0.12 * decisionProfile.tacticalSkill;
    const attack = command.troops * trainingDamageMultiplier(city.training) * (city.morale + 100) * (general.stats.might + 100);
    const defense = Math.max(1, target.troops) * trainingDamageMultiplier(target.training) * (target.morale + 100) * 175;
    const rawRatio = attack / (attack + defense);
    // Common safety filter blocks suicidal attacks even at maximum intellect.
    if (rawRatio < 0.36) return [];
    const effectiveAttack = attack * wingFactor * unsuppliedBonus;
    const winRatio = effectiveAttack / (effectiveAttack + defense);
    const styleOffset = profile.marchChance - 0.56;
    const localSupport = safeRear && (troopsByFaction[factionId] ?? 0) >= 1.75 * (troopsByFaction[target.factionId] ?? Infinity);
    const baseThreshold = (localSupport ? balanceConfig.baseMarchThreshold - 0.08 : balanceConfig.baseMarchThreshold) + styleOffset;
    const threshold = Math.max(0.42, baseThreshold + decisionProfile.attackMarginNoise);
    if (winRatio < threshold) return [];
    const isCapital = state.factions[target.factionId]?.capitalCityId === target.id;
    const score = (winRatio - threshold) * 120
      + (isCapital ? 18 * decisionProfile.tacticalSkill : 0)
      + (!target.isSupplied ? 10 * decisionProfile.tacticalSkill : 0)
      + command.troops / 2_000;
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
    const hegemon = identifyHegemon(state, factionId);
    const expansion = state.campaignRules.aiPressure === true;
    const candidates: ScoredCandidate<FactionActionCommand>[] = [];

    if (state.campaignRules.advisorCourt !== undefined && factionId === state.playerFactionId && advisorActive(state)
      && own.length >= cities.length / 2) {
      const open = legal.find((command): command is Extract<FactionActionCommand, { type: "declareHostility" | "breakAlliance" }> =>
        (command.type === "declareHostility" || command.type === "breakAlliance") && borders.has(command.targetFactionId)
        && strength >= troopCount(command.targetFactionId) * 2);
      if (open !== undefined) return open;
    }

    for (const command of legal) {
      if (command.type === "negotiate" && command.objective === "alliance") {
        if (diplomacyRetryOnCooldown(state, factionId, command.targetFactionId, "alliance")) continue;
        if (hostile(state, factionId, command.targetFactionId)) continue;
        if (hegemon !== null && command.targetFactionId === hegemon.targetFactionId) continue;
        const targetStrength = troopCount(command.targetFactionId);
        if (hegemon !== null) {
          const targetThreatToHegemon = evaluateFactionThreat(state, command.targetFactionId, hegemon.targetFactionId);
          if (targetThreatToHegemon.isHegemon || borders.has(command.targetFactionId)) {
            candidates.push({
              item: command,
              score: (70 + (hegemon.score - 65) * 0.9 + (targetThreatToHegemon.isHegemon ? 18 : 0) + (borders.has(command.targetFactionId) ? 10 : 0))
                * diplomacyWeight,
            });
          }
        } else if (state.campaignRules.advisorCourt !== undefined && enemies.length > 1 && strength < troopCount(enemies[0]!) * 2
          && borders.has(command.targetFactionId) && !enemies.includes(command.targetFactionId)
          && targetStrength >= strength / diplomacyWeight) {
          candidates.push({ item: command, score: 74 * diplomacyWeight });
        }
      } else if (command.type === "negotiate" && command.objective === "truce") {
        if (diplomacyRetryOnCooldown(state, factionId, command.targetFactionId, "truce")) continue;
        if (expansion && (state.factions[factionId]!.truceReviewAfter ?? 0) > state.year * 12 + state.month) continue;
        const targetStrength = troopCount(command.targetFactionId);
        const secondaryFrontUnderHegemon = hegemon !== null && command.targetFactionId !== hegemon.targetFactionId
          && enemies.includes(command.targetFactionId);
        const overwhelmed = targetStrength >= strength * (expansion ? 2.75 : 2) / diplomacyWeight;
        if (secondaryFrontUnderHegemon || overwhelmed) {
          candidates.push({
            item: command,
            score: (secondaryFrontUnderHegemon ? 72 : 66) + Math.min(20, targetStrength / Math.max(1, strength) * 6),
          });
        }
      } else if (command.type === "breakAlliance") {
        if (hegemon !== null && command.targetFactionId === hegemon.targetFactionId
          && hegemon.score >= 78 && strength >= troopCount(command.targetFactionId) * 0.5) {
          candidates.push({ item: command, score: 65 });
        } else if (enemies.length === 0 && own.length >= cities.length / 2
          && borders.has(command.targetFactionId) && strength >= troopCount(command.targetFactionId)) {
          candidates.push({ item: command, score: 58 });
        }
      } else if (command.type === "declareHostility") {
        if (!borders.has(command.targetFactionId)) continue;
        const targetStrength = troopCount(command.targetFactionId);
        if (hegemon !== null && command.targetFactionId === hegemon.targetFactionId
          && strength >= targetStrength * 0.85) {
          candidates.push({ item: command, score: 64 + (hegemon.score - 65) * 0.6 });
        } else if (enemies.length === 0 && (hegemon === null || command.targetFactionId === hegemon.targetFactionId)
          && strength >= targetStrength) {
          candidates.push({ item: command, score: 60 + Math.min(18, strength / Math.max(1, targetStrength) * 8) });
        }
      }
    }

    if (candidates.length === 0) return null;
    candidates.sort((left, right) => right.score - left.score);
    return selectBoundedCandidate(state, factionId, "diplomacy", candidates, balanceConfig);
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

function diplomacyRetryOnCooldown(
  state: GameState,
  factionId: FactionId,
  targetFactionId: FactionId,
  objective: DiplomacyObjective,
): boolean {
  const retryAfter = state.factions[factionId]?.diplomacyRetryAfter?.[targetFactionId]?.[objective];
  return retryAfter !== undefined && retryAfter > state.year * 12 + state.month;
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
