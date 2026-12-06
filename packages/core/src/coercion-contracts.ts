import { absoluteMonth } from "./calendar.js";
import { cityActionError } from "./city-actions.js";
import { reject } from "./command-context.js";
import { factionReputation } from "./diplomacy.js";
import { MODELING_CONFIG } from "./modeling-config.js";
import { pairKey, relationBetween } from "./relations.js";
import type { CoercionOffer, DomainError, FactionId, GameState, RngState, StepGameResult } from "./model.js";

const config = MODELING_CONFIG.diplomacy.coercion;
const offersOf = (state: GameState): readonly CoercionOffer[] => state.coercionOffers ?? [];

export interface PublicFactionPowerEstimate {
  readonly troops: number;
  readonly economy: number;
  readonly cities: number;
  readonly supply: number;
  readonly score: number;
}

export interface CoercionOfferPreview {
  readonly available: boolean;
  readonly error?: DomainError;
  readonly powerRatio?: number;
  readonly tributeGold?: number;
  readonly responseDueMonth?: number;
  readonly expiresAtMonth?: number;
}

function isActiveFaction(state: GameState, factionId: FactionId): boolean {
  return state.factions[factionId]?.capitalCityId != null
    && Object.values(state.cities).some((city) => city.factionId === factionId);
}

function rawPower(state: GameState, factionId: FactionId) {
  const cities = Object.values(state.cities).filter((city) => city.factionId === factionId);
  return {
    troops: cities.reduce((sum, city) => sum + city.troops, 0),
    economy: cities.reduce((sum, city) => sum + city.commerce + city.development, 0),
    cities: cities.length,
    supply: cities.filter((city) => city.isSupplied).length,
  };
}

function normalized(value: number, maximum: number): number {
  return maximum > 0 ? value / maximum : 0;
}

/** Estimates relative strength from public city, troop, commerce, development, and supply data only. */
export function estimatePublicFactionPower(state: GameState, factionId: FactionId): PublicFactionPowerEstimate {
  const activeIds = Object.values(state.factions).filter((faction) => isActiveFaction(state, faction.id)).map(({ id }) => id);
  const powers = activeIds.map((id) => rawPower(state, id));
  const target = isActiveFaction(state, factionId) ? rawPower(state, factionId) : { troops: 0, economy: 0, cities: 0, supply: 0 };
  const max = {
    troops: Math.max(0, ...powers.map((power) => power.troops)),
    economy: Math.max(0, ...powers.map((power) => power.economy)),
    cities: Math.max(0, ...powers.map((power) => power.cities)),
    supply: Math.max(0, ...powers.map((power) => power.supply)),
  };
  const components = {
    troops: normalized(target.troops, max.troops),
    economy: normalized(target.economy, max.economy),
    cities: normalized(target.cities, max.cities),
    supply: normalized(target.supply, max.supply),
  };
  const weights = config.powerWeights;
  const score = Math.round(100 * (
    components.troops * weights.troops + components.economy * weights.economy
    + components.cities * weights.cities + components.supply * weights.supply
  ));
  return { ...components, score };
}

export function publicFactionPowerRatio(state: GameState, strongerFactionId: FactionId, weakerFactionId: FactionId): number {
  const stronger = estimatePublicFactionPower(state, strongerFactionId).score;
  const weaker = estimatePublicFactionPower(state, weakerFactionId).score;
  return weaker > 0 ? stronger / weaker : 0;
}

function pairHasActiveOffer(state: GameState, left: FactionId, right: FactionId): boolean {
  return offersOf(state).some((offer) => pairKey(offer.proposerFactionId, offer.targetFactionId) === pairKey(left, right)
    && (offer.status === "pending" || offer.status === "accepted"));
}

