import type {
  BattleAssignment,
  BattleControl,
  BattlefieldLayout,
  BattleId,
  BattleState,
  BattleTerrain,
  BattleUnit,
  City,
  CityId,
  DelegationPolicy,
  DomainError,
  DomainEvent,
  EventChoice,
  FactionId,
  FactionActionCommand,
  General,
  GeneralId,
  GameCommand,
  GameState,
  HexCoordinate,
  RelationStatus,
  RngState,
  StepGameResult,
  StrategyPolicy,
} from "./model.js";
import { createRng, nextInt } from "./rng.js";
import { assessStrategyPolicies } from "./strategy.js";
import { strategyPolicies } from "./model.js";

const DEVELOPMENT_COST = 100;
const DEVELOPMENT_GAIN = 5;
const MAX_DEVELOPMENT = 100;
const MAX_CITY_TROOPS = 30_000;
const MAX_TRANSPORT_TROOPS = 20_000;
const TROOP_RECRUITMENT_COUNTS = [1_000, 2_000, 3_000, 4_000, 5_000] as const;
const GOLD_PER_TROOP = 1;
const FOOD_PER_TROOP = 2;
const GENERAL_SEARCH_COST = 50;
const GENERAL_RECRUITMENT_COST = 300;
const DIPLOMACY_COST = 200;
const TRUCE_DURATION_MONTHS = 6;
const MAX_MARCH_TROOPS = 20_000;
const BATTLE_MAP_SIZE = 5;

export function listLegalCommands(state: GameState, factionId: FactionId): readonly GameCommand[] {
  if (state.phase === "ended") {
    return [];
  }
  if (state.phase === "event") {
    return listEventCommands(state, factionId);
  }
  if (state.phase === "battle") {
    return listBattleCommands(state, factionId);
  }
  const legal = listCommandsForFaction(state, factionId, false);
  if (factionId === state.playerFactionId && factionId === state.activeFactionId && canApproveStrategyPolicy(state, factionId)) {
    for (const policy of strategyPolicies) {
      if (planStrategyPolicy(state, factionId, policy).commands.length > 0) legal.push({ type: "approveStrategyPolicy", policy });
    }
  }
  return legal;
}

// This reports resource and city-capacity limits; listLegalCommands also applies phase, delegation, and monthly-action rules.
export function listRecruitableTroopCounts(state: GameState, cityId: CityId, factionId: FactionId = state.playerFactionId): readonly number[] {
  const city = state.cities[cityId];
  const faction = state.factions[factionId];
  if (city === undefined || faction === undefined || city.factionId !== faction.id) return [];

  return TROOP_RECRUITMENT_COUNTS.filter((count) => city.troops + count <= MAX_CITY_TROOPS
    && faction.gold >= count * GOLD_PER_TROOP
    && faction.food >= count * FOOD_PER_TROOP);
}

export function estimateCityImprovementIncomeChange(state: GameState, cityId: CityId, stat: "commerce" | "irrigation" | "development"): { readonly gold: number; readonly food: number } {
  const city = state.cities[cityId];
  if (city === undefined) return { gold: 0, food: 0 };
  const ownedCities = Object.values(state.cities).filter((ownedCity) => ownedCity.factionId === city.factionId);
  const isSupplied = suppliedCitiesForFaction(state, city.factionId, ownedCities).has(city.id);
  const suppliedCity = { ...city, isSupplied };
  const nextCity = { ...suppliedCity, [stat]: Math.min(MAX_DEVELOPMENT, suppliedCity[stat] + DEVELOPMENT_GAIN) };
  const realm = state.campaignRules.strategy === "realm";
  const currentIncome = monthlyIncomeForCity(suppliedCity, realm);
  const nextIncome = monthlyIncomeForCity(nextCity, realm);
  return { gold: nextIncome.gold - currentIncome.gold, food: nextIncome.food - currentIncome.food };
}

function monthlyIncomeForCity(city: City, realm: boolean): { readonly gold: number; readonly food: number } {
  const incomeRate = city.isSupplied ? 10 : 5;
  return {
    gold: city.commerce * incomeRate + (realm ? city.development * (city.isSupplied ? 2 : 1) : 0),
    food: Math.floor(city.irrigation * incomeRate * 6),
  };
}

export function estimateGeneralSearchSuccessChance(state: GameState, cityId: CityId): number | null {
  const city = state.cities[cityId];
  if (city === undefined) return null;
  const searcher = bestGeneralInCity(state, cityId, city.factionId, "intellect");
  return searcher === undefined ? null : clamp(45 + Math.floor(searcher.stats.intellect / 2), 40, 95);
}

export function estimateGeneralRecruitmentSuccessChance(state: GameState, cityId: CityId, generalId: GeneralId): number | null {
  const city = state.cities[cityId];
  const general = state.generals[generalId];
  if (city === undefined || general === undefined || general.cityId !== cityId || general.factionId !== null || !general.isKnown) {
    return null;
  }
  const recruiter = bestGeneralInCity(state, cityId, city.factionId, "charisma");
  if (recruiter === undefined) return null;
  const recruitmentBonus = traitBonus(state, recruiter, "recruitment");
  return clamp(40 + Math.floor(recruiter.stats.charisma / 2) + recruitmentBonus - Math.floor(general.loyalty / 3), 10, 90);
}

export function estimateDiplomacySuccessChance(
  state: GameState,
  targetFactionId: FactionId,
  objective: "alliance" | "truce",
): number | null {
  const faction = state.factions[state.activeFactionId];
  const targetFaction = state.factions[targetFactionId];
  if (faction === undefined || targetFaction === undefined || targetFactionId === faction.id) return null;
  const speaker = bestGeneralInFaction(state, faction.id, "charisma");
  const targetRuler = state.generals[targetFaction.rulerGeneralId];
  if (speaker === undefined || targetRuler === undefined) return null;
  const relation = relationBetween(state.diplomacy, faction.id, targetFactionId);
  const diplomaticModifier = objective === "truce" ? 15 : relation === "hostile" ? -15 : 0;
  return clamp(50 + Math.floor((speaker.stats.charisma - targetRuler.stats.charisma) / 2) + diplomaticModifier, 10, 90);
}

export function estimateBattleAttackCasualties(
  state: GameState,
  attackerGeneralId: GeneralId,
  targetGeneralId: GeneralId,
  ranged = false,
): { readonly minimum: number; readonly maximum: number } | null {
  const battle = state.battle;
  const attacker = battle?.units[attackerGeneralId];
  const target = battle?.units[targetGeneralId];
  const general = state.generals[attackerGeneralId];
  if (battle === null || battle === undefined || attacker === undefined || target === undefined || general === undefined) return null;
  const terrain = battle.tiles.find((tile) => coordinateKey(tile.position) === coordinateKey(target.position))?.terrain ?? "plain";
  return {
    minimum: calculateBattleAttackCasualties(attacker.troops, general.stats.might, target.troops, terrain, 80, ranged),
    maximum: calculateBattleAttackCasualties(attacker.troops, general.stats.might, target.troops, terrain, 120, ranged),
  };
}

export function estimateBattleTacticSuccessChance(
  state: GameState,
  generalId: GeneralId,
  targetGeneralId: GeneralId,
  tactic: "fire" | "confuse",
): number | null {
  const battle = state.battle;
  const general = state.generals[generalId];
  const targetGeneral = state.generals[targetGeneralId];
  if (battle === null || battle === undefined || general === undefined || targetGeneral === undefined
    || battle.units[generalId] === undefined || battle.units[targetGeneralId] === undefined) return null;
  return battleTacticSuccessChance(state, general, targetGeneral, tactic);
}

export function estimateBattleFireCasualties(
  state: GameState,
  generalId: GeneralId,
  targetGeneralId: GeneralId,
): { readonly minimum: number; readonly maximum: number } | null {
  const battle = state.battle;
  const attacker = battle?.units[generalId];
  const target = battle?.units[targetGeneralId];
  const general = state.generals[generalId];
  if (battle === null || battle === undefined || attacker === undefined || target === undefined || general === undefined) return null;
  const terrain = battle.tiles.find((tile) => coordinateKey(tile.position) === coordinateKey(target.position))?.terrain ?? "plain";
  const bonus = traitBonus(state, general, "tactics");
  return {
    minimum: calculateBattleFireCasualties(attacker.troops, general.stats.intellect, bonus, target.troops, terrain, 80),
    maximum: calculateBattleFireCasualties(attacker.troops, general.stats.intellect, bonus, target.troops, terrain, 120),
  };
}

export type BattleTargetAction = "attackBattleUnit" | "shootBattleUnit" | "fire" | "confuse";
type DamageRange = { readonly minimum: number; readonly maximum: number };

/** Lists legal enemy targets and their outcomes without consuming the battle RNG. */
export function listBattleTargets(state: GameState, generalId: GeneralId, action: BattleTargetAction) {
  const context = getActiveBattleUnit(state, generalId);
  if ("result" in context) return [];
  const { battle, unit } = context;
  return Object.values(battle.units)
    .filter((target) => battleTargetError(battle, unit, target.generalId, action) === null)
    .sort((left, right) => left.generalId.localeCompare(right.generalId))
    .map((target) => {
      const targetGeneralId = target.generalId;
      if (action === "fire" || action === "confuse") {
        return {
          generalId: targetGeneralId, position: target.position,
          command: { type: "useBattleTactic", generalId, tactic: action, targetGeneralId } as const,
          successChance: estimateBattleTacticSuccessChance(state, generalId, targetGeneralId, action)!,
          casualties: action === "fire" ? estimateBattleFireCasualties(state, generalId, targetGeneralId) : null,
          counterCasualties: null,
        };
      }
      const casualties = estimateBattleAttackCasualties(state, generalId, targetGeneralId, action === "shootBattleUnit")!;
      const counterCasualties: DamageRange | null = action !== "attackBattleUnit" || battle.formation?.stronghold === undefined ? null : {
        minimum: battleCounterCasualties(state, battle, unit, target, casualties.maximum),
        maximum: battleCounterCasualties(state, battle, unit, target, casualties.minimum),
      };
      return {
        generalId: targetGeneralId, position: target.position,
        command: { type: action, attackerGeneralId: generalId, targetGeneralId } as const,
        successChance: 100, casualties, counterCasualties,
      };
    });
}

function battleTargetError(battle: BattleState, unit: BattleUnit, targetGeneralId: GeneralId, action: BattleTargetAction): DomainError | null {
  const target = battle.units[targetGeneralId];
  if (target === undefined || target.factionId === unit.factionId || target.troops <= 0 || target.morale <= 0) {
    return { code: "battle-unit-not-found", generalId: targetGeneralId };
  }
  const range = action === "attackBattleUnit" ? 1 : action === "confuse" ? 3 : 2;
  return (action === "shootBattleUnit" && battle.formation === undefined) || hexDistance(unit.position, target.position) > range
    ? { code: "battle-target-out-of-range", generalId: targetGeneralId } : null;
}

export function listDelegatedActions(state: GameState): readonly GameCommand[] {
  if (state.phase !== "strategy" || state.activeFactionId !== state.playerFactionId || state.campaignRules.strategyBriefing !== undefined) {
    return [];
  }

  return Object.values(state.cities)
    .filter((city) => city.factionId === state.activeFactionId && city.delegationPolicy !== null && !city.actedThisTurn)
    .sort((left, right) => left.id.localeCompare(right.id))
    .flatMap((city) => {
      const command = chooseDelegatedCommand(state, city.id, city.delegationPolicy!);
      return command === null
        ? []
        : [{ type: "delegatedAction" as const, cityId: city.id, command: command as FactionActionCommand }];
    });
}

function listBattleCommands(state: GameState, factionId: FactionId): GameCommand[] {
  const battle = state.battle;
  if (battle?.formation?.control === "pending") {
    if (factionId !== battle.attackerFactionId && factionId !== battle.defenderFactionId) return [];
    return factionId === state.playerFactionId
      ? [{ type: "setBattleControl", control: "manual" }, { type: "setBattleControl", control: "automatic" }]
      : [{ type: "setBattleControl", control: "automatic" }];
  }
  if (battle === null || battle.activeFactionId !== factionId) {
    return [];
  }

  const commands: GameCommand[] = [];
  const units = Object.values(battle.units).sort((left, right) => left.generalId.localeCompare(right.generalId));
  for (const unit of units) {
    if (unit.factionId !== factionId || !isBattleUnitReady(unit, battle)) {
      continue;
    }
    const movementRange = battleMovementRange(state, unit.generalId);
    for (const position of reachableBattlePositions(battle, unit, movementRange)) {
      commands.push({ type: "moveBattleUnit", generalId: unit.generalId, destination: position });
    }
    commands.push({ type: "waitBattleUnit", generalId: unit.generalId });
    for (const target of units) {
      if (battleTargetError(battle, unit, target.generalId, "attackBattleUnit") === null) {
        commands.push({ type: "attackBattleUnit", attackerGeneralId: unit.generalId, targetGeneralId: target.generalId });
      }
      if (battleTargetError(battle, unit, target.generalId, "shootBattleUnit") === null) {
        commands.push({ type: "shootBattleUnit", attackerGeneralId: unit.generalId, targetGeneralId: target.generalId });
      }
      if (battleTargetError(battle, unit, target.generalId, "fire") === null) {
        commands.push({ type: "useBattleTactic", generalId: unit.generalId, tactic: "fire", targetGeneralId: target.generalId });
      }
      if (battleTargetError(battle, unit, target.generalId, "confuse") === null) {
        commands.push({ type: "useBattleTactic", generalId: unit.generalId, tactic: "confuse", targetGeneralId: target.generalId });
      }
    }
    commands.push({ type: "useBattleTactic", generalId: unit.generalId, tactic: "rally" });
  }

  if (factionId === battle.attackerFactionId || (battle.formation !== undefined && retreatCity(state, battle) !== undefined)) {
    commands.push({ type: "retreatBattle" });
  }
  commands.push({ type: "endBattleTurn" });
  return commands;
}

function isBattleUnitReady(unit: BattleUnit, battle: BattleState): boolean {
  return unit.troops > 0 && unit.morale > 0 && !unit.actedThisRound && unit.confusedUntilRound !== battle.round;
}

function hexDistance(left: HexCoordinate, right: HexCoordinate): number {
  return Math.max(Math.abs(left.q - right.q), Math.abs(left.r - right.r), Math.abs(left.q + left.r - right.q - right.r));
}

