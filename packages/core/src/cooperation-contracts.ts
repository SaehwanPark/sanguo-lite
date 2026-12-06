import { adjustFactionReputation } from "./diplomacy.js";
import { absoluteMonth } from "./calendar.js";
import { relationBetween } from "./relations.js";
import { cityActionError } from "./city-actions.js";
import { reject } from "./command-context.js";
import { COOPERATION_CONFIG } from "./cooperation-config.js";
import { sharedAntiHegemonyCoalition } from "./anti-hegemony-contracts.js";
import type { CityId, CooperationOperation, DomainError, GameCommand, GameState, FactionId, RngState, StepGameResult } from "./model.js";

const operationsOf = (state: GameState): readonly CooperationOperation[] => state.cooperationOperations ?? [];
const currentMonth = (state: GameState): number => absoluteMonth(state.year, state.month);
const activeStatuses = new Set<CooperationOperation["status"]>(["pending", "accepted"]);

function activeFaction(state: GameState, factionId: FactionId): boolean {
  return state.factions[factionId]?.capitalCityId != null
    && Object.values(state.cities).some((city) => city.factionId === factionId);
}

function legalMarchesTo(state: GameState, commands: readonly GameCommand[], targetFactionId: FactionId, exceptCityId?: CityId) {
  return commands.filter((command): command is Extract<GameCommand, { type: "march" }> => command.type === "march"
    && command.targetCityId !== exceptCityId && state.cities[command.targetCityId]?.factionId === targetFactionId);
}

function preferredTargetCity(marches: readonly Extract<GameCommand, { type: "march" }>[]): CityId | undefined {
  return [...marches].sort((left, right) => right.troops - left.troops
    || left.targetCityId.localeCompare(right.targetCityId)
    || left.sourceCityId.localeCompare(right.sourceCityId))[0]?.targetCityId;
}

function operationError(
  state: GameState,
  requesterId: FactionId,
  providerId: FactionId,
  targetId: FactionId,
  requesterTargetCityId: CityId,
  requesterCommands: readonly GameCommand[],
  providerCommands: readonly GameCommand[],
  antiHegemonyCoalitionId?: string,
): DomainError | null {
  if (state.cooperationRulesVersion !== 1) return { code: "cooperation-request-unavailable", reason: "rules" };
  if (state.phase !== "strategy" || state.activeFactionId !== requesterId) return { code: "cooperation-request-unavailable", reason: "phase" };
  if (requesterId === providerId || requesterId === targetId || providerId === targetId
    || !activeFaction(state, requesterId) || !activeFaction(state, providerId) || !activeFaction(state, targetId)) {
    return { code: "cooperation-request-unavailable", reason: "faction" };
  }
  if (relationBetween(state.diplomacy, requesterId, providerId) !== "allied"
    || relationBetween(state.diplomacy, requesterId, targetId) !== "hostile"
    || relationBetween(state.diplomacy, providerId, targetId) !== "hostile") {
    return { code: "cooperation-request-unavailable", reason: "relationship" };
  }
  const provider = state.factions[providerId]!;
  const providerCapital = provider.capitalCityId == null ? undefined : state.cities[provider.capitalCityId];
  if (provider.diplomacyUsedThisTurn || (providerCapital?.actionPoints !== undefined
    && cityActionError(providerCapital, "negotiate") !== null)) {
    return { code: "cooperation-request-unavailable", reason: "diplomacy-action" };
  }
  const requesterFront = legalMarchesTo(state, requesterCommands, targetId);
  const providerFront = legalMarchesTo(state, providerCommands, targetId, requesterTargetCityId);
  if (!requesterFront.some((march) => march.targetCityId === requesterTargetCityId) || providerFront.length === 0) {
    return { code: "cooperation-request-unavailable", reason: "front" };
  }
  const existing = operationsOf(state).find((operation) => activeStatuses.has(operation.status)
    && [operation.requesterFactionId, operation.providerFactionId].some((id) => id === requesterId || id === providerId));
  if (existing !== undefined) return { code: "cooperation-request-unavailable", reason: "active-operation" };
  if (operationsOf(state).some((operation) => activeStatuses.has(operation.status)
    && operation.antiHegemonyCoalitionId !== undefined && operation.targetFactionId === targetId
    && (antiHegemonyCoalitionId === undefined || operation.antiHegemonyCoalitionId === antiHegemonyCoalitionId))) {
    return { code: "cooperation-request-unavailable", reason: "active-operation" };
  }
  const requester = state.factions[requesterId]!;
  if (requester.diplomacyUsedThisTurn) return { code: "cooperation-request-unavailable", reason: "diplomacy-action" };
  if (requester.gold < COOPERATION_CONFIG.requestGoldCost) {
    return { code: "insufficient-gold", required: COOPERATION_CONFIG.requestGoldCost, available: requester.gold };
  }
  return null;
}

