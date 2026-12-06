import { absoluteMonth } from "./calendar.js";
import { capturedCityMorale, suppliedCitiesForFaction } from "./economy.js";
import { cityActionError } from "./city-actions.js";
import { reject } from "./command-context.js";
import { adjustFactionReputation, factionReputation } from "./diplomacy.js";
import { MODELING_CONFIG } from "./modeling-config.js";
import { pairKey, relationBetween } from "./relations.js";
import { publicFactionPowerRatio } from "./coercion-contracts.js";
import type { AnnexationOffer, City, CityId, DomainError, FactionId, GameState, General, RngState, StepGameResult, SupportDebt } from "./model.js";

const config = MODELING_CONFIG.diplomacy.annexation;
const offersOf = (state: GameState): readonly AnnexationOffer[] => state.annexationOffers ?? [];

export interface AnnexationOfferPreview {
  readonly available: boolean;
  readonly error?: DomainError;
  readonly powerRatio?: number;
  readonly responseDueMonth?: number;
  readonly cityIds?: readonly CityId[];
  readonly generalCount?: number;
}

function isActiveFaction(state: GameState, factionId: FactionId): boolean {
  return state.factions[factionId]?.capitalCityId != null
    && Object.values(state.cities).some((city) => city.factionId === factionId);
}

function isActiveGeneral(general: General): boolean {
  return general.status === undefined || general.status === "active";
}

function isReadyForDiplomacy(state: GameState): boolean {
  return state.phase === "strategy" && state.battle === null && state.pendingEventId === null
    && state.pendingDecision == null;
}