function adjacentHexes(position: HexCoordinate): HexCoordinate[] {
  return [
    { q: position.q + 1, r: position.r },
    { q: position.q - 1, r: position.r },
    { q: position.q, r: position.r + 1 },
    { q: position.q, r: position.r - 1 },
    { q: position.q + 1, r: position.r - 1 },
    { q: position.q - 1, r: position.r + 1 },
  ];
}

function battleMovementRange(state: GameState, generalId: GeneralId): number {
  const general = state.generals[generalId];
  const bonus = general?.traitId === null || general?.traitId === undefined
    ? 0
    : state.traits.find((trait) => trait.id === general.traitId && trait.effect === "mobility")?.bonus ?? 0;
  return (state.battle?.formation === undefined ? 1 : 2) + (bonus > 0 ? 1 : 0);
}

function reachableBattlePositions(battle: BattleState, unit: BattleUnit, movementBudget: number): HexCoordinate[] {
  const occupied = new Set(Object.values(battle.units)
    .filter((other) => other.generalId !== unit.generalId && other.troops > 0 && other.morale > 0)
    .map((other) => coordinateKey(other.position)));
  const tileByPosition = new Map(battle.tiles.map((tile) => [coordinateKey(tile.position), tile]));
  const costs = new Map<string, number>([[coordinateKey(unit.position), 0]]);
  const frontier = [unit.position];
  while (frontier.length > 0) {
    const current = frontier.shift()!;
    const currentCost = costs.get(coordinateKey(current))!;
    for (const next of adjacentHexes(current)) {
      const key = coordinateKey(next);
      const tile = tileByPosition.get(key);
      if (tile === undefined || occupied.has(key)) {
        continue;
      }
      const nextCost = currentCost + movementCost(tile.terrain, battle.formation?.stronghold !== undefined);
      if (nextCost > movementBudget || nextCost >= (costs.get(key) ?? Number.POSITIVE_INFINITY)) {
        continue;
      }
      costs.set(key, nextCost);
      frontier.push(next);
    }
  }
  return [...costs.keys()]
    .filter((key) => key !== coordinateKey(unit.position))
    .map((key) => tileByPosition.get(key)!.position)
    .sort((left, right) => left.r - right.r || left.q - right.q);
}

function movementCost(terrain: BattleTerrain, fortified: boolean): number {
  if (terrain === "hill" && fortified) return Number.POSITIVE_INFINITY;
  return terrain === "forest" || terrain === "hill" || terrain === "river" ? 2 : 1;
}

function coordinateKey(position: HexCoordinate): string {
  return `${position.q},${position.r}`;
}

function listCommandsForFaction(state: GameState, factionId: FactionId, includeDelegatedCities: boolean): GameCommand[] {
  if (state.phase !== "strategy" || state.activeFactionId !== factionId) {
    return [];
  }

  const faction = state.factions[factionId];
  if (faction === undefined) {
    return [];
  }

  const commands: GameCommand[] = [];
  const realm = state.campaignRules.strategy === "realm";
  if (realm && faction.capitalCityId === null) return [];
  for (const city of Object.values(state.cities).sort((left, right) => left.id.localeCompare(right.id))) {
    if (city.factionId !== faction.id) {
      continue;
    }

    if ((includeDelegatedCities || city.delegationPolicy === null) && !city.actedThisTurn) {
      if (city.development < MAX_DEVELOPMENT && faction.gold >= DEVELOPMENT_COST) {
        commands.push({ type: "developCity", cityId: city.id });
      }
      if (city.commerce < MAX_DEVELOPMENT && faction.gold >= DEVELOPMENT_COST) {
        commands.push({ type: "improveCityCommerce", cityId: city.id });
      }
      if (city.irrigation < MAX_DEVELOPMENT && faction.gold >= DEVELOPMENT_COST) {
        commands.push({ type: "improveCityIrrigation", cityId: city.id });
      }
      for (const count of listRecruitableTroopCounts(state, city.id, faction.id)) {
        commands.push({ type: "recruitTroops", cityId: city.id, count });
      }
      const transportCapacity = Math.min(MAX_TRANSPORT_TROOPS, city.troops);
      for (const target of city.adjacentCityIds.map((targetCityId) => state.cities[targetCityId])) {
        if (target === undefined || target.factionId !== faction.id) continue;
        if (realm) {
          for (const general of Object.values(state.generals)) {
            if (general.factionId === faction.id && general.cityId === city.id && !general.actedThisTurn) {
              commands.push({ type: "moveGeneral", sourceCityId: city.id, targetCityId: target.id, generalId: general.id });
            }
          }
        }
        if (target.troops >= MAX_CITY_TROOPS) continue;
        const maximum = Math.min(transportCapacity, MAX_CITY_TROOPS - target.troops);
        for (let count = 1_000; count <= maximum; count += 1_000) {
          commands.push({ type: "transportTroops", sourceCityId: city.id, targetCityId: target.id, count });
        }
      }
      const hiddenGenerals = Object.values(state.generals).some(
        (general) => general.cityId === city.id && general.factionId === null && !general.isKnown,
      );
      if (hiddenGenerals && faction.gold >= 50 && (!realm || bestGeneralInCity(state, city.id, faction.id, "intellect") !== undefined)) {
        commands.push({ type: "searchGeneral", cityId: city.id });
      }
      const recruiter = Object.values(state.generals).some(
        (general) => general.cityId === city.id && general.factionId === faction.id && (!realm || !general.actedThisTurn),
      );
      if (recruiter && faction.gold >= 300) {
        for (const general of Object.values(state.generals).sort((left, right) => left.id.localeCompare(right.id))) {
          if (general.cityId === city.id && general.factionId === null && general.isKnown) {
            commands.push({ type: "recruitGeneral", cityId: city.id, generalId: general.id });
          }
        }
      }
    }
    if (city.troops >= 1_000 && !city.actedThisTurn
      && (includeDelegatedCities || city.delegationPolicy === null || state.campaignRules.strategyBriefing !== undefined)) {
      const defendingTargets = city.adjacentCityIds
        .map((targetCityId) => state.cities[targetCityId])
        .filter((target): target is NonNullable<typeof target> => target !== undefined
          && target.factionId !== faction.id
          && relationBetween(state.diplomacy, faction.id, target.factionId) === "hostile"
          && (realm || (target.troops > 0
            && Object.values(state.generals).some((general) => general.cityId === target.id && general.factionId === target.factionId))));
      const commanders = Object.values(state.generals).filter(
        (general) => general.cityId === city.id && general.factionId === faction.id && !general.actedThisTurn,
      );
      for (const target of defendingTargets) {
        for (const commander of commanders) {
          for (let count = 1_000; count <= Math.min(MAX_MARCH_TROOPS, city.troops, realm ? faction.food * (state.campaignRules.tactics === undefined ? 5 : 10) : Infinity); count += 1_000) {
            commands.push({ type: "march", sourceCityId: city.id, targetCityId: target.id, generalId: commander.id, troops: count });
          }
        }
      }
    }
    for (const policy of ["economy", "military", "balanced"] as const) {
      if (city.delegationPolicy !== policy) {
        commands.push({ type: "setCityDelegation", cityId: city.id, policy });
      }
    }
    if (city.delegationPolicy !== null) {
      commands.push({ type: "setCityDelegation", cityId: city.id, policy: null });
    }
  }
  if (!faction.diplomacyUsedThisTurn && faction.gold >= DIPLOMACY_COST) {
    for (const target of Object.values(state.factions).sort((left, right) => left.id.localeCompare(right.id))) {
      if (target.id === faction.id || (realm && target.capitalCityId === null)) {
        continue;
      }
      const relation = relationBetween(state.diplomacy, faction.id, target.id);
      if (realm && canDeclareHostility(state, faction.id, target.id)) {
        commands.push({ type: "declareHostility", targetFactionId: target.id });
      }
      if (relation === "hostile") {
        commands.push({ type: "negotiate", targetFactionId: target.id, objective: "truce" });
      }
      if (relation === "allied") {
        commands.push({ type: "breakAlliance", targetFactionId: target.id });
      }
      if (relation !== "allied") {
        commands.push({ type: "negotiate", targetFactionId: target.id, objective: "alliance" });
      }
    }
  }
  commands.push({ type: "endTurn" });
  return commands;
}

export function stepGame(state: GameState, command: GameCommand, rng: RngState): StepGameResult {
  if (state.phase === "ended") {
    return reject({ code: "game-ended" });
  }
  switch (command.type) {
    case "approveStrategyPolicy":
      return approveStrategyPolicy(state, command.policy, rng);
    case "setBattleControl":
      return setBattleControl(state, command.control, command.defenders, rng);
    case "shootBattleUnit":
      return attackBattleUnit(state, command.attackerGeneralId, command.targetGeneralId, rng, true);
    case "moveGeneral":
      return moveGeneral(state, command.sourceCityId, command.targetCityId, command.generalId, rng);
    case "setCitiesDelegation":
      return setCitiesDelegation(state, command.cityIds, command.policy, rng);
    case "declareHostility":
      return declareHostility(state, command.targetFactionId, rng);
    case "developCity":
      return developCity(state, command.cityId, rng);
    case "improveCityCommerce":
      return improveCityStat(state, command.cityId, "commerce", rng);
    case "improveCityIrrigation":
      return improveCityStat(state, command.cityId, "irrigation", rng);
    case "recruitTroops":
      return recruitTroops(state, command.cityId, command.count, rng);
    case "transportTroops":
      return transportTroops(state, command.sourceCityId, command.targetCityId, command.count, rng);
    case "setCityDelegation":
      return setCityDelegation(state, command.cityId, command.policy, rng);
    case "searchGeneral":
      return searchGeneral(state, command.cityId, rng);
    case "recruitGeneral":
      return recruitGeneral(state, command.cityId, command.generalId, rng);
    case "negotiate":
      return negotiate(state, command.targetFactionId, command.objective, rng);
    case "breakAlliance":
      return breakAlliance(state, command.targetFactionId, rng);
    case "march":
      return march(state, command.sourceCityId, command.targetCityId, command.generalId, command.troops, rng, command.wings);
    case "moveBattleUnit":
      return moveBattleUnit(state, command.generalId, command.destination, rng);
    case "waitBattleUnit":
      return waitBattleUnit(state, command.generalId, rng);
    case "attackBattleUnit":
      return attackBattleUnit(state, command.attackerGeneralId, command.targetGeneralId, rng);
    case "useBattleTactic":
      return useBattleTactic(state, command.generalId, command.tactic, command.targetGeneralId, rng);
    case "endBattleTurn":
      return endBattleTurn(state, rng);
    case "retreatBattle":
      return retreatBattle(state, rng);
    case "chooseEvent":
      return chooseEvent(state, command.choiceId, rng);
    case "delegatedAction":
      return applyDelegatedAction(state, command.cityId, command.command, rng);
    case "aiAction":
      return applyAiAction(state, command.factionId, command.command, rng);
    case "endTurn":
      return endTurn(state, rng);
  }
}

function applyDelegatedAction(state: GameState, cityId: CityId, command: FactionActionCommand, rng: RngState): StepGameResult {
  if (state.phase !== "strategy") {
    return reject({ code: "invalid-phase", phase: state.phase });
  }
  const city = state.cities[cityId];
  if (city === undefined) {
    return reject({ code: "city-not-found", cityId });
  }
  if (city.factionId !== state.activeFactionId) {
    return reject({ code: "city-not-owned", cityId, factionId: state.activeFactionId });
  }
  if (city.actedThisTurn) {
    return reject({ code: "city-already-acted", cityId });
  }
  if (city.delegationPolicy === null) {
    return reject({ code: "delegated-action-unavailable", cityId });
  }

  const expected = chooseDelegatedCommand(state, cityId, city.delegationPolicy);
  if (expected === null || !sameCommand(expected, command)) {
    return reject({ code: "delegated-action-unavailable", cityId });
  }

  const actionState: GameState = {
    ...state,
    cities: { ...state.cities, [cityId]: { ...city, delegationPolicy: null } },
  };
  const result = stepGame(actionState, command, rng);
  if (!result.ok) {
    return result;
  }
  return {
    ...result,
    nextState: {
      ...result.nextState,
      cities: {
        ...result.nextState.cities,
        [cityId]: { ...result.nextState.cities[cityId]!, delegationPolicy: city.delegationPolicy },
      },
    },
  };
}

function sameCommand(left: GameCommand, right: FactionActionCommand): boolean {
  const canonical = (command: GameCommand | FactionActionCommand): string => JSON.stringify(
    Object.fromEntries(Object.entries(command).sort(([leftKey], [rightKey]) => leftKey.localeCompare(rightKey))),
  );
  return canonical(left) === canonical(right);
}

function applyAiAction(state: GameState, factionId: FactionId, command: FactionActionCommand, rng: RngState): StepGameResult {
  if (state.phase !== "strategy" || state.factions[factionId] === undefined || factionId === state.playerFactionId) {
    return reject({ code: "invalid-ai-faction", factionId });
  }
  const aiState = { ...state, activeFactionId: factionId };
  const result = stepGame(aiState, command, rng);
  if (!result.ok) {
    return result;
  }
  return {
    ...result,
    nextState: { ...result.nextState, activeFactionId: state.playerFactionId },
  };
}

function endTurn(state: GameState, rng: RngState): StepGameResult {
  if (state.phase !== "strategy") {
    return reject({ code: "invalid-phase", phase: state.phase });
  }

  const policy = defaultStrategyPolicy(state, state.activeFactionId);
  const plan = policy === null ? null : approveStrategyPolicy(state, policy, rng);
  const delegatedActions = state.campaignRules.strategyBriefing === undefined ? resolvePlayerDelegations(state, rng)
    : plan?.ok === true ? { state: plan.nextState, rng: plan.nextRng, events: plan.events } : { state, rng, events: [] };
  const year = delegatedActions.state.month === 12 ? delegatedActions.state.year + 1 : delegatedActions.state.year;
  const month = delegatedActions.state.month === 12 ? 1 : delegatedActions.state.month + 1;
  const expired = expireTruces(delegatedActions.state.diplomacy, year, month);
  const nextState: GameState = {
    ...delegatedActions.state,
    year,
    month,
    phase: "strategy",
    pendingEventId: null,
    triggeredEventIds: [],
    diplomacy: expired.diplomacy,
    factions: Object.fromEntries(
      Object.entries(delegatedActions.state.factions).map(([factionId, faction]) => [
        factionId,
        { ...faction, diplomacyUsedThisTurn: false },
      ]),
    ),
    cities: Object.fromEntries(
      Object.entries(delegatedActions.state.cities).map(([cityId, city]) => [cityId, { ...city, actedThisTurn: false }]),
    ),
    generals: Object.fromEntries(
      Object.entries(delegatedActions.state.generals).map(([generalId, general]) => [generalId, { ...general, actedThisTurn: false }]),
    ),
  };
  const settlement = settleMonthlyEconomy(nextState);
  const eventCheck = triggerNextEvent(settlement.state);

  return {
    ok: true,
    nextState: eventCheck.state,
    nextRng: delegatedActions.rng,
    events: [
      ...delegatedActions.events,
      ...expired.events,
      ...settlement.events,
      {
        type: "turnAdvanced",
        factionId: state.activeFactionId,
        previousYear: state.year,
        previousMonth: state.month,
        year,
        month,
      },
      ...eventCheck.events,
    ],
  };
}

