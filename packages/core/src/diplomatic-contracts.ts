import { absoluteMonth } from "./calendar.js";
import { isAntiHegemonyNonAggressionActive } from "./anti-hegemony-contracts.js";
import { isCoercionNonAggressionActive, estimatePublicFactionPower } from "./coercion-contracts.js";
import { reject } from "./command-context.js";
import { factionReputation } from "./diplomacy.js";
import { capturedCityMorale, suppliedCitiesForFaction } from "./economy.js";
import type {
  City,
  CityId,
  DiplomaticContract,
  DiplomaticContractKind,
  DiplomaticContractTerms,
  DomainError,
  DomainEvent,
  FactionId,
  GameCommand,
  GameState,
  RelationStatus,
  RngState,
  StepGameResult,
} from "./model.js";
import { clamp } from "./numbers.js";
import { pairKey, relationBetween } from "./relations.js";

const PROPOSAL_EXPIRY_MONTHS = 2;
const MAX_COUNTERS = 2;
const FOOD_VALUE_PER_UNIT = 0.4;

export interface DiplomaticContractEvaluation {
  readonly acceptable: boolean;
  readonly tier: "acceptable" | "counterable" | "unacceptable";
  readonly reasonTags: readonly string[];
  readonly counterTerms?: DiplomaticContractTerms;
}

const contractsOf = (state: GameState): readonly DiplomaticContract[] => state.diplomaticContracts ?? [];

function isActiveFaction(state: GameState, factionId: FactionId): boolean {
  return state.factions[factionId]?.capitalCityId != null
    && Object.values(state.cities).some((city) => city.factionId === factionId);
}

function relationEntry(state: GameState, left: FactionId, right: FactionId): RelationStatus {
  return relationBetween(state.diplomacy, left, right);
}

function hasActiveTruce(state: GameState, left: FactionId, right: FactionId): boolean {
  const pair = pairKey(left, right);
  const currentMonth = absoluteMonth(state.year, state.month);
  return state.diplomacy.some((rel) =>
    pairKey(rel.factionA, rel.factionB) === pair
    && rel.status === "neutral"
    && rel.expiresAtMonth !== null
    && rel.expiresAtMonth > currentMonth);
}

function activeContractForPair(state: GameState, left: FactionId, right: FactionId, kind: DiplomaticContractKind): DiplomaticContract | undefined {
  const pair = pairKey(left, right);
  return contractsOf(state).find((c) =>
    pairKey(c.proposerFactionId, c.targetFactionId) === pair
    && c.kind === kind
    && (c.status === "pending" || c.status === "countered"));
}

function currentResponder(contract: DiplomaticContract): FactionId {
  return contract.counterCount % 2 === 0 ? contract.targetFactionId : contract.proposerFactionId;
}

function validateCedeCity(
  state: GameState,
  proposerFactionId: FactionId,
  targetFactionId: FactionId,
  cedeCityId: CityId,
): { readonly ok: true; readonly city: City; readonly ownerId: FactionId; readonly receiverId: FactionId } | { readonly ok: false; readonly reason: string } {
  const city = state.cities[cedeCityId];
  if (city === undefined) return { ok: false, reason: "city-not-found" };
  if (city.factionId !== proposerFactionId && city.factionId !== targetFactionId) {
    return { ok: false, reason: "city-owner-invalid" };
  }
  const ownerId = city.factionId;
  const receiverId = ownerId === proposerFactionId ? targetFactionId : proposerFactionId;
  const ownerFaction = state.factions[ownerId];
  if (ownerFaction?.capitalCityId === cedeCityId) return { ok: false, reason: "capital-protected" };
  const ownerCities = Object.values(state.cities).filter((c) => c.factionId === ownerId);
  if (ownerCities.length <= 1) return { ok: false, reason: "last-city-protected" };
  if (state.battle !== null && (state.battle.sourceCityId === cedeCityId || state.battle.targetCityId === cedeCityId)) {
    return { ok: false, reason: "city-in-battle" };
  }
  const adjacentToReceiver = city.adjacentCityIds.some((adjId) => state.cities[adjId]?.factionId === receiverId);
  if (!adjacentToReceiver) return { ok: false, reason: "city-not-adjacent" };
  return { ok: true, city, ownerId, receiverId };
}

