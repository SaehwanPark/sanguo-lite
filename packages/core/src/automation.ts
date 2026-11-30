import { listDelegatedActions, listLegalCommands, stepGame } from "./game.js";
import type {
  DomainError,
  CityId,
  FactionActionCommand,
  FactionId,
  GameCommand,
  GameState,
  RngState,
} from "./model.js";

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
    const { defenderFactionId } = state.battle;
    if (progress.defensePolicy === "player" && defenderFactionId === state.playerFactionId) {
      const command = nextOpponentBattleCommand(state);
      return command === null ? null : { command, progress };
    }
    const command = nextAutomatedBattleCommand(state, progress.battleCommands);
    return command === null ? null : {
      command,
      progress: { ...progress, battleCommands: progress.battleCommands + 1 },
    };
  }
  if (state.phase !== "strategy") return null;

  const delegated = listDelegatedActions(state)[0];
  if (progress.factionIndex === 0 && progress.remainingCities === null && delegated !== undefined) {
    return { command: delegated, progress };
  }
  if (progress.aiPolicy === "passive") return { command: { type: "endTurn" }, progress: null };

  const factionIds = Object.values(state.factions).map((faction) => faction.id)
    .sort().filter((factionId) => factionId !== state.playerFactionId);
  let { factionIndex, remainingCities, marched } = progress;
  for (; factionIndex < factionIds.length; factionIndex += 1) {
    const factionId = factionIds[factionIndex]!;
    const aiState = { ...state, activeFactionId: factionId };
    const legal = listLegalCommands(aiState, factionId);
    const cityIds = remainingCities ?? Object.values(state.cities)
      .filter((city) => city.factionId === factionId)
      .map((city) => city.id)
      .sort();
    for (const [index, cityId] of cityIds.entries()) {
      const action = chooseAiCityAction(aiState, factionId, cityId, legal);
      if (action === null || (action.type === "march" && marched)) continue;
      return {
        command: { type: "aiAction", factionId, command: action },
        progress: {
          ...progress, factionIndex, remainingCities: cityIds.slice(index + 1),
          marched: marched || action.type === "march", battleCommands: 0,
        },
      };
    }
    const diplomacy = chooseAiDiplomacyAction(aiState, factionId, legal);
    remainingCities = null;
    marched = false;
    if (diplomacy !== null) {
      return {
        command: { type: "aiAction", factionId, command: diplomacy },
        progress: { ...progress, factionIndex: factionIndex + 1, remainingCities, marched, battleCommands: 0 },
      };
    }
  }
  return { command: { type: "endTurn" }, progress: null };
}

export function nextPlayerBattleCommand(state: GameState): GameCommand | null {
  if (state.phase !== "battle" || state.battle?.activeFactionId !== state.playerFactionId) return null;
  const legal = listLegalCommands(state, state.playerFactionId);
  const hasActed = Object.values(state.battle.units)
    .some((unit) => unit.factionId === state.playerFactionId && unit.actedThisRound);
  return hasActed && !legal.some(isUnitBattleAction) ? { type: "endBattleTurn" } : null;
}

export function nextOpponentBattleCommand(state: GameState): GameCommand | null {
  if (state.phase !== "battle" || state.battle === null) return null;
  const factionId = state.battle.activeFactionId;
  if (factionId === state.playerFactionId) return null;
  const legal = listLegalCommands(state, factionId);
  const hasActed = Object.values(state.battle.units).some((unit) => unit.factionId === factionId && unit.actedThisRound);
  return hasActed ? { type: "endBattleTurn" } : chooseAutomaticBattleCommand(state, factionId, legal, 0);
}

function isUnitBattleAction(command: GameCommand): boolean {
  return command.type === "moveBattleUnit" || command.type === "waitBattleUnit"
    || command.type === "attackBattleUnit" || command.type === "useBattleTactic";
}

function nextAutomatedBattleCommand(state: GameState, index: number): GameCommand | null {
  if (state.phase !== "battle" || state.battle === null) return null;
  const { activeFactionId, attackerFactionId } = state.battle;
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
  const marches = legal.filter((command): command is Extract<FactionActionCommand, { readonly type: "march" }> =>
    command.type === "march" && command.sourceCityId === cityId)
    .filter((command) => {
      const target = state.cities[command.targetCityId];
      return target !== undefined && command.troops >= target.troops;
    })
    .sort((left, right) => right.troops - left.troops || left.targetCityId.localeCompare(right.targetCityId));
  if (marches[0] !== undefined) {
    return marches[0];
  }

  if (city.troops < 10_000) {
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
): Extract<FactionActionCommand, { readonly type: "negotiate" }> | null {
  const ownTroops = Object.values(state.cities).filter((city) => city.factionId === factionId).reduce((sum, city) => sum + city.troops, 0);
  const playerTroops = Object.values(state.cities).filter((city) => city.factionId === state.playerFactionId).reduce((sum, city) => sum + city.troops, 0);
  if (ownTroops * 2 >= playerTroops) {
    return null;
  }
  return legal.find((command): command is Extract<FactionActionCommand, { readonly type: "negotiate" }> =>
    command.type === "negotiate" && command.objective === "truce" && command.targetFactionId === state.playerFactionId) ?? null;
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
  const distance = axialDistance(unit.position, target.position);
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
    .sort((left, right) => axialDistance(left.destination, target.position) - axialDistance(right.destination, target.position)
      || left.destination.r - right.destination.r
      || left.destination.q - right.destination.q);
  if (moves[0] !== undefined && axialDistance(moves[0].destination, target.position) < distance) {
    return moves[0];
  }
  return { type: "endBattleTurn" };
}

function axialDistance(left: { readonly q: number; readonly r: number }, right: { readonly q: number; readonly r: number }): number {
  return Math.max(Math.abs(left.q - right.q), Math.abs(left.r - right.r), Math.abs(left.q + left.r - right.q - right.r));
}
