import type { BattleState, BattleTerrain, BattleUnit, FormationBattle, GameCommand, GameState, GeneralId, HexCoordinate } from "./model.js";

type BattleMove = Extract<GameCommand, { type: "moveBattleUnit" }>;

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
