import type {
  CityId,
  DelegationPolicy,
  DomainError,
  DomainEvent,
  FactionId,
  GameCommand,
  GameState,
  RelationStatus,
  RngState,
  StepGameResult,
} from "./model.js";
import { nextInt } from "./rng.js";

const DEVELOPMENT_COST = 100;
const DEVELOPMENT_GAIN = 5;
const MAX_DEVELOPMENT = 100;
const MAX_CITY_TROOPS = 30_000;
const TROOP_RECRUITMENT_COUNTS = [1_000, 2_000, 3_000, 4_000, 5_000] as const;
const GOLD_PER_TROOP = 1;
const FOOD_PER_TROOP = 2;
const GENERAL_SEARCH_COST = 50;
const GENERAL_RECRUITMENT_COST = 300;
const DIPLOMACY_COST = 200;
const TRUCE_DURATION_MONTHS = 6;

export function listLegalCommands(state: GameState, factionId: FactionId): readonly GameCommand[] {
  return listCommandsForFaction(state, factionId, false);
}

function listCommandsForFaction(state: GameState, factionId: FactionId, includeDelegatedCities: boolean): GameCommand[] {
  if (state.phase !== "strategy" || state.activeFactionId !== factionId) {
    return [];
  }

  const faction = state.factions[factionId];
  if (faction === undefined) {
    return [];
  }

  const commands: GameCommand[] = [];
  for (const city of Object.values(state.cities).sort((left, right) => left.id.localeCompare(right.id))) {
    if (city.factionId !== faction.id) {
      continue;
    }

    if ((includeDelegatedCities || city.delegationPolicy === null) && !city.actedThisTurn) {
      if (city.development < MAX_DEVELOPMENT && faction.gold >= DEVELOPMENT_COST) {
        commands.push({ type: "developCity", cityId: city.id });
      }
      if (city.commerce < MAX_DEVELOPMENT && faction.gold >= DEVELOPMENT_COST) {
        commands.push({ type: "improveCityCommerce", cityId: city.id });
      }
      if (city.irrigation < MAX_DEVELOPMENT && faction.gold >= DEVELOPMENT_COST) {
        commands.push({ type: "improveCityIrrigation", cityId: city.id });
      }
      for (const count of TROOP_RECRUITMENT_COUNTS) {
        if (city.troops + count <= MAX_CITY_TROOPS && faction.gold >= count * GOLD_PER_TROOP && faction.food >= count * FOOD_PER_TROOP) {
          commands.push({ type: "recruitTroops", cityId: city.id, count });
        }
      }
      const hiddenGenerals = Object.values(state.generals).some(
        (general) => general.cityId === city.id && general.factionId === null && !general.isKnown,
      );
      if (hiddenGenerals && faction.gold >= 50) {
        commands.push({ type: "searchGeneral", cityId: city.id });
      }
      const recruiter = Object.values(state.generals).some(
        (general) => general.cityId === city.id && general.factionId === faction.id,
      );
      if (recruiter && faction.gold >= 300) {
        for (const general of Object.values(state.generals).sort((left, right) => left.id.localeCompare(right.id))) {
          if (general.cityId === city.id && general.factionId === null && general.isKnown) {
            commands.push({ type: "recruitGeneral", cityId: city.id, generalId: general.id });
          }
        }
      }
    }
    for (const policy of ["economy", "military", "balanced"] as const) {
      if (city.delegationPolicy !== policy) {
        commands.push({ type: "setCityDelegation", cityId: city.id, policy });
      }
    }
    if (city.delegationPolicy !== null) {
      commands.push({ type: "setCityDelegation", cityId: city.id, policy: null });
    }
  }
  if (!faction.diplomacyUsedThisTurn && faction.gold >= 200) {
    for (const target of Object.values(state.factions).sort((left, right) => left.id.localeCompare(right.id))) {
      if (target.id === faction.id) {
        continue;
      }
      const relation = relationBetween(state.diplomacy, faction.id, target.id);
      if (relation === "hostile") {
        commands.push({ type: "negotiate", targetFactionId: target.id, objective: "truce" });
      }
      if (relation !== "allied") {
        commands.push({ type: "negotiate", targetFactionId: target.id, objective: "alliance" });
      }
    }
  }
  commands.push({ type: "endTurn" });
  return commands;
}