function validateTermsShape(terms: DiplomaticContractTerms): string | null {
  if (!Number.isInteger(terms.goldDelta) || !Number.isInteger(terms.foodDelta)) return "invalid-amounts";
  if (Math.abs(terms.goldDelta) > 100_000 || Math.abs(terms.foodDelta) > 200_000) return "invalid-amounts";
  if (terms.durationMonths !== 3 && terms.durationMonths !== 6 && terms.durationMonths !== 12) return "invalid-duration";
  return null;
}

function validateAffordability(
  state: GameState,
  proposerFactionId: FactionId,
  targetFactionId: FactionId,
  terms: DiplomaticContractTerms,
  checkBothSides: boolean,
): string | null {
  const proposer = state.factions[proposerFactionId];
  const target = state.factions[targetFactionId];
  if (proposer === undefined || target === undefined) return "faction";
  if (terms.goldDelta > 0 && proposer.gold < terms.goldDelta) return "proposer-insufficient-gold";
  if (terms.foodDelta > 0 && proposer.food < terms.foodDelta) return "proposer-insufficient-food";
  if (checkBothSides) {
    if (terms.goldDelta < 0 && target.gold < -terms.goldDelta) return "target-insufficient-gold";
    if (terms.foodDelta < 0 && target.food < -terms.foodDelta) return "target-insufficient-food";
  }
  return null;
}

function hostileFrontCount(state: GameState, factionId: FactionId): number {
  const enemies = new Set<FactionId>();
  for (const city of Object.values(state.cities)) {
    if (city.factionId !== factionId) continue;
    for (const adjId of city.adjacentCityIds) {
      const adj = state.cities[adjId];
      if (adj !== undefined && adj.factionId !== factionId
        && relationEntry(state, factionId, adj.factionId) === "hostile") {
        enemies.add(adj.factionId);
      }
    }
  }
  return enemies.size;
}

function cityStrategicValue(city: City): number {
  return 1_200 + (city.development + city.commerce + city.irrigation) * 12 + Math.round(city.troops * 0.08);
}