function pairCooldownError(state: GameState, left: FactionId, right: FactionId): DomainError | null {
  const latest = offersOf(state).filter((offer) => pairKey(offer.proposerFactionId, offer.targetFactionId) === pairKey(left, right))
    .reduce<CoercionOffer | null>((mostRecent, offer) =>
      mostRecent === null || (offer.closedAtMonth ?? -1) > (mostRecent.closedAtMonth ?? -1) ? offer : mostRecent, null);
  const now = absoluteMonth(state.year, state.month);
  return latest?.closedAtMonth !== undefined && now < latest.closedAtMonth + config.pairCooldownMonths
    ? { code: "coercion-offer-unavailable", reason: "cooldown" }
    : null;
}

function eligibleRelationship(state: GameState, left: FactionId, right: FactionId): boolean {
  const relation = state.diplomacy.find((entry) => pairKey(entry.factionA, entry.factionB) === pairKey(left, right));
  if (relation?.status === "allied") return false;
  const now = absoluteMonth(state.year, state.month);
  return relation?.status !== "neutral" || relation.expiresAtMonth === null || relation.expiresAtMonth <= now;
}

function diplomacyActionError(state: GameState, factionId: FactionId): DomainError | null {
  const faction = state.factions[factionId];
  if (faction === undefined || !isActiveFaction(state, factionId)) {
    return { code: "coercion-offer-unavailable", reason: "faction" };
  }
  if (faction.diplomacyUsedThisTurn) return { code: "coercion-offer-unavailable", reason: "diplomacy-action" };
  const capital = faction.capitalCityId == null ? undefined : state.cities[faction.capitalCityId];
  if (capital?.actionPoints !== undefined && cityActionError(capital, "negotiate") !== null) {
    return { code: "coercion-offer-unavailable", reason: "diplomacy-action" };
  }
  return null;
}

function reservedSupportGold(state: GameState, factionId: FactionId): number {
  return (state.supportContracts ?? []).filter((contract) =>
    contract.providerFactionId === factionId && contract.status === "accepted")
    .reduce((sum, contract) => sum + contract.gold, 0);
}

function unavailableError(state: GameState, proposerId: FactionId, targetId: FactionId, offerId?: string): DomainError | null {
  if (state.phase !== "strategy" || state.activeFactionId !== proposerId) {
    return { code: "coercion-offer-unavailable", reason: "phase" };
  }
  if (state.coercionRulesVersion !== 1) return { code: "coercion-offer-unavailable", reason: "rules" };
  if (proposerId === targetId || !isActiveFaction(state, proposerId) || !isActiveFaction(state, targetId)) {
    return { code: "coercion-offer-unavailable", reason: "faction" };
  }
  if (offerId === "" || (offerId !== undefined && offersOf(state).some((offer) => offer.offerId === offerId))) {
    return { code: "coercion-offer-unavailable", reason: "offer-id" };
  }
  if (!eligibleRelationship(state, proposerId, targetId)) {
    return { code: "coercion-offer-unavailable", reason: "relationship" };
  }
  if (pairHasActiveOffer(state, proposerId, targetId)) return { code: "coercion-offer-unavailable", reason: "active-offer" };
  const cooldown = pairCooldownError(state, proposerId, targetId);
  if (cooldown !== null) return cooldown;
  const ratio = publicFactionPowerRatio(state, proposerId, targetId);
  if (ratio < config.minimumPowerRatio || ratio > config.maximumPowerRatio) {
    return { code: "coercion-offer-unavailable", reason: "power" };
  }
  return diplomacyActionError(state, proposerId);
}

export function previewCoercionOffer(state: GameState, proposerFactionId: FactionId, targetFactionId: FactionId): CoercionOfferPreview {
  const error = unavailableError(state, proposerFactionId, targetFactionId);
  if (error !== null) return { available: false, error };
  const now = absoluteMonth(state.year, state.month);
  return {
    available: true,
    powerRatio: publicFactionPowerRatio(state, proposerFactionId, targetFactionId),
    tributeGold: config.tributeGold,
    responseDueMonth: now + config.offerExpiresAfterMonths,
    expiresAtMonth: now + config.agreementDurationMonths,
  };
}

