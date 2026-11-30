import type { BattleState, BattleTerrain, BattleUnit, GameState, GeneralId, HexCoordinate } from "./model.js";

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

export function coordinateKey(position: HexCoordinate): string {
  return `${position.q},${position.r}`;
}
