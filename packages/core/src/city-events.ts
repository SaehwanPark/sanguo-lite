import type { City, CityEventTemplate, DomainEvent, EventEffect, GameEvent, GameState, RngState } from "./model.js";
import { nextUint32 } from "./rng.js";

interface EventDraw {
  readonly state: GameState;
  readonly rng: RngState;
  readonly events: readonly DomainEvent[];
}

/** Opens at most one eligible city event on a month without a pending scenario choice. */
export function drawCityEvent(state: GameState, rng: RngState): EventDraw {
  const table = state.cityEvents;
  if (table === undefined || state.phase !== "strategy") return { state, rng, events: [] };

  const ownCities = Object.values(state.cities).filter((city) => city.factionId === state.playerFactionId)
    .sort((left, right) => left.id.localeCompare(right.id));
  const candidates = [...table.templates].sort((left, right) => left.id.localeCompare(right.id)).flatMap((template) => {
    const { trigger } = template;
    if (trigger.months !== undefined && !trigger.months.includes(state.month)
      || trigger.minYear !== undefined && state.year < trigger.minYear
      || trigger.maxYear !== undefined && state.year > trigger.maxYear
      || trigger.minRealmEconomyRulesVersion !== undefined
        && (state.realmEconomyRulesVersion ?? 0) < trigger.minRealmEconomyRulesVersion) return [];
    const cities = ownCities.filter((city) => matchesCity(state, city, trigger));
    return cities.length === 0 ? [] : [{ template, cities }];
  });
  if (candidates.length === 0) return { state, rng, events: [] };

  const totalWeight = candidates.reduce((total, { template }) => total + template.weight, table.quietWeight);
  const draw = nextUint32(rng);
  let position = draw.value / 0x1_0000_0000 * totalWeight - table.quietWeight;
  if (position < 0) return { state, rng: draw.nextState, events: [] };

  for (const { template, cities } of candidates) {
    if (position < template.weight) {
      // Divide this template's interval equally among its cities. Territory size does not increase event frequency.
      const city = cities[Math.min(cities.length - 1, Math.floor(position / template.weight * cities.length))]!;
      const event = bindCity(template, city);
      return {
        state: { ...state, events: [...state.events, event], phase: "event", pendingEventId: event.id,
          triggeredEventIds: [...state.triggeredEventIds, event.id] },
        rng: draw.nextState,
        events: [{ type: "eventTriggered", eventId: event.id, title: event.title, cityId: city.id }],
      };
    }
    position -= template.weight;
  }
  return { state, rng: draw.nextState, events: [] };
}

function matchesCity(state: GameState, city: City, trigger: CityEventTemplate["trigger"]): boolean {
  if (trigger.maxMorale !== undefined && city.morale > trigger.maxMorale) return false;
  if (trigger.supplied !== undefined && city.isSupplied !== trigger.supplied) return false;
  if (trigger.frontier === undefined) return true;
  const frontier = city.adjacentCityIds.some((neighborId) => {
    const neighbor = state.cities[neighborId];
    return neighbor !== undefined && neighbor.factionId !== city.factionId && state.diplomacy.some((relation) =>
      relation.status === "hostile" && (relation.factionA === city.factionId && relation.factionB === neighbor.factionId
        || relation.factionB === city.factionId && relation.factionA === neighbor.factionId));
  });
  return frontier === trigger.frontier;
}

function bindCity(template: CityEventTemplate, city: City): GameEvent {
  return {
    id: template.id, title: template.title, narrative: template.narrative, randomCityId: city.id,
    trigger: { minYear: null, maxYear: null, month: null, requiredPlayerFactionId: null, requiredCityOwner: null,
      requiredGeneralInCity: null, onceOnly: false },
    choices: template.choices.map(({ id, label, hint, costsRequired, resultText, effects }) => ({
      id, label, hint, resultText,
      ...(costsRequired === undefined ? {} : { costsRequired }),
      effects: effects.map(({ type, delta }): EventEffect => type === "adjustFactionGold" || type === "adjustFactionFood"
        ? { type, factionId: city.factionId, delta } : { type, cityId: city.id, delta }),
    })),
  };
}
