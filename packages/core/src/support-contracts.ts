import { absoluteMonth } from "./calendar.js";
import { adjustFactionReputation, factionBorderDistance, factionReputation } from "./diplomacy.js";
import { relationBetween } from "./relations.js";
import { SUPPORT_CONTRACT_CONFIG, supportValue } from "./support-contract-config.js";
import { INTRIGUE_CONFIG } from "./intrigue-config.js";
import { cityActionError } from "./city-actions.js";
import type {
  DomainError,
  FactionId,
  GameState,
  RngState,
  StepGameResult,
  SupportContract,
  SupportDebt,
} from "./model.js";
import { reject } from "./command-context.js";

type SupportAmounts = { readonly gold: number; readonly food: number };

export interface SupportRequestPreview {
  readonly available: boolean;
  readonly error?: DomainError;
  readonly expiresAtMonth?: number;
  readonly debtAfterFulfilment?: number;
  readonly debtLimit?: number;
  readonly strategicGoldCost?: number;
}

const contractsOf = (state: GameState): readonly SupportContract[] => state.supportContracts ?? [];
const debtsOf = (state: GameState): readonly SupportDebt[] => state.supportDebts ?? [];

function currentMonth(state: GameState): number {
  return absoluteMonth(state.year, state.month);
}

function isActiveFaction(state: GameState, factionId: FactionId): boolean {
  const faction = state.factions[factionId];
  return faction !== undefined && faction.capitalCityId !== null
    && Object.values(state.cities).some((city) => city.factionId === factionId);
}

export function supportRelationshipEligible(state: GameState, requesterId: FactionId, providerId: FactionId): boolean {
  if (requesterId === providerId || !isActiveFaction(state, requesterId) || !isActiveFaction(state, providerId)) return false;
  const relation = relationBetween(state.diplomacy, requesterId, providerId);
  if (relation === "hostile") return false;
  return relation === "allied"
    || factionBorderDistance(state, requesterId, providerId) <= SUPPORT_CONTRACT_CONFIG.neutralMaximumBorderDistance;
}

export function supportDebtBetween(state: GameState, debtorId: FactionId, creditorId: FactionId): number {
  return debtsOf(state).find((debt) => debt.debtorFactionId === debtorId && debt.creditorFactionId === creditorId)?.amount ?? 0;
}

function hasActiveContractForPair(state: GameState, requesterId: FactionId, providerId: FactionId): boolean {
  return contractsOf(state).some((contract) =>
    (contract.requesterFactionId === requesterId && contract.providerFactionId === providerId
      || contract.requesterFactionId === providerId && contract.providerFactionId === requesterId)
      && (contract.status === "pending" || contract.status === "accepted"));
}

function pairCooldownError(state: GameState, requesterId: FactionId, providerId: FactionId): DomainError | null {
  const now = currentMonth(state);
  const latest = contractsOf(state)
    .filter((contract) => (contract.requesterFactionId === requesterId && contract.providerFactionId === providerId)
      || (contract.requesterFactionId === providerId && contract.providerFactionId === requesterId))
    .reduce<SupportContract | null>((mostRecent, contract) =>
      mostRecent === null || (contract.closedAtMonth ?? -1) > (mostRecent.closedAtMonth ?? -1) ? contract : mostRecent, null);
  if (latest?.closedAtMonth === undefined) return null;
  const duration = latest.status === "fulfilled"
    ? SUPPORT_CONTRACT_CONFIG.fulfilmentCooldownMonths
    : SUPPORT_CONTRACT_CONFIG.rejectionCooldownMonths;
  return now < latest.closedAtMonth + duration
    ? { code: "support-request-unavailable", reason: "cooldown" }
    : null;
}

function activeContractError(state: GameState, requesterId: FactionId, providerId: FactionId): DomainError | null {
  return hasActiveContractForPair(state, requesterId, providerId)
    ? { code: "support-request-unavailable", reason: "active-contract" }
    : null;
}

function validAmounts(amounts: SupportAmounts): boolean {
  return Number.isInteger(amounts.gold) && Number.isInteger(amounts.food)
    && amounts.gold >= 0 && amounts.food >= 0
    && amounts.gold <= SUPPORT_CONTRACT_CONFIG.maxGold
    && amounts.food <= SUPPORT_CONTRACT_CONFIG.maxFood
    && (amounts.gold > 0 || amounts.food > 0);
}

function projectedDebtAfterFulfilment(state: GameState, requesterId: FactionId, providerId: FactionId, amounts: SupportAmounts): number {
  const incomingDebt = supportDebtBetween(state, requesterId, providerId);
  const reverseDebt = supportDebtBetween(state, providerId, requesterId);
  return Math.max(0, incomingDebt + supportValue(amounts.gold, amounts.food) - reverseDebt);
}