function diplomacyActionError(state: GameState, factionId: FactionId): DomainError | null {
  const faction = state.factions[factionId];
  if (faction === undefined || !isActiveFaction(state, factionId)) {
    return { code: "annexation-offer-unavailable", reason: "faction" };
  }
  const capital = faction.capitalCityId == null ? undefined : state.cities[faction.capitalCityId];
  if (capital === undefined || capital.factionId !== factionId) {
    return { code: "annexation-offer-unavailable", reason: "references" };
  }
  if (faction.diplomacyUsedThisTurn) return { code: "annexation-offer-unavailable", reason: "diplomacy-action" };
  if (capital?.actionPoints !== undefined && cityActionError(capital, "negotiate") !== null) {
    return { code: "annexation-offer-unavailable", reason: "diplomacy-action" };
  }
  return null;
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

function hasSafeTransferReferences(state: GameState, factionId: FactionId): boolean {
  const faction = state.factions[factionId];
  const capital = faction?.capitalCityId == null ? undefined : state.cities[faction.capitalCityId];
  const cities = Object.values(state.cities).filter((city) => city.factionId === factionId);
  if (faction === undefined || capital === undefined || capital.factionId !== factionId || cities.length === 0) return false;
  const cityIds = new Set(cities.map((city) => city.id));
  for (const general of Object.values(state.generals)) {
    if (general.factionId === factionId && isActiveGeneral(general)
      && (!cityIds.has(general.cityId) || state.cities[general.cityId] === undefined)) return false;
    if (general.capturedByFactionId === factionId
      && (general.status !== "captured" || state.cities[general.cityId] === undefined)) return false;
  }
  for (const city of cities) {
    if (city.adjacentCityIds.some((cityId) => state.cities[cityId] === undefined)) return false;
    if (city.governorGeneralId == null) continue;
    const governor = state.generals[city.governorGeneralId];
    if (governor === undefined || governor.factionId !== factionId || governor.cityId !== city.id || !isActiveGeneral(governor)) {
      return false;
    }
  }
  const ruler = state.generals[faction.rulerGeneralId];
  if (ruler === undefined || ruler.factionId !== factionId || !isActiveGeneral(ruler) || !cityIds.has(ruler.cityId)) return false;
  if (faction.activeAdvisorId != null) {
    const advisor = state.generals[faction.activeAdvisorId];
    if (advisor === undefined || advisor.factionId !== factionId || !isActiveGeneral(advisor) || !cityIds.has(advisor.cityId)) return false;
  }
  if ((faction.keyRetainerIds ?? []).some((generalId) => {
    const retainer = state.generals[generalId];
    return retainer === undefined || retainer.factionId !== factionId || !isActiveGeneral(retainer) || !cityIds.has(retainer.cityId);
  })) return false;
  if ((faction.delegatedCityIds ?? []).some((cityId) => !cityIds.has(cityId))) return false;
  return true;
}

function isIsolated(state: GameState, targetId: FactionId, proposerId: FactionId): boolean {
  const alternatives = externalAlternatives(state, targetId, proposerId);
  return alternatives.allies === 0 && !alternatives.support;
}

function pairHasActiveOffer(state: GameState, left: FactionId, right: FactionId): boolean {
  return offersOf(state).some((offer) => pairKey(offer.proposerFactionId, offer.targetFactionId) === pairKey(left, right)
    && offer.status === "pending");
}

function pairCooldownError(state: GameState, left: FactionId, right: FactionId): DomainError | null {
  const latest = offersOf(state).filter((offer) => pairKey(offer.proposerFactionId, offer.targetFactionId) === pairKey(left, right))
    .reduce<AnnexationOffer | null>((mostRecent, offer) =>
      mostRecent === null || (offer.closedAtMonth ?? -1) > (mostRecent.closedAtMonth ?? -1) ? offer : mostRecent, null);
  const now = absoluteMonth(state.year, state.month);
  return latest?.closedAtMonth !== undefined && now < latest.closedAtMonth + config.pairCooldownMonths
    ? { code: "annexation-offer-unavailable", reason: "cooldown" }
    : null;
}

function requestError(state: GameState, proposerId: FactionId, targetId: FactionId, offerId?: string): DomainError | null {
  if (!isReadyForDiplomacy(state) || state.activeFactionId !== proposerId) {
    return { code: "annexation-offer-unavailable", reason: "phase" };
  }
  if (state.annexationRulesVersion !== 1 || state.campaignRules.strategy !== "realm") {
    return { code: "annexation-offer-unavailable", reason: "rules" };
  }
  if (proposerId === targetId || !isActiveFaction(state, proposerId) || !isActiveFaction(state, targetId)) {
    return { code: "annexation-offer-unavailable", reason: "faction" };
  }
  if (offerId !== undefined && (offerId === "" || offersOf(state).some((offer) => offer.offerId === offerId))) {
    return { code: "annexation-offer-unavailable", reason: "offer-id" };
  }
  if (pairHasActiveOffer(state, proposerId, targetId)) return { code: "annexation-offer-unavailable", reason: "active-offer" };
  const cooldown = pairCooldownError(state, proposerId, targetId);
  if (cooldown !== null) return cooldown;
  if (publicFactionPowerRatio(state, proposerId, targetId) < config.minimumPowerRatio) {
    return { code: "annexation-offer-unavailable", reason: "power" };
  }
  if (!isIsolated(state, targetId, proposerId)) return { code: "annexation-offer-unavailable", reason: "isolation" };
  if (!hasSafeTransferReferences(state, proposerId) || !hasSafeTransferReferences(state, targetId)) {
    return { code: "annexation-offer-unavailable", reason: "references" };
  }
  return diplomacyActionError(state, proposerId);
}

export function previewAnnexationOffer(
  state: GameState,
  proposerFactionId: FactionId,
  targetFactionId: FactionId,
): AnnexationOfferPreview {
  const error = requestError(state, proposerFactionId, targetFactionId);
  if (error !== null) return { available: false, error };
  const cityIds = Object.values(state.cities).filter((city) => city.factionId === targetFactionId).map((city) => city.id).sort();
  const generalCount = Object.values(state.generals).filter((general) =>
    general.factionId === targetFactionId && isActiveGeneral(general)).length;
  return {
    available: true,
    powerRatio: publicFactionPowerRatio(state, proposerFactionId, targetFactionId),
    responseDueMonth: absoluteMonth(state.year, state.month) + config.offerExpiresAfterMonths,
    cityIds,
    generalCount,
  };
}

function acceptanceScore(state: GameState, offer: AnnexationOffer): number {
  const rules = config.acceptance;
  const alternatives = externalAlternatives(state, offer.targetFactionId, offer.proposerFactionId);
  const isolated = alternatives.allies === 0 && !alternatives.support;
  const target = state.factions[offer.targetFactionId];
  const proposer = state.factions[offer.proposerFactionId];
  const relation = relationBetween(state.diplomacy, offer.proposerFactionId, offer.targetFactionId);
  const preferences = target?.diplomaticPreferences ?? [];
  const preferenceScore = preferences.reduce((sum, preference) => sum + rules.preferenceScores[preference], 0);
  const reputationScore = (factionReputation(proposer) - MODELING_CONFIG.diplomacy.reputation.neutral)
    * rules.proposerReputationPerPoint;
  const powerBonus = (offer.powerRatioAtOffer - config.minimumPowerRatio) * rules.powerRatioBonusPerPoint;
  const generals = Object.values(state.generals).filter((general) =>
    general.factionId === offer.targetFactionId && isActiveGeneral(general)).length;
  return Math.max(0, Math.min(100, Math.round(rules.baseScore + powerBonus
    + (isolated ? rules.isolationBonus : 0)
    - (alternatives.allies > 0 ? rules.externalAlliancePenalty : 0)
    - (alternatives.support ? rules.acceptedSupportPenalty : 0)
    + (relation === "hostile" ? -rules.hostileRelationshipPenalty : rules.safeRelationshipBonus)
    + (generals > 0 ? rules.retainedGeneralsBonus : 0)
    + reputationScore + preferenceScore)));
}

export function annexationAcceptanceScore(state: GameState, offer: AnnexationOffer): number {
  return acceptanceScore(state, offer);
}

export function canAcceptAnnexation(state: GameState, targetFactionId: FactionId, offerId: string): boolean {
  if (state.annexationRulesVersion !== 1 || state.campaignRules.strategy !== "realm"
    || !isReadyForDiplomacy(state) || state.phase !== "strategy" || state.activeFactionId !== targetFactionId) return false;
  const offer = offersOf(state).find((item) => item.offerId === offerId);
  if (offer === undefined || offer.status !== "pending" || offer.targetFactionId !== targetFactionId
    || absoluteMonth(state.year, state.month) >= offer.responseDueMonth
    || !isActiveFaction(state, offer.proposerFactionId) || !isActiveFaction(state, targetFactionId)
    || publicFactionPowerRatio(state, offer.proposerFactionId, targetFactionId) < config.minimumPowerRatio
    || !isIsolated(state, targetFactionId, offer.proposerFactionId)
    || !hasSafeTransferReferences(state, offer.proposerFactionId)
    || !hasSafeTransferReferences(state, targetFactionId)) return false;
  return diplomacyActionError(state, targetFactionId) === null;
}

export function requestAnnexation(
  state: GameState,
  offerId: string,
  targetFactionId: FactionId,
  rng: RngState,
): StepGameResult {
  const proposerId = state.activeFactionId;
  const error = requestError(state, proposerId, targetFactionId, offerId);
  if (error !== null) return reject(error);
  const now = absoluteMonth(state.year, state.month);
  const preview = previewAnnexationOffer(state, proposerId, targetFactionId);
  if (!preview.available || preview.powerRatio === undefined || preview.responseDueMonth === undefined) {
    return reject(preview.error ?? { code: "annexation-offer-unavailable", reason: "power" });
  }
  const offer: AnnexationOffer = {
    offerId,
    proposerFactionId: proposerId,
    targetFactionId,
    powerRatioAtOffer: preview.powerRatio,
    requestedAtMonth: now,
    responseDueMonth: preview.responseDueMonth,
    status: "pending",
  };
  const proposer = state.factions[proposerId]!;
  return {
    ok: true,
    nextState: {
      ...state,
      annexationOffers: [...offersOf(state), offer],
      factions: { ...state.factions, [proposerId]: { ...proposer, diplomacyUsedThisTurn: true } },
    },
    nextRng: rng,
    events: [{ type: "annexationOffered", offerId, proposerFactionId: proposerId, targetFactionId,
      powerRatio: preview.powerRatio, responseDueMonth: preview.responseDueMonth }],
  };
}

function appendDebtAfterAnnexation(
  debts: readonly SupportDebt[],
  targetId: FactionId,
  annexerId: FactionId,
): { readonly debts: readonly SupportDebt[]; readonly inherited: number; readonly extinguished: number } {
  const amounts = new Map<string, { debtorFactionId: FactionId; creditorFactionId: FactionId; amount: number }>();
  let inherited = 0;
  let extinguished = 0;
  for (const debt of debts) {
    const debtorFactionId = debt.debtorFactionId === targetId ? annexerId : debt.debtorFactionId;
    const creditorFactionId = debt.creditorFactionId === targetId ? annexerId : debt.creditorFactionId;
    if (debt.debtorFactionId === targetId || debt.creditorFactionId === targetId) {
      if (debtorFactionId === creditorFactionId) {
        extinguished += debt.amount;
        continue;
      }
      inherited += debt.amount;
    }
    if (debtorFactionId === creditorFactionId) continue;
    const key = `${debtorFactionId}\u0000${creditorFactionId}`;
    const previous = amounts.get(key);
    amounts.set(key, { debtorFactionId, creditorFactionId, amount: (previous?.amount ?? 0) + debt.amount });
  }
  const replacement = [...amounts.values()].sort((left, right) => left.debtorFactionId.localeCompare(right.debtorFactionId)
    || left.creditorFactionId.localeCompare(right.creditorFactionId));
  return { debts: replacement, inherited, extinguished };
}

function annexFaction(state: GameState, offer: AnnexationOffer): {
  readonly nextState: GameState;
  readonly capitalCityId: City["id"];
  readonly cityIds: readonly City["id"][];
  readonly goldTransferred: number;
  readonly foodTransferred: number;
  readonly troopsTransferred: number;
  readonly generalsRetained: number;
  readonly captivesTransferred: number;
  readonly supportDebtInherited: number;
  readonly supportDebtExtinguished: number;
  readonly supplyEvents: readonly { readonly type: "citySupplyChanged"; readonly cityId: City["id"];
    readonly factionId: FactionId; readonly isSupplied: boolean }[];
} {
  const annexerId = offer.proposerFactionId;
  const targetId = offer.targetFactionId;
  const annexer = state.factions[annexerId]!;
  const target = state.factions[targetId]!;
  const capitalCityId = target.capitalCityId!;
  const targetCities = Object.values(state.cities).filter((city) => city.factionId === targetId).sort((left, right) => left.id.localeCompare(right.id));
  const cityIds = targetCities.map((city) => city.id);
  const goldTransferred = target.gold;
  const foodTransferred = target.food;
  const troopsTransferred = targetCities.reduce((sum, city) => sum + city.troops, 0);
  const activeGeneralIds = Object.values(state.generals).filter((general) =>
    general.factionId === targetId && isActiveGeneral(general)).map((general) => general.id);
  const captives = Object.values(state.generals).filter((general) =>
    general.status === "captured" && general.capturedByFactionId === targetId);
  const debts = appendDebtAfterAnnexation(state.supportDebts ?? [], targetId, annexerId);
  const now = absoluteMonth(state.year, state.month);
  const acceptedOffer: AnnexationOffer = {
    ...offer,
    status: "accepted",
    acceptedAtMonth: now,
    closedAtMonth: now,
    closeReason: "annexation-accepted",
  };
  const cities = { ...state.cities };
  const resetSpecialization = state.campaignRules.strategy === "realm" && (state.realmEconomyRulesVersion ?? 0) >= 4;
  for (const city of targetCities) {
    cities[city.id] = {
      ...city,
      factionId: annexerId,
      morale: capturedCityMorale(state, city),
      delegationPolicy: null,
      actedThisTurn: true,
      ...(city.actionPoints === undefined ? {} : { actionPoints: 0, actionHistoryThisTurn: [] }),
      ...(resetSpecialization ? {
        specialization: "royalGovernance" as const,
        specializationPinned: false,
        pendingSpecialization: undefined,
        specializationChangeMonth: undefined,
      } : {}),
    };
  }
  const generals = { ...state.generals };
  for (const generalId of activeGeneralIds) {
    const general = generals[generalId]!;
    generals[generalId] = { ...general, factionId: annexerId, actedThisTurn: true };
  }
  for (const captive of captives) {
    generals[captive.id] = { ...captive, capturedByFactionId: annexerId };
  }
  const { courtDirective: _courtDirective, diplomacyRetryAfter: _diplomacyRetryAfter, ...historicalTarget } = target;
  const factions = {
    ...state.factions,
    [annexerId]: adjustFactionReputation({
      ...annexer,
      gold: annexer.gold + goldTransferred,
      food: annexer.food + foodTransferred,
    }, 0, config.aggressionOnSuccess),
    [targetId]: {
      ...historicalTarget,
      capitalCityId: null,
      gold: 0,
      food: 0,
      delegatedCityIds: [],
      activeAdvisorId: null,
      keyRetainerIds: [],
      diplomacyUsedThisTurn: true,
    },
  };
  const preSupplyState: GameState = {
    ...state,
    factions,
    cities,
    generals,
    diplomacy: state.diplomacy.filter((relation) => relation.factionA !== targetId && relation.factionB !== targetId),
    supportDebts: debts.debts,
    annexationOffers: offersOf(state).map((candidate) => candidate.offerId === offer.offerId ? acceptedOffer : candidate),
  };
  const annexerCities = Object.values(cities).filter((city) => city.factionId === annexerId);
  const supplied = suppliedCitiesForFaction(preSupplyState, annexerId, annexerCities);
  const finalCities = { ...cities };
  const supplyEvents = [] as { type: "citySupplyChanged"; cityId: City["id"]; factionId: FactionId; isSupplied: boolean }[];
  for (const city of annexerCities) {
    const isSupplied = supplied.has(city.id);
    if (isSupplied === city.isSupplied) continue;
    finalCities[city.id] = { ...city, isSupplied };
    supplyEvents.push({ type: "citySupplyChanged", cityId: city.id, factionId: annexerId, isSupplied });
  }
  return {
    nextState: { ...preSupplyState, cities: finalCities },
    capitalCityId,
    cityIds,
    goldTransferred,
    foodTransferred,
    troopsTransferred,
    generalsRetained: activeGeneralIds.length,
    captivesTransferred: captives.length,
    supportDebtInherited: debts.inherited,
    supportDebtExtinguished: debts.extinguished,
    supplyEvents,
  };
}

export function respondAnnexation(
  state: GameState,
  offerId: string,
  response: "accept" | "reject",
  rng: RngState,
): StepGameResult {
  const offer = offersOf(state).find((item) => item.offerId === offerId);
  if (offer === undefined) return reject({ code: "annexation-offer-unavailable", reason: "offer-id" });
  if (offer.status !== "pending") return reject({ code: "annexation-offer-state", offerId, status: offer.status });
  const targetId = offer.targetFactionId;
  if (!isReadyForDiplomacy(state)) return reject({ code: "annexation-offer-unavailable", reason: "safety" });
  if (state.activeFactionId !== targetId) return reject({ code: "annexation-offer-unavailable", reason: "phase" });
  if (absoluteMonth(state.year, state.month) >= offer.responseDueMonth) {
    return reject({ code: "annexation-offer-unavailable", reason: "response-expired" });
  }
  if (response === "reject") {
    const now = absoluteMonth(state.year, state.month);
    const closed: AnnexationOffer = { ...offer, status: "rejected", closedAtMonth: now, closeReason: "rejected" };
    return {
      ok: true,
      nextState: { ...state, annexationOffers: offersOf(state).map((item) => item.offerId === offerId ? closed : item) },
      nextRng: rng,
      events: [{ type: "annexationRejected", offerId, proposerFactionId: offer.proposerFactionId, targetFactionId: targetId }],
    };
  }
  if (!canAcceptAnnexation(state, targetId, offerId)) {
    return reject({ code: "annexation-offer-unavailable", reason: "safety" });
  }

  const transfer = annexFaction(state, offer);
  return {
    ok: true,
    nextState: transfer.nextState,
    nextRng: rng,
    events: [
      { type: "annexationAccepted", offerId, proposerFactionId: offer.proposerFactionId, targetFactionId: targetId,
        capitalCityId: transfer.capitalCityId, cityIds: transfer.cityIds, goldTransferred: transfer.goldTransferred,
        foodTransferred: transfer.foodTransferred, troopsTransferred: transfer.troopsTransferred,
        generalsRetained: transfer.generalsRetained, captivesTransferred: transfer.captivesTransferred,
        supportDebtInherited: transfer.supportDebtInherited, supportDebtExtinguished: transfer.supportDebtExtinguished },
      ...transfer.supplyEvents,
    ],
  };
}

export function reconcileAnnexationOffers(result: StepGameResult): StepGameResult {
  if (!result.ok || result.nextState.annexationRulesVersion !== 1 || result.nextState.annexationOffers === undefined) return result;
  let state = result.nextState;
  const events = [...result.events];
  const now = absoluteMonth(state.year, state.month);
  for (const offer of offersOf(state)) {
    if (offer.status !== "pending") continue;
    const alive = isActiveFaction(state, offer.proposerFactionId) && isActiveFaction(state, offer.targetFactionId);
    if (!alive) {
      const closed = { ...offer, status: "cancelled" as const, closedAtMonth: now, closeReason: "faction-eliminated" as const };
      state = { ...state, annexationOffers: offersOf(state).map((item) => item.offerId === offer.offerId ? closed : item) };
      events.push({ type: "annexationCancelled", offerId: offer.offerId, proposerFactionId: offer.proposerFactionId,
        targetFactionId: offer.targetFactionId, reason: "faction-eliminated" });
      continue;
    }
    if (now >= offer.responseDueMonth) {
      const expired = { ...offer, status: "expired" as const, closedAtMonth: now, closeReason: "offer-expired" as const };
      state = { ...state, annexationOffers: offersOf(state).map((item) => item.offerId === offer.offerId ? expired : item) };
      events.push({ type: "annexationExpired", offerId: offer.offerId, proposerFactionId: offer.proposerFactionId,
        targetFactionId: offer.targetFactionId });
      continue;
    }
    if (publicFactionPowerRatio(state, offer.proposerFactionId, offer.targetFactionId) < config.minimumPowerRatio
      || !isIsolated(state, offer.targetFactionId, offer.proposerFactionId)
      || !hasSafeTransferReferences(state, offer.proposerFactionId)
      || !hasSafeTransferReferences(state, offer.targetFactionId)) {
      const closed = { ...offer, status: "cancelled" as const, closedAtMonth: now, closeReason: "eligibility-lost" as const };
      state = { ...state, annexationOffers: offersOf(state).map((item) => item.offerId === offer.offerId ? closed : item) };
      events.push({ type: "annexationCancelled", offerId: offer.offerId, proposerFactionId: offer.proposerFactionId,
        targetFactionId: offer.targetFactionId, reason: "eligibility-lost" });
    }
  }
  return events.length === result.events.length ? result : { ...result, nextState: state, events };
}
