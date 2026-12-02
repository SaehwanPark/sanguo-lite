import { advisorActive, canAskAdvisorDecision, decisiveBattle } from "./advisor-court.js";
import { assessStrategyPolicies } from "./strategy.js";
import { diminishingImprovementGain, trainingDamageMultiplier } from "./city-actions.js";
import { cityAdministrativeEfficiency } from "./economy.js";
import { evaluateFactionThreat, identifyHegemon } from "./diplomacy.js";
import { findBattleObjectiveMove, findVictoryObjective, hexDistance, isTacticalOutpost } from "./battle-map.js";
import { MODELING_CONFIG } from "./modeling-config.js";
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

function boundedRationalityTemperature(state: GameState, factionId: FactionId): number {
  const { temperatures, advisorTemperatureMin, advisorTemperatureMax } = MODELING_CONFIG.friction.boundedRationality;
  if (factionId === state.playerFactionId) {
    const intellect = strategyAdvisor(state, factionId)?.stats.intellect ?? 70;
    const ratio = Math.max(0, Math.min(1, (intellect - 50) / 50));
    return advisorTemperatureMax - (advisorTemperatureMax - advisorTemperatureMin) * ratio;
  }
  return temperatures[state.difficulty ?? "normal"];
}

function selectBoundedCandidate<T>(
  state: GameState,
  factionId: FactionId,
  salt: string,
  candidates: readonly ScoredCandidate<T>[],
): T {
  if (candidates.length === 1) return candidates[0]!.item;
  const maxScore = Math.max(...candidates.map((candidate) => candidate.score));
  const minScore = Math.min(...candidates.map((candidate) => candidate.score));
  const denom = Math.max(1, Math.abs(maxScore), maxScore - minScore);
  const normalized = candidates.map((candidate) => ({
    item: candidate.item,
    score: 100 + (100 * (candidate.score - maxScore)) / denom,
  }));
  const temperature = boundedRationalityTemperature(state, factionId);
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
export function nextMonthCommand(state: GameState, progress: MonthProgress): MonthCommand | null {
  if (state.pendingDecision != null) return null;
  if (state.phase === "battle" && state.battle !== null) {
    const { defenderFactionId, formation } = state.battle;
    const courtBattle = state.campaignRules.advisorCourt !== undefined && advisorActive(state);
    if (courtBattle && progress.defensePolicy === "player" && decisiveBattle(state, state.battle)
      && formation?.control !== "automatic") {
      if (formation?.control === "pending") return null;
      const command = nextPlayerBattleCommand(state) ?? nextOpponentBattleCommand(state);
      return command === null ? null : { command, progress };
    }
    if (!courtBattle && progress.defensePolicy === "player" && defenderFactionId === state.playerFactionId && formation?.control !== "automatic") {
      if (formation?.control === "pending") return null;
      const command = nextPlayerBattleCommand(state) ?? nextOpponentBattleCommand(state);
      return command === null ? null : { command, progress };
    }
    const command = nextAutomatedBattleCommand(state, progress.battleCommands);
    return command === null ? null : {
      command,
      progress: { ...progress, battleCommands: progress.battleCommands + 1 },
    };
  }
  if (state.phase !== "strategy") return null;

  if (state.campaignRules.advisorCourt !== undefined && progress.factionIndex === 0 && progress.remainingCities === null) {
    const selected = nextCourtOrder(state, progress);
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
  let marches = progress.marches ?? (marched ? 1 : 0);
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
      const action = chooseAiCityAction(aiState, factionId, cityId, eligible);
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
      const action = chooseAiDiplomacyAction(aiState, factionId, legal);
      if (action !== null) return {
        command: { type: "aiAction", factionId, command: action },
        progress: { ...progress, factionIndex, remainingCities: [], marched, marches, battleCommands: 0 },
      };
    }
    if (sharedStrategy) {
      const assessments = assessStrategyPolicies(aiState, factionId);
      const policy = assessments.length > 0
        ? selectBoundedCandidate(aiState, factionId, "ai-policy", assessments.map((entry) => ({ item: entry.policy, score: entry.score })))
        : defaultStrategyPolicy(aiState, factionId);
      if (policy !== null) return {
        command: { type: "aiAction", factionId, command: { type: "approveStrategyPolicy", policy } },
        progress: { ...progress, factionIndex, remainingCities: [], marched, marches, battleCommands: 0 },
      };
    }
    const diplomacy = chooseAiDiplomacyAction(aiState, factionId, legal);
    remainingCities = null;
    marched = false;
    marches = 0;
    if (diplomacy !== null) {
      return {
        command: { type: "aiAction", factionId, command: diplomacy },
        progress: { ...progress, factionIndex: factionIndex + 1, remainingCities, marched, battleCommands: 0, ...(realm ? { marches } : {}) },
      };
    }
  }
  return { command: { type: "endTurn" }, progress: null };
}