function diplomacyActionError(state: GameState, factionId: FactionId): DomainError | null {
  const faction = state.factions[factionId];
  if (faction === undefined || !isActiveFaction(state, factionId)) {
    return { code: "support-request-unavailable", reason: "faction" };
  }
  if (faction.diplomacyUsedThisTurn) return { code: "support-request-unavailable", reason: "diplomacy-action" };
  const capital = faction.capitalCityId == null ? undefined : state.cities[faction.capitalCityId];
  const actionError = capital?.actionPoints === undefined ? null : cityActionError(capital, "negotiate");
  if (actionError !== null) return { code: "support-request-unavailable", reason: "diplomacy-action" };
  return null;
}

export function previewSupportRequest(
  state: GameState,
  requesterId: FactionId,
  providerId: FactionId,
  amounts: SupportAmounts,
  strategicTargetFactionId?: FactionId,
): SupportRequestPreview {
  const fail = (error: DomainError): SupportRequestPreview => ({ available: false, error });
  if (state.phase !== "strategy" || state.activeFactionId !== requesterId) {
    return fail({ code: "support-request-unavailable", reason: "phase" });
  }
  if (state.supportContractsRulesVersion !== 1) return fail({ code: "support-request-unavailable", reason: "rules" });
  if (!isActiveFaction(state, requesterId) || !isActiveFaction(state, providerId) || requesterId === providerId) {
    return fail({ code: "support-request-unavailable", reason: "faction" });
  }
  if (!supportRelationshipEligible(state, requesterId, providerId)) {
    return fail({ code: "support-request-unavailable", reason: "relationship" });
  }
  if (strategicTargetFactionId !== undefined) {
    if (state.intrigueRulesVersion !== 1 || strategicTargetFactionId === requesterId || strategicTargetFactionId === providerId
      || !isActiveFaction(state, strategicTargetFactionId)
      || relationBetween(state.diplomacy, requesterId, strategicTargetFactionId) !== "hostile"
      || relationBetween(state.diplomacy, providerId, strategicTargetFactionId) !== "hostile") {
      return fail({ code: "support-request-unavailable", reason: "strategic-target" });
    }
    const requester = state.factions[requesterId]!;
    if (requester.gold < INTRIGUE_CONFIG.rivalSupportGoldCost) {
      return fail({ code: "insufficient-gold", required: INTRIGUE_CONFIG.rivalSupportGoldCost, available: requester.gold });
    }
  }
  if (!validAmounts(amounts)) return fail({ code: "support-request-unavailable", reason: "amount" });
  const existing = activeContractError(state, requesterId, providerId);
  if (existing !== null) return fail(existing);
  const cooldown = pairCooldownError(state, requesterId, providerId);
  if (cooldown !== null) return fail(cooldown);
  const action = diplomacyActionError(state, requesterId);
  if (action !== null) return fail(action);
  const debtAfterFulfilment = projectedDebtAfterFulfilment(state, requesterId, providerId, amounts);
  if (debtAfterFulfilment > SUPPORT_CONTRACT_CONFIG.debtLimit) {
    return fail({ code: "support-request-unavailable", reason: "debt-limit" });
  }
  return {
    available: true,
    expiresAtMonth: currentMonth(state) + SUPPORT_CONTRACT_CONFIG.expiresAfterMonths,
    debtAfterFulfilment,
    debtLimit: SUPPORT_CONTRACT_CONFIG.debtLimit,
    ...(strategicTargetFactionId === undefined ? {} : { strategicGoldCost: INTRIGUE_CONFIG.rivalSupportGoldCost }),
  };
}

export function canAcceptSupport(state: GameState, providerId: FactionId, requestId: string): boolean {
  if (state.supportContractsRulesVersion !== 1) return false;
  const contract = contractsOf(state).find((candidate) => candidate.requestId === requestId);
  if (contract === undefined || contract.status !== "pending" || contract.providerFactionId !== providerId
    || state.phase !== "strategy" || state.activeFactionId !== providerId
    || currentMonth(state) >= contract.expiresAtMonth
    || !supportRelationshipEligible(state, contract.requesterFactionId, providerId)
    || diplomacyActionError(state, providerId) !== null) return false;
  const provider = state.factions[providerId]!;
  return provider.gold >= contract.gold && provider.food >= contract.food
    && projectedDebtAfterFulfilment(state, contract.requesterFactionId, providerId, contract) <= SUPPORT_CONTRACT_CONFIG.debtLimit;
}