function externalAlternatives(state: GameState, targetId: FactionId, proposerId: FactionId): { allies: number; support: boolean } {
  const allies = state.diplomacy.filter((relation) => relation.status === "allied"
    && (relation.factionA === targetId || relation.factionB === targetId))
    .map((relation) => relation.factionA === targetId ? relation.factionB : relation.factionA)
    .filter((id) => id !== proposerId && isActiveFaction(state, id)).length;
  const support = (state.supportContracts ?? []).some((contract) =>
    contract.requesterFactionId === targetId && contract.providerFactionId !== proposerId
      && (contract.status === "pending" || contract.status === "accepted"));
  return { allies, support };
}

/** Scores an offer for deterministic AI response; it is intentionally not exposed in player previews. */
export function coercionAcceptanceScore(state: GameState, offer: CoercionOffer): number {
  const rules = config.acceptance;
  const alternatives = externalAlternatives(state, offer.targetFactionId, offer.proposerFactionId);
  const isolated = alternatives.allies === 0 && !alternatives.support;
  const target = state.factions[offer.targetFactionId];
  const proposer = state.factions[offer.proposerFactionId];
  const preferences = target?.diplomaticPreferences ?? [];
  const preferenceScore = preferences.reduce((sum, preference) => sum + rules.preferenceScores[preference], 0);
  const reputationScore = (factionReputation(proposer) - MODELING_CONFIG.diplomacy.reputation.neutral)
    * rules.proposerReputationPerPoint;
  const powerBonus = (offer.powerRatioAtOffer - config.minimumPowerRatio) * rules.powerRatioBonusPerPoint;
  return Math.max(0, Math.min(100, Math.round(rules.baseScore + powerBonus
    + (isolated ? rules.isolationBonus : 0)
    - (alternatives.allies > 0 ? rules.externalAlliancePenalty : 0)
    - (alternatives.support ? rules.acceptedSupportPenalty : 0)
    + reputationScore + preferenceScore)));
}

export function canAcceptCoercion(state: GameState, targetFactionId: FactionId, offerId: string): boolean {
  if (state.coercionRulesVersion !== 1 || state.phase !== "strategy" || state.activeFactionId !== targetFactionId) return false;
  const offer = offersOf(state).find((item) => item.offerId === offerId);
  if (offer === undefined || offer.status !== "pending" || offer.targetFactionId !== targetFactionId
    || absoluteMonth(state.year, state.month) >= offer.responseDueMonth
    || !isActiveFaction(state, offer.proposerFactionId) || !isActiveFaction(state, targetFactionId)
    || !eligibleRelationship(state, offer.proposerFactionId, targetFactionId)) return false;
  const target = state.factions[targetFactionId]!;
  if (target.gold - reservedSupportGold(state, targetFactionId) < offer.tributeGold) return false;
  return diplomacyActionError(state, targetFactionId) === null;
}

export function requestCoercion(state: GameState, offerId: string, targetFactionId: FactionId, rng: RngState): StepGameResult {
  const proposerId = state.activeFactionId;
  const error = unavailableError(state, proposerId, targetFactionId, offerId);
  if (error !== null) return reject(error);
  const now = absoluteMonth(state.year, state.month);
  const preview = previewCoercionOffer(state, proposerId, targetFactionId);
  if (!preview.available || preview.powerRatio === undefined || preview.tributeGold === undefined
    || preview.responseDueMonth === undefined) return reject(preview.error ?? { code: "coercion-offer-unavailable", reason: "power" });
  const offer: CoercionOffer = {
    offerId,
    proposerFactionId: proposerId,
    targetFactionId,
    powerRatioAtOffer: preview.powerRatio,
    tributeGold: preview.tributeGold,
    requestedAtMonth: now,
    responseDueMonth: preview.responseDueMonth,
    status: "pending",
  };
  const proposer = state.factions[proposerId]!;
  return {
    ok: true,
    nextState: {
      ...state,
      coercionOffers: [...offersOf(state), offer],
      factions: { ...state.factions, [proposerId]: { ...proposer, diplomacyUsedThisTurn: true } },
    },
    nextRng: rng,
    events: [{ type: "coercionOffered", offerId, proposerFactionId: proposerId, targetFactionId,
      powerRatio: preview.powerRatio, tributeGold: preview.tributeGold, responseDueMonth: preview.responseDueMonth }],
  };
}