function nextCourtOrder(state: GameState, progress: MonthProgress): MonthCommand | null {
  const player = state.playerFactionId;
  const first = progress.advisorStage ?? 0;
  if (first >= 4) return null;
  if (!advisorActive(state)) {
    if (progress.delegateRemaining && first === 0 && planStrategyPolicy(state, player, "stabilize", true).commands.length > 0) {
      return { command: { type: "delegateRemaining", policy: "stabilize" }, progress: { ...progress, advisorStage: 4 } };
    }
    return null;
  }
  const legal = listLegalCommands(state, player);
  const ask = canAskAdvisorDecision(state) && progress.defensePolicy === "player";
  for (let stage = first; stage < 4; stage += 1) {
    let order: AdvisorDecisionOrder | undefined;
    let alternative: AdvisorDecisionOrder | undefined;
    let major = false;
    if (stage === 0) {
      const diplomatic = chooseAiDiplomacyAction(state, player, legal);
      if (diplomatic?.type === "declareHostility" || diplomatic?.type === "breakAlliance" || diplomatic?.type === "negotiate") {
        order = diplomatic;
        major = true;
      }
    } else if (stage === 1) {
      const cities = Object.values(state.cities).filter((city) => city.factionId === player && city.delegationPolicy !== null);
      const selected = cities.flatMap((city) => {
        const best = selectMarch(state, player, city.id, legal);
        return best === undefined ? [] : [best];
      }).sort((a, b) => b.troops / Math.max(1_000, state.cities[b.targetCityId]!.troops)
        - a.troops / Math.max(1_000, state.cities[a.targetCityId]!.troops) || a.targetCityId.localeCompare(b.targetCityId))[0];
      if (selected !== undefined) {
        const planned = flankOrders(state, selected);
        if (planned.type === "march") order = planned;
        const target = state.cities[selected.targetCityId]!;
        major = selected.troops >= 12_000 || state.factions[target.factionId]?.capitalCityId === target.id;
      }
    } else if (stage === 2) {
      const reward = chooseRewardGeneralAction(state, player);
      if (reward !== null) {
        return { command: reward, progress: { ...progress, advisorStage: stage, battleCommands: 0 } };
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
      const assessments = assessStrategyPolicies(state, player);
      const [best, second] = assessments;
      if (best !== undefined && second !== undefined && Math.abs(best.score - second.score) <= Math.max(1, Math.abs(best.score) * 0.004)) {
        order = { type: "approveStrategyPolicy", policy: best.policy };
        alternative = { type: "approveStrategyPolicy", policy: second.policy };
        major = true;
      } else if (assessments.length > 0) {
        const selectedPolicy = selectBoundedCandidate(
          state,
          player,
          "advisor-policy",
          assessments.map((entry) => ({ item: entry.policy, score: entry.score })),
        );
        order = { type: "approveStrategyPolicy", policy: selectedPolicy };
      }
    }
    if (order === undefined) continue;
    const command: GameCommand = major && ask
      ? { type: "proposeAdvisorDecision", order, ...(alternative === undefined ? {} : { alternative }) } : order;
    return { command, progress: { ...progress, advisorStage: stage + 1, battleCommands: 0 } };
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

export function nextOpponentBattleCommand(state: GameState): GameCommand | null {
  if (state.phase !== "battle" || state.battle === null) return null;
  const factionId = state.battle.activeFactionId;
  if (factionId === state.playerFactionId || state.battle.formation?.control === "pending") return null;
  if (state.battle.formation !== undefined) return chooseFormationCommand(state, factionId);
  const legal = listLegalCommands(state, factionId);
  const hasActed = Object.values(state.battle.units).some((unit) => unit.factionId === factionId && unit.actedThisRound);
  return hasActed ? { type: "endBattleTurn" } : chooseAutomaticBattleCommand(state, factionId, legal, 0);
}

export function nextRequestedAutoBattleCommand(state: GameState): GameCommand | null {
  return state.battle?.formation?.control === "automatic" ? nextAutomatedBattleCommand(state, 0) : null;
}

function flankOrders(state: GameState, action: FactionActionCommand): FactionActionCommand {
  if (state.campaignRules.tactics === undefined || action.type !== "march" || action.troops < 4_000) return action;
  const officers = Object.values(state.generals).filter((general) => general.id !== action.generalId
    && general.cityId === action.sourceCityId && general.factionId === state.activeFactionId && isGeneralActive(general) && !general.actedThisTurn)
    .sort((a, b) => b.stats.might - a.stats.might || a.id.localeCompare(b.id)).slice(0, action.troops >= 9_000 ? 2 : 1);
  const share = Math.floor(action.troops / (officers.length + 1) / 1_000) * 1_000;
  return officers.length === 0 ? action : { ...action, wings: officers.map(({ id }) => ({ generalId: id, troops: share })) };
}

function chooseFormationCommand(state: GameState, factionId: FactionId): GameCommand {
  const battle = state.battle!;
  const formation = battle.formation!;
  const objective = findVictoryObjective(formation) ?? formation.objective;
  const legal = listLegalCommands(state, factionId);
  const attacks = legal.flatMap((candidate) => {
    if (candidate.type !== "attackBattleUnit" && candidate.type !== "shootBattleUnit") return [];
    const target = battle.units[candidate.targetGeneralId]!;
    const damage = estimateBattleAttackCasualties(state, candidate.attackerGeneralId, candidate.targetGeneralId, candidate.type === "shootBattleUnit");
    const objectivePriority = hexDistance(target.position, objective) === 0
      ? 4000
      : isTacticalOutpost(formation, target.position)
        ? 300
        : 0;
    const expectedDamage = damage === null ? 0 : (damage.minimum + damage.maximum) / 2;
    const score = expectedDamage + objectivePriority;
    return [{ candidate, score }];
  }).sort((a, b) => b.score - a.score);
  if (attacks[0] !== undefined) return attacks[0].candidate;

  const enemies = Object.values(battle.units).filter((unit) => unit.factionId !== factionId && unit.troops > 0 && unit.morale > 0);
  const objectiveTaken = Object.values(battle.units).some((unit) => unit.factionId === factionId && unit.troops > 0
    && unit.morale > 0 && hexDistance(unit.position, objective) === 0);
  const rawMoves = legal.filter((candidate): candidate is Extract<GameCommand, { type: "moveBattleUnit" }> =>
    candidate.type === "moveBattleUnit");
  const objectiveMove = factionId === battle.attackerFactionId && !objectiveTaken
    ? findBattleObjectiveMove(battle, rawMoves)
    : undefined;
  const moves = rawMoves.flatMap((candidate) => {
    const unit = battle.units[candidate.generalId]!;
    if (hexDistance(unit.position, objective) === 0) return [];
    const stronghold = formation.stronghold;
    if (factionId === battle.defenderFactionId && stronghold !== undefined
      && hexDistance(unit.position, stronghold) === 0 && hexDistance(stronghold, objective) <= 2) return [];
    const distance = (position: typeof objective) => objectiveTaken
      ? Math.min(...enemies.map((enemy) => hexDistance(position, enemy.position))) : hexDistance(position, objective);
    const remaining = distance(candidate.destination);
    const gain = distance(unit.position) - remaining;
    const pathBonus = objectiveMove !== undefined && JSON.stringify(objectiveMove) === JSON.stringify(candidate) ? 25 : 0;
    const outpostBonus = isTacticalOutpost(formation, candidate.destination) ? 15 : 0;
    if (gain < 1 && pathBonus === 0) return [];
    return [{ candidate, score: gain * 40 - remaining * 10 + pathBonus + outpostBonus + unit.troops / 1000 }];
  }).sort((a, b) => b.score - a.score);
  const rally = legal.find((candidate) => candidate.type === "useBattleTactic" && candidate.tactic === "rally"
    && battle.units[candidate.generalId]!.morale < 35);
  return rally ?? moves[0]?.candidate ?? { type: "endBattleTurn" };
}

function isUnitBattleAction(command: GameCommand): boolean {
  return command.type === "shootBattleUnit" || command.type === "moveBattleUnit" || command.type === "waitBattleUnit"
    || command.type === "attackBattleUnit" || command.type === "useBattleTactic";
}

function nextAutomatedBattleCommand(state: GameState, index: number): GameCommand | null {
  if (state.phase !== "battle" || state.battle === null) return null;
  const { activeFactionId, attackerFactionId, formation } = state.battle;
  if (formation !== undefined) return formation.control === "pending"
    ? { type: "setBattleControl", control: "automatic" } : chooseFormationCommand(state, activeFactionId);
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
  const march = selectMarch(state, factionId, cityId, legal);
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
    : selectBoundedCandidate(state, factionId, `city-${cityId}`, improvementCandidates);
}

function selectMarch(state: GameState, factionId: FactionId, cityId: CityId, legal: readonly GameCommand[]) {
  const city = state.cities[cityId]!;
  const realm = state.campaignRules.strategy === "realm";
  const expansion = state.campaignRules.aiPressure === true;
  const styled = state.campaignRules.advisorStyles !== undefined;
  const profile = advisorProfile(state, factionId);
  const pressure = Math.max(0, ...city.adjacentCityIds.flatMap((id) => {
    const target = state.cities[id];
    return target !== undefined && hostile(state, factionId, target.factionId) ? [target.troops] : [];
  }));
  const delegated = state.campaignRules.advisorCourt !== undefined && factionId === state.playerFactionId && advisorActive(state);
  const troopsByFaction = delegated ? Object.values(state.cities).reduce<Record<string, number>>((totals, item) => {
    totals[item.factionId] = (totals[item.factionId] ?? 0) + item.troops;
    return totals;
  }, {}) : {};
  const reserve = realm && pressure > 0 ? Math.min(6_000, Math.max(1_000, Math.floor(pressure / 4))) : 0;
  return legal.filter((command): command is Extract<AdvisorDecisionOrder, { type: "march" }> =>
    command.type === "march" && command.sourceCityId === cityId).filter((command) => {
    const target = state.cities[command.targetCityId];
    if (target === undefined || (realm && !city.isSupplied)) return false;
    const safeRear = delegated && city.adjacentCityIds.every((id) => id === target.id || !hostile(state, factionId, state.cities[id]!.factionId));
    const exposedTroops = delegated ? city.adjacentCityIds.reduce((total, id) => {
      const neighbor = state.cities[id];
      return id !== target.id && neighbor !== undefined && hostile(state, factionId, neighbor.factionId)
        ? total + neighbor.troops : total;
    }, 0) : 0;
    const defensiveReserve = delegated && exposedTroops > 0
      ? Math.ceil(exposedTroops * 0.7 / 1_000) * 1_000 : reserve;
    if (city.troops - command.troops < (safeRear ? Math.min(defensiveReserve, 2_000) : defensiveReserve)) return false;
    if (!styled) return command.troops >= target.troops * (expansion ? .73 : realm ? 1.05 : 1);
    const general = state.generals[command.generalId]!;
    const attack = command.troops * trainingDamageMultiplier(city.training) * (city.morale + 100) * (general.stats.might + 100);
    const defense = Math.max(1, target.troops) * trainingDamageMultiplier(target.training) * (target.morale + 100) * 175;
    const localSupport = safeRear && (troopsByFaction[factionId] ?? 0) >= 1.75 * (troopsByFaction[target.factionId] ?? Infinity);
    return attack / (attack + defense) >= (localSupport ? Math.max(0.50, profile.marchChance - 0.13) : profile.marchChance);
  }).sort((left, right) => right.troops - left.troops
    || (realm ? state.generals[right.generalId]!.stats.might - state.generals[left.generalId]!.stats.might : 0)
    || left.targetCityId.localeCompare(right.targetCityId))[0];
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
    return selectBoundedCandidate(state, factionId, "diplomacy", candidates);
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
