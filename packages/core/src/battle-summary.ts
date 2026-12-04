import { clamp } from "./numbers.js";
import type { BattleGeneralFate, BattleOutcomeKind, BattleState, BattleSummary, DomainEvent, FactionId, GameState } from "./model.js";

function averageUnitMorale(
  battle: BattleState,
  factionId: FactionId,
  events: readonly DomainEvent[],
  fallbackMorale: number,
): number {
  const units = Object.values(battle.units).filter((unit) => unit.factionId === factionId);
  if (units.length === 0) return fallbackMorale;
  const moraleByGeneral = new Map(units.map((unit) => [unit.generalId, unit.morale]));
  for (const event of events) {
    if (event.type === "battleAttackResolved") {
      const target = moraleByGeneral.get(event.targetGeneralId);
      if (target !== undefined) moraleByGeneral.set(event.targetGeneralId, Math.max(0, target - event.moraleLoss));
      if (event.counterMoraleLoss !== undefined) {
        const attacker = moraleByGeneral.get(event.attackerGeneralId);
        if (attacker !== undefined) moraleByGeneral.set(event.attackerGeneralId, Math.max(0, attacker - event.counterMoraleLoss));
      }
    } else if (event.type === "battleTacticResolved" && event.success) {
      const id = event.targetGeneralId ?? event.generalId;
      const current = moraleByGeneral.get(id);
      if (current !== undefined) moraleByGeneral.set(id, clamp(current + event.moraleChange, 0, 100));
    }
  }
  const values = [...moraleByGeneral.values()];
  return Math.round(values.reduce((sum, value) => sum + value, 0) / values.length);
}

/** Projects a complete BattleSummary from the pre-resolution state, post-resolution state, and emitted domain events. */
export function summarizeBattleEnd(
  before: GameState,
  after: GameState,
  events: readonly DomainEvent[],
): BattleSummary | null {
  const resolved = events.find((event): event is Extract<DomainEvent, { type: "battleResolved" }> => event.type === "battleResolved");
  if (resolved === undefined) return null;
  const started = events.find((event): event is Extract<DomainEvent, { type: "battleStarted" }> =>
    event.type === "battleStarted" && event.battleId === resolved.battleId);
  const battle = before.battle;
  const sourceCityId = battle?.sourceCityId ?? started?.sourceCityId ?? resolved.targetCityId;
  const targetCityId = battle?.targetCityId ?? resolved.targetCityId;
  const attackerFactionId = battle?.attackerFactionId ?? started?.attackerFactionId
    ?? (resolved.cause === "empty" ? resolved.winnerFactionId : resolved.loserFactionId);
  const defenderFactionId = battle?.defenderFactionId ?? started?.defenderFactionId
    ?? (resolved.winnerFactionId === attackerFactionId ? resolved.loserFactionId : resolved.winnerFactionId);
  const initialAttackerTroops = battle?.initialAttackerTroops ?? started?.attackerTroops ?? 0;
  const initialDefenderTroops = battle?.initialDefenderTroops ?? started?.defenderTroops ?? 0;
  const capturedCity = events.some((event) => event.type === "cityCaptured" && event.cityId === targetCityId);
  const retreat = events.find((event): event is Extract<DomainEvent, { type: "battleRetreated" }> =>
    event.type === "battleRetreated" && event.battleId === resolved.battleId);

  let remainingAttackerTroops = resolved.attackerSurvivors;
  let remainingDefenderTroops = resolved.defenderSurvivors;
  const captureEvent = events.find((event): event is Extract<DomainEvent, { type: "cityCaptured" }> =>
    event.type === "cityCaptured" && event.cityId === targetCityId);
  if (remainingAttackerTroops === undefined) {
    if (resolved.cause === "empty") remainingAttackerTroops = initialAttackerTroops;
    else if (retreat !== undefined && retreat.factionId === attackerFactionId) remainingAttackerTroops = retreat.survivors;
    else if (captureEvent !== undefined) remainingAttackerTroops = captureEvent.survivingTroops;
    else if (battle !== null && resolved.winnerFactionId === attackerFactionId) {
      remainingAttackerTroops = after.cities[targetCityId]?.troops ?? 0;
    } else if (battle !== null) {
      const sourceBefore = before.cities[sourceCityId]?.troops ?? 0;
      const sourceAfter = after.cities[sourceCityId]?.troops ?? 0;
      remainingAttackerTroops = Math.max(0, sourceAfter - sourceBefore);
    } else {
      remainingAttackerTroops = 0;
    }
  }
  if (remainingDefenderTroops === undefined) {
    if (resolved.cause === "empty" || capturedCity) remainingDefenderTroops = 0;
    else if (retreat !== undefined && retreat.factionId === defenderFactionId) remainingDefenderTroops = retreat.survivors;
    else if (battle !== null) remainingDefenderTroops = after.cities[targetCityId]?.troops ?? battle.units[battle.defenderGeneralId]?.troops ?? 0;
    else remainingDefenderTroops = after.cities[targetCityId]?.troops ?? 0;
  }

  const initialAttackerMorale = Math.max(1, before.cities[sourceCityId]?.morale ?? 100);
  const initialDefenderMorale = Math.max(1, before.cities[targetCityId]?.morale ?? 100);
  const attackerMorale = battle === null ? initialAttackerMorale : averageUnitMorale(battle, attackerFactionId, events, initialAttackerMorale);
  const defenderMorale = battle === null ? initialDefenderMorale : averageUnitMorale(battle, defenderFactionId, events, initialDefenderMorale);

  const carriedOver = resolved.cause === "timeLimit";
  const outcomeForAttacker: BattleOutcomeKind = carriedOver
    ? "carryover"
    : resolved.cause === "retreat" && resolved.loserFactionId === attackerFactionId
      ? "retreat"
      : capturedCity || resolved.winnerFactionId === attackerFactionId
        ? "capture"
        : "defeat";

  const generalFates: BattleGeneralFate[] = events
    .filter((event): event is Extract<DomainEvent, { type: "generalFateResolved" }> =>
      event.type === "generalFateResolved" && event.battleId === resolved.battleId)
    .map(({ generalId, factionId, fate }) => ({ generalId, factionId, fate }));
  return {
    battleId: resolved.battleId,
    sourceCityId,
    targetCityId,
    attackerFactionId,
    defenderFactionId,
    winnerFactionId: resolved.winnerFactionId,
    loserFactionId: resolved.loserFactionId,
    cause: resolved.cause,
    outcomeForAttacker,
    carriedOver,
    initialAttackerTroops,
    remainingAttackerTroops,
    initialDefenderTroops,
    remainingDefenderTroops,
    initialAttackerMorale,
    attackerMorale,
    initialDefenderMorale,
    defenderMorale,
    capturedCity,
    generalFates,
  };
}

/** Returns true when the resolved battle directly involves the player's faction. */
export function isPlayerInvolvedBattleSummary(summary: BattleSummary, playerFactionId: FactionId): boolean {
  return summary.attackerFactionId === playerFactionId || summary.defenderFactionId === playerFactionId;
}