function listEventCommands(state: GameState, factionId: FactionId): GameCommand[] {
  if (state.activeFactionId !== factionId || state.pendingEventId === null) {
    return [];
  }
  const gameEvent = state.events.find((event) => event.id === state.pendingEventId);
  return gameEvent?.choices.filter((choice) => eventCostError(state, choice) === null)
    .map((choice) => ({ type: "chooseEvent", choiceId: choice.id })) ?? [];
}

export function eventCostError(state: GameState, choice: EventChoice): DomainError | null {
  if (!choice.costsRequired) return null;
  for (const faction of Object.values(state.factions)) {
    for (const resource of ["gold", "food"] as const) {
      const required = choice.effects.reduce((amount, effect) => {
        const spends = resource === "gold" ? effect.type === "adjustFactionGold" : effect.type === "adjustFactionFood";
        return spends && "factionId" in effect && effect.factionId === faction.id ? amount + Math.max(0, -effect.delta) : amount;
      }, 0);
      if (required > faction[resource]) return { code: resource === "gold" ? "insufficient-gold" : "insufficient-food", required, available: faction[resource] };
    }
  }
  return null;
}

function chooseEvent(state: GameState, choiceId: string, rng: RngState): StepGameResult {
  if (state.phase !== "event" || state.pendingEventId === null) {
    return reject({ code: "event-not-pending" });
  }
  const event = state.events.find((candidate) => candidate.id === state.pendingEventId);
  const choice = event?.choices.find((candidate) => candidate.id === choiceId);
  if (event === undefined || choice === undefined) {
    return reject({ code: "event-choice-not-found", choiceId });
  }

  const costError = eventCostError(state, choice);
  if (costError !== null) return reject(costError);
  let { factions, generals, cities } = state;
  for (const effect of choice.effects) {
    if (effect.type === "adjustFactionGold" || effect.type === "adjustFactionFood") {
      const faction = factions[effect.factionId];
      const resource = effect.type === "adjustFactionGold" ? "gold" : "food";
      if (faction !== undefined) {
        factions = { ...factions, [faction.id]: { ...faction, [resource]: Math.max(0, faction[resource] + effect.delta) } };
      }
    } else if (effect.type === "adjustGeneralLoyalty") {
      const general = generals[effect.generalId];
      if (general !== undefined) {
        generals = { ...generals, [general.id]: { ...general, loyalty: clamp(general.loyalty + effect.delta, 0, 100) } };
      }
    } else {
      const city = cities[effect.cityId];
      const stat = effect.type === "adjustCityMorale" ? "morale" : "commerce";
      if (city !== undefined) {
        cities = { ...cities, [city.id]: { ...city, [stat]: clamp(city[stat] + effect.delta, 0, 100) } };
      }
    }
  }
  const resolvedEventIds = event.trigger.onceOnly && !state.resolvedEventIds.includes(event.id)
    ? [...state.resolvedEventIds, event.id]
    : state.resolvedEventIds;
  const resolved: GameState = {
    ...state,
    phase: "strategy",
    pendingEventId: null,
    resolvedEventIds,
    factions,
    cities,
    generals,
  };
  const nextEvent = triggerNextEvent(resolved);
  return {
    ok: true,
    nextState: nextEvent.state,
    nextRng: rng,
    events: [
      { type: "eventChoiceResolved", eventId: event.id, choiceId,
        ...(choice.resultText === undefined ? {} : { resultText: choice.resultText }) },
      ...nextEvent.events,
    ],
  };
}

function triggerNextEvent(state: GameState): { readonly state: GameState; readonly events: readonly DomainEvent[] } {
  let nextState = state;
  const events: DomainEvent[] = [];
  while (true) {
    const event = [...nextState.events]
      .sort((left, right) => left.id.localeCompare(right.id))
      .find((candidate) => matchesEvent(nextState, candidate));
    if (event === undefined) return { state: nextState, events };

    events.push({ type: "eventTriggered", eventId: event.id, title: event.title });
    const triggeredEventIds = [...nextState.triggeredEventIds, event.id];
    if (event.choices.length > 0) {
      return {
        state: { ...nextState, phase: "event", pendingEventId: event.id, triggeredEventIds },
        events,
      };
    }

    nextState = {
      ...nextState,
      pendingEventId: null,
      triggeredEventIds,
      resolvedEventIds: event.trigger.onceOnly
        ? [...nextState.resolvedEventIds, event.id]
        : nextState.resolvedEventIds,
    };
  }
}

function matchesEvent(state: GameState, event: GameState["events"][number]): boolean {
  if (state.triggeredEventIds.includes(event.id) || (event.trigger.onceOnly && state.resolvedEventIds.includes(event.id))) {
    return false;
  }
  const { trigger } = event;
  if (trigger.minYear !== null && state.year < trigger.minYear) return false;
  if (trigger.maxYear !== null && state.year > trigger.maxYear) return false;
  if (trigger.month !== null && state.month !== trigger.month) return false;
  if (trigger.requiredPlayerFactionId !== null && state.playerFactionId !== trigger.requiredPlayerFactionId) return false;
  if (trigger.requiredCityOwner !== null
    && state.cities[trigger.requiredCityOwner.cityId]?.factionId !== trigger.requiredCityOwner.factionId) return false;
  if (trigger.requiredGeneralInCity !== null) {
    const general = state.generals[trigger.requiredGeneralInCity.generalId];
    if (general === undefined || general.cityId !== trigger.requiredGeneralInCity.cityId) return false;
  }
  return true;
}

function settleMonthlyEconomy(state: GameState, factionIds = Object.keys(state.factions).sort()): { readonly state: GameState; readonly events: readonly DomainEvent[] } {
  const cities = { ...state.cities };
  const factions = { ...state.factions };
  const events: DomainEvent[] = [];
  for (const factionId of factionIds) {
    const faction = factions[factionId]!;
    if (faction.capitalCityId === null) continue;
    const ownedCities = Object.values(cities)
      .filter((city) => city.factionId === faction.id)
      .sort((left, right) => left.id.localeCompare(right.id));
    const supplied = suppliedCitiesForFaction({ ...state, cities }, faction.id, ownedCities);
    let goldIncome = 0;
    let foodIncome = 0;
    let maintenance = 0;
    let totalTroops = 0;
    for (const city of ownedCities) {
      const isSupplied = supplied.has(city.id);
      if (city.isSupplied !== isSupplied) {
        events.push({ type: "citySupplyChanged", cityId: city.id, factionId: faction.id, isSupplied });
      }
      cities[city.id] = { ...city, isSupplied };
      const income = monthlyIncomeForCity({ ...city, isSupplied }, state.campaignRules.strategy === "realm");
      goldIncome += income.gold;
      foodIncome += income.food;
      maintenance += Math.ceil(city.troops / 10);
      totalTroops += city.troops;
    }
    const availableFood = faction.food + foodIncome;
    const foodShortage = Math.max(0, maintenance - availableFood);
    let troopAttrition = 0;
    for (const city of ownedCities) {
      const updatedCity = cities[city.id]!;
      const isolatedLoss = updatedCity.isSupplied ? 0 : Math.ceil(updatedCity.troops * 0.05);
      const shortageLoss = foodShortage === 0 ? 0 : Math.ceil(updatedCity.troops * foodShortage / Math.max(1, totalTroops));
      const losses = Math.min(updatedCity.troops, isolatedLoss + shortageLoss);
      const morale = clamp(updatedCity.morale + (updatedCity.isSupplied ? 2 : -5) - (foodShortage > 0 ? 5 : 0), 0, 100);
      troopAttrition += losses;
      cities[city.id] = { ...updatedCity, troops: updatedCity.troops - losses, morale };
    }
    factions[faction.id] = {
      ...faction,
      gold: faction.gold + goldIncome,
      food: Math.max(0, availableFood - maintenance),
    };
    events.push({
      type: "monthlySettlement", factionId: faction.id, goldIncome, foodIncome,
      maintenance, foodShortage, troopAttrition,
    });
  }
  return { state: { ...state, cities, factions }, events };
}

/** Projects income, supply and truce expiry without opening an event or advancing the live campaign. */
export function projectStrategyMonth(state: GameState, factionIds: readonly FactionId[]): GameState {
  const year = state.year + Number(state.month === 12);
  const month = state.month % 12 + 1;
  return settleMonthlyEconomy({
    ...state, year, month, diplomacy: expireTruces(state.diplomacy, year, month).diplomacy,
    cities: Object.fromEntries(Object.entries(state.cities).map(([id, city]) =>
      [id, city.actedThisTurn ? { ...city, actedThisTurn: false } : city])),
  }, [...factionIds]).state;
}

function suppliedCitiesForFaction(
  state: GameState,
  factionId: FactionId,
  ownedCities: readonly GameState["cities"][string][],
): Set<CityId> {
  const ownedIds = new Set(ownedCities.map((city) => city.id));
  if (ownedIds.size === 0) {
    return new Set();
  }
  const faction = state.factions[factionId]!;
  const rulerCity = state.generals[faction.rulerGeneralId]?.cityId;
  const preferred = state.campaignRules.strategy === "realm" ? faction.capitalCityId : rulerCity;
  const origin = preferred != null && ownedIds.has(preferred) ? preferred : [...ownedIds].sort()[0]!;
  const supplied = new Set<CityId>([origin]);
  const frontier = [origin];
  while (frontier.length > 0) {
    const city = state.cities[frontier.shift()!]!;
    for (const neighborId of city.adjacentCityIds) {
      if (!ownedIds.has(neighborId) || supplied.has(neighborId)) {
        continue;
      }
      supplied.add(neighborId);
      frontier.push(neighborId);
    }
  }
  return supplied;
}

function developCity(
  state: GameState,
  cityId: CityId,
  rng: RngState,
): StepGameResult {
  if (state.phase !== "strategy") {
    return reject({ code: "invalid-phase", phase: state.phase });
  }

  const city = state.cities[cityId];
  if (city === undefined) {
    return reject({ code: "city-not-found", cityId });
  }

  const faction = state.factions[city.factionId];
  if (faction === undefined) {
    return reject({ code: "faction-not-found", factionId: city.factionId });
  }

  if (city.factionId !== state.activeFactionId) {
    return reject({ code: "city-not-owned", cityId, factionId: state.activeFactionId });
  }

  if (city.delegationPolicy !== null) {
    return reject({ code: "city-delegated", cityId });
  }

  if (city.actedThisTurn) {
    return reject({ code: "city-already-acted", cityId });
  }

  if (city.development >= MAX_DEVELOPMENT) {
    return reject({ code: "development-at-maximum", cityId });
  }

  if (faction.gold < DEVELOPMENT_COST) {
    return reject({
      code: "insufficient-gold",
      required: DEVELOPMENT_COST,
      available: faction.gold,
    });
  }

  const newDevelopment = Math.min(MAX_DEVELOPMENT, city.development + DEVELOPMENT_GAIN);
  const nextState: GameState = {
    ...state,
    factions: {
      ...state.factions,
      [faction.id]: { ...faction, gold: faction.gold - DEVELOPMENT_COST },
    },
    cities: {
      ...state.cities,
      [city.id]: { ...city, development: newDevelopment, actedThisTurn: true },
    },
  };

  return {
    ok: true,
    nextState,
    nextRng: rng,
    events: [
      {
        type: "cityDevelopmentImproved",
        cityId: city.id,
        factionId: faction.id,
        previousDevelopment: city.development,
        newDevelopment,
        goldSpent: DEVELOPMENT_COST,
      },
    ],
  };
}

function improveCityStat(
  state: GameState,
  cityId: CityId,
  stat: "commerce" | "irrigation",
  rng: RngState,
): StepGameResult {
  const context = getAvailableOwnedCity(state, cityId);
  if (!context.ok) {
    return context.result;
  }

  const { city, faction } = context;
  const currentValue = city[stat];
  if (currentValue >= MAX_DEVELOPMENT) {
    return reject({ code: "city-stat-at-maximum", cityId, stat });
  }
  if (faction.gold < DEVELOPMENT_COST) {
    return reject({ code: "insufficient-gold", required: DEVELOPMENT_COST, available: faction.gold });
  }

  const newValue = Math.min(MAX_DEVELOPMENT, currentValue + DEVELOPMENT_GAIN);
  const nextState: GameState = {
    ...state,
    factions: { ...state.factions, [faction.id]: { ...faction, gold: faction.gold - DEVELOPMENT_COST } },
    cities: { ...state.cities, [city.id]: { ...city, [stat]: newValue, actedThisTurn: true } },
  };
  const event: DomainEvent = stat === "commerce"
    ? { type: "cityCommerceImproved", cityId, factionId: faction.id, previousCommerce: currentValue, newCommerce: newValue, goldSpent: DEVELOPMENT_COST }
    : { type: "cityIrrigationImproved", cityId, factionId: faction.id, previousIrrigation: currentValue, newIrrigation: newValue, goldSpent: DEVELOPMENT_COST };

  return { ok: true, nextState, nextRng: rng, events: [event] };
}