export function canFulfillSupport(state: GameState, providerId: FactionId, requestId: string): boolean {
  if (state.supportContractsRulesVersion !== 1) return false;
  const contract = contractsOf(state).find((candidate) => candidate.requestId === requestId);
  if (contract === undefined || contract.status !== "accepted" || contract.providerFactionId !== providerId
    || state.phase !== "strategy" || state.activeFactionId !== providerId
    || currentMonth(state) >= contract.expiresAtMonth
    || !supportRelationshipEligible(state, contract.requesterFactionId, providerId)) return false;
  const provider = state.factions[providerId]!;
  return provider.gold >= contract.gold && provider.food >= contract.food;
}

function markDiplomacyUsed(state: GameState, factionId: FactionId): GameState {
  const faction = state.factions[factionId]!;
  return { ...state, factions: { ...state.factions, [factionId]: { ...faction, diplomacyUsedThisTurn: true } } };
}

function replaceContract(state: GameState, replacement: SupportContract): GameState {
  return {
    ...state,
    supportContracts: contractsOf(state).map((contract) => contract.requestId === replacement.requestId ? replacement : contract),
  };
}

export function requestSupport(
  state: GameState,
  requestId: string,
  providerId: FactionId,
  amounts: SupportAmounts,
  rng: RngState,
  strategicTargetFactionId?: FactionId,
): StepGameResult {
  const sameId = contractsOf(state).find((contract) => contract.requestId === requestId);
  if (sameId !== undefined) {
    const samePayload = sameId.providerFactionId === providerId && sameId.gold === amounts.gold && sameId.food === amounts.food
      && sameId.strategicTargetFactionId === strategicTargetFactionId;
    return samePayload ? { ok: true, nextState: state, nextRng: rng, events: [] }
      : reject({ code: "support-request-id-conflict", requestId });
  }
  if (typeof requestId !== "string" || requestId.trim().length === 0 || requestId.length > 128) {
    return reject({ code: "support-request-unavailable", reason: "request-id" });
  }
  const preview = previewSupportRequest(state, state.activeFactionId, providerId, amounts, strategicTargetFactionId);
  if (!preview.available) return reject(preview.error!);
  const contract: SupportContract = {
    requestId,
    requesterFactionId: state.activeFactionId,
    providerFactionId: providerId,
    ...(strategicTargetFactionId === undefined ? {} : { strategicTargetFactionId }),
    gold: amounts.gold,
    food: amounts.food,
    status: "pending",
    requestedAtMonth: currentMonth(state),
    expiresAtMonth: preview.expiresAtMonth!,
  };
  const requester = state.factions[state.activeFactionId]!;
  const requestState = {
    ...state,
    supportContracts: [...contractsOf(state), contract],
    ...(strategicTargetFactionId === undefined ? {} : { factions: { ...state.factions,
      [requester.id]: { ...requester, gold: requester.gold - INTRIGUE_CONFIG.rivalSupportGoldCost } } }),
  };
  const nextState = markDiplomacyUsed(requestState, state.activeFactionId);
  return {
    ok: true,
    nextState,
    nextRng: rng,
    events: [{ type: "supportRequested", requestId, requesterFactionId: contract.requesterFactionId,
      providerFactionId: contract.providerFactionId, gold: contract.gold, food: contract.food, expiresAtMonth: contract.expiresAtMonth,
      ...(strategicTargetFactionId === undefined ? {} : {
        strategicTargetFactionId, goldSpent: INTRIGUE_CONFIG.rivalSupportGoldCost,
      }) }],
  };
}

function rejectionCost(state: GameState, contract: SupportContract): number {
  const provider = state.factions[contract.providerFactionId]!;
  if (provider.gold < contract.gold || provider.food < contract.food) return 0;
  const base = relationBetween(state.diplomacy, contract.providerFactionId, contract.requesterFactionId) === "allied"
    ? SUPPORT_CONTRACT_CONFIG.rejectionReputationCost.allied
    : SUPPORT_CONTRACT_CONFIG.rejectionReputationCost.neutral;
  const reserves = Math.max(1, provider.gold + Math.ceil(provider.food / SUPPORT_CONTRACT_CONFIG.foodDebtValueDivisor));
  return base + (supportValue(contract.gold, contract.food) / reserves <= SUPPORT_CONTRACT_CONFIG.rejectionReputationCost.smallRequestReserveRatio
    ? SUPPORT_CONTRACT_CONFIG.rejectionReputationCost.smallRequestBonus : 0);
}

