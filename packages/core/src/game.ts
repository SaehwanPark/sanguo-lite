import type {
  CityId,
  DelegationPolicy,
  DomainError,
  DomainEvent,
  FactionId,
  GameCommand,
  GameState,
  RngState,
  StepGameResult,
} from "./model.js";

const DEVELOPMENT_COST = 100;
const DEVELOPMENT_GAIN = 5;
const MAX_DEVELOPMENT = 100;
const MAX_CITY_TROOPS = 30_000;
const TROOP_RECRUITMENT_COUNTS = [1_000, 2_000, 3_000, 4_000, 5_000] as const;
const GOLD_PER_TROOP = 1;
const FOOD_PER_TROOP = 2;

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

    if ((includeDelegatedCities || city.delegationPolicy === null) && !city.actedThisTurn && faction.gold >= DEVELOPMENT_COST) {
      if (city.development < MAX_DEVELOPMENT) {
        commands.push({ type: "developCity", cityId: city.id });
      }
      if (city.commerce < MAX_DEVELOPMENT) {
        commands.push({ type: "improveCityCommerce", cityId: city.id });
      }
      if (city.irrigation < MAX_DEVELOPMENT) {
        commands.push({ type: "improveCityIrrigation", cityId: city.id });
      }
      for (const count of TROOP_RECRUITMENT_COUNTS) {
        if (city.troops + count <= MAX_CITY_TROOPS && faction.gold >= count * GOLD_PER_TROOP && faction.food >= count * FOOD_PER_TROOP) {
          commands.push({ type: "recruitTroops", cityId: city.id, count });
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
  const nextState: GameState = {
    ...delegatedActions.state,
    year,
    month,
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

function reject(error: DomainError): StepGameResult {
  return { ok: false, error };
}