function recruitTroops(state: GameState, cityId: CityId, count: number, rng: RngState): StepGameResult {
  const context = getAvailableOwnedCity(state, cityId);
  if (!context.ok) {
    return context.result;
  }

  const { city, faction } = context;
  if (!TROOP_RECRUITMENT_COUNTS.includes(count as (typeof TROOP_RECRUITMENT_COUNTS)[number])) {
    return reject({ code: "invalid-troop-count", count });
  }
  if (city.troops + count > MAX_CITY_TROOPS) {
    return reject({ code: "city-troop-capacity-exceeded", cityId, maximum: MAX_CITY_TROOPS });
  }

  const goldCost = count * GOLD_PER_TROOP;
  const foodCost = count * FOOD_PER_TROOP;
  if (faction.gold < goldCost) {
    return reject({ code: "insufficient-gold", required: goldCost, available: faction.gold });
  }
  if (faction.food < foodCost) {
    return reject({ code: "insufficient-food", required: foodCost, available: faction.food });
  }

  return {
    ok: true,
    nextState: {
      ...state,
      factions: {
        ...state.factions,
        [faction.id]: { ...faction, gold: faction.gold - goldCost, food: faction.food - foodCost },
      },
      cities: { ...state.cities, [city.id]: { ...city, troops: city.troops + count, actedThisTurn: true } },
    },
    nextRng: rng,
    events: [{ type: "troopsRecruited", cityId, factionId: faction.id, count, goldSpent: goldCost, foodSpent: foodCost }],
  };
}

function transportTroops(
  state: GameState,
  sourceCityId: CityId,
  targetCityId: CityId,
  count: number,
  rng: RngState,
): StepGameResult {
  const context = getAvailableOwnedCity(state, sourceCityId);
  if (!context.ok) return context.result;
  const { city: sourceCity, faction } = context;
  const targetCity = state.cities[targetCityId];
  if (targetCity === undefined) return reject({ code: "city-not-found", cityId: targetCityId });
  if (sourceCityId === targetCityId || !sourceCity.adjacentCityIds.includes(targetCityId)) {
    return reject({ code: "city-not-adjacent", sourceCityId, targetCityId });
  }
  if (targetCity.factionId !== faction.id) {
    return reject({ code: "city-not-owned", cityId: targetCityId, factionId: faction.id });
  }
  if (!Number.isInteger(count) || count < 1_000 || count > MAX_TRANSPORT_TROOPS || count % 1_000 !== 0 || count > sourceCity.troops) {
    return reject({ code: "invalid-troop-count", count });
  }
  if (targetCity.troops + count > MAX_CITY_TROOPS) {
    return reject({ code: "city-troop-capacity-exceeded", cityId: targetCityId, maximum: MAX_CITY_TROOPS });
  }

  return {
    ok: true,
    nextState: {
      ...state,
      cities: {
        ...state.cities,
        [sourceCity.id]: { ...sourceCity, troops: sourceCity.troops - count, actedThisTurn: true },
        [targetCity.id]: { ...targetCity, troops: targetCity.troops + count },
      },
    },
    nextRng: rng,
    events: [{ type: "troopsTransported", sourceCityId, targetCityId, factionId: faction.id, count }],
  };
}

function moveGeneral(
  state: GameState, sourceCityId: CityId, targetCityId: CityId, generalId: GeneralId, rng: RngState,
): StepGameResult {
  if (state.campaignRules.strategy !== "realm") return reject({ code: "realm-command-unavailable" });
  const source = getAvailableOwnedCity(state, sourceCityId);
  if (!source.ok) return source.result;
  const target = state.cities[targetCityId];
  if (target === undefined) return reject({ code: "city-not-found", cityId: targetCityId });
  if (!source.city.adjacentCityIds.includes(targetCityId)) return reject({ code: "city-not-adjacent", sourceCityId, targetCityId });
  if (target.factionId !== source.faction.id) return reject({ code: "city-not-owned", cityId: targetCityId, factionId: source.faction.id });
  const general = state.generals[generalId];
  if (general?.cityId !== sourceCityId || general.factionId !== source.faction.id) {
    return reject({ code: "general-not-at-city", generalId, cityId: sourceCityId });
  }
  if (general.actedThisTurn) return reject({ code: "general-already-acted", generalId });
  return {
    ok: true, nextRng: rng,
    nextState: {
      ...state,
      cities: { ...state.cities, [sourceCityId]: { ...source.city, actedThisTurn: true } },
      generals: { ...state.generals, [generalId]: { ...general, cityId: targetCityId, actedThisTurn: true } },
    },
    events: [{ type: "generalMoved", factionId: source.faction.id, sourceCityId, targetCityId, generalId }],
  };
}

function setCitiesDelegation(state: GameState, cityIds: readonly CityId[], policy: DelegationPolicy | null, rng: RngState): StepGameResult {
  if (state.campaignRules.strategy !== "realm") return reject({ code: "realm-command-unavailable" });
  if (cityIds.length === 0 || new Set(cityIds).size !== cityIds.length) return reject({ code: "invalid-city-selection" });
  let nextState = state;
  const events: DomainEvent[] = [];
  for (const cityId of [...cityIds].sort()) {
    const result = setCityDelegation(nextState, cityId, policy, rng);
    if (!result.ok) return result;
    nextState = result.nextState;
    events.push(...result.events);
  }
  return { ok: true, nextState, nextRng: rng, events };
}

function setCityDelegation(
  state: GameState,
  cityId: CityId,
  policy: DelegationPolicy | null,
  rng: RngState,
): StepGameResult {
  if (state.phase !== "strategy") {
    return reject({ code: "invalid-phase", phase: state.phase });
  }
  const city = state.cities[cityId];
  if (city === undefined) {
    return reject({ code: "city-not-found", cityId });
  }
  const faction = state.factions[city.factionId];
  if (faction === undefined) {
    return reject({ code: "faction-not-found", factionId: city.factionId });
  }
  if (city.factionId !== state.activeFactionId) {
    return reject({ code: "city-not-owned", cityId, factionId: state.activeFactionId });
  }

  const delegatedCityIds = new Set(faction.delegatedCityIds);
  if (policy === null) {
    delegatedCityIds.delete(cityId);
  } else {
    delegatedCityIds.add(cityId);
  }
  return {
    ok: true,
    nextState: {
      ...state,
      factions: { ...state.factions, [faction.id]: { ...faction, delegatedCityIds: [...delegatedCityIds].sort() } },
      cities: { ...state.cities, [cityId]: { ...city, delegationPolicy: policy } },
    },
    nextRng: rng,
    events: [{ type: "delegationChanged", cityId, factionId: faction.id, policy }],
  };
}

function searchGeneral(state: GameState, cityId: CityId, rng: RngState): StepGameResult {
  const context = getAvailableOwnedCity(state, cityId);
  if (!context.ok) {
    return context.result;
  }
  const { city, faction } = context;
  const hiddenGenerals = Object.values(state.generals)
    .filter((general) => general.cityId === cityId && general.factionId === null && !general.isKnown)
    .sort((left, right) => left.id.localeCompare(right.id));
  if (hiddenGenerals.length === 0) {
    return reject({ code: "no-hidden-general", cityId });
  }
  if (faction.gold < GENERAL_SEARCH_COST) {
    return reject({ code: "insufficient-gold", required: GENERAL_SEARCH_COST, available: faction.gold });
  }

  const searcher = bestGeneralInCity(state, cityId, faction.id, "intellect");
  if (searcher === undefined) {
    return reject({ code: "no-general-recruiter", cityId });
  }
  const successChance = estimateGeneralSearchSuccessChance(state, cityId)!;
  const random = nextInt(rng, 1, 100);
  const newFaction = { ...faction, gold: faction.gold - GENERAL_SEARCH_COST };
  const nextCities = { ...state.cities, [cityId]: { ...city, actedThisTurn: true } };

  const generals = state.campaignRules.strategy === "realm"
    ? { ...state.generals, [searcher.id]: { ...searcher, actedThisTurn: true } } : state.generals;
  if (random.value <= successChance) {
    const general = hiddenGenerals[0]!;
    return {
      ok: true,
      nextState: {
        ...state,
        factions: { ...state.factions, [faction.id]: newFaction },
        cities: nextCities,
        generals: { ...generals, [general.id]: { ...general, isKnown: true } },
      },
      nextRng: random.nextState,
      events: [{
        type: "generalDiscovered", cityId, factionId: faction.id, generalId: general.id,
        roll: random.value, successChance, goldSpent: GENERAL_SEARCH_COST,
      }],
    };
  }

  return {
    ok: true,
    nextState: { ...state, factions: { ...state.factions, [faction.id]: newFaction }, cities: nextCities, generals },
    nextRng: random.nextState,
    events: [{
      type: "generalSearchFailed", cityId, factionId: faction.id,
      roll: random.value, successChance, goldSpent: GENERAL_SEARCH_COST,
    }],
  };
}

function recruitGeneral(state: GameState, cityId: CityId, generalId: GameState["generals"][string]["id"], rng: RngState): StepGameResult {
  const context = getAvailableOwnedCity(state, cityId);
  if (!context.ok) {
    return context.result;
  }
  const { city, faction } = context;
  const general = state.generals[generalId];
  if (general === undefined) {
    return reject({ code: "general-not-found", generalId });
  }
  if (general.cityId !== cityId || general.factionId !== null || !general.isKnown) {
    return reject({ code: "general-not-recruitable", generalId });
  }

  const recruiter = bestGeneralInCity(state, cityId, faction.id, "charisma");
  if (recruiter === undefined) {
    return reject({ code: "no-general-recruiter", cityId });
  }
  if (faction.gold < GENERAL_RECRUITMENT_COST) {
    return reject({ code: "insufficient-gold", required: GENERAL_RECRUITMENT_COST, available: faction.gold });
  }

  const successChance = estimateGeneralRecruitmentSuccessChance(state, cityId, generalId)!;
  const random = nextInt(rng, 1, 100);
  const newFaction = { ...faction, gold: faction.gold - GENERAL_RECRUITMENT_COST };
  const nextCities = { ...state.cities, [cityId]: { ...city, actedThisTurn: true } };

  const generals = state.campaignRules.strategy === "realm"
    ? { ...state.generals, [recruiter.id]: { ...recruiter, actedThisTurn: true } } : state.generals;
  if (random.value <= successChance) {
    return {
      ok: true,
      nextState: {
        ...state,
        factions: { ...state.factions, [faction.id]: newFaction },
        cities: nextCities,
        generals: {
          ...generals,
          [general.id]: {
            ...general,
            factionId: faction.id,
            loyalty: Math.max(general.loyalty, 70),
            actedThisTurn: true,
          },
        },
      },
      nextRng: random.nextState,
      events: [{
        type: "generalRecruited", cityId, factionId: faction.id, generalId,
        roll: random.value, successChance, goldSpent: GENERAL_RECRUITMENT_COST,
      }],
    };
  }

  return {
    ok: true,
    nextState: { ...state, factions: { ...state.factions, [faction.id]: newFaction }, cities: nextCities, generals },
    nextRng: random.nextState,
    events: [{
      type: "generalRecruitmentFailed", cityId, factionId: faction.id, generalId,
      roll: random.value, successChance, goldSpent: GENERAL_RECRUITMENT_COST,
    }],
  };
}

function negotiationError(
  state: GameState,
  targetFactionId: FactionId,
  objective: "alliance" | "truce",
): DomainError | null {
  if (state.phase !== "strategy") {
    return { code: "invalid-phase", phase: state.phase };
  }
  const faction = state.factions[state.activeFactionId];
  if (faction === undefined || faction.capitalCityId === null) {
    return { code: "faction-not-found", factionId: state.activeFactionId };
  }
  const targetFaction = state.factions[targetFactionId];
  if (targetFaction === undefined || targetFaction.capitalCityId === null) {
    return { code: "faction-not-found", factionId: targetFactionId };
  }
  if (targetFactionId === faction.id) {
    return { code: "diplomacy-objective-unavailable", factionId: faction.id, targetFactionId, objective };
  }
  if (faction.diplomacyUsedThisTurn) {
    return { code: "diplomacy-already-used", factionId: faction.id };
  }
  const relation = relationBetween(state.diplomacy, faction.id, targetFactionId);
  if (objective === "alliance" && relation === "allied" || objective === "truce" && relation !== "hostile") {
    return { code: "diplomacy-objective-unavailable", factionId: faction.id, targetFactionId, objective };
  }
  if (faction.gold < DIPLOMACY_COST) {
    return { code: "insufficient-gold", required: DIPLOMACY_COST, available: faction.gold };
  }

  const speaker = bestGeneralInFaction(state, faction.id, "charisma");
  const targetRuler = state.generals[targetFaction.rulerGeneralId];
  if (speaker === undefined || targetRuler === undefined) {
    return { code: "faction-not-found", factionId: targetFactionId };
  }
  return null;
}

export function previewNegotiation(state: GameState, targetFactionId: FactionId, objective: "alliance" | "truce") {
  const error = negotiationError(state, targetFactionId, objective);
  if (error !== null) return { available: false as const, error };
  return {
    available: true as const,
    successChance: estimateDiplomacySuccessChance(state, targetFactionId, objective)!,
    goldCost: DIPLOMACY_COST,
    durationMonths: objective === "truce" ? TRUCE_DURATION_MONTHS : null,
  };
}

function negotiate(
  state: GameState,
  targetFactionId: FactionId,
  objective: "alliance" | "truce",
  rng: RngState,
): StepGameResult {
  const preview = previewNegotiation(state, targetFactionId, objective);
  if (!preview.available) return reject(preview.error);
  const faction = state.factions[state.activeFactionId]!;
  const targetFaction = state.factions[targetFactionId]!;
  const { successChance } = preview;
  const random = nextInt(rng, 1, 100);
  const updatedFaction = {
    ...faction,
    gold: faction.gold - DIPLOMACY_COST,
    diplomacyUsedThisTurn: true,
  };

  if (random.value > successChance) {
    return {
      ok: true,
      nextState: { ...state, factions: { ...state.factions, [faction.id]: updatedFaction } },
      nextRng: random.nextState,
      events: [{
        type: "diplomacyFailed", factionId: faction.id, targetFactionId, objective,
        roll: random.value, successChance, goldSpent: DIPLOMACY_COST,
      }],
    };
  }

  const relationStatus: RelationStatus = objective === "alliance" ? "allied" : "neutral";
  const expiresAtMonth = objective === "truce"
    ? absoluteMonth(state.year, state.month) + TRUCE_DURATION_MONTHS
    : null;
  const nextRelation = {
    factionA: faction.id,
    factionB: targetFaction.id,
    status: relationStatus,
    expiresAtMonth,
  } as const;
  const existingIndex = state.diplomacy.findIndex(
    (item) => pairKey(item.factionA, item.factionB) === pairKey(faction.id, targetFaction.id),
  );
  const diplomacy = existingIndex === -1
    ? [...state.diplomacy, nextRelation]
    : state.diplomacy.map((item, index) => index === existingIndex ? { ...item, ...nextRelation } : item);
  return {
    ok: true,
    nextState: {
      ...state,
      factions: { ...state.factions, [faction.id]: state.campaignRules.aiPressure && expiresAtMonth !== null
        ? { ...updatedFaction, truceReviewAfter: expiresAtMonth + 6 } : updatedFaction },
      diplomacy,
    },
    nextRng: random.nextState,
    events: [{
      type: "diplomacySucceeded", factionId: faction.id, targetFactionId, objective,
      relationStatus, expiresAtMonth, roll: random.value, successChance, goldSpent: DIPLOMACY_COST,
    }],
  };
}