export function respondCoercion(state: GameState, offerId: string, response: "accept" | "reject", rng: RngState): StepGameResult {
  const offer = offersOf(state).find((item) => item.offerId === offerId);
  if (offer === undefined) return reject({ code: "coercion-offer-unavailable", reason: "offer-id" });
  if (offer.status !== "pending") return reject({ code: "coercion-offer-state", offerId, status: offer.status });
  if (state.phase !== "strategy" || state.activeFactionId !== offer.targetFactionId) {
    return reject({ code: "coercion-offer-unavailable", reason: "phase" });
  }
  if (absoluteMonth(state.year, state.month) >= offer.responseDueMonth) {
    return reject({ code: "coercion-offer-unavailable", reason: "response-expired" });
  }
  if (response === "reject") {
    const closedAtMonth = absoluteMonth(state.year, state.month);
    const rejected: CoercionOffer = { ...offer, status: "rejected", closeReason: "rejected", closedAtMonth };
    return {
      ok: true,
      nextState: { ...state, coercionOffers: offersOf(state).map((item) => item.offerId === offerId ? rejected : item) },
      nextRng: rng,
      events: [{ type: "coercionRejected", offerId, proposerFactionId: offer.proposerFactionId, targetFactionId: offer.targetFactionId }],
    };
  }
  if (!canAcceptCoercion(state, offer.targetFactionId, offerId)) {
    const target = state.factions[offer.targetFactionId];
    if (target !== undefined && target.gold - reservedSupportGold(state, target.id) < offer.tributeGold) {
      return reject({ code: "coercion-transfer-unaffordable", offerId, required: offer.tributeGold,
        available: Math.max(0, target.gold - reservedSupportGold(state, target.id)) });
    }
    return reject({ code: "coercion-offer-unavailable", reason: "diplomacy-action" });
  }
  const now = absoluteMonth(state.year, state.month);
  const proposer = state.factions[offer.proposerFactionId]!;
  const target = state.factions[offer.targetFactionId]!;
  const relation = state.diplomacy.find((item) => pairKey(item.factionA, item.factionB)
    === pairKey(offer.proposerFactionId, offer.targetFactionId));
  const restoreHostilityAtExpiry = relation?.status === "hostile";
  const diplomacy = restoreHostilityAtExpiry
    ? state.diplomacy.map((item) => pairKey(item.factionA, item.factionB) === pairKey(offer.proposerFactionId, offer.targetFactionId)
      ? { ...item, status: "neutral" as const, expiresAtMonth: null } : item)
    : state.diplomacy;
  const expiresAtMonth = now + config.agreementDurationMonths;
  const accepted: CoercionOffer = { ...offer, status: "accepted", acceptedAtMonth: now, expiresAtMonth, restoreHostilityAtExpiry };
  return {
    ok: true,
    nextState: {
      ...state,
      diplomacy,
      coercionOffers: offersOf(state).map((item) => item.offerId === offerId ? accepted : item),
      factions: {
        ...state.factions,
        [offer.proposerFactionId]: { ...proposer, gold: proposer.gold + offer.tributeGold },
        [offer.targetFactionId]: { ...target, gold: target.gold - offer.tributeGold, diplomacyUsedThisTurn: true },
      },
    },
    nextRng: rng,
    events: [{ type: "coercionAccepted", offerId, proposerFactionId: offer.proposerFactionId,
      targetFactionId: offer.targetFactionId, tributeGold: offer.tributeGold, expiresAtMonth }],
  };
}