export function requestCooperation(
  state: GameState,
  operationId: string,
  providerId: FactionId,
  targetId: FactionId,
  requesterTargetCityId: CityId,
  rng: RngState,
  requesterCommands: readonly GameCommand[],
  providerCommands: readonly GameCommand[],
): StepGameResult {
  const existingId = operationsOf(state).find((operation) => operation.operationId === operationId);
  if (existingId !== undefined) {
    const same = existingId.requesterFactionId === state.activeFactionId
      && existingId.providerFactionId === providerId && existingId.targetFactionId === targetId
      && existingId.requesterTargetCityId === requesterTargetCityId;
    return same ? { ok: true, nextState: state, nextRng: rng, events: [] }
      : reject({ code: "cooperation-operation-id-conflict", operationId });
  }
  if (operationId.length === 0 || operationId.length > 128) {
    return reject({ code: "cooperation-request-unavailable", reason: "operation-id" });
  }
  const requesterId = state.activeFactionId;
  const coalition = sharedAntiHegemonyCoalition(state, requesterId, providerId, targetId);
  const error = operationError(state, requesterId, providerId, targetId, requesterTargetCityId,
    requesterCommands, providerCommands, coalition?.coalitionId);
  if (error !== null) return reject(error);
  const month = currentMonth(state);
  const operation: CooperationOperation = {
    operationId, requesterFactionId: requesterId, providerFactionId: providerId, targetFactionId: targetId,
    requesterTargetCityId, status: "pending", requestedAtMonth: month,
    ...(coalition === undefined ? {} : { antiHegemonyCoalitionId: coalition.coalitionId }),
    expiresAtMonth: month + COOPERATION_CONFIG.expiresAfterMonths,
  };
  const requester = state.factions[requesterId]!;
  return {
    ok: true, nextRng: rng,
    nextState: {
      ...state,
      cooperationOperations: [...operationsOf(state), operation],
      factions: { ...state.factions, [requesterId]: {
        ...requester, gold: requester.gold - COOPERATION_CONFIG.requestGoldCost, diplomacyUsedThisTurn: true,
      } },
    },
    events: [{ type: "cooperationRequested", operationId, requesterFactionId: requesterId,
      providerFactionId: providerId, targetFactionId: targetId, requesterTargetCityId, expiresAtMonth: operation.expiresAtMonth }],
  };
}

export function canAcceptCooperation(
  state: GameState,
  providerId: FactionId,
  operationId: string,
  providerCommands: readonly GameCommand[],
): boolean {
  const operation = operationsOf(state).find((candidate) => candidate.operationId === operationId);
  const provider = state.factions[providerId];
  const capital = provider?.capitalCityId == null ? undefined : state.cities[provider.capitalCityId];
  // The requester has already spent its diplomacy action; its actual march is checked again when it executes.
  return state.cooperationRulesVersion === 1 && operation?.status === "pending"
    && operation.providerFactionId === providerId && state.phase === "strategy" && state.activeFactionId === providerId
    && currentMonth(state) < operation.expiresAtMonth
    && relationBetween(state.diplomacy, operation.requesterFactionId, providerId) === "allied"
    && relationBetween(state.diplomacy, providerId, operation.targetFactionId) === "hostile"
    && state.cities[operation.requesterTargetCityId]?.factionId === operation.targetFactionId
    && activeFaction(state, operation.requesterFactionId) && activeFaction(state, providerId) && activeFaction(state, operation.targetFactionId)
    && provider !== undefined && !provider.diplomacyUsedThisTurn
    && (capital?.actionPoints === undefined || cityActionError(capital, "negotiate") === null)
    && preferredTargetCity(legalMarchesTo(state, providerCommands, operation.targetFactionId, operation.requesterTargetCityId)) !== undefined
    && !operationsOf(state).some((candidate) => candidate.operationId !== operationId && activeStatuses.has(candidate.status)
      && [candidate.requesterFactionId, candidate.providerFactionId].some((id) => id === providerId));
}