function canDeclareHostility(state: GameState, factionId: FactionId, targetFactionId: FactionId): boolean {
  const current = state.diplomacy.find((relation) =>
    pairKey(relation.factionA, relation.factionB) === pairKey(factionId, targetFactionId));
  return factionId !== targetFactionId && state.factions[factionId]?.capitalCityId != null
    && state.factions[targetFactionId]?.capitalCityId != null
    && (current === undefined || (current.status === "neutral" && current.expiresAtMonth === null));
}

function declareHostility(state: GameState, targetFactionId: FactionId, rng: RngState): StepGameResult {
  if (state.campaignRules.strategy !== "realm") return reject({ code: "realm-command-unavailable" });
  if (state.phase !== "strategy") return reject({ code: "invalid-phase", phase: state.phase });
  const faction = state.factions[state.activeFactionId];
  if (faction === undefined) return reject({ code: "faction-not-found", factionId: state.activeFactionId });
  if (faction.diplomacyUsedThisTurn) return reject({ code: "diplomacy-already-used", factionId: faction.id });
  if (!canDeclareHostility(state, faction.id, targetFactionId)) return reject({ code: "hostility-unavailable", targetFactionId });
  if (faction.gold < DIPLOMACY_COST) return reject({ code: "insufficient-gold", required: DIPLOMACY_COST, available: faction.gold });
  const pair = pairKey(faction.id, targetFactionId);
  const diplomacy = state.diplomacy.filter((relation) => pairKey(relation.factionA, relation.factionB) !== pair);
  return {
    ok: true, nextRng: rng,
    nextState: {
      ...state,
      factions: { ...state.factions, [faction.id]: { ...faction, gold: faction.gold - DIPLOMACY_COST, diplomacyUsedThisTurn: true } },
      diplomacy: [...diplomacy, { factionA: faction.id, factionB: targetFactionId, status: "hostile", expiresAtMonth: null }],
    },
    events: [{ type: "hostilityDeclared", factionId: faction.id, targetFactionId }],
  };
}

function breakAlliance(state: GameState, targetFactionId: FactionId, rng: RngState): StepGameResult {
  if (state.phase !== "strategy") {
    return reject({ code: "invalid-phase", phase: state.phase });
  }
  const faction = state.factions[state.activeFactionId];
  if (faction === undefined || faction.capitalCityId === null) {
    return reject({ code: "faction-not-found", factionId: state.activeFactionId });
  }
  const targetFaction = state.factions[targetFactionId];
  if (targetFaction === undefined || targetFaction.capitalCityId === null) {
    return reject({ code: "faction-not-found", factionId: targetFactionId });
  }
  if (targetFactionId === faction.id) {
    return reject({ code: "diplomacy-objective-unavailable", factionId: faction.id, targetFactionId, objective: "alliance" });
  }
  if (faction.diplomacyUsedThisTurn) {
    return reject({ code: "diplomacy-already-used", factionId: faction.id });
  }
  if (relationBetween(state.diplomacy, faction.id, targetFactionId) !== "allied") {
    return reject({ code: "diplomacy-objective-unavailable", factionId: faction.id, targetFactionId, objective: "alliance" });
  }
  if (faction.gold < DIPLOMACY_COST) {
    return reject({ code: "insufficient-gold", required: DIPLOMACY_COST, available: faction.gold });
  }

  const diplomacy = state.diplomacy.map((relation) =>
    pairKey(relation.factionA, relation.factionB) === pairKey(faction.id, targetFactionId)
      ? { ...relation, status: "hostile" as const, expiresAtMonth: null }
      : relation,
  );
  return {
    ok: true,
    nextState: {
      ...state,
      factions: {
        ...state.factions,
        [faction.id]: { ...faction, gold: faction.gold - DIPLOMACY_COST, diplomacyUsedThisTurn: true },
      },
      diplomacy,
    },
    nextRng: rng,
    events: [{ type: "allianceCancelled", factionId: faction.id, targetFactionId, goldSpent: DIPLOMACY_COST }],
  };
}

function march(
  state: GameState,
  sourceCityId: CityId,
  targetCityId: CityId,
  generalId: GeneralId,
  troops: number,
  rng: RngState,
  wings: readonly BattleAssignment[] | undefined,
): StepGameResult {
  const context = getAvailableOwnedCity(state, sourceCityId, state.campaignRules.strategyBriefing !== undefined);
  if (!context.ok) {
    return context.result;
  }
  const { city: sourceCity, faction } = context;
  const targetCity = state.cities[targetCityId];
  if (targetCity === undefined) {
    return reject({ code: "city-not-found", cityId: targetCityId });
  }
  if (!sourceCity.adjacentCityIds.includes(targetCityId)) {
    return reject({ code: "city-not-adjacent", sourceCityId, targetCityId });
  }
  if (targetCity.factionId === faction.id || relationBetween(state.diplomacy, faction.id, targetCity.factionId) !== "hostile") {
    return reject({ code: "target-not-hostile", targetCityId });
  }
  if (!Number.isInteger(troops) || troops < 1_000 || troops > MAX_MARCH_TROOPS || troops % 1_000 !== 0 || troops > sourceCity.troops) {
    return reject({ code: "invalid-army-size", troops });
  }
  const general = state.generals[generalId];
  if (general === undefined || general.factionId !== faction.id || general.cityId !== sourceCityId) {
    return reject({ code: "general-not-at-city", generalId, cityId: sourceCityId });
  }
  if (general.actedThisTurn) {
    return reject({ code: "general-already-acted", generalId });
  }
  const realm = state.campaignRules.strategy === "realm";
  const tactics = state.campaignRules.tactics;
  const foodCost = realm ? Math.ceil(troops / (tactics === undefined ? 5 : 10)) : 0;
  const attackerLine = [{ generalId, troops: troops - (wings ?? []).reduce((sum, unit) => sum + unit.troops, 0) }, ...(wings ?? [])];
  if (wings !== undefined && (tactics === undefined || !validAttackerLine(state, attackerLine, sourceCity))) {
    return reject({ code: "invalid-formation" });
  }
  if (faction.food < foodCost) return reject({ code: "insufficient-food", required: foodCost, available: faction.food });
  if (targetCity.troops <= 0 && !realm) {
    return reject({ code: "city-garrison-empty", cityId: targetCityId });
  }
  const defendingGeneral = Object.values(state.generals)
    .filter((candidate) => candidate.factionId === targetCity.factionId && candidate.cityId === targetCityId)
    .sort((left, right) => right.stats.might - left.stats.might || left.id.localeCompare(right.id))[0];
  if (defendingGeneral === undefined && !realm) {
    return reject({ code: "no-defending-general", cityId: targetCityId });
  }

  const defender: General = defendingGeneral ?? {
    id: `garrison_${targetCityId}` as GeneralId, name: "수비대", cityId: targetCityId,
    factionId: targetCity.factionId, isKnown: true, actedThisTurn: false, traitId: null,
    stats: { might: 53, intellect: 45, charisma: 50 }, birthYear: state.year - 28, loyalty: 100,
  };
  const kind = tactics?.roadKinds[[sourceCityId, targetCityId].sort().join(":")] ?? "plain";
  const layouts = tactics?.layouts.filter((layout) => layout.kind === kind) ?? [];
  const terrainRoll = nextInt(rng, 0, tactics === undefined ? 2 : layouts.length - 1);
  const layout = layouts[terrainRoll.value];
  const defenderLine = layout === undefined ? [] : autoDefenseLine(state, targetCity, defender);
  const battleId = `battle_${state.year}_${state.month}_${sourceCityId}_${targetCityId}_${rng.cursor}` as BattleId;
  const battle: BattleState = {
    id: battleId,
    sourceCityId,
    targetCityId,
    attackerFactionId: faction.id,
    defenderFactionId: targetCity.factionId,
    activeFactionId: faction.id,
    attackerGeneralId: general.id,
    defenderGeneralId: defender.id,
    ...(layout === undefined ? {} : { formation: { kind, objective: layout.objective, control: "pending" as const, attackerHeld: false,
      ...(layout.stronghold === undefined ? {} : { stronghold: layout.stronghold }) } }),
    ...(defendingGeneral === undefined ? { garrisonDefender: true as const } : {}),
    initialAttackerTroops: troops,
    initialDefenderTroops: targetCity.troops,
    round: 1,
    tiles: layout === undefined ? createBattleTiles(terrainRoll.value) : layoutTiles(layout),
    units: layout !== undefined ? {
      ...fieldUnits(attackerLine, sourceCity, layout.attacker),
      ...fieldUnits(defenderLine, targetCity, layout.defender),
    } : {
      [general.id]: {
        generalId: general.id,
        factionId: faction.id,
        troops,
        morale: sourceCity.morale,
        position: { q: 0, r: 2 },
        actedThisRound: false,
        confusedUntilRound: null,
      },
      [defender.id]: {
        generalId: defender.id,
        factionId: targetCity.factionId,
        troops: targetCity.troops,
        morale: targetCity.morale,
        position: { q: 4, r: 2 },
        actedThisRound: false,
        confusedUntilRound: null,
      },
    },
  };
  const started = {
    ok: true,
    nextState: {
      ...state,
      phase: "battle",
      battle,
      ...(realm ? { factions: { ...state.factions, [faction.id]: { ...faction, food: faction.food - foodCost } } } : {}),
      cities: {
        ...state.cities,
        [sourceCity.id]: { ...sourceCity, troops: sourceCity.troops - troops, actedThisTurn: true },
      },
      generals: {
        ...state.generals,
        [general.id]: { ...general, actedThisTurn: true },
        [defender.id]: { ...defender, actedThisTurn: layout === undefined ? true : defender.actedThisTurn },
        ...(layout === undefined ? {} : Object.fromEntries(attackerLine.slice(1).map(({ generalId: id }) =>
          [id, { ...state.generals[id]!, actedThisTurn: true }]))),
      },
    },
    nextRng: terrainRoll.nextState,
    events: [{
      type: "battleStarted",
      battleId,
      sourceCityId,
      targetCityId,
      attackerFactionId: faction.id,
      defenderFactionId: targetCity.factionId,
      attackerGeneralId: general.id,
      defenderGeneralId: defender.id,
      attackerTroops: troops,
      defenderTroops: targetCity.troops,
    }],
  } satisfies StepGameResult;
  if (!realm || targetCity.troops > 0) return started;
  return finishRoutedBattle(started.nextState, started.nextRng, started.events, battle, true, faction.id, targetCity.factionId, "empty");
}

function validAttackerLine(state: GameState, units: readonly BattleAssignment[], city: City): boolean {
  return units.length <= 3 && new Set(units.map(({ generalId }) => generalId)).size === units.length
    && units.every(({ generalId, troops }) => {
      const general = state.generals[generalId];
      return Number.isInteger(troops) && troops >= 1_000 && troops % 1_000 === 0
        && general?.cityId === city.id && general.factionId === city.factionId && !general.actedThisTurn;
    });
}

function autoDefenseLine(state: GameState, city: City, fallback: General): readonly BattleAssignment[] {
  const take = Math.max(1, Math.min(3, Math.floor(city.troops / 1_000)));
  const officers = Object.values(state.generals).filter((general) => general.cityId === city.id && general.factionId === city.factionId)
    .sort((a, b) => b.stats.might - a.stats.might || a.id.localeCompare(b.id)).slice(0, take);
  return splitDefense(city.troops, officers.length === 0 ? [fallback.id] : officers.map(({ id }) => id));
}

function splitDefense(total: number, officers: readonly GeneralId[]): readonly BattleAssignment[] {
  const share = Math.floor(total / officers.length);
  return officers.map((generalId, index) => ({ generalId, troops: index === 0 ? total - share * (officers.length - 1) : share }));
}

function fieldUnits(line: readonly BattleAssignment[], city: City, positions: readonly HexCoordinate[]): Record<string, BattleUnit> {
  return Object.fromEntries(line.map(({ generalId, troops }, index) => [generalId, {
    generalId, factionId: city.factionId, troops, position: positions[index]!, morale: Math.max(1, city.morale),
    actedThisRound: false, confusedUntilRound: null,
  }]));
}

function layoutTiles(layout: BattlefieldLayout): BattleState["tiles"] {
  const terrain = new Map(layout.terrain.map((tile) => [coordinateKey(tile), tile.terrain]));
  return Array.from({ length: 49 }, (_, index) => {
    const position = { q: index % 7, r: Math.floor(index / 7) };
    return { position, terrain: terrain.get(coordinateKey(position)) ?? "plain" };
  });
}

function setBattleControl(
  state: GameState, control: BattleControl, defenders: readonly GeneralId[] | undefined, rng: RngState,
): StepGameResult {
  const battle = state.battle;
  const formation = battle?.formation;
  if (battle === null || formation === undefined || formation.control !== "pending") return reject({ code: "invalid-formation" });
  if (control === "manual" && state.playerFactionId !== battle.attackerFactionId && state.playerFactionId !== battle.defenderFactionId) {
    return reject({ code: "invalid-formation" });
  }
  const target = state.cities[battle.targetCityId]!;
  let units = battle.units;
  let defenderGeneralId = battle.defenderGeneralId;
  if (defenders !== undefined) {
    if (state.playerFactionId !== battle.defenderFactionId || battle.garrisonDefender || defenders.length === 0
      || defenders.length > Math.min(3, Math.max(1, Math.floor(target.troops / 1_000)))
      || new Set(defenders).size !== defenders.length || defenders.some((id) =>
        state.generals[id]?.cityId !== target.id || state.generals[id]?.factionId !== target.factionId)) {
      return reject({ code: "invalid-formation" });
    }
    const slots = state.campaignRules.tactics!.layouts.find((layout) => layout.kind === formation.kind)!.defender;
    units = {
      ...Object.fromEntries(Object.entries(units).filter(([, unit]) => unit.factionId === battle.attackerFactionId)),
      ...fieldUnits(splitDefense(target.troops, defenders), target, slots),
    };
    defenderGeneralId = defenders[0]!;
  }
  const generals = { ...state.generals };
  for (const unit of Object.values(units)) {
    if (unit.factionId === battle.defenderFactionId) {
      generals[unit.generalId] = { ...generals[unit.generalId]!, actedThisTurn: true };
    }
  }
  return {
    ok: true, nextRng: rng,
    nextState: { ...state, generals, battle: { ...battle, defenderGeneralId, units, formation: { ...formation, control } } },
    events: [{ type: "battleDeploymentConfirmed", battleId: battle.id, control }],
  };
}

