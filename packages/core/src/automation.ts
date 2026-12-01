import { trainingDamageMultiplier } from "./city-actions.js";
import { hexDistance } from "./battle-map.js";
import { advisorProfile, defaultStrategyPolicy, estimateBattleAttackCasualties, listDelegatedActions, listLegalCommands, stepGame } from "./game.js";
import type {
  DomainError,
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
}

export function beginMonthClose(aiPolicy: AiPolicy, defensePolicy: DefensePolicy): MonthProgress {
  return { aiPolicy, defensePolicy, factionIndex: 0, remainingCities: null, marched: false, battleCommands: 0 };
}

interface MonthCommand {
  readonly command: GameCommand;
  readonly progress: MonthProgress | null;
}

/** Selects the next command at a committed boundary. Null means play stops for player input or an ending. */
export function nextMonthCommand(state: GameState, progress: MonthProgress): MonthCommand | null {
  if (state.phase === "battle" && state.battle !== null) {
    const { defenderFactionId, formation } = state.battle;
    if (progress.defensePolicy === "player" && defenderFactionId === state.playerFactionId && formation?.control !== "automatic") {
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

  if (progress.factionIndex === 0 && progress.remainingCities === null && state.campaignRules.strategyBriefing !== undefined) {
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
          ...progress, factionIndex, remainingCities: cityIds.slice(index + 1),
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
      const policy = defaultStrategyPolicy(aiState, factionId);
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
    && general.cityId === action.sourceCityId && general.factionId === state.activeFactionId && !general.actedThisTurn)
    .sort((a, b) => b.stats.might - a.stats.might || a.id.localeCompare(b.id)).slice(0, action.troops >= 9_000 ? 2 : 1);
  const share = Math.floor(action.troops / (officers.length + 1) / 1_000) * 1_000;
  return officers.length === 0 ? action : { ...action, wings: officers.map(({ id }) => ({ generalId: id, troops: share })) };
}

function chooseFormationCommand(state: GameState, factionId: FactionId): GameCommand {
  const battle = state.battle!;
  const objective = battle.formation!.objective;
  const legal = listLegalCommands(state, factionId);
  const attacks = legal.flatMap((candidate) => {
    if (candidate.type !== "attackBattleUnit" && candidate.type !== "shootBattleUnit") return [];
    const target = battle.units[candidate.targetGeneralId]!;
    const damage = estimateBattleAttackCasualties(state, candidate.attackerGeneralId, candidate.targetGeneralId, candidate.type === "shootBattleUnit");
    const score = (damage?.maximum ?? 0) + (hexDistance(target.position, objective) === 0 ? 4000 : 0);
    return [{ candidate, score }];
  }).sort((a, b) => b.score - a.score);
  if (attacks[0] !== undefined) return attacks[0].candidate;

  const enemies = Object.values(battle.units).filter((unit) => unit.factionId !== factionId && unit.troops > 0 && unit.morale > 0);
  const objectiveTaken = Object.values(battle.units).some((unit) => unit.factionId === factionId && unit.troops > 0
    && unit.morale > 0 && hexDistance(unit.position, objective) === 0);
  const moves = legal.flatMap((candidate) => {
    if (candidate.type !== "moveBattleUnit") return [];
    const unit = battle.units[candidate.generalId]!;
    if (hexDistance(unit.position, objective) === 0) return [];
    const stronghold = battle.formation?.stronghold;
    if (factionId === battle.defenderFactionId && stronghold !== undefined
      && hexDistance(unit.position, stronghold) === 0 && hexDistance(stronghold, objective) <= 2) return [];
    const distance = (position: typeof objective) => objectiveTaken
      ? Math.min(...enemies.map((enemy) => hexDistance(position, enemy.position))) : hexDistance(position, objective);
    const remaining = distance(candidate.destination);
    const gain = distance(unit.position) - remaining;
    return gain < 1 ? [] : [{ candidate, score: gain * 40 - remaining * 10 + unit.troops / 1000 }];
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
  const styled = state.campaignRules.advisorStyles !== undefined;
  const profile = advisorProfile(state, factionId);
  const enemyCities = realm ? city.adjacentCityIds.flatMap((id) => {
    const enemy = state.cities[id];
    return enemy !== undefined && hostile(state, factionId, enemy.factionId) ? [enemy] : [];
  }) : [];
  const pressure = Math.max(0, ...enemyCities.map(({ troops }) => troops));
  const desiredReserve = realm && pressure > 0 ? Math.min(6_000, Math.max(1_000, Math.floor(pressure / 4))) : 0;
  if (expansion && enemyCities.length === 0) {
    const threatens = (id: CityId) => state.cities[id]?.adjacentCityIds.some((neighbor) =>
      hostile(state, factionId, state.cities[neighbor]!.factionId)) ?? false;
    const officers = Object.values(state.generals).filter((general) => general.cityId === cityId && general.factionId === factionId);
    const transfer = officers.length >= 2 && legal.find((command) => command.type === "moveGeneral" && command.sourceCityId === cityId
      && threatens(command.targetCityId) && !Object.values(state.generals).some((general) =>
        general.cityId === command.targetCityId && general.factionId === factionId));
    if (transfer) return transfer as Extract<FactionActionCommand, { type: "moveGeneral" }>;
    const reinforce = city.troops >= 12_000 && legal.find((command) => command.type === "transportTroops"
      && command.sourceCityId === cityId && command.count === 4_000 && threatens(command.targetCityId)
      && state.cities[command.targetCityId]!.troops < 15_000);
    if (reinforce) return reinforce as Extract<FactionActionCommand, { type: "transportTroops" }>;
  }
  if (realm && pressure > city.troops * 1.3 && city.troops < 16_000) {
    const reserve = legal.find((action): action is Extract<FactionActionCommand, { type: "recruitTroops" }> =>
      action.type === "recruitTroops" && action.cityId === cityId && action.count === 2_000);
    if (reserve !== undefined) return reserve;
  }
  const marches = legal.filter((command): command is Extract<FactionActionCommand, { readonly type: "march" }> =>
    command.type === "march" && command.sourceCityId === cityId)
    .filter((command) => {
      const target = state.cities[command.targetCityId];
      if (target === undefined || (realm && (!city.isSupplied || city.troops - command.troops < desiredReserve))) return false;
      if (!styled) return command.troops >= target.troops * (expansion ? .73 : realm ? 1.05 : 1);
      const general = state.generals[command.generalId]!;
      const attacker = command.troops * trainingDamageMultiplier(city.training) * (city.morale + 100) * (general.stats.might + 100);
      const defender = Math.max(1, target.troops) * trainingDamageMultiplier(target.training) * (target.morale + 100) * 175;
      return attacker / (attacker + defender) >= profile.marchChance;
    })
    .sort((left, right) => right.troops - left.troops
      || (realm ? state.generals[right.generalId]!.stats.might - state.generals[left.generalId]!.stats.might : 0)
      || left.targetCityId.localeCompare(right.targetCityId));
  if (marches[0] !== undefined) {
    return marches[0];
  }

  if (city.troops < (realm && pressure === 0 ? (expansion ? 10_000 : 5_000) : expansion ? 16_000 : 10_000)) {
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
  const improvement = legal.filter((command): command is Extract<FactionActionCommand, {
    readonly type: "developCity" | "improveCityCommerce" | "improveCityIrrigation"
  }> =>
    (command.type === "developCity" || command.type === "improveCityCommerce" || command.type === "improveCityIrrigation")
      && command.cityId === cityId)
    .sort((left, right) => cityStat(state, cityId, left.type) - cityStat(state, cityId, right.type)
      || left.type.localeCompare(right.type))[0];
  return improvement ?? null;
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
    if (enemies.length > 0) {
      const expansion = state.campaignRules.aiPressure === true;
      if (expansion && (state.factions[factionId]!.truceReviewAfter ?? 0) > state.year * 12 + state.month) return null;
      const diplomacy = advisorProfile(state, factionId).diplomacy;
      for (const enemy of enemies) {
        if (troopCount(enemy) < strength * (expansion ? 2.75 : 2) / diplomacy) continue;
        const truce = legal.find((command): command is Extract<FactionActionCommand, { type: "negotiate" }> =>
          command.type === "negotiate" && command.objective === "truce" && command.targetFactionId === enemy);
        if (truce !== undefined) return truce;
      }
      return null;
    }
    return legal.find((command): command is Extract<FactionActionCommand, { type: "declareHostility" | "breakAlliance" }> =>
      (command.type === "declareHostility" || (command.type === "breakAlliance" && own.length >= cities.length / 2))
        && borders.has(command.targetFactionId) && strength >= troopCount(command.targetFactionId)) ?? null;
  }
  const ownTroops = Object.values(state.cities).filter((city) => city.factionId === factionId).reduce((sum, city) => sum + city.troops, 0);
  const playerTroops = Object.values(state.cities).filter((city) => city.factionId === state.playerFactionId).reduce((sum, city) => sum + city.troops, 0);
  if (ownTroops * 2 >= playerTroops) {
    return null;
  }
  return legal.find((command): command is Extract<FactionActionCommand, { readonly type: "negotiate" }> =>
    command.type === "negotiate" && command.objective === "truce" && command.targetFactionId === state.playerFactionId) ?? null;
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