export function respondSupport(
  state: GameState,
  requestId: string,
  response: "accept" | "reject",
  rng: RngState,
): StepGameResult {
  const contract = contractsOf(state).find((candidate) => candidate.requestId === requestId);
  if (contract === undefined) return reject({ code: "support-contract-unavailable", requestId });
  if (contract.status !== "pending") return reject({ code: "support-contract-state", requestId, status: contract.status });
  if (contract.providerFactionId !== state.activeFactionId || state.phase !== "strategy") {
    return reject({ code: "support-request-unavailable", reason: "phase" });
  }
  if (currentMonth(state) >= contract.expiresAtMonth) return reject({ code: "support-contract-state", requestId, status: "expired" });
  if (!supportRelationshipEligible(state, contract.requesterFactionId, contract.providerFactionId)) {
    return reject({ code: "support-request-unavailable", reason: "relationship" });
  }

  if (response === "accept") {
    if (!canAcceptSupport(state, contract.providerFactionId, requestId)) {
      const provider = state.factions[contract.providerFactionId]!;
      return provider.diplomacyUsedThisTurn
        ? reject({ code: "support-request-unavailable", reason: "diplomacy-action" })
        : provider.gold < contract.gold || provider.food < contract.food
          ? reject({ code: "support-transfer-unaffordable", requestId, goldAvailable: provider.gold, foodAvailable: provider.food })
          : reject({ code: "support-request-unavailable", reason: "debt-limit" });
    }
    const accepted: SupportContract = { ...contract, status: "accepted", acceptedAtMonth: currentMonth(state) };
    return {
      ok: true,
      nextState: markDiplomacyUsed(replaceContract(state, accepted), contract.providerFactionId),
      nextRng: rng,
      events: [{ type: "supportAccepted", requestId, requesterFactionId: contract.requesterFactionId, providerFactionId: contract.providerFactionId }],
    };
  }

  const cost = rejectionCost(state, contract);
  const provider = state.factions[contract.providerFactionId]!;
  const rejected: SupportContract = { ...contract, status: "rejected", closedAtMonth: currentMonth(state) };
  return {
    ok: true,
    nextState: cost === 0 ? replaceContract(state, rejected) : {
      ...replaceContract(state, rejected),
      factions: { ...state.factions, [provider.id]: adjustFactionReputation(provider, -cost) },
    },
    nextRng: rng,
      events: [{ type: "supportRejected", requestId, requesterFactionId: contract.requesterFactionId,
        providerFactionId: provider.id, reputationCost: cost }],
  };
}

function setDebt(
  debts: readonly SupportDebt[],
  debtorFactionId: FactionId,
  creditorFactionId: FactionId,
  amount: number,
): readonly SupportDebt[] {
  const rest = debts.filter((debt) => !(debt.debtorFactionId === debtorFactionId && debt.creditorFactionId === creditorFactionId));
  return amount > 0 ? [...rest, { debtorFactionId, creditorFactionId, amount }] : rest;
}

export function fulfillSupport(state: GameState, requestId: string, rng: RngState): StepGameResult {
  const contract = contractsOf(state).find((candidate) => candidate.requestId === requestId);
  if (contract === undefined) return reject({ code: "support-contract-unavailable", requestId });
  if (contract.status !== "accepted") return reject({ code: "support-contract-state", requestId, status: contract.status });
  if (contract.providerFactionId !== state.activeFactionId || state.phase !== "strategy") {
    return reject({ code: "support-request-unavailable", reason: "phase" });
  }
  if (currentMonth(state) >= contract.expiresAtMonth) return reject({ code: "support-contract-state", requestId, status: "expired" });
  if (!supportRelationshipEligible(state, contract.requesterFactionId, contract.providerFactionId)) {
    return reject({ code: "support-request-unavailable", reason: "relationship" });
  }
  const provider = state.factions[contract.providerFactionId]!;
  const requester = state.factions[contract.requesterFactionId]!;
  if (provider.gold < contract.gold || provider.food < contract.food) {
    return reject({ code: "support-transfer-unaffordable", requestId, goldAvailable: provider.gold, foodAvailable: provider.food });
  }

  const units = supportValue(contract.gold, contract.food);
  const debtorBefore = supportDebtBetween(state, requester.id, provider.id);
  const reverseBefore = supportDebtBetween(state, provider.id, requester.id);
  const debtRepaid = Math.min(units, reverseBefore);
  const debtAdded = units - debtRepaid;
  const debts = setDebt(setDebt(debtsOf(state), provider.id, requester.id, reverseBefore - debtRepaid),
    requester.id, provider.id, debtorBefore + debtAdded);
  const fulfilled: SupportContract = { ...contract, status: "fulfilled", closedAtMonth: currentMonth(state) };
  const nextState = replaceContract(state, fulfilled);
  const providerNext = adjustFactionReputation({ ...provider, gold: provider.gold - contract.gold, food: provider.food - contract.food }, 1);
  const requesterNext = { ...requester, gold: requester.gold + contract.gold, food: requester.food + contract.food };
  return {
    ok: true,
    nextState: {
      ...nextState,
      supportDebts: debts,
      factions: { ...state.factions, [provider.id]: providerNext, [requester.id]: requesterNext },
    },
    nextRng: rng,
    events: [{ type: "supportFulfilled", requestId, providerFactionId: provider.id, requesterFactionId: requester.id,
      gold: contract.gold, food: contract.food, debtRepaid, debtAdded }],
  };
}