function createBattleTiles(variant: number): BattleState["tiles"] {
  const terrainByPosition = new Map<string, BattleTerrain>();
  const layouts: readonly (readonly [HexCoordinate, BattleTerrain])[][] = [
    [[{ q: 1, r: 1 }, "forest"], [{ q: 3, r: 3 }, "forest"], [{ q: 2, r: 1 }, "hill"], [{ q: 2, r: 3 }, "river"]],
    [[{ q: 1, r: 3 }, "forest"], [{ q: 3, r: 1 }, "forest"], [{ q: 2, r: 0 }, "hill"], [{ q: 2, r: 4 }, "river"]],
    [[{ q: 1, r: 2 }, "forest"], [{ q: 3, r: 2 }, "forest"], [{ q: 2, r: 1 }, "river"], [{ q: 2, r: 3 }, "hill"]],
  ];
  for (const [position, terrain] of layouts[variant]!) {
    terrainByPosition.set(coordinateKey(position), terrain);
  }
  return Array.from({ length: BATTLE_MAP_SIZE * BATTLE_MAP_SIZE }, (_, index) => {
    const position = { q: Math.floor(index / BATTLE_MAP_SIZE), r: index % BATTLE_MAP_SIZE };
    const terrain = coordinateKey(position) === "4,2"
      ? "fort"
      : terrainByPosition.get(coordinateKey(position)) ?? "plain";
    return { position, terrain };
  });
}

function moveBattleUnit(
  state: GameState,
  generalId: GeneralId,
  destination: HexCoordinate,
  rng: RngState,
): StepGameResult {
  const context = getActiveBattleUnit(state, generalId);
  if ("result" in context) {
    return context.result;
  }
  const { battle, unit } = context;
  const reachable = reachableBattlePositions(battle, unit, battleMovementRange(state, generalId));
  if (!reachable.some((position) => position.q === destination.q && position.r === destination.r)) {
    return reject({ code: "battle-destination-invalid", destination });
  }
  const movedUnit: BattleUnit = { ...unit, position: destination, actedThisRound: true };
  const nextBattle: BattleState = { ...battle, units: { ...battle.units, [generalId]: movedUnit } };
  return {
    ok: true,
    nextState: { ...state, battle: nextBattle },
    nextRng: rng,
    events: [{ type: "battleUnitMoved", battleId: battle.id, generalId, from: unit.position, to: destination }],
  };
}

function waitBattleUnit(
  state: GameState,
  generalId: GeneralId,
  rng: RngState,
): StepGameResult {
  const context = getActiveBattleUnit(state, generalId);
  if ("result" in context) {
    return context.result;
  }
  const { battle, unit } = context;
  return {
    ok: true,
    nextState: {
      ...state,
      battle: { ...battle, units: { ...battle.units, [generalId]: { ...unit, actedThisRound: true } } },
    },
    nextRng: rng,
    events: [{ type: "battleUnitWaited", battleId: battle.id, generalId }],
  };
}

function attackBattleUnit(
  state: GameState,
  attackerGeneralId: GeneralId,
  targetGeneralId: GeneralId,
  rng: RngState,
  ranged = false,
): StepGameResult {
  const context = getActiveBattleUnit(state, attackerGeneralId);
  if ("result" in context) {
    return context.result;
  }
  const { battle, unit: attacker } = context;
  const targetError = battleTargetError(battle, attacker, targetGeneralId, ranged ? "shootBattleUnit" : "attackBattleUnit");
  if (targetError !== null) return reject(targetError);
  const target = battle.units[targetGeneralId]!;

  const attackerGeneral = state.generals[attackerGeneralId]!;
  const roll = nextInt(rng, 80, 120);
  const targetTerrain = battle.tiles.find((tile) => coordinateKey(tile.position) === coordinateKey(target.position))?.terrain ?? "plain";
  const casualties = calculateBattleAttackCasualties(attacker.troops, attackerGeneral.stats.might, target.troops, targetTerrain, roll.value, ranged);
  const moraleLoss = Math.max(1, Math.ceil(casualties / 250));
  const counterCasualties = ranged ? 0 : battleCounterCasualties(state, battle, attacker, target, casualties);
  const counterMoraleLoss = Math.ceil(counterCasualties / 250);
  const updatedBattle: BattleState = {
    ...battle,
    units: {
      ...battle.units,
      [attackerGeneralId]: { ...attacker, actedThisRound: true,
        troops: attacker.troops - counterCasualties, morale: Math.max(0, attacker.morale - counterMoraleLoss) },
      [targetGeneralId]: {
        ...target,
        troops: target.troops - casualties,
        morale: Math.max(0, target.morale - moraleLoss),
      },
    },
  };
  const event: DomainEvent = {
    type: "battleAttackResolved",
    battleId: battle.id,
    attackerGeneralId,
    targetGeneralId,
    casualties,
    moraleLoss,
    roll: roll.value,
    ...(ranged ? { ranged: true as const } : {}),
    ...(counterCasualties === 0 ? {} : { counterCasualties, counterMoraleLoss }),
  };
  const nextState = { ...state, battle: updatedBattle };
  return resolveRoutedBattle(nextState, roll.nextState, [event]) ?? {
    ok: true,
    nextState,
    nextRng: roll.nextState,
    events: [event],
  };
}

function battleCounterCasualties(state: GameState, battle: BattleState, attacker: BattleUnit, target: BattleUnit, casualties: number): number {
  const survivors = target.troops - casualties;
  if (battle.formation?.stronghold === undefined || survivors <= 0 || target.morale <= Math.ceil(casualties / 250)
    || target.confusedUntilRound === battle.round) return 0;
  const terrain = battle.tiles.find((tile) => coordinateKey(tile.position) === coordinateKey(attacker.position))?.terrain ?? "plain";
  const might = state.generals[target.generalId]!.stats.might;
  return Math.min(attacker.troops, Math.floor(survivors * (50 + might) / 1_000 * .35 * terrainDefense(terrain)));
}

function terrainDefense(terrain: BattleTerrain): number {
  switch (terrain) {
    case "forest": return 0.82;
    case "hill": return 0.76;
    case "river": return 0.9;
    case "fort": return 0.7;
    case "plain": return 1;
  }
}

function calculateBattleAttackCasualties(
  attackerTroops: number,
  attackerMight: number,
  targetTroops: number,
  targetTerrain: BattleTerrain,
  powerRoll: number,
  ranged = false,
): number {
  const melee = Math.floor(attackerTroops * (50 + attackerMight) / 1_000);
  const baseCasualties = ranged ? Math.floor(melee * 0.65) : melee;
  return Math.min(targetTroops, Math.max(ranged ? 65 : 100, Math.floor(baseCasualties * powerRoll / 100 * terrainDefense(targetTerrain))));
}

function calculateBattleFireCasualties(
  attackerTroops: number,
  attackerIntellect: number,
  tacticsBonus: number,
  targetTroops: number,
  targetTerrain: BattleTerrain,
  powerRoll: number,
): number {
  const terrainBonus = targetTerrain === "forest" ? 1.25 : targetTerrain === "river" ? 0.9 : 1;
  const baseCasualties = Math.floor(attackerTroops * (25 + Math.floor(attackerIntellect / 2) + tacticsBonus * 2) / 1_000);
  return Math.min(targetTroops, Math.max(100, Math.floor(baseCasualties * powerRoll / 100 * terrainBonus)));
}

function battleTacticSuccessChance(
  state: GameState,
  general: GameState["generals"][string],
  targetGeneral: GameState["generals"][string],
  tactic: "fire" | "confuse",
): number {
  const tacticsBonus = traitBonus(state, general, "tactics");
  return tactic === "fire"
    ? clamp(40 + Math.floor(general.stats.intellect / 2) + tacticsBonus - Math.floor(targetGeneral.stats.might / 6), 10, 90)
    : clamp(35 + Math.floor(general.stats.intellect / 2) + tacticsBonus - Math.floor(targetGeneral.stats.intellect / 3), 10, 90);
}

function getActiveBattleUnit(
  state: GameState,
  generalId: GeneralId,
): { readonly battle: BattleState; readonly unit: BattleUnit } | { readonly result: StepGameResult } {
  const battle = state.battle;
  if (state.phase !== "battle" || battle === null) {
    return { result: reject({ code: "battle-not-active" }) };
  }
  if (battle.formation?.control === "pending") return { result: reject({ code: "battle-deployment-pending" }) };
  const unit = battle.units[generalId];
  if (unit === undefined || unit.troops <= 0 || unit.morale <= 0) {
    return { result: reject({ code: "battle-unit-not-found", generalId }) };
  }
  if (unit.factionId !== battle.activeFactionId) {
    return { result: reject({ code: "battle-unit-not-active", generalId }) };
  }
  if (unit.actedThisRound) {
    return { result: reject({ code: "battle-unit-already-acted", generalId }) };
  }
  if (unit.confusedUntilRound === battle.round) {
    return { result: reject({ code: "battle-unit-confused", generalId }) };
  }
  return { battle, unit };
}

function useBattleTactic(
  state: GameState,
  generalId: GeneralId,
  tactic: "fire" | "confuse" | "rally",
  targetGeneralId: GeneralId | undefined,
  rng: RngState,
): StepGameResult {
  const context = getActiveBattleUnit(state, generalId);
  if ("result" in context) {
    return context.result;
  }
  const { battle, unit } = context;
  const general = state.generals[generalId]!;
  if (tactic === "rally") {
    const nextMorale = Math.min(100, unit.morale + 20);
    const updatedBattle: BattleState = {
      ...battle,
      units: { ...battle.units, [generalId]: { ...unit, morale: nextMorale, actedThisRound: true } },
    };
    const event: DomainEvent = {
      type: "battleTacticResolved", battleId: battle.id, generalId, targetGeneralId: null,
      tactic, success: true, casualties: 0, moraleChange: nextMorale - unit.morale, roll: null, powerRoll: null,
    };
    return { ok: true, nextState: { ...state, battle: updatedBattle }, nextRng: rng, events: [event] };
  }

  if (targetGeneralId === undefined) {
    return reject({ code: "battle-tactic-target-required", tactic });
  }
  const targetError = battleTargetError(battle, unit, targetGeneralId, tactic);
  if (targetError !== null) return reject(targetError);
  const target = battle.units[targetGeneralId]!;

  const targetGeneral = state.generals[targetGeneralId]!;
  const tacticsBonus = traitBonus(state, general, "tactics");
  const successChance = battleTacticSuccessChance(state, general, targetGeneral, tactic);
  const chanceRoll = nextInt(rng, 1, 100);
  const success = chanceRoll.value <= successChance;
  let nextRng = chanceRoll.nextState;
  let powerRollValue: number | null = null;
  let casualties = 0;
  let moraleChange = 0;
  let nextTarget: BattleUnit = target;
  if (success && tactic === "fire") {
    const powerRoll = nextInt(nextRng, 80, 120);
    nextRng = powerRoll.nextState;
    powerRollValue = powerRoll.value;
    const terrain = battle.tiles.find((tile) => coordinateKey(tile.position) === coordinateKey(target.position))?.terrain ?? "plain";
    casualties = calculateBattleFireCasualties(unit.troops, general.stats.intellect, tacticsBonus, target.troops, terrain, powerRoll.value);
    moraleChange = -Math.max(1, Math.ceil(casualties / 200));
    nextTarget = {
      ...target,
      troops: target.troops - casualties,
      morale: Math.max(0, target.morale + moraleChange),
    };
  } else if (success && tactic === "confuse") {
    nextTarget = { ...target, confusedUntilRound: battle.round };
  }

  const updatedBattle: BattleState = {
    ...battle,
    units: {
      ...battle.units,
      [generalId]: { ...unit, actedThisRound: true },
      [targetGeneralId]: nextTarget,
    },
  };
  const event: DomainEvent = {
    type: "battleTacticResolved", battleId: battle.id, generalId, targetGeneralId,
    tactic, success, casualties, moraleChange,
    roll: chanceRoll.value, powerRoll: powerRollValue,
  };
  const nextState = { ...state, battle: updatedBattle };
  return resolveRoutedBattle(nextState, nextRng, [event]) ?? {
    ok: true,
    nextState,
    nextRng,
    events: [event],
  };
}

function traitBonus(
  state: GameState,
  general: GameState["generals"][string],
  effect: "development" | "commerce" | "recruitment" | "mobility" | "tactics",
): number {
  return general.traitId === null
    ? 0
    : state.traits.find((trait) => trait.id === general.traitId && trait.effect === effect)?.bonus ?? 0;
}

