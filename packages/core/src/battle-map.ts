import type { BattlefieldKind, BattleState, BattleTerrain, BattleTile, BattleUnit, CityId, FactionId, FormationBattle, GameCommand, GameState, GeneralId, HexCoordinate } from "./model.js";
import { MODELING_CONFIG } from "./modeling-config.js";

type BattleMove = Extract<GameCommand, { type: "moveBattleUnit" }>;
export type EnvelopmentKind = "none" | "flank" | "surround";

export interface MarchBattlefieldAssessment {
  readonly kind: BattlefieldKind;
  readonly defenseFactor: number;
  readonly isChokepoint: boolean;
  readonly alternateRoutes: readonly {
    readonly sourceCityId: CityId;
    readonly kind: BattlefieldKind;
    readonly defenseFactor: number;
  }[];
}

/** Returns true when P1 battlefield archetype rules are active for the campaign state. */
export function battlefieldArchetypesEnabled(state: GameState, battlefieldRules = true): boolean {
  return battlefieldRules && state.campaignRules.battlefieldArchetypes !== undefined;
}

/** Returns true when P1-1B river crossing archetype rules are active for the campaign state. */
export function crossingArchetypeActive(state: GameState, battlefieldRules = true): boolean {
  return battlefieldRules
    && (state.campaignRules.battlefieldArchetypes === "archetypes-v2"
      || state.campaignRules.battlefieldArchetypes === "archetypes-v3");
}

/** Returns true when P1-1C fortress and open plain archetype rules are active for the campaign state. */
export function fortressArchetypeActive(state: GameState, battlefieldRules = true): boolean {
  return battlefieldRules && state.campaignRules.battlefieldArchetypes === "archetypes-v3";
}

/** Resolves the battlefield archetype configured for the road connecting two cities. */
export function battlefieldKindForRoad(state: GameState, sourceCityId: CityId, targetCityId: CityId): BattlefieldKind {
  return state.campaignRules.tactics?.roadKinds[[sourceCityId, targetCityId].sort().join(":")] ?? "plain";
}

/** Returns the strategic march defense multiplier for a battlefield archetype under the active campaign rules. */
export function marchDefenseFactorForKind(
  kind: BattlefieldKind,
  battlefieldRules = true,
  crossingActive = battlefieldRules,
  fortressActive = battlefieldRules,
): number {
  if (!battlefieldRules) return 1;
  if (kind === "crossing" && !crossingActive) return 1;
  if (kind === "fortress" && !fortressActive) return 1;
  return MODELING_CONFIG.combat.geopolitics.marchDefenseFactor[kind];
}

/**
 * Evaluates battlefield chokepoint difficulty and flatter friendly bypass routes for a march.
 * Uses only public map road topology and cities owned by the marching faction.
 */
export function assessMarchBattlefield(
  state: GameState,
  sourceCityId: CityId,
  targetCityId: CityId,
  battlefieldRules = true,
): MarchBattlefieldAssessment {
  const kind = battlefieldKindForRoad(state, sourceCityId, targetCityId);
  const active = battlefieldArchetypesEnabled(state, battlefieldRules);
  const crossingActive = crossingArchetypeActive(state, battlefieldRules);
  const fortressActive = fortressArchetypeActive(state, battlefieldRules);
  const defenseFactor = marchDefenseFactorForKind(kind, active, crossingActive, fortressActive);
  const sourceFactionId = state.cities[sourceCityId]?.factionId;
  const target = state.cities[targetCityId];
  const alternateRoutes = !active || sourceFactionId === undefined || target === undefined
    ? []
    : target.adjacentCityIds
      .filter((neighborId) => neighborId !== sourceCityId && state.cities[neighborId]?.factionId === sourceFactionId)
      .map((neighborId) => {
        const altKind = battlefieldKindForRoad(state, neighborId, targetCityId);
        return {
          sourceCityId: neighborId,
          kind: altKind,
          defenseFactor: marchDefenseFactorForKind(altKind, true, crossingActive, fortressActive),
        };
      })
      .filter((route) => route.defenseFactor < defenseFactor)
      .sort((left, right) => left.defenseFactor - right.defenseFactor || left.sourceCityId.localeCompare(right.sourceCityId));
  return {
    kind,
    defenseFactor,
    isChokepoint: active && defenseFactor > 1,
    alternateRoutes,
  };
}

