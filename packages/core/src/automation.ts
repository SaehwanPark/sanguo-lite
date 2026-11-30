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

export function planAutomaticActions(
  initialState: GameState,
  initialRng: RngState,
  aiPolicy: AiPolicy = "auto",
  defensePolicy: DefensePolicy = "automatic",
): AutomaticActionsPlan {
  let state = initialState;
  let rng = initialRng;
  const commands: GameCommand[] = [];
  let failure: Extract<AutomaticActionsPlan, { readonly ok: false }> | null = null;

  const apply = (command: GameCommand): boolean => {
    const result = stepGame(state, command, rng);
    if (!result.ok) {
      failure = { ok: false, command, error: result.error };
      return false;
    }
    commands.push(command);
    state = result.nextState;
    rng = result.nextRng;
    return true;
  };
  const getState = (): GameState => state;

  while (state.phase === "strategy") {
    const command = listDelegatedActions(state)[0];
    if (command === undefined) {
      break;
    }
    if (!apply(command)) {
      return failure!;
    }
  }

  if (aiPolicy === "auto") {
    const factionIds = Object.keys(state.factions).sort()
      .filter((factionId) => factionId !== state.playerFactionId);
    for (const factionId of factionIds) {
      const cityIds = Object.values(state.cities)
        .filter((city) => city.factionId === factionId)
        .map((city) => city.id)
        .sort();
      let marchedThisTurn = false;
      for (const cityId of cityIds) {
        if (state.phase !== "strategy") {
          break;
        }
        const aiState = { ...state, activeFactionId: factionId as FactionId };
        const legal = listLegalCommands(aiState, factionId as FactionId);
        const action = chooseAiCityAction(aiState, factionId as FactionId, cityId, legal);
        if (action?.type === "march" && marchedThisTurn) {
          continue;
        }
        if (action === null) {
          continue;
        }
        const command: GameCommand = { type: "aiAction", factionId: factionId as FactionId, command: action };
        if (!apply(command)) {
          return failure!;
        }
        if (action.type === "march") {
          marchedThisTurn = true;
        }
        if (getState().phase === "battle") {
          const battle = state.battle;
          const intervene = defensePolicy === "player"
            && battle?.defenderFactionId === initialState.playerFactionId;
          const battlePlan = intervene
            ? planAutomaticBattleTurn(state, rng)
            : planAutomaticBattleActions(state, rng);
          if (!battlePlan.ok) {
            return battlePlan;
          }
          commands.push(...battlePlan.commands);
          state = battlePlan.nextState;
          rng = battlePlan.nextRng;
        }
      }

      if (state.phase !== "strategy") {
        break;
      }
      const aiState = { ...state, activeFactionId: factionId as FactionId };
      const legal = listLegalCommands(aiState, factionId as FactionId);
      const diplomacy = chooseAiDiplomacyAction(aiState, factionId as FactionId, legal);
      if (diplomacy !== null) {
        const command: GameCommand = { type: "aiAction", factionId: factionId as FactionId, command: diplomacy };
        if (!apply(command)) {
          return failure!;
        }
      }
    }
  }

  return { ok: true, commands, nextState: state, nextRng: rng };
}

export function planAutomaticBattleActions(initialState: GameState, initialRng: RngState): AutomaticActionsPlan {
  let state = initialState;
  let rng = initialRng;
  const commands: GameCommand[] = [];
  let failure: Extract<AutomaticActionsPlan, { readonly ok: false }> | null = null;

  const apply = (command: GameCommand): boolean => {
    const result = stepGame(state, command, rng);
    if (!result.ok) {
      failure = { ok: false, command, error: result.error };
      return false;
    }
    commands.push(command);
    state = result.nextState;
    rng = result.nextRng;
    return true;
  };

  for (let index = 0; index < MAX_AUTOMATED_BATTLE_COMMANDS; index += 1) {
    if (state.phase !== "battle" || state.battle === null) {
      return { ok: true, commands, nextState: state, nextRng: rng };
    }
    const factionId = state.battle.activeFactionId;
    const legal = listLegalCommands(state, factionId);
    const command = chooseAutomaticBattleCommand(state, factionId, legal, index);
    if (!apply(command)) {
      return failure!;
    }
  }

  if (state.phase === "battle" && state.battle !== null) {
    let factionId = state.battle.activeFactionId;
    const attackerFactionId = state.battle.attackerFactionId;
    if (factionId !== attackerFactionId) {
      if (!apply({ type: "endBattleTurn" })) {
        return failure!;
      }
      factionId = state.battle?.activeFactionId ?? factionId;
    }
    if (factionId === attackerFactionId && !apply({ type: "retreatBattle" })) {
      return failure!;
    }
  }
  return { ok: true, commands, nextState: state, nextRng: rng };
}

export function planAutomaticBattleTurn(initialState: GameState, initialRng: RngState): AutomaticActionsPlan {
  const battle = initialState.battle;
  if (initialState.phase !== "battle" || battle === null) {
    return { ok: true, commands: [], nextState: initialState, nextRng: initialRng };
  }

  let state = initialState;
  let rng = initialRng;
  const factionId = battle.activeFactionId;
  const commands: GameCommand[] = [];
  const apply = (command: GameCommand): DomainError | null => {
    const result = stepGame(state, command, rng);
    if (!result.ok) {
      return result.error;
    }
    commands.push(command);
    state = result.nextState;
    rng = result.nextRng;
    return null;
  };

  const legal = listLegalCommands(state, factionId);
  const action = chooseAutomaticBattleCommand(state, factionId, legal, 0);
  const actionError = apply(action);
  if (actionError !== null) {
    return { ok: false, command: action, error: actionError };
  }
  if (state.phase === "battle" && state.battle?.activeFactionId === factionId) {
    const endTurn: GameCommand = { type: "endBattleTurn" };
    const endTurnError = apply(endTurn);
    if (endTurnError !== null) {
      return { ok: false, command: endTurn, error: endTurnError };
    }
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