/** Deterministically evaluates whether the responder accepts or counters a diplomatic contract. */
export function evaluateDiplomaticContract(
  state: GameState,
  proposerFactionId: FactionId,
  targetFactionId: FactionId,
  kind: DiplomaticContractKind,
  terms: DiplomaticContractTerms,
  responderFactionId: FactionId = targetFactionId,
): DiplomaticContractEvaluation {
  const otherFactionId = responderFactionId === targetFactionId ? proposerFactionId : targetFactionId;
  const responderPower = estimatePublicFactionPower(state, responderFactionId).score;
  const otherPower = estimatePublicFactionPower(state, otherFactionId).score;
  const powerRatio = otherPower > 0 ? responderPower / otherPower : 2;
  const fronts = hostileFrontCount(state, responderFactionId);
  const responder = state.factions[responderFactionId];
  const responderCities = Object.values(state.cities).filter((c) => c.factionId === responderFactionId);
  const avgMorale = responderCities.length > 0
    ? responderCities.reduce((sum, c) => sum + c.morale, 0) / responderCities.length
    : 60;
  const proposerFaction = state.factions[proposerFactionId];
  const reputation = proposerFaction === undefined ? 0 : factionReputation(proposerFaction);

  // Positive peaceUtility means responder benefits from avoiding war with otherFactionId.
  let peaceUtility = 0;
  const reasonTags: string[] = [];
  if (fronts >= 2) {
    peaceUtility += 280 * (fronts - 1);
    reasonTags.push("다전선 부담");
  }
  if (powerRatio < 0.75) {
    peaceUtility += Math.round((0.75 - powerRatio) * 1_200);
    reasonTags.push("국력 열세");
  } else if (powerRatio > 1.45) {
    peaceUtility -= Math.round((powerRatio - 1.45) * 900);
    reasonTags.push("전력 우위");
  }
  if (avgMorale < 55) {
    peaceUtility += (55 - avgMorale) * 15;
    reasonTags.push("병력·사기 정비 필요");
  }
  if ((responder?.food ?? 0) < 3_000) {
    peaceUtility += 220;
    reasonTags.push("군량 압박");
  }
  if (reputation < 0) {
    peaceUtility += reputation * 20;
    reasonTags.push("신뢰도 우려");
  }

  // Diplomatic preference modifiers.
  const prefs = responder?.diplomaticPreferences ?? [];
  if (prefs.includes("expansion") || prefs.includes("opportunism")) peaceUtility -= 180;
  if (prefs.includes("statusQuo") || prefs.includes("legitimacy")) peaceUtility += 180;

  // Envoy charisma & advisor intellect give a bounded negotiation margin (never infinite discount).
  const proposerGenerals = Object.values(state.generals).filter(
    (g) => g.factionId === proposerFactionId && (g.status === undefined || g.status === "active"),
  );
  const bestCharisma = Math.max(50, ...proposerGenerals.map((g) => g.stats.charisma));
  const negotiationMargin = clamp(Math.round((bestCharisma - 65) * 4), -80, 140);

  // Convert terms into responder's net material utility (positive = responder receives).
  const sign = responderFactionId === targetFactionId ? 1 : -1;
  const netGold = terms.goldDelta * sign;
  const netFood = terms.foodDelta * sign;
  let materialValue = netGold + Math.round(netFood * FOOD_VALUE_PER_UNIT);

  if (terms.cedeCityId !== undefined) {
    const city = state.cities[terms.cedeCityId];
    if (city !== undefined) {
      const value = cityStrategicValue(city);
      materialValue += city.factionId === responderFactionId ? -value : value;
    }
  }

  // Longer truce/ultimatum locks hands; stronger side dislikes long lockups without compensation.
  const durationCost = kind === "ultimatum"
    ? Math.round((terms.durationMonths - 3) * 20)
    : Math.round((terms.durationMonths - 3) * (powerRatio > 1.2 ? 45 : 15));

  const totalUtility = peaceUtility + materialValue + negotiationMargin - durationCost;
  const acceptable = totalUtility >= 0;

  if (acceptable) {
    return { acceptable: true, tier: "acceptable", reasonTags };
  }

  const shortfall = -totalUtility;
  // Unacceptable if shortfall is huge or involves an unreasonable city demand against a stronger power.
  if (shortfall > 2_500 || (terms.cedeCityId !== undefined && state.cities[terms.cedeCityId]?.factionId === responderFactionId && powerRatio >= 1.1)) {
    return { acceptable: false, tier: "unacceptable", reasonTags };
  }

  // Suggest a realistic counter-offer adjusting gold/food (without demanding a city in counter).
  const counterGoldStep = Math.ceil(shortfall / 50) * 50;
  const suggestedGoldDelta = clamp(
    terms.goldDelta + sign * counterGoldStep,
    -20_000,
    20_000,
  );
  return {
    acceptable: false,
    tier: "counterable",
    reasonTags,
    counterTerms: {
      goldDelta: suggestedGoldDelta,
      foodDelta: terms.foodDelta,
      durationMonths: terms.durationMonths,
      ...(terms.cedeCityId === undefined ? {} : { cedeCityId: terms.cedeCityId }),
    },
  };
}