/** Checks whether a passable tile path exists between two hex coordinates under battle terrain rules. */
export function battlefieldHasPassableRoute(
  tiles: readonly BattleTile[],
  from: HexCoordinate,
  to: HexCoordinate,
  fortified: boolean,
): boolean {
  const passable = new Set(
    tiles
      .filter((tile) => Number.isFinite(battleTerrainMovementCost(tile.terrain, fortified)))
      .map((tile) => coordinateKey(tile.position)),
  );
  const startKey = coordinateKey(from);
  const targetKey = coordinateKey(to);
  if (!passable.has(startKey) || !passable.has(targetKey)) return false;
  if (startKey === targetKey) return true;
  const visited = new Set<string>([startKey]);
  const queue: HexCoordinate[] = [from];
  while (queue.length > 0) {
    const current = queue.shift()!;
    for (const next of adjacentHexes(current)) {
      const key = coordinateKey(next);
      if (key === targetKey) return true;
      if (!passable.has(key) || visited.has(key)) continue;
      visited.add(key);
      queue.push(next);
    }
  }
  return false;
}

/** Returns the victory objective tile (main castle) for a formation battle. */
export function findVictoryObjective(formation: FormationBattle | undefined): HexCoordinate | undefined {
  if (formation === undefined) return undefined;
  const castle = formation.objectives?.find((entry) => entry.isVictoryObjective);
  return castle === undefined ? formation.objective : { q: castle.q, r: castle.r };
}

/** Returns true when the coordinate is a non-victory tactical outpost on the battle map. */
export function isTacticalOutpost(formation: FormationBattle | undefined, position: HexCoordinate): boolean {
  return formation?.objectives?.some((entry) =>
    !entry.isVictoryObjective && entry.q === position.q && entry.r === position.r) ?? false;
}

export function hexDistance(left: HexCoordinate, right: HexCoordinate): number {
  return Math.max(Math.abs(left.q - right.q), Math.abs(left.r - right.r), Math.abs(left.q + left.r - right.q - right.r));
}

/**
 * Returns the 6 axial neighbors ordered continuously around the center hex (60-degree steps)
 * so direction index distance >= 2 represents non-adjacent flanking angles (>= 120 degrees).
 */
function adjacentHexes(position: HexCoordinate): HexCoordinate[] {
  return [
    { q: position.q + 1, r: position.r },
    { q: position.q + 1, r: position.r - 1 },
    { q: position.q, r: position.r - 1 },
    { q: position.q - 1, r: position.r },
    { q: position.q - 1, r: position.r + 1 },
    { q: position.q, r: position.r + 1 },
  ];
}

/** Returns the Lanchester exponent alpha for the target terrain and attack mode. */
export function lanchesterAlpha(terrain: BattleTerrain, ranged: boolean): number {
  const { alpha } = MODELING_CONFIG.combat.lanchester;
  if (ranged) return alpha.ranged;
  if (terrain === "hill" || terrain === "fort") return alpha.narrowMelee;
  if (terrain === "forest" || terrain === "river") return alpha.restrictedMelee;
  return alpha.openMelee;
}

/** Normalizes troop strength using N_ref * (max(1, N) / N_ref)^alpha. */
export function effectiveLanchesterTroops(troops: number, alpha: number): number {
  const { referenceTroops } = MODELING_CONFIG.combat.lanchester;
  return referenceTroops * Math.pow(Math.max(1, troops) / referenceTroops, alpha);
}

/**
 * Evaluates unit combat efficiency from morale cohesion:
 * normal (>= 40) = 1.0, shaken (25..39) = linear 0.85..1.0, collapse (< 25) = nonlinear drop.
 */
export function moraleCohesionMultiplier(morale: number): number {
  const {
    normalThreshold,
    shakenThreshold,
    shakenMinEfficiency,
    collapseFloorEfficiency,
    collapseCurveWeight,
  } = MODELING_CONFIG.combat.moraleCohesion;
  if (morale >= normalThreshold) return 1;
  if (morale >= shakenThreshold) {
    const span = normalThreshold - shakenThreshold;
    return shakenMinEfficiency + (1 - shakenMinEfficiency) * ((morale - shakenThreshold) / span);
  }
  const ratio = Math.max(0, morale) / shakenThreshold;
  return collapseFloorEfficiency + collapseCurveWeight * ratio * ratio;
}

/**
 * Counts mutually non-adjacent hex directions around targetPosition held by active units of attackingFactionId
 * to detect 2-direction flank or 3-direction surround without manual unit facing.
 */