export function respondCooperation(
  state: GameState,
  operationId: string,
  response: "accept" | "reject",
  rng: RngState,
  providerCommands: readonly GameCommand[],
): StepGameResult {
  const operation = operationsOf(state).find((candidate) => candidate.operationId === operationId);
  if (operation === undefined) return reject({ code: "cooperation-operation-unavailable", operationId });
  if (operation.status !== "pending") return reject({ code: "cooperation-operation-state", operationId, status: operation.status });
  if (state.activeFactionId !== operation.providerFactionId || state.phase !== "strategy"
    || currentMonth(state) >= operation.expiresAtMonth) {
    return reject({ code: "cooperation-operation-unavailable", operationId });
  }
  const provider = state.factions[operation.providerFactionId];
  if (provider === undefined) return reject({ code: "cooperation-request-unavailable", reason: "faction" });
  const month = currentMonth(state);
  if (response === "reject") {
    const reputationCost = COOPERATION_CONFIG.rejectionReputationCost;
    const rejected: CooperationOperation = { ...operation, status: "rejected", closeReason: "rejected", closedAtMonth: month };
    return { ok: true, nextRng: rng, nextState: {
      ...state,
      cooperationOperations: operationsOf(state).map((item) => item.operationId === operationId ? rejected : item),
      factions: { ...state.factions, [provider.id]: { ...adjustFactionReputation(provider, -reputationCost), diplomacyUsedThisTurn: true } },
    }, events: [{ type: "cooperationRejected", operationId, requesterFactionId: operation.requesterFactionId,
      providerFactionId: operation.providerFactionId, reputationCost }] };
  }
  if (provider.diplomacyUsedThisTurn) return reject({ code: "cooperation-request-unavailable", reason: "diplomacy-action" });
  if (!canAcceptCooperation(state, operation.providerFactionId, operationId, providerCommands)) {
    return reject({ code: "cooperation-request-unavailable", reason: "front" });
  }
  const targetCityId = preferredTargetCity(
    legalMarchesTo(state, providerCommands, operation.targetFactionId, operation.requesterTargetCityId));
  if (targetCityId === undefined) return reject({ code: "cooperation-request-unavailable", reason: "front" });
  const accepted = { ...operation, status: "accepted" as const, providerTargetCityId: targetCityId };
  return { ok: true, nextRng: rng, nextState: {
    ...state,
    cooperationOperations: operationsOf(state).map((item) => item.operationId === operationId ? accepted : item),
    factions: { ...state.factions, [provider.id]: { ...provider, diplomacyUsedThisTurn: true } },
  }, events: [{ type: "cooperationAccepted", operationId, requesterFactionId: operation.requesterFactionId,
    providerFactionId: operation.providerFactionId, providerTargetCityId: targetCityId }] };
}

export function cancelCooperation(state: GameState, operationId: string, rng: RngState): StepGameResult {
  const operation = operationsOf(state).find((candidate) => candidate.operationId === operationId);
  if (operation === undefined) return reject({ code: "cooperation-operation-unavailable", operationId });
  if (operation.status !== "pending" && operation.status !== "accepted") {
    return reject({ code: "cooperation-operation-state", operationId, status: operation.status });
  }
  if (state.activeFactionId !== operation.requesterFactionId || state.phase !== "strategy") {
    return reject({ code: "cooperation-operation-unavailable", operationId });
  }
  const cancelled = { ...operation, status: "cancelled" as const, closeReason: "requester-cancelled" as const, closedAtMonth: currentMonth(state) };
  return { ok: true, nextRng: rng, nextState: { ...state,
    cooperationOperations: operationsOf(state).map((item) => item.operationId === operationId ? cancelled : item),
  }, events: [{ type: "cooperationCancelled", operationId, requesterFactionId: operation.requesterFactionId,
    providerFactionId: operation.providerFactionId, reason: "requester-cancelled" }] };
}

export function chooseCooperationMarch(
  state: GameState,
  factionId: FactionId,
  legalCommands: readonly GameCommand[],
): Extract<GameCommand, { type: "march" }> | null {
  const operation = operationsOf(state).find((candidate) => candidate.status === "accepted"
    && currentMonth(state) < candidate.expiresAtMonth
    && (candidate.requesterFactionId === factionId || candidate.providerFactionId === factionId)
    && (candidate.requesterFactionId === factionId ? candidate.requesterBattleId === undefined : candidate.providerBattleId === undefined));
  if (operation === undefined) return null;
  const targetCityId = operation.requesterFactionId === factionId ? operation.requesterTargetCityId : operation.providerTargetCityId;
  if (targetCityId === undefined || state.cities[targetCityId]?.factionId !== operation.targetFactionId) return null;
  return legalCommands.filter((command): command is Extract<GameCommand, { type: "march" }> => command.type === "march"
    && command.targetCityId === targetCityId).sort((left, right) => right.troops - left.troops
      || left.sourceCityId.localeCompare(right.sourceCityId) || left.generalId.localeCompare(right.generalId))[0] ?? null;
}