function endBattleTurn(state: GameState, rng: RngState): StepGameResult {
  const battle = state.battle;
  if (state.phase !== "battle" || battle === null) {
    return reject({ code: "battle-not-active" });
  }
  const formation = battle.formation;
  if (formation?.control === "pending") return reject({ code: "battle-deployment-pending" });
  const attackerHolds = formation !== undefined && Object.values(battle.units).some((unit) =>
    unit.factionId === battle.attackerFactionId && unit.troops > 0 && unit.morale > 0
      && coordinateKey(unit.position) === coordinateKey(formation.objective));
  if (battle.activeFactionId === battle.attackerFactionId) {
    return {
      ok: true,
      nextState: { ...state, battle: { ...battle, activeFactionId: battle.defenderFactionId,
        ...(formation === undefined ? {} : { formation: { ...formation, attackerHeld: attackerHolds } }),
      } },
      nextRng: rng,
      events: [],
    };
  }
  if (battle.activeFactionId !== battle.defenderFactionId) {
    return reject({ code: "battle-not-active" });
  }
  if (formation !== undefined) {
    const routed = resolveRoutedBattle(state, rng, []);
    if (routed !== null) return routed;
    if (formation.attackerHeld && attackerHolds) return finishFormationBattle(state, rng, [], battle, true, "objective");
    if (battle.round >= 12) return finishFormationBattle(state, rng, [], battle, false, "timeLimit");
  }
  const round = battle.round + 1;
  const units = Object.fromEntries(Object.entries(battle.units).map(([id, unit]) => [id, {
    ...unit,
    morale: formation?.stronghold !== undefined && unit.factionId === battle.defenderFactionId
      && unit.troops > 0 && unit.morale > 0 && coordinateKey(unit.position) === coordinateKey(formation.stronghold)
      ? Math.min(100, unit.morale + 5) : unit.morale,
    actedThisRound: false,
    confusedUntilRound: unit.confusedUntilRound !== null && unit.confusedUntilRound < round ? null : unit.confusedUntilRound,
  }]));
  return {
    ok: true,
    nextState: { ...state, battle: { ...battle, activeFactionId: battle.attackerFactionId, round, units } },
    nextRng: rng,
    events: [],
  };
}

function retreatBattle(state: GameState, rng: RngState): StepGameResult {
  const battle = state.battle;
  if (state.phase === "battle" && battle?.formation !== undefined && battle.formation.control !== "pending") {
    if (battle.activeFactionId === battle.attackerFactionId) return finishFormationBattle(state, rng, [], battle, false, "retreat");
    if (retreatCity(state, battle) !== undefined) return finishFormationBattle(state, rng, [], battle, true, "retreat");
  }
  if (state.phase !== "battle" || battle === null || battle.formation !== undefined || battle.activeFactionId !== battle.attackerFactionId) {
    return reject({ code: "battle-retreat-unavailable" });
  }
  const attacker = battle.units[battle.attackerGeneralId]!;
  const defender = battle.units[battle.defenderGeneralId]!;
  const casualties = Math.min(attacker.troops, Math.ceil(attacker.troops / 10));
  const survivors = attacker.troops - casualties;
  const sourceCity = state.cities[battle.sourceCityId]!;
  const targetCity = state.cities[battle.targetCityId]!;
  const nextState: GameState = {
    ...state,
    phase: "strategy",
    battle: null,
    generals: removeGarrison(state.generals, battle),
    cities: {
      ...state.cities,
      [sourceCity.id]: { ...sourceCity, troops: sourceCity.troops + survivors },
      [targetCity.id]: { ...targetCity, troops: defender.troops },
    },
  };
  return {
    ok: true,
    nextState,
    nextRng: rng,
    events: [
      { type: "battleRetreated", battleId: battle.id, factionId: battle.attackerFactionId, survivors, casualties },
      {
        type: "battleResolved", battleId: battle.id, winnerFactionId: battle.defenderFactionId,
        loserFactionId: battle.attackerFactionId, targetCityId: battle.targetCityId, cause: "retreat",
      },
    ],
  };
}

function resolveRoutedBattle(state: GameState, rng: RngState, precedingEvents: readonly DomainEvent[]): StepGameResult | null {
  const battle = state.battle;
  if (state.phase !== "battle" || battle === null) {
    return null;
  }
  if (battle.formation !== undefined) {
    const survives = (factionId: FactionId) => Object.values(battle.units)
      .some((unit) => unit.factionId === factionId && unit.troops > 0 && unit.morale > 0);
    const attackerReady = survives(battle.attackerFactionId);
    const defenderReady = survives(battle.defenderFactionId);
    if (attackerReady && defenderReady) return null;
    return finishFormationBattle(state, rng, precedingEvents, battle, attackerReady && !defenderReady, "routed");
  }
  const attacker = battle.units[battle.attackerGeneralId]!;
  const defender = battle.units[battle.defenderGeneralId]!;
  const attackerRouted = attacker.troops <= 0 || attacker.morale <= 0;
  const defenderRouted = defender.troops <= 0 || defender.morale <= 0;
  if (!attackerRouted && !defenderRouted) {
    return null;
  }
  const attackerWon = defenderRouted && !attackerRouted;
  const winnerFactionId = attackerWon ? battle.attackerFactionId : battle.defenderFactionId;
  const loserFactionId = attackerWon ? battle.defenderFactionId : battle.attackerFactionId;
  return finishRoutedBattle(state, rng, precedingEvents, battle, attackerWon, winnerFactionId, loserFactionId);
}

function finishRoutedBattle(
  state: GameState,
  rng: RngState,
  precedingEvents: readonly DomainEvent[],
  battle: BattleState,
  attackerWon: boolean,
  winnerFactionId: FactionId,
  loserFactionId: FactionId,
  cause: "empty" | "routed" = "routed",
): StepGameResult {
  if (battle.formation !== undefined) return finishFormationBattle(state, rng, precedingEvents, battle, attackerWon, cause);
  const attacker = battle.units[battle.attackerGeneralId]!;
  const defender = battle.units[battle.defenderGeneralId]!;
  const sourceCity = state.cities[battle.sourceCityId]!;
  const targetCity = state.cities[battle.targetCityId]!;
  let cities = state.cities;
  let generals = state.generals;
  let factions = state.factions;
  const events = [...precedingEvents];

  if (attackerWon) {
    cities = {
      ...cities,
      [targetCity.id]: {
        ...targetCity,
        factionId: battle.attackerFactionId,
        troops: attacker.troops,
        morale: Math.max(30, targetCity.morale - 15),
        delegationPolicy: null,
        actedThisTurn: true,
      },
    };
    generals = Object.fromEntries(Object.entries(generals).map(([id, general]) => {
      if (general.cityId === targetCity.id && general.factionId === battle.defenderFactionId) {
        return [id, { ...general, factionId: null, loyalty: Math.max(0, general.loyalty - 20), isKnown: true, actedThisTurn: true }];
      }
      if (id === battle.attackerGeneralId) {
        return [id, { ...general, cityId: targetCity.id, actedThisTurn: true }];
      }
      return [id, general];
    }));
    factions = Object.fromEntries(Object.entries(factions).map(([id, faction]) => [id, {
      ...faction,
      delegatedCityIds: faction.delegatedCityIds.filter((cityId) => cityId !== targetCity.id),
    }]));
    events.push({
      type: "cityCaptured", cityId: targetCity.id, previousFactionId: battle.defenderFactionId,
      newFactionId: battle.attackerFactionId, survivingTroops: attacker.troops,
    });
  } else {
    const retreatingSurvivors = Math.floor(attacker.troops / 2);
    cities = {
      ...cities,
      [sourceCity.id]: { ...sourceCity, troops: sourceCity.troops + retreatingSurvivors },
      [targetCity.id]: { ...targetCity, troops: defender.troops },
    };
    generals = {
      ...generals,
      [battle.attackerGeneralId]: { ...generals[battle.attackerGeneralId]!, cityId: sourceCity.id, actedThisTurn: true },
    };
  }
  events.push({
    type: "battleResolved", battleId: battle.id, winnerFactionId, loserFactionId,
    targetCityId: battle.targetCityId, cause: "routed",
  });
  let campaignState: GameState = {
    ...state,
    phase: "strategy",
    battle: null,
    activeFactionId: state.playerFactionId,
    cities,
    generals: removeGarrison(generals, battle),
    factions,
  };
  if (attackerWon && state.campaignRules.strategy === "realm") {
    campaignState = reconcileTerritory(campaignState, targetCity.id, winnerFactionId, loserFactionId, events);
  }
  const campaignEnd = resolveCampaignEnd(campaignState, targetCity.id);
  if (campaignEnd !== null) {
    events.push(campaignEnd.event);
  }
  return {
    ok: true,
    nextState: campaignEnd?.state ?? campaignState,
    nextRng: rng,
    events,
  };
}

function retreatCity(state: GameState, battle: BattleState): City | undefined {
  return [...state.cities[battle.targetCityId]!.adjacentCityIds].sort()
    .map((id) => state.cities[id]).find((city) => city?.factionId === battle.defenderFactionId);
}

export function estimateFormationRetreat(state: GameState, factionId: FactionId): {
  readonly destinationCityId: CityId; readonly survivors: number; readonly casualties: number;
} | null {
  const battle = state.battle;
  if (battle?.formation === undefined) return null;
  const attacker = factionId === battle.attackerFactionId;
  const destination = attacker ? state.cities[battle.sourceCityId] : retreatCity(state, battle);
  if (destination === undefined) return null;
  const troops = Object.values(battle.units).filter((unit) => unit.factionId === factionId)
    .reduce((sum, unit) => sum + unit.troops, 0);
  const survivors = Math.min(troops - Math.ceil(troops / 10), Math.max(0, MAX_CITY_TROOPS - destination.troops));
  return { destinationCityId: destination.id, survivors, casualties: troops - survivors };
}

function finishFormationBattle(
  state: GameState, rng: RngState, preceding: readonly DomainEvent[], battle: BattleState, attackerWins: boolean,
  cause: Extract<DomainEvent, { type: "battleResolved" }>["cause"],
): StepGameResult {
  const { attackerFactionId, defenderFactionId, sourceCityId, targetCityId: targetId } = battle;
  const source = state.cities[sourceCityId]!;
  const target = state.cities[targetId]!;
  const cities = { ...state.cities };
  const generals = { ...removeGarrison(state.generals, battle) };
  const events = [...preceding];
  const side = (id: FactionId) => Object.values(battle.units).filter((unit) => unit.factionId === id);
  const total = (id: FactionId) => side(id).reduce((sum, unit) => sum + unit.troops, 0);
  const losingFaction = attackerWins ? defenderFactionId : attackerFactionId;
  const winningFaction = attackerWins ? attackerFactionId : defenderFactionId;
  const retreat = attackerWins ? retreatCity(state, battle) : undefined;
  let attackers = total(attackerFactionId);
  let defenders = total(defenderFactionId);
  if (cause === "retreat") {
    const estimate = estimateFormationRetreat(state, losingFaction)!;
    if (attackerWins) defenders = estimate.survivors;
    else attackers = estimate.survivors;
    events.push({ type: "battleRetreated", battleId: battle.id, factionId: losingFaction, ...estimate });
  }

  if (attackerWins) {
    cities[targetId] = { ...target, factionId: attackerFactionId, troops: attackers,
      morale: Math.max(30, target.morale - 15), delegationPolicy: state.campaignRules.strategyBriefing !== undefined
        && attackerFactionId === state.playerFactionId ? "balanced" : null, actedThisTurn: true };
    if (retreat !== undefined) {
      defenders = Math.min(defenders, Math.max(0, MAX_CITY_TROOPS - retreat.troops));
      cities[retreat.id] = { ...retreat, troops: retreat.troops + defenders };
    } else {
      defenders = 0;
    }
    const ruler = state.factions[defenderFactionId]!.rulerGeneralId;
    const capital = state.factions[defenderFactionId]!.capitalCityId;
    const rulerRetreat = capital !== null && capital !== undefined && capital !== targetId ? capital
      : highestDevelopmentCity(cities, defenderFactionId)?.id;
    for (const general of Object.values(generals)) {
      if (general.cityId !== targetId || general.factionId !== defenderFactionId) continue;
      const destination = general.id === ruler ? rulerRetreat : retreat?.id;
      generals[general.id] = destination === undefined
        ? { ...general, factionId: null, isKnown: true, actedThisTurn: true, loyalty: Math.max(0, general.loyalty - 20) }
        : { ...general, cityId: destination, actedThisTurn: true };
    }
    for (const unit of side(attackerFactionId)) {
      const general = generals[unit.generalId]!;
      generals[unit.generalId] = { ...general, cityId: targetId };
    }
    events.push({ type: "cityCaptured", cityId: targetId, previousFactionId: defenderFactionId, newFactionId: attackerFactionId, survivingTroops: attackers });
  } else {
    if (cause === "routed") attackers = Math.floor(attackers / 2);
    cities[sourceCityId] = { ...source, troops: source.troops + attackers };
    cities[targetId] = { ...target, troops: defenders };
  }
  events.push({
    type: "battleResolved", battleId: battle.id, winnerFactionId: winningFaction, loserFactionId: losingFaction,
    targetCityId: targetId, cause, attackerSurvivors: attackers, defenderSurvivors: defenders,
    ...(retreat === undefined ? {} : { defenderRetreatCityId: retreat.id }),
  });
  const owner = state.factions[defenderFactionId]!;
  const factions = { ...state.factions };
  if (attackerWins) factions[owner.id] = {
    ...owner, delegatedCityIds: owner.delegatedCityIds.filter((id) => id !== targetId),
  };
  if (attackerWins && cities[targetId]!.delegationPolicy !== null) {
    const winner = state.factions[attackerFactionId]!;
    factions[attackerFactionId] = { ...winner, delegatedCityIds: [...winner.delegatedCityIds, targetId].sort() };
  }
  let nextState: GameState = {
    ...state, cities, generals, factions, battle: null, phase: "strategy", activeFactionId: state.playerFactionId,
  };
  if (attackerWins) nextState = reconcileTerritory(nextState, targetId, winningFaction, losingFaction, events);
  const end = resolveCampaignEnd(nextState, targetId);
  if (end !== null) events.push(end.event);
  return { ok: true, nextState: end?.state ?? nextState, nextRng: rng, events };
}

function highestDevelopmentCity(cities: GameState["cities"], factionId: FactionId): City | undefined {
  return Object.values(cities).filter((city) => city.factionId === factionId)
    .sort((a, b) => b.development - a.development || a.id.localeCompare(b.id))[0];
}

function removeGarrison(generals: GameState["generals"], battle: BattleState): GameState["generals"] {
  if (!battle.garrisonDefender) return generals;
  const { [battle.defenderGeneralId]: _, ...remaining } = generals;
  return remaining;
}