export function analyzeEnvelopment(
  battle: BattleState,
  targetPosition: HexCoordinate,
  attackingFactionId: FactionId,
): { readonly kind: EnvelopmentKind; readonly directions: number } {
  const activeHexKeys = new Set(
    Object.values(battle.units)
      .filter((unit) =>
        unit.factionId === attackingFactionId
        && unit.troops > 0
        && unit.morale > 0
        && unit.confusedUntilRound !== battle.round)
      .map((unit) => coordinateKey(unit.position)),
  );
  const neighbors = adjacentHexes(targetPosition);
  let occupiedMask = 0;
  for (let index = 0; index < neighbors.length; index += 1) {
    if (activeHexKeys.has(coordinateKey(neighbors[index]!))) {
      occupiedMask |= 1 << index;
    }
  }
  if (occupiedMask === 0) return { kind: "none", directions: 0 };

  let maxIndependent = 0;
  for (let subset = 1; subset < 64; subset += 1) {
    if ((subset & occupiedMask) !== subset) continue;
    const rotated = ((subset << 1) | (subset >>> 5)) & 0b111111;
    if ((subset & rotated) !== 0) continue;
    let count = 0;
    for (let bit = subset; bit !== 0; bit &= bit - 1) count += 1;
    if (count > maxIndependent) maxIndependent = count;
  }

  return {
    kind: maxIndependent >= 3 ? "surround" : maxIndependent === 2 ? "flank" : "none",
    directions: maxIndependent,
  };
}

function battleMovementRange(state: GameState, generalId: GeneralId): number {
  const general = state.generals[generalId];
  const bonus = general?.traitId === null || general?.traitId === undefined
    ? 0
    : state.traits.find((trait) => trait.id === general.traitId && trait.effect === "mobility")?.bonus ?? 0;
  return (state.battle?.formation === undefined ? 1 : 2) + (bonus > 0 ? 1 : 0);
}

/** Returns destinations in row and column order for stable legal command lists. */
export function reachableBattlePositions(state: GameState, battle: BattleState, unit: BattleUnit): HexCoordinate[] {
  const movementBudget = battleMovementRange(state, unit.generalId);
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
      const nextCost = currentCost + battleTerrainMovementCost(tile.terrain, battle.formation?.stronghold !== undefined);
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

export function battleTerrainMovementCost(terrain: BattleTerrain, fortified: boolean): number {
  if (terrain === "hill" && fortified) return Number.POSITIVE_INFINITY;
  return terrain === "forest" || terrain === "hill" || terrain === "river" ? 2 : 1;
}

/** Picks a legal attack move that reduces the remaining terrain-weighted cost to a vacant objective. */
export function findBattleObjectiveMove(battle: BattleState, moves: readonly BattleMove[]): BattleMove | undefined {
  const objective = findVictoryObjective(battle.formation);
  if (objective === undefined || battle.activeFactionId !== battle.attackerFactionId || moves.length === 0) return undefined;
  const objectiveKey = coordinateKey(objective);
  const occupied = new Map(Object.values(battle.units).filter((unit) => unit.troops > 0 && unit.morale > 0)
    .map((unit) => [coordinateKey(unit.position), unit]));
  if (occupied.has(objectiveKey)) return undefined;

  const fortified = battle.formation?.stronghold !== undefined;
  const entryCosts = new Map(battle.tiles.map((tile) =>
    [coordinateKey(tile.position), battleTerrainMovementCost(tile.terrain, fortified)]));
  const costs = new Map([[objectiveKey, 0]]);
  const frontier = [objective];
  // Walk backward, adding the cost of entering the current tile. Occupied tiles can be origins only.
  while (frontier.length > 0) {
    const current = frontier.shift()!;
    const key = coordinateKey(current);
    if (occupied.has(key)) continue;
    const nextCost = costs.get(key)! + (entryCosts.get(key) ?? Infinity);
    for (const previous of adjacentHexes(current)) {
      const previousKey = coordinateKey(previous);
      if (!Number.isFinite(entryCosts.get(previousKey)) || nextCost >= (costs.get(previousKey) ?? Infinity)) continue;
      costs.set(previousKey, nextCost);
      frontier.push(previous);
    }
  }
  let best: BattleMove | undefined;
  let bestCost = Infinity;
  for (const move of moves) {
    const unit = battle.units[move.generalId];
    if (unit?.factionId !== battle.attackerFactionId) continue;
    const cost = costs.get(coordinateKey(move.destination)) ?? Infinity;
    if (cost >= bestCost || cost >= (costs.get(coordinateKey(unit.position)) ?? Infinity)) continue;
    best = move;
    bestCost = cost;
  }
  return best;
}

export function coordinateKey(position: HexCoordinate): string {
  return `${position.q},${position.r}`;
}
