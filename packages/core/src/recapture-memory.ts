import { absoluteMonth } from "./calendar.js";
import type { CityId, GameState, StepGameResult } from "./model.js";

const memoryDuration = 12;

export function recaptureTarget(state: GameState): GameState["recaptureMemory"] {
  const memory = state.recaptureMemory;
  if (memory === undefined || state.phase === "ended" || absoluteMonth(state.year, state.month) >= memory.lostAtMonth + memoryDuration) return undefined;
  const target = state.cities[memory.cityId];
  return target === undefined || target.factionId === state.playerFactionId ? undefined : memory;
}

/** Uses committed ownership events and stores at most one unresolved loss. */
export function recordRecaptureMemory(before: GameState, result: StepGameResult): StepGameResult {
  if (!result.ok || before.campaignRules.advisorCourt === undefined) return result;
  const state = result.nextState;
  let lostCity: CityId | undefined;
  for (const event of result.events) {
    if (event.type === "cityCaptured" && event.previousFactionId === state.playerFactionId
      && event.newFactionId !== state.playerFactionId && state.cities[event.cityId]?.factionId !== state.playerFactionId) lostCity = event.cityId;
  }
  if (state.phase !== "ended" && lostCity !== undefined) {
    return { ...result, nextState: { ...state, recaptureMemory: { cityId: lostCity, lostAtMonth: absoluteMonth(before.year, before.month) } } };
  }
  if (state.recaptureMemory === undefined || recaptureTarget(state) !== undefined) return result;
  const { recaptureMemory: _expired, ...nextState } = state;
  return { ...result, nextState };
}
