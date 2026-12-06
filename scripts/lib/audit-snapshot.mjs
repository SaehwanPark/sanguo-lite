/**
 * Snapshot and comparison helpers for advisor balance simulations.
 * Ensures mid-month endings, boundary turns, and event/decision pauses
 * preserve exact parity with the final game state and replay commands.
 */

/**
 * Capture a point-in-time simulation snapshot from the current game state.
 */
export function buildSimulationSnapshot({
  turn,
  state,
  factionId,
  endedMidMonth = false,
  playerCaptures,
  battlesResolved,
  battlesWon,
  commandCount,
  interventionCommandCounts,
  monthEventCounts,
  commandCounts,
  domainEventCounts,
}) {
  const faction = state.factions[factionId];
  const owned = Object.values(state.cities).filter((city) => city.factionId === factionId);
  const averageMorale = owned.length === 0
    ? null
    : Number((owned.reduce((sum, city) => sum + city.morale, 0) / owned.length).toFixed(2));
  const relationshipCounts = {};
  for (const relation of state.diplomacy) {
    if (relation.factionA !== factionId && relation.factionB !== factionId) continue;
    relationshipCounts[relation.status] = (relationshipCounts[relation.status] ?? 0) + 1;
  }

  return {
    turn,
    year: state.year,
    month: state.month,
    outcome: state.campaignOutcome?.result ?? "ongoing",
    endedMidMonth,
    cityCount: owned.length,
    troops: owned.reduce((sum, city) => sum + city.troops, 0),
    gold: faction?.gold ?? 0,
    food: faction?.food ?? 0,
    averageMorale,
    actionPoints: owned.reduce((sum, city) => sum + (city.actionPoints ?? 0), 0),
    delegatedCities: owned.filter((city) => city.delegationPolicy !== null).length,
    playerCaptures,
    battlesResolved,
    battlesWon,
    commandCount,
    interventionCommandCounts: { ...interventionCommandCounts },
    relationshipCounts,
    monthEventCounts: { ...monthEventCounts },
    commandCounts: { ...commandCounts },
    domainEventCounts: { ...domainEventCounts },
  };
}

function mergeCountMaps(first, second) {
  const merged = { ...first };
  for (const [key, value] of Object.entries(second)) {
    merged[key] = (merged[key] ?? 0) + value;
  }
  return merged;
}

/**
 * Append a snapshot or replace the trailing snapshot on the same turn when
 * a later command (such as a mid-month ending) supersedes it.
 */
export function upsertSimulationSnapshot(snapshots, snapshot) {
  const last = snapshots.at(-1);
  if (last === undefined) {
    snapshots.push(snapshot);
    return;
  }
  if (last.turn === snapshot.turn) {
    if (snapshot.commandCount >= last.commandCount) {
      snapshots[snapshots.length - 1] = {
        ...snapshot,
        monthEventCounts: mergeCountMaps(last.monthEventCounts ?? {}, snapshot.monthEventCounts ?? {}),
      };
    }
    return;
  }
  snapshots.push(snapshot);
}

/**
 * Compute the effective turn index for the final snapshot when a simulation ends.
 * A mid-month ending occurs during the month after `completedTurns`, so its
 * turn index is `completedTurns + 1` (leaving prior completed months intact).
 */
export function resolveFinalSnapshotTurn(completedTurns, state, snapshots, commandCount) {
  const last = snapshots.at(-1);
  if (state.phase === "ended") {
    if (last !== undefined && last.outcome !== "ongoing" && last.commandCount === commandCount) {
      return { turn: last.turn, endedMidMonth: last.endedMidMonth ?? false };
    }
    // If the month clock did not advance (mid-month victory/defeat or event-triggered end),
    // attribute the terminal snapshot to the in-progress month (`completedTurns + 1`)
    // so earlier completed-month snapshots (e.g. turn 96 ongoing before turn 97 end) remain intact.
    if (last === undefined || last.turn === completedTurns) {
      return { turn: completedTurns + 1, endedMidMonth: true };
    }
    return { turn: completedTurns, endedMidMonth: false };
  }
  return { turn: completedTurns, endedMidMonth: false };
}

/**
 * Select the comparison snapshot at or before `comparisonHorizon`.
 * Because terminal snapshots are absorbed at their actual end turn,
 * any ending at `turn <= comparisonHorizon` stays ended at the horizon.
 */
export function selectComparisonSnapshot(snapshots, comparisonHorizon) {
  return snapshots.filter((snapshot) => snapshot.turn <= comparisonHorizon).at(-1) ?? snapshots[0];
}

/**
 * Compute the longest consecutive run of non-growing turns without extending past campaign end.
 */
export function longestTerritorialStagnation(snapshots) {
  let longest = 0;
  let current = 0;
  for (let index = 1; index < snapshots.length; index += 1) {
    if (snapshots[index - 1].outcome !== "ongoing") break;
    if (snapshots[index].cityCount <= snapshots[index - 1].cityCount) {
      current += snapshots[index].turn - snapshots[index - 1].turn;
      if (current > longest) longest = current;
    } else {
      current = 0;
    }
  }
  return longest;
}