export function stepGame(state: GameState, command: GameCommand, rng: RngState): StepGameResult {
  switch (command.type) {
    case "developCity":
      return developCity(state, command.cityId, rng);
    case "improveCityCommerce":
      return improveCityStat(state, command.cityId, "commerce", rng);
    case "improveCityIrrigation":
      return improveCityStat(state, command.cityId, "irrigation", rng);
    case "recruitTroops":
      return recruitTroops(state, command.cityId, command.count, rng);
    case "setCityDelegation":
      return setCityDelegation(state, command.cityId, command.policy, rng);
    case "searchGeneral":
      return searchGeneral(state, command.cityId, rng);
    case "recruitGeneral":
      return recruitGeneral(state, command.cityId, command.generalId, rng);
    case "negotiate":
      return negotiate(state, command.targetFactionId, command.objective, rng);
    case "endTurn":
      return endTurn(state, rng);
  }
}

function endTurn(state: GameState, rng: RngState): StepGameResult {
  if (state.phase !== "strategy") {
    return reject({ code: "invalid-phase", phase: state.phase });
  }

  const delegatedActions = resolvePlayerDelegations(state, rng);
  const year = delegatedActions.state.month === 12 ? delegatedActions.state.year + 1 : delegatedActions.state.year;
  const month = delegatedActions.state.month === 12 ? 1 : delegatedActions.state.month + 1;
  const expired = expireTruces(delegatedActions.state.diplomacy, year, month);
  const nextState: GameState = {
    ...delegatedActions.state,
    year,
    month,
    diplomacy: expired.diplomacy,
    factions: Object.fromEntries(
      Object.entries(delegatedActions.state.factions).map(([factionId, faction]) => [
        factionId,
        { ...faction, diplomacyUsedThisTurn: false },
      ]),
    ),
    cities: Object.fromEntries(
      Object.entries(delegatedActions.state.cities).map(([cityId, city]) => [cityId, { ...city, actedThisTurn: false }]),
    ),
    generals: Object.fromEntries(
      Object.entries(delegatedActions.state.generals).map(([generalId, general]) => [generalId, { ...general, actedThisTurn: false }]),
    ),
  };

  return {
    ok: true,
    nextState,
    nextRng: delegatedActions.rng,
    events: [
      ...delegatedActions.events,
      ...expired.events,
      {
        type: "turnAdvanced",
        factionId: state.activeFactionId,
        previousYear: state.year,
        previousMonth: state.month,
        year,
        month,
      },
    ],
  };
}

function developCity(
  state: GameState,
  cityId: CityId,
  rng: RngState,
): StepGameResult {
  if (state.phase !== "strategy") {
    return reject({ code: "invalid-phase", phase: state.phase });
  }

  const city = state.cities[cityId];
  if (city === undefined) {
    return reject({ code: "city-not-found", cityId });
  }

  const faction = state.factions[city.factionId];
  if (faction === undefined) {
    return reject({ code: "faction-not-found", factionId: city.factionId });
  }

  if (city.factionId !== state.activeFactionId) {
    return reject({ code: "city-not-owned", cityId, factionId: state.activeFactionId });
  }

  if (city.delegationPolicy !== null) {
    return reject({ code: "city-delegated", cityId });
  }

  if (city.actedThisTurn) {
    return reject({ code: "city-already-acted", cityId });
  }

  if (city.development >= MAX_DEVELOPMENT) {
    return reject({ code: "development-at-maximum", cityId });
  }

  if (faction.gold < DEVELOPMENT_COST) {
    return reject({
      code: "insufficient-gold",
      required: DEVELOPMENT_COST,
      available: faction.gold,
    });
  }

  const newDevelopment = Math.min(MAX_DEVELOPMENT, city.development + DEVELOPMENT_GAIN);
  const nextState: GameState = {
    ...state,
    factions: {
      ...state.factions,
      [faction.id]: { ...faction, gold: faction.gold - DEVELOPMENT_COST },
    },
    cities: {
      ...state.cities,
      [city.id]: { ...city, development: newDevelopment, actedThisTurn: true },
    },
  };

  return {
    ok: true,
    nextState,
    nextRng: rng,
    events: [
      {
        type: "cityDevelopmentImproved",
        cityId: city.id,
        factionId: faction.id,
        previousDevelopment: city.development,
        newDevelopment,
        goldSpent: DEVELOPMENT_COST,
      },
    ],
  };
}