function closeForRelationshipLoss(
  state: GameState,
  operation: CooperationOperation,
): "relationship-lost" | "faction-eliminated" | undefined {
  if (!activeFaction(state, operation.requesterFactionId) || !activeFaction(state, operation.providerFactionId)
    || !activeFaction(state, operation.targetFactionId)) return "faction-eliminated";
  if (relationBetween(state.diplomacy, operation.requesterFactionId, operation.providerFactionId) !== "allied"
    || relationBetween(state.diplomacy, operation.requesterFactionId, operation.targetFactionId) !== "hostile"
    || relationBetween(state.diplomacy, operation.providerFactionId, operation.targetFactionId) !== "hostile") return "relationship-lost";
  if (state.cities[operation.requesterTargetCityId]?.factionId !== operation.targetFactionId
    || (operation.providerTargetCityId !== undefined
      && state.cities[operation.providerTargetCityId]?.factionId !== operation.targetFactionId)) return "relationship-lost";
  return undefined;
}

/** Records only real, successful march starts on two distinct cities of their shared hostile target. */
export function reconcileCooperationOperations(result: StepGameResult): StepGameResult {
  if (!result.ok || result.nextState.cooperationRulesVersion !== 1 || result.nextState.cooperationOperations === undefined) return result;
  let state = result.nextState;
  const events = [...result.events];
  const month = currentMonth(state);
  for (const event of result.events) {
    if (event.type !== "battleStarted") continue;
    for (const operation of operationsOf(state)) {
      if (operation.status !== "accepted" || month >= operation.expiresAtMonth || event.defenderFactionId !== operation.targetFactionId) continue;
      const requesterMatch = event.attackerFactionId === operation.requesterFactionId
        && event.targetCityId === operation.requesterTargetCityId && operation.requesterBattleId === undefined;
      const providerMatch = event.attackerFactionId === operation.providerFactionId
        && event.targetCityId === operation.providerTargetCityId && operation.providerBattleId === undefined;
      if (!requesterMatch && !providerMatch) continue;
      const replacement = requesterMatch ? { ...operation, requesterBattleId: event.battleId } : { ...operation, providerBattleId: event.battleId };
      state = { ...state, cooperationOperations: operationsOf(state).map((item) => item.operationId === operation.operationId ? replacement : item) };
      if (replacement.requesterBattleId !== undefined && replacement.providerBattleId !== undefined) {
        const fulfilled = { ...replacement, status: "fulfilled" as const, closedAtMonth: month };
        state = { ...state, cooperationOperations: operationsOf(state).map((item) => item.operationId === operation.operationId ? fulfilled : item) };
        events.push({ type: "cooperationFulfilled", operationId: operation.operationId,
          requesterFactionId: operation.requesterFactionId, providerFactionId: operation.providerFactionId,
          targetFactionId: operation.targetFactionId, requesterBattleId: fulfilled.requesterBattleId!, providerBattleId: fulfilled.providerBattleId! });
      }
    }
  }
  for (const operation of operationsOf(state)) {
    if (!activeStatuses.has(operation.status)) continue;
    const relationshipReason = closeForRelationshipLoss(state, operation);
    if (relationshipReason !== undefined) {
      const cancelled = { ...operation, status: "cancelled" as const, closeReason: relationshipReason, closedAtMonth: month };
      state = { ...state, cooperationOperations: operationsOf(state).map((item) => item.operationId === operation.operationId ? cancelled : item) };
      events.push({ type: "cooperationCancelled", operationId: operation.operationId,
        requesterFactionId: operation.requesterFactionId, providerFactionId: operation.providerFactionId, reason: relationshipReason });
      continue;
    }
    if (month < operation.expiresAtMonth) continue;
    const missingFactionIds = operation.status === "accepted"
      ? [operation.requesterBattleId === undefined ? operation.requesterFactionId : undefined,
        operation.providerBattleId === undefined ? operation.providerFactionId : undefined].filter((id): id is FactionId => id !== undefined)
      : [];
    const expired = { ...operation, status: "expired" as const, closeReason: "expired" as const, closedAtMonth: month };
    const factions = { ...state.factions };
    for (const factionId of missingFactionIds) {
      const faction = factions[factionId];
      if (faction !== undefined) factions[factionId] = adjustFactionReputation(faction, -COOPERATION_CONFIG.brokenPromiseReputationCost);
    }
    state = { ...state, cooperationOperations: operationsOf(state).map((item) => item.operationId === operation.operationId ? expired : item), factions };
    events.push({ type: "cooperationExpired", operationId: operation.operationId,
      requesterFactionId: operation.requesterFactionId, providerFactionId: operation.providerFactionId, missingFactionIds });
  }
  return { ...result, nextState: state, events };
}