export function cancelSupport(state: GameState, requestId: string, rng: RngState): StepGameResult {
  const contract = contractsOf(state).find((candidate) => candidate.requestId === requestId);
  if (contract === undefined) return reject({ code: "support-contract-unavailable", requestId });
  if (contract.status !== "pending" && contract.status !== "accepted") {
    return reject({ code: "support-contract-state", requestId, status: contract.status });
  }
  if (contract.requesterFactionId !== state.activeFactionId || state.phase !== "strategy") {
    return reject({ code: "support-request-unavailable", reason: "phase" });
  }
  const cancelled: SupportContract = { ...contract, status: "cancelled", closedAtMonth: currentMonth(state), cancelReason: "requester-cancelled" };
  return {
    ok: true,
    nextState: replaceContract(state, cancelled),
    nextRng: rng,
    events: [{ type: "supportCancelled", requestId, requesterFactionId: contract.requesterFactionId,
      providerFactionId: contract.providerFactionId, reason: "requester-cancelled" }],
  };
}

function withoutContractPenalty(state: GameState, contract: SupportContract, status: "expired" | "cancelled", reason: "relationship-lost" | "faction-eliminated"): GameState {
  const closedAtMonth = currentMonth(state);
  const replacement: SupportContract = {
    ...contract,
    status,
    closedAtMonth,
    ...(status === "cancelled" ? { cancelReason: reason } : {}),
  };
  return replaceContract(state, replacement);
}

/** Closes contracts after a successful command so relationship, elimination, and month-boundary changes are immediate. */
export function reconcileSupportContracts(result: StepGameResult): StepGameResult {
  if (!result.ok || result.nextState.supportContractsRulesVersion !== 1
    || result.nextState.supportContracts === undefined || result.nextState.supportContracts.length === 0) return result;
  let state = result.nextState;
  const events = [...result.events];
  for (const contract of state.supportContracts ?? []) {
    if (contract.status !== "pending" && contract.status !== "accepted") continue;
    const requesterAlive = isActiveFaction(state, contract.requesterFactionId);
    const providerAlive = isActiveFaction(state, contract.providerFactionId);
    if (!requesterAlive || !providerAlive) {
      state = withoutContractPenalty(state, contract, "cancelled", "faction-eliminated");
      events.push({ type: "supportCancelled", requestId: contract.requestId,
        requesterFactionId: contract.requesterFactionId, providerFactionId: contract.providerFactionId,
        reason: "faction-eliminated" });
      continue;
    }
    if (!supportRelationshipEligible(state, contract.requesterFactionId, contract.providerFactionId)) {
      state = withoutContractPenalty(state, contract, "cancelled", "relationship-lost");
      events.push({ type: "supportCancelled", requestId: contract.requestId,
        requesterFactionId: contract.requesterFactionId, providerFactionId: contract.providerFactionId,
        reason: "relationship-lost" });
      continue;
    }
    if (currentMonth(state) >= contract.expiresAtMonth) {
      const provider = state.factions[contract.providerFactionId]!;
      const cost = contract.status === "accepted" ? SUPPORT_CONTRACT_CONFIG.brokenPromiseReputationCost : 0;
      state = withoutContractPenalty(state, contract, "expired", "relationship-lost");
      if (cost > 0) {
        state = { ...state, factions: { ...state.factions, [provider.id]: adjustFactionReputation(provider, -cost) } };
      }
      events.push({ type: "supportExpired", requestId: contract.requestId,
        requesterFactionId: contract.requesterFactionId, providerFactionId: contract.providerFactionId, reputationCost: cost });
    }
  }
  return { ...result, nextState: state, events };
}

export function supportRejectionReputation(state: GameState, contract: SupportContract): number {
  return rejectionCost(state, contract);
}

export function supportReputation(faction: GameState["factions"][string] | undefined): number {
  return factionReputation(faction);
}