export function previewDiplomaticContract(
  state: GameState,
  proposerFactionId: FactionId,
  targetFactionId: FactionId,
  kind: DiplomaticContractKind,
  terms: DiplomaticContractTerms,
): { readonly available: true; readonly evaluation: DiplomaticContractEvaluation } | { readonly available: false; readonly error: DomainError } {
  if (state.diplomaticContractRulesVersion !== 1) {
    return { available: false, error: { code: "diplomatic-contract-unavailable", reason: "rules" } };
  }
  if (state.phase !== "strategy") {
    return { available: false, error: { code: "invalid-phase", phase: state.phase } };
  }
  if (proposerFactionId === targetFactionId || !isActiveFaction(state, proposerFactionId) || !isActiveFaction(state, targetFactionId)) {
    return { available: false, error: { code: "diplomatic-contract-unavailable", reason: "faction" } };
  }
  const proposer = state.factions[proposerFactionId]!;
  if (proposer.diplomacyUsedThisTurn) {
    return { available: false, error: { code: "diplomacy-already-used", factionId: proposerFactionId } };
  }
  if (activeContractForPair(state, proposerFactionId, targetFactionId, kind) !== undefined) {
    return { available: false, error: { code: "diplomatic-contract-unavailable", reason: "active-contract" } };
  }
  const shapeErr = validateTermsShape(terms);
  if (shapeErr !== null) {
    return { available: false, error: { code: "diplomatic-contract-unavailable", reason: shapeErr } };
  }
  const relation = relationEntry(state, proposerFactionId, targetFactionId);
  if (kind === "truce") {
    if (relation !== "hostile") {
      return { available: false, error: { code: "diplomatic-contract-unavailable", reason: "requires-hostile" } };
    }
  } else {
    if (relation === "allied" || hasActiveTruce(state, proposerFactionId, targetFactionId)
      || isAntiHegemonyNonAggressionActive(state, proposerFactionId, targetFactionId)
      || isCoercionNonAggressionActive(state, proposerFactionId, targetFactionId)) {
      return { available: false, error: { code: "diplomatic-contract-unavailable", reason: "protected-relation" } };
    }
  }
  const affordErr = validateAffordability(state, proposerFactionId, targetFactionId, terms, false);
  if (affordErr !== null) {
    return { available: false, error: { code: "diplomatic-contract-unavailable", reason: affordErr } };
  }
  if (terms.cedeCityId !== undefined) {
    const cityCheck = validateCedeCity(state, proposerFactionId, targetFactionId, terms.cedeCityId);
    if (!cityCheck.ok) {
      return { available: false, error: { code: "diplomatic-contract-unavailable", reason: cityCheck.reason } };
    }
  }
  return {
    available: true,
    evaluation: evaluateDiplomaticContract(state, proposerFactionId, targetFactionId, kind, terms, targetFactionId),
  };
}

export function proposeDiplomaticContract(
  state: GameState,
  command: { readonly contractId: string; readonly targetFactionId: FactionId; readonly kind: DiplomaticContractKind; readonly terms: DiplomaticContractTerms },
  rng: RngState,
): StepGameResult {
  const proposerFactionId = state.activeFactionId;
  if (contractsOf(state).some((c) => c.contractId === command.contractId)) {
    return reject({ code: "diplomatic-contract-unavailable", reason: "contract-id-conflict" });
  }
  const preview = previewDiplomaticContract(state, proposerFactionId, command.targetFactionId, command.kind, command.terms);
  if (!preview.available) return reject(preview.error);

  const currentMonth = absoluteMonth(state.year, state.month);
  const expiresAtMonth = currentMonth + PROPOSAL_EXPIRY_MONTHS;
  const preexistingStatus = relationEntry(state, proposerFactionId, command.targetFactionId);
  const contract: DiplomaticContract = {
    contractId: command.contractId,
    kind: command.kind,
    proposerFactionId,
    targetFactionId: command.targetFactionId,
    revision: 1,
    counterCount: 0,
    status: "pending",
    issuedAtMonth: currentMonth,
    expiresAtMonth,
    preexistingStatus,
    terms: command.terms,
  };
  return {
    ok: true,
    nextState: {
      ...state,
      factions: {
        ...state.factions,
        [proposerFactionId]: { ...state.factions[proposerFactionId]!, diplomacyUsedThisTurn: true },
      },
      diplomaticContracts: [...contractsOf(state), contract],
    },
    nextRng: rng,
    events: [{
      type: "diplomaticContractProposed",
      contractId: contract.contractId,
      kind: contract.kind,
      proposerFactionId,
      targetFactionId: command.targetFactionId,
      revision: 1,
      terms: command.terms,
      expiresAtMonth,
    }],
  };
}

function setPairRelation(
  diplomacy: GameState["diplomacy"],
  left: FactionId,
  right: FactionId,
  status: RelationStatus,
  expiresAtMonth: number | null,
): GameState["diplomacy"] {
  const pair = pairKey(left, right);
  const exists = diplomacy.some((rel) => pairKey(rel.factionA, rel.factionB) === pair);
  if (!exists) return [...diplomacy, { factionA: left, factionB: right, status, expiresAtMonth }];
  return diplomacy.map((rel) =>
    pairKey(rel.factionA, rel.factionB) === pair ? { ...rel, status, expiresAtMonth } : rel);
}

