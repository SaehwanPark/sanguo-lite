import type { FactionId, GameState, ScenarioData } from "./model.js";

export function createInitialState(scenario: ScenarioData, playerFactionId?: FactionId): GameState {
  const defaultFactionId = scenario.factions[0]?.id;
  const activeFactionId = playerFactionId ?? defaultFactionId;

  if (activeFactionId === undefined || !scenario.factions.some((faction) => faction.id === activeFactionId)) {
    throw new RangeError("The active faction must exist in the scenario.");
  }

  return {
    scenarioId: scenario.id,
    year: scenario.startYear,
    month: scenario.startMonth,
    activeFactionId,
    playerFactionId: activeFactionId,
    phase: "strategy",
    campaignRules: { ...scenario.campaignRules },
    campaignOutcome: null,
    battle: null,
    factions: Object.fromEntries(
      scenario.factions.map((faction) => [faction.id, { ...faction, delegatedCityIds: [], diplomacyUsedThisTurn: false }]),
    ),
    cities: Object.fromEntries(scenario.cities.map((city) => [city.id, { ...city, delegationPolicy: null, actedThisTurn: false }])),
    generals: Object.fromEntries(
      scenario.generals.map((general) => {
        const { isKnownAtStart, ...definition } = general;
        return [general.id, { ...definition, isKnown: isKnownAtStart, actedThisTurn: false }];
      }),
    ),
    diplomacy: scenario.diplomacy.map((relation) => ({ ...relation })),
    traits: scenario.traits.map((trait) => ({ ...trait })),
    events: scenario.events.map((event) => ({ ...event })),
    pendingEventId: null,
    resolvedEventIds: [],
    triggeredEventIds: [],
  };
}