function improveCityStat(
  state: GameState,
  cityId: CityId,
  stat: "commerce" | "irrigation",
  rng: RngState,
): StepGameResult {
  const context = getAvailableOwnedCity(state, cityId);
  if (!context.ok) {
    return context.result;
  }

  const { city, faction } = context;
  const currentValue = city[stat];
  if (currentValue >= MAX_DEVELOPMENT) {
    return reject({ code: "city-stat-at-maximum", cityId, stat });
  }
  if (faction.gold < DEVELOPMENT_COST) {
    return reject({ code: "insufficient-gold", required: DEVELOPMENT_COST, available: faction.gold });
  }

  const newValue = Math.min(MAX_DEVELOPMENT, currentValue + DEVELOPMENT_GAIN);
  const nextState: GameState = {
    ...state,
    factions: { ...state.factions, [faction.id]: { ...faction, gold: faction.gold - DEVELOPMENT_COST } },
    cities: { ...state.cities, [city.id]: { ...city, [stat]: newValue, actedThisTurn: true } },
  };
  const event: DomainEvent = stat === "commerce"
    ? { type: "cityCommerceImproved", cityId, factionId: faction.id, previousCommerce: currentValue, newCommerce: newValue, goldSpent: DEVELOPMENT_COST }
    : { type: "cityIrrigationImproved", cityId, factionId: faction.id, previousIrrigation: currentValue, newIrrigation: newValue, goldSpent: DEVELOPMENT_COST };

  return { ok: true, nextState, nextRng: rng, events: [event] };
}

function recruitTroops(state: GameState, cityId: CityId, count: number, rng: RngState): StepGameResult {
  const context = getAvailableOwnedCity(state, cityId);
  if (!context.ok) {
    return context.result;
  }

  const { city, faction } = context;
  if (!TROOP_RECRUITMENT_COUNTS.includes(count as (typeof TROOP_RECRUITMENT_COUNTS)[number])) {
    return reject({ code: "invalid-troop-count", count });
  }
  if (city.troops + count > MAX_CITY_TROOPS) {
    return reject({ code: "city-troop-capacity-exceeded", cityId, maximum: MAX_CITY_TROOPS });
  }

  const goldCost = count * GOLD_PER_TROOP;
  const foodCost = count * FOOD_PER_TROOP;
  if (faction.gold < goldCost) {
    return reject({ code: "insufficient-gold", required: goldCost, available: faction.gold });
  }
  if (faction.food < foodCost) {
    return reject({ code: "insufficient-food", required: foodCost, available: faction.food });
  }

  return {
    ok: true,
    nextState: {
      ...state,
      factions: {
        ...state.factions,
        [faction.id]: { ...faction, gold: faction.gold - goldCost, food: faction.food - foodCost },
      },
      cities: { ...state.cities, [city.id]: { ...city, troops: city.troops + count, actedThisTurn: true } },
    },
    nextRng: rng,
    events: [{ type: "troopsRecruited", cityId, factionId: faction.id, count, goldSpent: goldCost, foodSpent: foodCost }],
  };
}

function setCityDelegation(
  state: GameState,
  cityId: CityId,
  policy: DelegationPolicy | null,
  rng: RngState,
): StepGameResult {
  if (state.phase !== "strategy") {
    return reject({ code: "invalid-phase", phase: state.phase });
  }
  const city = state.cities[cityId];
  if (city === undefined) {
    return reject({ code: "city-not-found", cityId });
  }
  const faction = state.factions[city.factionId];
  if (faction === undefined) {
    return reject({ code: "faction-not-found", factionId: city.factionId });
  }
  if (city.factionId !== state.activeFactionId) {
    return reject({ code: "city-not-owned", cityId, factionId: state.activeFactionId });
  }

  const delegatedCityIds = new Set(faction.delegatedCityIds);
  if (policy === null) {
    delegatedCityIds.delete(cityId);
  } else {
    delegatedCityIds.add(cityId);
  }
  return {
    ok: true,
    nextState: {
      ...state,
      factions: { ...state.factions, [faction.id]: { ...faction, delegatedCityIds: [...delegatedCityIds].sort() } },
      cities: { ...state.cities, [cityId]: { ...city, delegationPolicy: policy } },
    },
    nextRng: rng,
    events: [{ type: "delegationChanged", cityId, factionId: faction.id, policy }],
  };
}

