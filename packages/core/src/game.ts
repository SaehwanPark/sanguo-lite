import type { CityId, DomainError, FactionId, GameCommand, GameState, RngState, StepGameResult } from "./model.js";

const DEVELOPMENT_COST = 100;
const DEVELOPMENT_GAIN = 5;
const MAX_DEVELOPMENT = 100;

export function listLegalCommands(state: GameState, factionId: FactionId): readonly GameCommand[] {
  if (state.phase !== "strategy" || state.activeFactionId !== factionId) {
    return [];
  }

  const faction = state.factions[factionId];
  if (faction === undefined) {
    return [];
  }

  const commands: GameCommand[] = [];
  if (faction.gold >= DEVELOPMENT_COST) {
    for (const city of Object.values(state.cities).sort((left, right) => left.id.localeCompare(right.id))) {
      if (city.factionId === faction.id && !city.actedThisTurn && city.development < MAX_DEVELOPMENT) {
        commands.push({ type: "developCity", cityId: city.id });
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
    case "endTurn":
      return endTurn(state, rng);
  }
}

function endTurn(state: GameState, rng: RngState): StepGameResult {
  if (state.phase !== "strategy") {
    return reject({ code: "invalid-phase", phase: state.phase });
  }

  const year = state.month === 12 ? state.year + 1 : state.year;
  const month = state.month === 12 ? 1 : state.month + 1;
  const nextState: GameState = {
    ...state,
    year,
    month,
    cities: Object.fromEntries(
      Object.entries(state.cities).map(([cityId, city]) => [cityId, { ...city, actedThisTurn: false }]),
    ),
    generals: Object.fromEntries(
      Object.entries(state.generals).map(([generalId, general]) => [generalId, { ...general, actedThisTurn: false }]),
    ),
  };

  return {
    ok: true,
    nextState,
    nextRng: rng,
    events: [{
      type: "turnAdvanced",
      factionId: state.activeFactionId,
      previousYear: state.year,
      previousMonth: state.month,
      year,
      month,
    }],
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

function reject(error: DomainError): StepGameResult {
  return { ok: false, error };
}
