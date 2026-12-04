import { cityActionError } from "./city-actions.js";
import type { CityAction, CityId, DomainError, GameState, StepGameResult } from "./model.js";

export function reject(error: DomainError): Extract<StepGameResult, { ok: false }> {
  return { ok: false, error };
}

export function getAvailableOwnedCity(
  state: GameState,
  cityId: CityId,
  action: CityAction,
  allowDelegated = false,
  troops = 0,
): { readonly ok: true; readonly city: GameState["cities"][string]; readonly faction: GameState["factions"][string] } | { readonly ok: false; readonly result: ReturnType<typeof reject> } {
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
  const actionError = cityActionError(city, action, troops);
  if (actionError !== null) return { ok: false, result: reject(actionError) };
  return { ok: true, city, faction };
}