export function isCoercionNonAggressionActive(state: GameState, left: FactionId, right: FactionId): boolean {
  const now = absoluteMonth(state.year, state.month);
  return state.coercionRulesVersion === 1 && offersOf(state).some((offer) =>
    offer.status === "accepted" && pairKey(offer.proposerFactionId, offer.targetFactionId) === pairKey(left, right)
      && (offer.expiresAtMonth ?? -1) > now);
}

function relationAfterAgreement(state: GameState, offer: CoercionOffer): GameState["diplomacy"] {
  if (!offer.restoreHostilityAtExpiry) return state.diplomacy;
  const current = relationBetween(state.diplomacy, offer.proposerFactionId, offer.targetFactionId);
  if (current !== "neutral") return state.diplomacy;
  return state.diplomacy.map((item) => pairKey(item.factionA, item.factionB) === pairKey(offer.proposerFactionId, offer.targetFactionId)
    ? { ...item, status: "hostile" as const, expiresAtMonth: null } : item);
}

/** Expires offers and agreements after each successful command, before a new turn can use stale terms. */
export function reconcileCoercionOffers(result: StepGameResult): StepGameResult {
  if (!result.ok || result.nextState.coercionRulesVersion !== 1 || offersOf(result.nextState).length === 0) return result;
  const month = absoluteMonth(result.nextState.year, result.nextState.month);
  let state = result.nextState;
  const events = [...result.events];
  for (const offer of offersOf(state)) {
    if (offer.status !== "pending" && offer.status !== "accepted") continue;
    const bothAlive = isActiveFaction(state, offer.proposerFactionId) && isActiveFaction(state, offer.targetFactionId);
    const relation = relationBetween(state.diplomacy, offer.proposerFactionId, offer.targetFactionId);
    if (!bothAlive || relation === "allied") {
      const reason = bothAlive ? "alliance-formed" as const : "faction-eliminated" as const;
      const closed: CoercionOffer = { ...offer, status: "cancelled", closeReason: reason, closedAtMonth: month };
      state = { ...state, coercionOffers: offersOf(state).map((item) => item.offerId === offer.offerId ? closed : item) };
      events.push({ type: "coercionCancelled", offerId: offer.offerId,
        proposerFactionId: offer.proposerFactionId, targetFactionId: offer.targetFactionId, reason });
      continue;
    }
    const offerExpired = offer.status === "pending" && month >= offer.responseDueMonth;
    const agreementExpired = offer.status === "accepted" && month >= (offer.expiresAtMonth ?? Number.POSITIVE_INFINITY);
    if (!offerExpired && !agreementExpired) continue;
    const closed: CoercionOffer = { ...offer, status: "expired",
      closeReason: offerExpired ? "offer-expired" : "agreement-expired", closedAtMonth: month };
    state = { ...state,
      ...(agreementExpired ? { diplomacy: relationAfterAgreement(state, offer) } : {}),
      coercionOffers: offersOf(state).map((item) => item.offerId === offer.offerId ? closed : item),
    };
    events.push({ type: "coercionExpired", offerId: offer.offerId,
      proposerFactionId: offer.proposerFactionId, targetFactionId: offer.targetFactionId,
      phase: offerExpired ? "offer" : "agreement" });
  }
  return { ...result, nextState: state, events };
}

export function coercionHostilityError(state: GameState, factionId: FactionId, targetFactionId: FactionId): DomainError | null {
  const active = offersOf(state).find((offer) => offer.status === "accepted"
    && pairKey(offer.proposerFactionId, offer.targetFactionId) === pairKey(factionId, targetFactionId)
    && (offer.expiresAtMonth ?? -1) > absoluteMonth(state.year, state.month));
  return active?.expiresAtMonth === undefined ? null
    : { code: "coercion-hostility-restrained", targetFactionId, untilMonth: active.expiresAtMonth };
}
