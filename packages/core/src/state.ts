import { cityActionPoints, defaultCityTraining } from "./city-actions.js";
import type { CampaignDifficulty, FactionId, GameState, General, ScenarioData } from "./model.js";

export function isAppearanceDue(appearance: General["appearance"], date: { readonly year: number; readonly month: number }): boolean {
  return appearance !== undefined && (appearance.year < date.year || appearance.year === date.year && appearance.month <= date.month);
}

export function createInitialState(scenario: ScenarioData, playerFactionId?: FactionId, difficulty: CampaignDifficulty = "normal"): GameState {
  const defaultFactionId = scenario.factions[0]?.id;
  const activeFactionId = playerFactionId ?? defaultFactionId;

  if (activeFactionId === undefined || !scenario.factions.some((faction) => faction.id === activeFactionId)) {
    throw new RangeError("The active faction must exist in the scenario.");
  }

  const delegatedCityIds = scenario.campaignRules.strategyBriefing === undefined ? [] : scenario.cities
    .filter((city) => city.factionId === activeFactionId).map(({ id }) => id).sort();
  const delegated = new Set(delegatedCityIds);
  const supportsDifficulty = scenario.campaignRules.strategyBriefing === "lookahead";
  const aiFactor = !supportsDifficulty || difficulty === "normal" ? 1 : difficulty === "easy" ? 0.9 : 1.1;
  const adjusted = (value: number, factionId: FactionId) => factionId === activeFactionId ? value : Math.round(value * aiFactor);

  return {
    scenarioId: scenario.id,
    ...(supportsDifficulty ? { difficulty } : {}),
    year: scenario.startYear,
    month: scenario.startMonth,
    activeFactionId,
    playerFactionId: activeFactionId,
    phase: "strategy",
    campaignRules: { ...scenario.campaignRules },
    campaignOutcome: null,
    battle: null,
    factions: Object.fromEntries(
      scenario.factions.map((faction) => [faction.id, { ...faction, gold: adjusted(faction.gold, faction.id), food: adjusted(faction.food, faction.id), delegatedCityIds: faction.id === activeFactionId ? delegatedCityIds : [], diplomacyUsedThisTurn: false }]),
    ),
    cities: Object.fromEntries(scenario.cities.map((city) => [city.id, { ...city, troops: aiFactor === 1 || city.factionId === activeFactionId ? city.troops : Math.min(30_000, adjusted(city.troops, city.factionId)), ...(scenario.campaignRules.cityActions === "ap5" ? { actionPoints: cityActionPoints, actionHistoryThisTurn: [], training: city.training ?? defaultCityTraining } : {}), delegationPolicy: delegated.has(city.id) ? "balanced" : null, actedThisTurn: false }])),
    generals: Object.fromEntries(
      scenario.generals.map((general) => {
        const { isKnownAtStart, ...definition } = general;
        return [general.id, { ...definition, isKnown: isKnownAtStart || isAppearanceDue(definition.appearance, { year: scenario.startYear, month: scenario.startMonth }), actedThisTurn: false }];
      }),
    ),
    diplomacy: scenario.diplomacy.map((relation) => ({ ...relation })),
    traits: scenario.traits.map((trait) => ({ ...trait })),
    events: scenario.events.map((event) => ({ ...event })),
    ...(scenario.cityEvents === undefined ? {} : { cityEvents: scenario.cityEvents }),
    pendingEventId: null,
    resolvedEventIds: [],
    triggeredEventIds: [],
  };
}