function reconcileTerritory(
  state: GameState, captured: CityId, winner: FactionId, loser: FactionId, events: DomainEvent[],
): GameState {
  const faction = state.factions[loser]!;
  if (faction.capitalCityId === captured) {
    const capitalCityId = highestDevelopmentCity(state.cities, loser)?.id ?? null;
    state = { ...state, factions: { ...state.factions, [loser]: { ...faction, capitalCityId } } };
    if (capitalCityId === null) {
      state = {
        ...state,
        diplomacy: state.diplomacy.filter(({ factionA, factionB }) => factionA !== loser && factionB !== loser),
        generals: Object.fromEntries(Object.entries(state.generals).map(([id, general]) => [
          id, general.factionId === loser ? { ...general, factionId: null, isKnown: true, actedThisTurn: true } : general,
        ])),
      };
      events.push({ type: "factionEliminated", factionId: loser, cityId: captured });
    } else {
      events.push({ type: "capitalRelocated", factionId: loser, previousCityId: captured, cityId: capitalCityId });
    }
  }
  const cities = { ...state.cities };
  for (const factionId of [winner, loser]) {
    const owned = Object.values(cities).filter((city) => city.factionId === factionId).sort((a, b) => a.id.localeCompare(b.id));
    const supplied = suppliedCitiesForFaction(state, factionId, owned);
    for (const city of owned) {
      const isSupplied = supplied.has(city.id);
      if (isSupplied === city.isSupplied) continue;
      cities[city.id] = { ...city, isSupplied };
      events.push({ type: "citySupplyChanged", cityId: city.id, factionId, isSupplied });
    }
  }
  return { ...state, cities };
}

function resolveCampaignEnd(state: GameState, cityId: CityId): { readonly state: GameState; readonly event: DomainEvent } | null {
  const cities = Object.values(state.cities);
  const playerCityCount = cities.filter((city) => city.factionId === state.playerFactionId).length;
  const result = state.campaignRules.victoryCondition === "controlAllCities" && cities.length > 0 && playerCityCount === cities.length
    ? "victory"
    : state.campaignRules.defeatCondition === "noOwnedCities" && playerCityCount === 0
      ? "defeat"
      : null;
  if (result === null) return null;

  const outcome = { result, cityId, year: state.year, month: state.month } as const;
  return {
    state: { ...state, phase: "ended", campaignOutcome: outcome },
    event: {
      type: "campaignEnded",
      ...outcome,
      playerFactionId: state.playerFactionId,
    },
  };
}

function getAvailableOwnedCity(
  state: GameState,
  cityId: CityId,
  allowDelegated = false,
): { readonly ok: true; readonly city: GameState["cities"][string]; readonly faction: GameState["factions"][string] } | { readonly ok: false; readonly result: StepGameResult } {
  if (state.phase !== "strategy") {
    return { ok: false, result: reject({ code: "invalid-phase", phase: state.phase }) };
  }
  const city = state.cities[cityId];
  if (city === undefined) {
    return { ok: false, result: reject({ code: "city-not-found", cityId }) };
  }
  const faction = state.factions[city.factionId];
  if (faction === undefined) {
    return { ok: false, result: reject({ code: "faction-not-found", factionId: city.factionId }) };
  }
  if (city.factionId !== state.activeFactionId) {
    return { ok: false, result: reject({ code: "city-not-owned", cityId, factionId: state.activeFactionId }) };
  }
  if (city.delegationPolicy !== null && !allowDelegated) {
    return { ok: false, result: reject({ code: "city-delegated", cityId }) };
  }
  if (city.actedThisTurn) {
    return { ok: false, result: reject({ code: "city-already-acted", cityId }) };
  }
  return { ok: true, city, faction };
}

type PolicyAction = Extract<FactionActionCommand, { type: "developCity" | "improveCityCommerce" | "improveCityIrrigation" | "recruitTroops" | "transportTroops" }>;

export function strategyAdvisor(state: GameState, factionId: FactionId) {
  const ruler = state.factions[factionId]?.rulerGeneralId;
  return Object.values(state.generals)
    .filter((general) => general.factionId === factionId && general.id !== ruler)
    .sort((left, right) => right.stats.intellect - left.stats.intellect || left.id.localeCompare(right.id))[0]
    ?? (ruler === undefined ? undefined : state.generals[ruler]);
}

export function cityFrontPressure(state: GameState, city: City): number {
  return Math.max(0, ...city.adjacentCityIds.map((id) => {
    const neighbor = state.cities[id];
    return neighbor !== undefined && neighbor.factionId !== city.factionId
      && relationBetween(state.diplomacy, city.factionId, neighbor.factionId) === "hostile" ? Math.max(1_000, neighbor.troops) : 0;
  }));
}

function canApproveStrategyPolicy(state: GameState, factionId: FactionId): boolean {
  const faction = state.factions[factionId];
  return state.phase === "strategy" && state.campaignRules.strategyBriefing !== undefined && faction !== undefined
    && faction.approvedStrategyMonth !== state.year * 12 + state.month;
}

/** Projects legal city orders in priority order against the same shared treasury used by execution. */
export function planStrategyPolicy(state: GameState, factionId: FactionId, policy: StrategyPolicy) {
  const commands: PolicyAction[] = [];
  const events: DomainEvent[] = [];
  if (!canApproveStrategyPolicy(state, factionId)) return { commands, events, nextState: state };
  const cities = Object.values(state.cities).filter((city) => city.factionId === factionId && !city.actedThisTurn
    && (factionId !== state.playerFactionId || city.delegationPolicy !== null))
    .map((city) => ({ id: city.id, pressure: cityFrontPressure(state, city) }))
    .sort((a, b) => (policy === "stabilize" ? 0 : b.pressure - a.pressure) || a.id.localeCompare(b.id));
  let nextState: GameState = { ...state, activeFactionId: factionId };
  // These policy orders are deterministic and return the RNG unchanged.
  const rng = createRng(0);
  for (const { id, pressure } of cities) {
    const city = nextState.cities[id]!;
    const effectivePolicy = city.delegationPolicy === "economy" ? "stabilize" : city.delegationPolicy === "military" ? "arm" : policy;
    const command = policyCityAction(nextState, city, pressure, effectivePolicy);
    if (command === null) continue;
    const actionState: GameState = { ...nextState, cities: { ...nextState.cities, [id]: { ...city, delegationPolicy: null } } };
    const result = stepGame(actionState, command, rng);
    if (!result.ok) continue;
    commands.push(command);
    events.push(...result.events);
    nextState = { ...result.nextState, cities: {
      ...result.nextState.cities, [id]: { ...result.nextState.cities[id]!, delegationPolicy: city.delegationPolicy },
    } };
  }
  return { commands, events, nextState: { ...nextState, activeFactionId: state.activeFactionId } };
}

function policyCityAction(state: GameState, city: City, pressure: number, policy: StrategyPolicy): PolicyAction | null {
  const faction = state.factions[city.factionId]!;
  if (policy === "muster" && pressure === 0) {
    const targets = city.adjacentCityIds.map((id) => state.cities[id]!)
      .filter((target) => target.factionId === city.factionId && target.isSupplied)
      .map((target) => ({ target, shortage: Math.min(18_000, cityFrontPressure(state, target)) - target.troops }))
      .sort((a, b) => b.shortage - a.shortage || a.target.id.localeCompare(b.target.id));
    const first = targets[0];
    if (first !== undefined) {
      const count = Math.floor(Math.min(4_000, city.troops - 5_000, first.shortage) / 1_000) * 1_000;
      if (count >= 1_000) return { type: "transportTroops", sourceCityId: city.id, targetCityId: first.target.id, count };
    }
  }
  if (policy !== "stabilize" && (policy === "arm" || pressure > 0)) {
    const desired = Math.max(7_000, Math.min(18_000, pressure));
    const count = listRecruitableTroopCounts(state, city.id, faction.id)
      .filter((value) => value <= 2_000 && city.troops + value <= desired
        && faction.gold - value >= 300 && faction.food - 2 * value >= 1_000).at(-1);
    if (count !== undefined) return { type: "recruitTroops", cityId: city.id, count };
  }
  if (faction.gold < DEVELOPMENT_COST) return null;
  const stat = (["commerce", "irrigation", "development"] as const).filter((item) => city[item] < MAX_DEVELOPMENT)
    .sort((a, b) => city[a] - city[b])[0];
  if (stat === undefined) return null;
  return { type: stat === "commerce" ? "improveCityCommerce" : stat === "irrigation" ? "improveCityIrrigation" : "developCity", cityId: city.id };
}

export function defaultStrategyPolicy(state: GameState, factionId: FactionId): StrategyPolicy | null {
  if (!canApproveStrategyPolicy(state, factionId)) return null;
  if (state.campaignRules.strategyBriefing === "lookahead") return assessStrategyPolicies(state, factionId)[0]?.policy ?? null;
  const candidates = Object.values(state.cities).filter((city) => city.factionId === factionId && !city.actedThisTurn
    && (factionId !== state.playerFactionId || city.delegationPolicy !== null));
  const danger = candidates.some((city) => cityFrontPressure(state, city) > city.troops * 1.25);
  const thin = candidates.some((city) => city.troops < 5_000);
  const preferred: StrategyPolicy = danger ? "muster" : thin ? "arm" : "stabilize";
  return [preferred, ...strategyPolicies].find((policy) => planStrategyPolicy(state, factionId, policy).commands.length > 0) ?? null;
}

function approveStrategyPolicy(state: GameState, policy: StrategyPolicy, rng: RngState): StepGameResult {
  const factionId = state.activeFactionId;
  if (!strategyPolicies.includes(policy)) return reject({ code: "strategy-policy-unavailable" });
  const plan = planStrategyPolicy(state, factionId, policy);
  if (plan.commands.length === 0) return reject({ code: "strategy-policy-unavailable" });
  const faction = plan.nextState.factions[factionId]!;
  return {
    ok: true, nextRng: rng,
    nextState: { ...plan.nextState, factions: {
      ...plan.nextState.factions, [factionId]: { ...faction, approvedStrategyMonth: state.year * 12 + state.month },
    } },
    events: [{ type: "strategyPolicyApproved", factionId, policy, actionCount: plan.commands.length }, ...plan.events],
  };
}

function resolvePlayerDelegations(state: GameState, rng: RngState): { readonly state: GameState; readonly rng: RngState; readonly events: readonly DomainEvent[] } {
  let currentState = state;
  let currentRng = rng;
  const events: DomainEvent[] = [];
  const delegatedCities = Object.values(state.cities)
    .filter((city) => city.factionId === state.activeFactionId && city.delegationPolicy !== null && !city.actedThisTurn)
    .sort((left, right) => left.id.localeCompare(right.id));

  for (const originalCity of delegatedCities) {
    const city = currentState.cities[originalCity.id];
    if (city === undefined || city.actedThisTurn || city.delegationPolicy === null) {
      continue;
    }
    const command = chooseDelegatedCommand(currentState, city.id, city.delegationPolicy);
    if (command === null) {
      continue;
    }
    const actionState: GameState = {
      ...currentState,
      cities: { ...currentState.cities, [city.id]: { ...city, delegationPolicy: null } },
    };
    const result = stepGame(actionState, command, currentRng);
    if (result.ok) {
      currentState = {
        ...result.nextState,
        cities: {
          ...result.nextState.cities,
          [city.id]: { ...result.nextState.cities[city.id]!, delegationPolicy: city.delegationPolicy },
        },
      };
      currentRng = result.nextRng;
      events.push(...result.events);
    }
  }
  return { state: currentState, rng: currentRng, events };
}

function chooseDelegatedCommand(state: GameState, cityId: CityId, policy: DelegationPolicy): GameCommand | null {
  const city = state.cities[cityId];
  if (city === undefined) {
    return null;
  }
  const legal = listCommandsForFaction(state, city.factionId, true)
    .filter((command) => "cityId" in command && command.cityId === cityId);
  const byType = (type: GameCommand["type"]): GameCommand | undefined => legal.find((command) => command.type === type);
  const available = [
    byType("developCity"),
    byType("improveCityCommerce"),
    byType("improveCityIrrigation"),
    byType("recruitTroops"),
  ].filter((command): command is GameCommand => command !== undefined);
  if (available.length === 0) {
    return null;
  }

  if (policy === "economy") {
    return byType("improveCityCommerce") ?? byType("developCity") ?? byType("improveCityIrrigation") ?? available[0]!;
  }
  if (policy === "military") {
    return byType("recruitTroops") ?? byType("developCity") ?? byType("improveCityIrrigation") ?? available[0]!;
  }

  const lowestStat = ([...(["development", "commerce", "irrigation"] as const)])
    .sort((left, right) => city[left] - city[right])[0]!;
  if (lowestStat === "development") {
    return byType("developCity") ?? available[0]!;
  }
  if (lowestStat === "commerce") {
    return byType("improveCityCommerce") ?? available[0]!;
  }
  return byType("improveCityIrrigation") ?? available[0]!;
}

function bestGeneralInCity(
  state: GameState,
  cityId: CityId,
  factionId: FactionId,
  stat: "intellect" | "charisma",
) {
  return Object.values(state.generals)
    .filter((general) => general.cityId === cityId && general.factionId === factionId
      && (state.campaignRules.strategy !== "realm" || !general.actedThisTurn))
    .sort((left, right) => right.stats[stat] - left.stats[stat] || left.id.localeCompare(right.id))[0];
}

function bestGeneralInFaction(state: GameState, factionId: FactionId, stat: "intellect" | "charisma") {
  return Object.values(state.generals)
    .filter((general) => general.factionId === factionId)
    .sort((left, right) => right.stats[stat] - left.stats[stat] || left.id.localeCompare(right.id))[0];
}

function relationBetween(
  relations: GameState["diplomacy"],
  factionA: FactionId,
  factionB: FactionId,
): RelationStatus {
  return relations.find((relation) => pairKey(relation.factionA, relation.factionB) === pairKey(factionA, factionB))?.status ?? "neutral";
}

function pairKey(factionA: FactionId, factionB: FactionId): string {
  return [factionA, factionB].sort().join(":");
}

function absoluteMonth(year: number, month: number): number {
  return year * 12 + month;
}

function expireTruces(
  relations: GameState["diplomacy"],
  year: number,
  month: number,
): { readonly diplomacy: GameState["diplomacy"]; readonly events: readonly DomainEvent[] } {
  const currentMonth = absoluteMonth(year, month);
  const events: DomainEvent[] = [];
  const diplomacy = relations.map((relation) => {
    if (relation.status !== "neutral" || relation.expiresAtMonth === null || relation.expiresAtMonth > currentMonth) {
      return relation;
    }
    events.push({
      type: "truceExpired",
      factionA: relation.factionA,
      factionB: relation.factionB,
      month: currentMonth,
    });
    return { ...relation, status: "hostile" as const, expiresAtMonth: null };
  });
  return { diplomacy, events };
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function reject(error: DomainError): StepGameResult {
  return { ok: false, error };
}