function searchGeneral(state: GameState, cityId: CityId, rng: RngState): StepGameResult {
  const context = getAvailableOwnedCity(state, cityId);
  if (!context.ok) {
    return context.result;
  }
  const { city, faction } = context;
  const hiddenGenerals = Object.values(state.generals)
    .filter((general) => general.cityId === cityId && general.factionId === null && !general.isKnown)
    .sort((left, right) => left.id.localeCompare(right.id));
  if (hiddenGenerals.length === 0) {
    return reject({ code: "no-hidden-general", cityId });
  }
  if (faction.gold < GENERAL_SEARCH_COST) {
    return reject({ code: "insufficient-gold", required: GENERAL_SEARCH_COST, available: faction.gold });
  }

  const searcher = bestGeneralInCity(state, cityId, faction.id, "intellect");
  if (searcher === undefined) {
    return reject({ code: "no-general-recruiter", cityId });
  }
  const successChance = clamp(45 + Math.floor(searcher.stats.intellect / 2), 40, 95);
  const random = nextInt(rng, 1, 100);
  const newFaction = { ...faction, gold: faction.gold - GENERAL_SEARCH_COST };
  const nextCities = { ...state.cities, [cityId]: { ...city, actedThisTurn: true } };

  if (random.value <= successChance) {
    const general = hiddenGenerals[0]!;
    return {
      ok: true,
      nextState: {
        ...state,
        factions: { ...state.factions, [faction.id]: newFaction },
        cities: nextCities,
        generals: { ...state.generals, [general.id]: { ...general, isKnown: true } },
      },
      nextRng: random.nextState,
      events: [{
        type: "generalDiscovered", cityId, factionId: faction.id, generalId: general.id,
        roll: random.value, successChance, goldSpent: GENERAL_SEARCH_COST,
      }],
    };
  }

  return {
    ok: true,
    nextState: { ...state, factions: { ...state.factions, [faction.id]: newFaction }, cities: nextCities },
    nextRng: random.nextState,
    events: [{
      type: "generalSearchFailed", cityId, factionId: faction.id,
      roll: random.value, successChance, goldSpent: GENERAL_SEARCH_COST,
    }],
  };
}

function recruitGeneral(state: GameState, cityId: CityId, generalId: GameState["generals"][string]["id"], rng: RngState): StepGameResult {
  const context = getAvailableOwnedCity(state, cityId);
  if (!context.ok) {
    return context.result;
  }
  const { city, faction } = context;
  const general = state.generals[generalId];
  if (general === undefined) {
    return reject({ code: "general-not-found", generalId });
  }
  if (general.cityId !== cityId || general.factionId !== null || !general.isKnown) {
    return reject({ code: "general-not-recruitable", generalId });
  }

  const recruiter = bestGeneralInCity(state, cityId, faction.id, "charisma");
  if (recruiter === undefined) {
    return reject({ code: "no-general-recruiter", cityId });
  }
  if (faction.gold < GENERAL_RECRUITMENT_COST) {
    return reject({ code: "insufficient-gold", required: GENERAL_RECRUITMENT_COST, available: faction.gold });
  }

  const traitBonus = recruiter.traitId === null
    ? 0
    : state.traits.find((trait) => trait.id === recruiter.traitId && trait.effect === "recruitment")?.bonus ?? 0;
  const successChance = clamp(
    40 + Math.floor(recruiter.stats.charisma / 2) + traitBonus - Math.floor(general.loyalty / 3),
    10,
    90,
  );
  const random = nextInt(rng, 1, 100);
  const newFaction = { ...faction, gold: faction.gold - GENERAL_RECRUITMENT_COST };
  const nextCities = { ...state.cities, [cityId]: { ...city, actedThisTurn: true } };

  if (random.value <= successChance) {
    return {
      ok: true,
      nextState: {
        ...state,
        factions: { ...state.factions, [faction.id]: newFaction },
        cities: nextCities,
        generals: {
          ...state.generals,
          [general.id]: {
            ...general,
            factionId: faction.id,
            loyalty: Math.max(general.loyalty, 70),
            actedThisTurn: true,
          },
        },
      },
      nextRng: random.nextState,
      events: [{
        type: "generalRecruited", cityId, factionId: faction.id, generalId,
        roll: random.value, successChance, goldSpent: GENERAL_RECRUITMENT_COST,
      }],
    };
  }

  return {
    ok: true,
    nextState: { ...state, factions: { ...state.factions, [faction.id]: newFaction }, cities: nextCities },
    nextRng: random.nextState,
    events: [{
      type: "generalRecruitmentFailed", cityId, factionId: faction.id, generalId,
      roll: random.value, successChance, goldSpent: GENERAL_RECRUITMENT_COST,
    }],
  };
}