function recomputeSupply(state: GameState): GameState["cities"] {
  const suppliedIds = new Set<CityId>();
  for (const faction of Object.values(state.factions)) {
    if (faction.capitalCityId == null) continue;
    const owned = Object.values(state.cities).filter((city) => city.factionId === faction.id);
    for (const id of suppliedCitiesForFaction(state, faction.id, owned)) suppliedIds.add(id);
  }
  return Object.fromEntries(Object.entries(state.cities).map(([id, city]) => [
    id,
    { ...city, isSupplied: suppliedIds.has(city.id) },
  ]));
}

export function respondDiplomaticContract(
  state: GameState,
  command: {
    readonly contractId: string;
    readonly response: "accept" | "reject" | "counter" | "withdraw";
    readonly expectedRevision?: number;
    readonly counterTerms?: DiplomaticContractTerms;
  },
  rng: RngState,
): StepGameResult {
  if (state.diplomaticContractRulesVersion !== 1) {
    return reject({ code: "diplomatic-contract-unavailable", reason: "rules" });
  }
  if (state.phase !== "strategy") return reject({ code: "invalid-phase", phase: state.phase });

  const contract = contractsOf(state).find((c) => c.contractId === command.contractId);
  if (contract === undefined) {
    return reject({ code: "diplomatic-contract-not-found", contractId: command.contractId });
  }
  if (contract.status !== "pending" && contract.status !== "countered") {
    return reject({ code: "diplomatic-contract-unavailable", reason: "not-open" });
  }
  if (command.expectedRevision !== undefined && command.expectedRevision !== contract.revision) {
    return reject({
      code: "diplomatic-contract-stale-revision",
      contractId: contract.contractId,
      expectedRevision: command.expectedRevision,
      currentRevision: contract.revision,
    });
  }
  const currentMonth = absoluteMonth(state.year, state.month);
  if (contract.expiresAtMonth < currentMonth) {
    return reject({ code: "diplomatic-contract-unavailable", reason: "expired" });
  }
  if (!isActiveFaction(state, contract.proposerFactionId) || !isActiveFaction(state, contract.targetFactionId)) {
    return reject({ code: "diplomatic-contract-unavailable", reason: "faction-eliminated" });
  }

  const actor = state.activeFactionId;
  const responder = currentResponder(contract);
  if (command.response === "withdraw") {
    const withdrawer = contract.counterCount % 2 === 0 ? contract.proposerFactionId : contract.targetFactionId;
    if (actor !== withdrawer) return reject({ code: "diplomatic-contract-unavailable", reason: "not-withdrawer" });
    const updated: DiplomaticContract = { ...contract, status: "withdrawn" };
    return {
      ok: true,
      nextState: {
        ...state,
        diplomaticContracts: contractsOf(state).map((c) => c.contractId === contract.contractId ? updated : c),
      },
      nextRng: rng,
      events: [{
        type: "diplomaticContractResolved",
        contractId: contract.contractId,
        kind: contract.kind,
        proposerFactionId: contract.proposerFactionId,
        targetFactionId: contract.targetFactionId,
        status: "withdrawn",
        revision: contract.revision,
        terms: contract.terms,
      }],
    };
  }

  if (actor !== responder) {
    return reject({ code: "diplomatic-contract-unavailable", reason: "not-responder" });
  }

  if (command.response === "reject") {
    const updated: DiplomaticContract = { ...contract, status: "rejected" };
    return {
      ok: true,
      nextState: {
        ...state,
        diplomaticContracts: contractsOf(state).map((c) => c.contractId === contract.contractId ? updated : c),
      },
      nextRng: rng,
      events: [{
        type: "diplomaticContractResolved",
        contractId: contract.contractId,
        kind: contract.kind,
        proposerFactionId: contract.proposerFactionId,
        targetFactionId: contract.targetFactionId,
        status: "rejected",
        revision: contract.revision,
        terms: contract.terms,
      }],
    };
  }

  if (command.response === "counter") {
    if (contract.counterCount >= MAX_COUNTERS || command.counterTerms === undefined) {
      return reject({ code: "diplomatic-contract-unavailable", reason: "counter-limit" });
    }
    const shapeErr = validateTermsShape(command.counterTerms);
    if (shapeErr !== null) return reject({ code: "diplomatic-contract-unavailable", reason: shapeErr });
    const affordErr = validateAffordability(state, contract.proposerFactionId, contract.targetFactionId, command.counterTerms, false);
    if (affordErr !== null) return reject({ code: "diplomatic-contract-unavailable", reason: affordErr });
    if (command.counterTerms.cedeCityId !== undefined) {
      const cityCheck = validateCedeCity(state, contract.proposerFactionId, contract.targetFactionId, command.counterTerms.cedeCityId);
      if (!cityCheck.ok) return reject({ code: "diplomatic-contract-unavailable", reason: cityCheck.reason });
    }
    const nextRevision = contract.revision + 1;
    const nextExpires = currentMonth + PROPOSAL_EXPIRY_MONTHS;
    const updated: DiplomaticContract = {
      ...contract,
      terms: command.counterTerms,
      revision: nextRevision,
      counterCount: contract.counterCount + 1,
      status: "countered",
      expiresAtMonth: nextExpires,
    };
    return {
      ok: true,
      nextState: {
        ...state,
        diplomaticContracts: contractsOf(state).map((c) => c.contractId === contract.contractId ? updated : c),
      },
      nextRng: rng,
      events: [{
        type: "diplomaticContractResolved",
        contractId: contract.contractId,
        kind: contract.kind,
        proposerFactionId: contract.proposerFactionId,
        targetFactionId: contract.targetFactionId,
        status: "countered",
        revision: nextRevision,
        terms: command.counterTerms,
      }],
    };
  }

  // Atomic acceptance & 100% deterministic execution.
  const affordErr = validateAffordability(state, contract.proposerFactionId, contract.targetFactionId, contract.terms, true);
  if (affordErr !== null) return reject({ code: "diplomatic-contract-unavailable", reason: affordErr });

  let nextCities = { ...state.cities };
  let nextGenerals = { ...state.generals };
  let nextFactions = { ...state.factions };

  if (contract.terms.cedeCityId !== undefined) {
    const cityCheck = validateCedeCity(state, contract.proposerFactionId, contract.targetFactionId, contract.terms.cedeCityId);
    if (!cityCheck.ok) return reject({ code: "diplomatic-contract-unavailable", reason: cityCheck.reason });
    const { city, ownerId, receiverId } = cityCheck;
    const ownerCapital = nextFactions[ownerId]?.capitalCityId;
    if (ownerCapital == null) return reject({ code: "diplomatic-contract-unavailable", reason: "no-relocation-capital" });
    const nextCivic = capturedCityMorale(state, city);
    nextCities[city.id] = {
      ...city,
      factionId: receiverId,
      governorGeneralId: null,
      delegationPolicy: null,
      ...(state.moraleTransferRulesVersion === 1 ? { civicMorale: nextCivic } : { morale: nextCivic }),
      actedThisTurn: true,
    };
    nextFactions[ownerId] = {
      ...nextFactions[ownerId]!,
      delegatedCityIds: nextFactions[ownerId]!.delegatedCityIds.filter((id) => id !== city.id),
    };
    // Safely relocate all generals of the ceding faction (and their prisoners in that city) to their capital.
    nextGenerals = Object.fromEntries(Object.entries(nextGenerals).map(([id, g]) => {
      if (g.cityId === city.id && (g.factionId === ownerId || g.capturedByFactionId === ownerId)) {
        return [id, { ...g, cityId: ownerCapital }];
      }
      return [id, g];
    }));
  }

  const proposer = nextFactions[contract.proposerFactionId]!;
  const target = nextFactions[contract.targetFactionId]!;
  nextFactions = {
    ...nextFactions,
    [proposer.id]: {
      ...proposer,
      gold: proposer.gold - contract.terms.goldDelta,
      food: proposer.food - contract.terms.foodDelta,
    },
    [target.id]: {
      ...target,
      gold: target.gold + contract.terms.goldDelta,
      food: target.food + contract.terms.foodDelta,
    },
  };

  const nonAggressionExpiresAtMonth = currentMonth + contract.terms.durationMonths;
  const nextDiplomacy = setPairRelation(
    state.diplomacy,
    contract.proposerFactionId,
    contract.targetFactionId,
    "neutral",
    nonAggressionExpiresAtMonth,
  );
  const updated: DiplomaticContract = {
    ...contract,
    status: "accepted-executed",
    nonAggressionExpiresAtMonth,
  };
  let nextState: GameState = {
    ...state,
    factions: nextFactions,
    cities: nextCities,
    generals: nextGenerals,
    diplomacy: nextDiplomacy,
    diplomaticContracts: contractsOf(state).map((c) => c.contractId === contract.contractId ? updated : c),
  };
  if (contract.terms.cedeCityId !== undefined) {
    nextState = { ...nextState, cities: recomputeSupply(nextState) };
  }
  return {
    ok: true,
    nextState,
    nextRng: rng,
    events: [{
      type: "diplomaticContractResolved",
      contractId: contract.contractId,
      kind: contract.kind,
      proposerFactionId: contract.proposerFactionId,
      targetFactionId: contract.targetFactionId,
      status: "accepted-executed",
      revision: contract.revision,
      terms: contract.terms,
    }],
  };
}

