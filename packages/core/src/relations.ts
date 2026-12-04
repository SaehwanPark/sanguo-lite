import type { FactionId, GameState, RelationStatus } from "./model.js";

export function pairKey(left: FactionId, right: FactionId): string {
  return [left, right].sort().join(":");
}

export function relationBetween(
  relations: GameState["diplomacy"],
  left: FactionId,
  right: FactionId,
): RelationStatus {
  return relations.find(({ factionA, factionB }) =>
    (factionA === left && factionB === right) || (factionA === right && factionB === left))?.status ?? "neutral";
}