function negotiate(
  state: GameState,
  targetFactionId: FactionId,
  objective: "alliance" | "truce",
  rng: RngState,
): StepGameResult {
  if (state.phase !== "strategy") {
    return reject({ code: "invalid-phase", phase: state.phase });
  }
  const faction = state.factions[state.activeFactionId];
  if (faction === undefined) {
    return reject({ code: "faction-not-found", factionId: state.activeFactionId });
  }
  const targetFaction = state.factions[targetFactionId];
  if (targetFaction === undefined) {
    return reject({ code: "faction-not-found", factionId: targetFactionId });
  }
  if (targetFactionId === faction.id) {
    return reject({ code: "diplomacy-objective-unavailable", factionId: faction.id, targetFactionId, objective });
  }
  if (faction.diplomacyUsedThisTurn) {
    return reject({ code: "diplomacy-already-used", factionId: faction.id });
  }
  const relation = relationBetween(state.diplomacy, faction.id, targetFactionId);
  if (objective === "alliance" && relation === "allied" || objective === "truce" && relation !== "hostile") {
    return reject({ code: "diplomacy-objective-unavailable", factionId: faction.id, targetFactionId, objective });
  }
  if (faction.gold < DIPLOMACY_COST) {
    return reject({ code: "insufficient-gold", required: DIPLOMACY_COST, available: faction.gold });
  }

  const speaker = bestGeneralInFaction(state, faction.id, "charisma");
  const targetRuler = state.generals[targetFaction.rulerGeneralId];
  if (speaker === undefined || targetRuler === undefined) {
    return reject({ code: "faction-not-found", factionId: targetFactionId });
  }
  const diplomaticModifier = objective === "truce" ? 15 : relation === "hostile" ? -15 : 0;
  const successChance = clamp(
    50 + Math.floor((speaker.stats.charisma - targetRuler.stats.charisma) / 2) + diplomaticModifier,
    10,
    90,
  );
  const random = nextInt(rng, 1, 100);
  const updatedFaction = {
    ...faction,
    gold: faction.gold - DIPLOMACY_COST,
    diplomacyUsedThisTurn: true,
  };

  if (random.value > successChance) {
    return {
      ok: true,
      nextState: { ...state, factions: { ...state.factions, [faction.id]: updatedFaction } },
      nextRng: random.nextState,
      events: [{
        type: "diplomacyFailed", factionId: faction.id, targetFactionId, objective,
        roll: random.value, successChance, goldSpent: DIPLOMACY_COST,
      }],
    };
  }

  const relationStatus: RelationStatus = objective === "alliance" ? "allied" : "neutral";
  const expiresAtMonth = objective === "truce"
    ? absoluteMonth(state.year, state.month) + TRUCE_DURATION_MONTHS
    : null;
  const nextRelation = {
    factionA: faction.id,
    factionB: targetFaction.id,
    status: relationStatus,
    expiresAtMonth,
  } as const;
  const existingIndex = state.diplomacy.findIndex(
    (item) => pairKey(item.factionA, item.factionB) === pairKey(faction.id, targetFaction.id),
  );
  const diplomacy = existingIndex === -1
    ? [...state.diplomacy, nextRelation]
    : state.diplomacy.map((item, index) => index === existingIndex ? { ...item, ...nextRelation } : item);
  return {
    ok: true,
    nextState: {
      ...state,
      factions: { ...state.factions, [faction.id]: updatedFaction },
      diplomacy,
    },
    nextRng: random.nextState,
    events: [{
      type: "diplomacySucceeded", factionId: faction.id, targetFactionId, objective,
      relationStatus, expiresAtMonth, roll: random.value, successChance, goldSpent: DIPLOMACY_COST,
    }],
  };
}

function getAvailableOwnedCity(
  state: GameState,
  cityId: CityId,
): { readonly ok: true; readonly city: GameState["cities"][string]; readonly faction: GameState["factions"][string] } | { readonly ok: false; readonly result: StepGameResult } {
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
  if (city.delegationPolicy !== null) {
    return { ok: false, result: reject({ code: "city-delegated", cityId }) };
  }
  if (city.actedThisTurn) {
    return { ok: false, result: reject({ code: "city-already-acted", cityId }) };
  }
  return { ok: true, city, faction };
}