/** Expires overdue proposals and restores preexisting neutral relations when non-aggression ends. */
export function reconcileDiplomaticContracts(state: GameState, events: DomainEvent[]): GameState {
  if (state.diplomaticContractRulesVersion !== 1) return state;
  const currentMonth = absoluteMonth(state.year, state.month);
  let nextDiplomacy = state.diplomacy;
  const nextContracts = contractsOf(state).map((contract) => {
    if ((contract.status === "pending" || contract.status === "countered")
      && (contract.expiresAtMonth < currentMonth
        || !isActiveFaction(state, contract.proposerFactionId)
        || !isActiveFaction(state, contract.targetFactionId))) {
      events.push({
        type: "diplomaticContractResolved",
        contractId: contract.contractId,
        kind: contract.kind,
        proposerFactionId: contract.proposerFactionId,
        targetFactionId: contract.targetFactionId,
        status: "expired",
        revision: contract.revision,
        terms: contract.terms,
      });
      return { ...contract, status: "expired" as const };
    }
    if (contract.status === "accepted-executed"
      && contract.nonAggressionExpiresAtMonth !== undefined
      && contract.nonAggressionExpiresAtMonth <= currentMonth
      && contract.preexistingStatus === "neutral") {
      // Preserve neutral relation if an ultimatum non-aggression pact expires (do not auto-flip to hostile).
      const pair = pairKey(contract.proposerFactionId, contract.targetFactionId);
      nextDiplomacy = nextDiplomacy.map((rel) =>
        pairKey(rel.factionA, rel.factionB) === pair && rel.status === "neutral" && rel.expiresAtMonth === contract.nonAggressionExpiresAtMonth
          ? { ...rel, expiresAtMonth: null }
          : rel);
    }
    return contract;
  });
  return { ...state, diplomacy: nextDiplomacy, diplomaticContracts: nextContracts };
}

