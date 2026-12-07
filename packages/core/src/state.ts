import { ADVISOR_BALANCE_CONFIG, type AdvisorBalanceConfig } from "./advisor-balance-config.js";
import { cityActionPoints, defaultCityTraining } from "./city-actions.js";
import { initializeCitySpecializations } from "./city-specialization.js";
import type { CampaignDifficulty, FactionId, GameState, General, GeneralId, ScenarioData } from "./model.js";

export function isAppearanceDue(appearance: General["appearance"], date: { readonly year: number; readonly month: number }): boolean {
  return appearance !== undefined && (appearance.year < date.year || appearance.year === date.year && appearance.month <= date.month);
}

export function createInitialState(
  scenario: ScenarioData,
  playerFactionId?: FactionId,
  difficulty: CampaignDifficulty = "normal",
  balanceConfig: AdvisorBalanceConfig = ADVISOR_BALANCE_CONFIG,
  supplyEconomy = true,
  realmEconomyRulesVersion: 0 | 1 | 2 | 3 | 4 = 4,
  supportContractsRulesVersion: 0 | 1 = 1,
  cooperationRulesVersion: 0 | 1 = scenario.campaignRules.strategy === "realm" ? 1 : 0,
  coercionRulesVersion: 0 | 1 = scenario.campaignRules.strategy === "realm" ? 1 : 0,
  annexationRulesVersion: 0 | 1 = scenario.campaignRules.strategy === "realm" ? 1 : 0,
  antiHegemonyRulesVersion: 0 | 1 = scenario.campaignRules.strategy === "realm" ? 1 : 0,
  intelligenceRulesVersion: 0 | 1 = scenario.campaignRules.strategy === "realm" ? 1 : 0,
  councilRulesVersion: 0 | 1 = scenario.campaignRules.strategy === "realm" ? 1 : 0,
  intrigueRulesVersion: 0 | 1 = scenario.campaignRules.strategy === "realm" ? 1 : 0,
  infiltrationRulesVersion: 0 | 1 = scenario.campaignRules.strategy === "realm" ? 1 : 0,
  moraleTransferRulesVersion: 0 | 1 = scenario.campaignRules.strategy === "realm" ? 1 : 0,
  initialAdvisorId?: GeneralId | null,
  diplomaticContractRulesVersion: 0 | 1 = scenario.campaignRules.strategy === "realm" ? 1 : 0,
): GameState {
  const defaultFactionId = scenario.factions[0]?.id;
  const activeFactionId = playerFactionId ?? defaultFactionId;

  if (activeFactionId === undefined || !scenario.factions.some((faction) => faction.id === activeFactionId)) {
    throw new RangeError("The active faction must exist in the scenario.");
  }

  const useCourt = scenario.campaignRules.advisorCourt !== undefined;
  const ruler = scenario.factions.find(({ id }) => id === activeFactionId)?.rulerGeneralId;
  const defaultAdvisor = useCourt ? scenario.generals.filter((general) => general.factionId === activeFactionId && general.id !== ruler)
    .sort((a, b) => b.stats.intellect - a.stats.intellect || a.id.localeCompare(b.id))[0] : undefined;
  let advisor = defaultAdvisor;
  if (useCourt && initialAdvisorId !== undefined) {
    if (initialAdvisorId === null) {
      advisor = undefined;
    } else {
      const chosen = scenario.generals.find((general) => general.id === initialAdvisorId
        && general.factionId === activeFactionId && general.id !== ruler);
      if (chosen === undefined) {
        throw new RangeError(`Initial advisor '${initialAdvisorId}' is not eligible for faction '${activeFactionId}'.`);
      }
      advisor = chosen;
    }
  }
  const delegatedCityIds = scenario.campaignRules.strategyBriefing === undefined || (useCourt && advisor === undefined) ? [] : scenario.cities
    .filter((city) => city.factionId === activeFactionId).map(({ id }) => id).sort();
  const delegated = new Set(delegatedCityIds);
  const supportsDifficulty = scenario.campaignRules.strategyBriefing === "lookahead";
  const aiFactor = !supportsDifficulty ? 1 : balanceConfig.aiResourceScale[difficulty];
  const adjusted = (value: number, factionId: FactionId) => factionId === activeFactionId ? value : Math.round(value * aiFactor);

  return initializeCitySpecializations({
    scenarioId: scenario.id,
    ...(useCourt && supplyEconomy ? { supplyEconomyRulesVersion: 1 as const } : {}),
    ...(supportContractsRulesVersion === 1 ? { supportContractsRulesVersion: 1 as const } : {}),
    ...(cooperationRulesVersion === 1 ? { cooperationRulesVersion: 1 as const, cooperationOperations: [] } : {}),
    ...(coercionRulesVersion === 1 ? { coercionRulesVersion: 1 as const, coercionOffers: [] } : {}),
    ...(annexationRulesVersion === 1 ? { annexationRulesVersion: 1 as const, annexationOffers: [] } : {}),
    ...(antiHegemonyRulesVersion === 1 ? { antiHegemonyRulesVersion: 1 as const,
      antiHegemonyInvitations: [], antiHegemonyCoalitions: [], antiHegemonyRenewals: [], antiHegemonyCooldowns: [] } : {}),
    ...(intelligenceRulesVersion === 1 ? { intelligenceRulesVersion: 1 as const } : {}),
    ...(councilRulesVersion === 1 ? { councilRulesVersion: 1 as const } : {}),
    ...(intrigueRulesVersion === 1 ? { intrigueRulesVersion: 1 as const, intrigueCooldowns: [] } : {}),
    ...(infiltrationRulesVersion === 1 ? { infiltrationRulesVersion: 1 as const, infiltrationOperations: [], infiltrationCooldowns: [] } : {}),
    ...(scenario.campaignRules.strategy === "realm" && moraleTransferRulesVersion === 1 ? { moraleTransferRulesVersion: 1 as const } : {}),
    ...(scenario.campaignRules.strategy === "realm" && diplomaticContractRulesVersion === 1
      ? { diplomaticContractRulesVersion: 1 as const, diplomaticContracts: [] } : {}),
    ...(scenario.campaignRules.strategy === "realm" && realmEconomyRulesVersion !== 0 ? { realmEconomyRulesVersion } : {}),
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
      scenario.factions.map((faction) => [faction.id, { ...faction, gold: adjusted(faction.gold, faction.id), food: adjusted(faction.food, faction.id), delegatedCityIds: faction.id === activeFactionId ? delegatedCityIds : [], diplomacyUsedThisTurn: false, ...(useCourt && faction.id === activeFactionId ? { activeAdvisorId: advisor?.id ?? null, advisorCooldownTurns: 0 } : {}) }]),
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
    ...(useCourt ? { pendingDecision: null } : {}),
    resolvedEventIds: [],
    triggeredEventIds: [],
  });
}