function resolvePlayerDelegations(state: GameState, rng: RngState): { readonly state: GameState; readonly rng: RngState; readonly events: readonly DomainEvent[] } {
  let currentState = state;
  let currentRng = rng;
  const events: DomainEvent[] = [];
  const delegatedCities = Object.values(state.cities)
    .filter((city) => city.factionId === state.activeFactionId && city.delegationPolicy !== null && !city.actedThisTurn)
    .sort((left, right) => left.id.localeCompare(right.id));

  for (const originalCity of delegatedCities) {
    const city = currentState.cities[originalCity.id];
    if (city === undefined || city.actedThisTurn || city.delegationPolicy === null) {
      continue;
    }
    const command = chooseDelegatedCommand(currentState, city.id, city.delegationPolicy);
    if (command === null) {
      continue;
    }
    const actionState: GameState = {
      ...currentState,
      cities: { ...currentState.cities, [city.id]: { ...city, delegationPolicy: null } },
    };
    const result = stepGame(actionState, command, currentRng);
    if (result.ok) {
      currentState = {
        ...result.nextState,
        cities: {
          ...result.nextState.cities,
          [city.id]: { ...result.nextState.cities[city.id]!, delegationPolicy: city.delegationPolicy },
        },
      };
      currentRng = result.nextRng;
      events.push(...result.events);
    }
  }
  return { state: currentState, rng: currentRng, events };
}

function chooseDelegatedCommand(state: GameState, cityId: CityId, policy: DelegationPolicy): GameCommand | null {
  const city = state.cities[cityId];
  if (city === undefined) {
    return null;
  }
  const legal = listCommandsForFaction(state, city.factionId, true)
    .filter((command) => "cityId" in command && command.cityId === cityId);
  const byType = (type: GameCommand["type"]): GameCommand | undefined => legal.find((command) => command.type === type);
  const available = [
    byType("developCity"),
    byType("improveCityCommerce"),
    byType("improveCityIrrigation"),
    byType("recruitTroops"),
  ].filter((command): command is GameCommand => command !== undefined);
  if (available.length === 0) {
    return null;
  }

  if (policy === "economy") {
    return byType("improveCityCommerce") ?? byType("developCity") ?? byType("improveCityIrrigation") ?? available[0]!;
  }
  if (policy === "military") {
    return byType("recruitTroops") ?? byType("developCity") ?? byType("improveCityIrrigation") ?? available[0]!;
  }

  const lowestStat = ([...(["development", "commerce", "irrigation"] as const)])
    .sort((left, right) => city[left] - city[right])[0]!;
  if (lowestStat === "development") {
    return byType("developCity") ?? available[0]!;
  }
  if (lowestStat === "commerce") {
    return byType("improveCityCommerce") ?? available[0]!;
  }
  return byType("improveCityIrrigation") ?? available[0]!;
}

function bestGeneralInCity(
  state: GameState,
  cityId: CityId,
  factionId: FactionId,
  stat: "intellect" | "charisma",
) {
  return Object.values(state.generals)
    .filter((general) => general.cityId === cityId && general.factionId === factionId)
    .sort((left, right) => right.stats[stat] - left.stats[stat] || left.id.localeCompare(right.id))[0];
}

function bestGeneralInFaction(state: GameState, factionId: FactionId, stat: "intellect" | "charisma") {
  return Object.values(state.generals)
    .filter((general) => general.factionId === factionId)
    .sort((left, right) => right.stats[stat] - left.stats[stat] || left.id.localeCompare(right.id))[0];
}

function relationBetween(
  relations: GameState["diplomacy"],
  factionA: FactionId,
  factionB: FactionId,
): RelationStatus {
  return relations.find((relation) => pairKey(relation.factionA, relation.factionB) === pairKey(factionA, factionB))?.status ?? "neutral";
}

function pairKey(factionA: FactionId, factionB: FactionId): string {
  return [factionA, factionB].sort().join(":");
}

function absoluteMonth(year: number, month: number): number {
  return year * 12 + month;
}

function expireTruces(
  relations: GameState["diplomacy"],
  year: number,
  month: number,
): { readonly diplomacy: GameState["diplomacy"]; readonly events: readonly DomainEvent[] } {
  const currentMonth = absoluteMonth(year, month);
  const events: DomainEvent[] = [];
  const diplomacy = relations.map((relation) => {
    if (relation.status !== "neutral" || relation.expiresAtMonth === null || relation.expiresAtMonth > currentMonth) {
      return relation;
    }
    events.push({
      type: "truceExpired",
      factionA: relation.factionA,
      factionB: relation.factionB,
      month: currentMonth,
    });
    return { ...relation, status: "hostile" as const, expiresAtMonth: null };
  });
  return { diplomacy, events };
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function reject(error: DomainError): StepGameResult {
  return { ok: false, error };
}