/** Chooses a legal contract response for AI factions using deterministic evaluation. */
export function chooseAiDiplomaticContractResponse(
  state: GameState,
  factionId: FactionId,
): Extract<GameCommand, { type: "respondDiplomaticContract" }> | null {
  if (state.diplomaticContractRulesVersion !== 1) return null;
  const currentMonth = absoluteMonth(state.year, state.month);
  const incoming = contractsOf(state).find((c) =>
    (c.status === "pending" || c.status === "countered")
    && c.expiresAtMonth >= currentMonth
    && currentResponder(c) === factionId
    && isActiveFaction(state, c.proposerFactionId)
    && isActiveFaction(state, c.targetFactionId));
  if (incoming === undefined) return null;

  const evaluation = evaluateDiplomaticContract(
    state,
    incoming.proposerFactionId,
    incoming.targetFactionId,
    incoming.kind,
    incoming.terms,
    factionId,
  );
  if (evaluation.acceptable) {
    const affordErr = validateAffordability(state, incoming.proposerFactionId, incoming.targetFactionId, incoming.terms, true);
    if (affordErr === null) {
      return {
        type: "respondDiplomaticContract",
        contractId: incoming.contractId,
        response: "accept",
        expectedRevision: incoming.revision,
      };
    }
  }
  if (evaluation.tier === "counterable" && evaluation.counterTerms !== undefined && incoming.counterCount < MAX_COUNTERS) {
    return {
      type: "respondDiplomaticContract",
      contractId: incoming.contractId,
      response: "counter",
      expectedRevision: incoming.revision,
      counterTerms: evaluation.counterTerms,
    };
  }
  return {
    type: "respondDiplomaticContract",
    contractId: incoming.contractId,
    response: "reject",
    expectedRevision: incoming.revision,
  };
}
