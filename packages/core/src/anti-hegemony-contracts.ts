import { absoluteMonth } from "./calendar.js";
import { cityActionError } from "./city-actions.js";
import { reject } from "./command-context.js";
import { factionBorderDistance, evaluateFactionThreat, factionReputation } from "./diplomacy.js";
import type {
  AntiHegemonyCoalition,
  AntiHegemonyInvitation,
  AntiHegemonyRenewal,
  DomainEvent,
  DomainError,
  FactionId,
  GameCommand,
  GameState,
  RngState,
  StepGameResult,
} from "./model.js";
import { ANTI_HEGEMONY_CONFIG as config } from "./anti-hegemony-config.js";

const coalitionsOf = (state: GameState): readonly AntiHegemonyCoalition[] => state.antiHegemonyCoalitions ?? [];
const invitationsOf = (state: GameState): readonly AntiHegemonyInvitation[] => state.antiHegemonyInvitations ?? [];
const renewalsOf = (state: GameState): readonly AntiHegemonyRenewal[] => state.antiHegemonyRenewals ?? [];
const cooldownsOf = (state: GameState) => state.antiHegemonyCooldowns ?? [];
const currentMonth = (state: GameState): number => absoluteMonth(state.year, state.month);
const pendingInvitations = (state: GameState) => invitationsOf(state).filter((invitation) => invitation.status === "pending");
const activeRenewals = (state: GameState) => renewalsOf(state).filter((renewal) => renewal.status === "pending");

function activeFaction(state: GameState, factionId: FactionId): boolean {
  return state.factions[factionId]?.capitalCityId != null
    && Object.values(state.cities).some((city) => city.factionId === factionId);
}

function hasDiplomacyAction(state: GameState, factionId: FactionId): boolean {
  const faction = state.factions[factionId];
  if (faction === undefined || faction.capitalCityId == null || faction.diplomacyUsedThisTurn) return false;
  const capital = state.cities[faction.capitalCityId];
  return capital?.actionPoints === undefined || cityActionError(capital, "negotiate") === null;
}

function activeCoalition(state: GameState, coalitionId: string): AntiHegemonyCoalition | undefined {
  if (state.antiHegemonyRulesVersion !== 1) return undefined;
  const month = currentMonth(state);
  return coalitionsOf(state).find((coalition) => coalition.coalitionId === coalitionId
    && coalition.status === "active" && month < coalition.expiresAtMonth);
}

export function activeAntiHegemonyCoalitionForTarget(
  state: GameState,
  targetFactionId: FactionId,
): AntiHegemonyCoalition | undefined {
  if (state.antiHegemonyRulesVersion !== 1) return undefined;
  const month = currentMonth(state);
  return coalitionsOf(state).find((coalition) => coalition.targetFactionId === targetFactionId
    && coalition.status === "active" && month < coalition.expiresAtMonth);
}

export function sharedAntiHegemonyCoalition(
  state: GameState,
  leftFactionId: FactionId,
  rightFactionId: FactionId,
  targetFactionId: FactionId,
): AntiHegemonyCoalition | undefined {
  return activeAntiHegemonyCoalitionForTarget(state, targetFactionId)?.memberFactionIds.includes(leftFactionId)
    && activeAntiHegemonyCoalitionForTarget(state, targetFactionId)?.memberFactionIds.includes(rightFactionId)
    ? activeAntiHegemonyCoalitionForTarget(state, targetFactionId) : undefined;
}

export function isAntiHegemonyNonAggressionActive(
  state: GameState,
  leftFactionId: FactionId,
  rightFactionId: FactionId,
): boolean {
  return state.antiHegemonyRulesVersion === 1 && coalitionsOf(state).some((coalition) => coalition.status === "active"
    && currentMonth(state) < coalition.expiresAtMonth
    && coalition.memberFactionIds.includes(leftFactionId) && coalition.memberFactionIds.includes(rightFactionId));
}

function factionEligibility(state: GameState, factionId: FactionId, targetFactionId: FactionId): "faction" | "target" | "threat" | "distance" | null {
  if (factionId === targetFactionId || !activeFaction(state, factionId)) return "faction";
  if (!activeFaction(state, targetFactionId)) return "target";
  if (evaluateFactionThreat(state, factionId, targetFactionId).score < config.hegemonThreshold) return "threat";
  if (factionBorderDistance(state, factionId, targetFactionId) > config.maximumTargetDistanceHops) return "distance";
  return null;
}

function membersNonHostile(state: GameState, members: readonly FactionId[]): boolean {
  return members.every((left, index) => members.slice(index + 1).every((right) => {
    const relation = state.diplomacy.find((item) => (item.factionA === left && item.factionB === right)
      || (item.factionA === right && item.factionB === left));
    // A live truce returns to hostility at expiry, so it cannot be hidden under this contract.
    return relation?.status !== "hostile" && !(relation?.status === "neutral" && relation.expiresAtMonth !== null);
  }));
}

function activeCoalitionForFaction(state: GameState, factionId: FactionId): AntiHegemonyCoalition | undefined {
  return coalitionsOf(state).find((coalition) => coalition.status === "active"
    && currentMonth(state) < coalition.expiresAtMonth && coalition.memberFactionIds.includes(factionId));
}

function invitationEligibility(
  state: GameState,
  proposerFactionId: FactionId,
  inviteeFactionId: FactionId,
  targetFactionId: FactionId,
  coalitionId: string,
  invitationId?: string,
  checkAction = true,
): DomainError | null {
  if (state.antiHegemonyRulesVersion !== 1) return { code: "anti-hegemony-contract-unavailable", reason: "rules" };
  if (state.campaignRules.strategy !== "realm" || state.phase !== "strategy") {
    return { code: "anti-hegemony-contract-unavailable", reason: "phase" };
  }
  if (proposerFactionId === inviteeFactionId || proposerFactionId === targetFactionId || inviteeFactionId === targetFactionId
    || !activeFaction(state, proposerFactionId) || !activeFaction(state, inviteeFactionId)) {
    return { code: "anti-hegemony-contract-unavailable", reason: "faction" };
  }
  if (state.factions[targetFactionId]?.capitalCityId == null) {
    return { code: "anti-hegemony-contract-unavailable", reason: "target" };
  }
  if (checkAction && state.activeFactionId !== proposerFactionId) {
    return { code: "anti-hegemony-contract-unavailable", reason: "phase" };
  }
  if (checkAction && !hasDiplomacyAction(state, proposerFactionId)) {
    return { code: "anti-hegemony-contract-unavailable", reason: "diplomacy-action" };
  }
  for (const factionId of [proposerFactionId, inviteeFactionId]) {
    const reason = factionEligibility(state, factionId, targetFactionId);
    if (reason !== null) return { code: "anti-hegemony-contract-unavailable", reason };
  }

  const targetCoalition = activeAntiHegemonyCoalitionForTarget(state, targetFactionId);
  if ((targetCoalition === undefined && coalitionsOf(state).some((coalition) => coalition.status === "active"
    && currentMonth(state) < coalition.expiresAtMonth && coalition.coalitionId === coalitionId))
    || (targetCoalition !== undefined && targetCoalition.coalitionId !== coalitionId)) {
    return { code: "anti-hegemony-contract-unavailable", reason: "active-coalition" };
  }
  const coalition = targetCoalition?.coalitionId === coalitionId ? targetCoalition : undefined;
  if (coalition !== undefined && !coalition.memberFactionIds.includes(proposerFactionId)) {
    return { code: "anti-hegemony-contract-unavailable", reason: "membership" };
  }
  if (coalition === undefined && activeCoalitionForFaction(state, proposerFactionId) !== undefined) {
    return { code: "anti-hegemony-contract-unavailable", reason: "active-coalition" };
  }
  if (activeCoalitionForFaction(state, inviteeFactionId) !== undefined) {
    return { code: "anti-hegemony-contract-unavailable", reason: "active-coalition" };
  }
  const currentMembers = coalition?.memberFactionIds ?? [proposerFactionId];
  if (currentMembers.includes(inviteeFactionId)) {
    return { code: "anti-hegemony-contract-unavailable", reason: "membership" };
  }
  if (!membersNonHostile(state, [...currentMembers, inviteeFactionId])) {
    return { code: "anti-hegemony-contract-unavailable", reason: "relationship" };
  }
  if (pendingInvitations(state).some((item) => item.inviteeFactionId === inviteeFactionId && item.targetFactionId === targetFactionId
    && item.invitationId !== invitationId)) {
    return { code: "anti-hegemony-contract-unavailable", reason: "active-invitation" };
  }
  const now = currentMonth(state);
  const recentClose = cooldownsOf(state).some((item) => item.factionId === inviteeFactionId
    && item.targetFactionId === targetFactionId && now < item.expiresAtMonth)
    || invitationsOf(state).some((item) => item.inviteeFactionId === inviteeFactionId
      && item.targetFactionId === targetFactionId && item.status !== "pending"
      && item.closedAtMonth !== undefined && now < item.closedAtMonth + config.cooldownMonths);
  if (recentClose) return { code: "anti-hegemony-contract-unavailable", reason: "cooldown" };
  if (invitationId !== undefined && (invitationId.length === 0 || invitationId.length > 128)) {
    return { code: "anti-hegemony-contract-unavailable", reason: "invitation-id" };
  }
  return null;
}

export function previewAntiHegemonyInvitation(
  state: GameState,
  proposerFactionId: FactionId,
  inviteeFactionId: FactionId,
  targetFactionId: FactionId,
): { readonly available: true; readonly proposerThreat: number; readonly inviteeThreat: number; readonly acceptanceScore: number }
  | { readonly available: false; readonly error: DomainError } {
  const existing = activeAntiHegemonyCoalitionForTarget(state, targetFactionId);
  const coalitionId = existing?.coalitionId ?? `anti-hegemony-preview-${targetFactionId}`;
  const error = invitationEligibility(state, proposerFactionId, inviteeFactionId, targetFactionId, coalitionId, undefined, false);
  if (error !== null) return { available: false, error };
  return {
    available: true,
    proposerThreat: evaluateFactionThreat(state, proposerFactionId, targetFactionId).score,
    inviteeThreat: evaluateFactionThreat(state, inviteeFactionId, targetFactionId).score,
    acceptanceScore: antiHegemonyAcceptanceScore(state, inviteeFactionId, targetFactionId, proposerFactionId),
  };
}

export function antiHegemonyAcceptanceScore(
  state: GameState,
  inviteeFactionId: FactionId,
  targetFactionId: FactionId,
  proposerFactionId: FactionId,
): number {
  const threat = evaluateFactionThreat(state, inviteeFactionId, targetFactionId).score;
  const proposerTrust = factionReputation(state.factions[proposerFactionId]);
  const targetAggression = state.factions[targetFactionId]?.recentAggression ?? 0;
  const trustWeight = proposerTrust - 60;
  return Math.max(10, Math.min(90, Math.round(45 + (threat - config.hegemonThreshold) * 1.15
    + trustWeight * 0.35 + targetAggression * 1.5)));
}

export function canAcceptAntiHegemonyInvitation(state: GameState, invitationId: string): boolean {
  const invitation = invitationsOf(state).find((item) => item.invitationId === invitationId);
  if (invitation === undefined || invitation.status !== "pending" || state.activeFactionId !== invitation.inviteeFactionId
    || state.phase !== "strategy" || currentMonth(state) >= invitation.responseDueMonth
    || !hasDiplomacyAction(state, invitation.inviteeFactionId)) return false;
  return invitationEligibility(state, invitation.proposerFactionId, invitation.inviteeFactionId,
    invitation.targetFactionId, invitation.coalitionId, invitationId, false) === null;
}

export function inviteAntiHegemony(
  state: GameState,
  invitationId: string,
  inviteeFactionId: FactionId,
  targetFactionId: FactionId,
  rng: RngState,
): StepGameResult {
  const proposerFactionId = state.activeFactionId;
  const existingId = invitationsOf(state).find((item) => item.invitationId === invitationId);
  if (existingId !== undefined) {
    const same = existingId.proposerFactionId === proposerFactionId && existingId.inviteeFactionId === inviteeFactionId
      && existingId.targetFactionId === targetFactionId;
    return same ? { ok: true, nextState: state, nextRng: rng, events: [] }
      : reject({ code: "anti-hegemony-contract-unavailable", reason: "invitation-id" });
  }
  const coalition = activeAntiHegemonyCoalitionForTarget(state, targetFactionId);
  const coalitionId = coalition?.coalitionId ?? `anti-hegemony-${invitationId}`;
  const error = invitationEligibility(state, proposerFactionId, inviteeFactionId, targetFactionId, coalitionId, invitationId);
  if (error !== null) return reject(error);
  const month = currentMonth(state);
  const invitation: AntiHegemonyInvitation = {
    invitationId, coalitionId, proposerFactionId, inviteeFactionId, targetFactionId,
    requestedAtMonth: month, responseDueMonth: month + config.invitationExpiresAfterMonths, status: "pending",
  };
  return {
    ok: true, nextRng: rng,
    nextState: { ...state,
      antiHegemonyInvitations: [...invitationsOf(state), invitation],
      factions: { ...state.factions, [proposerFactionId]: { ...state.factions[proposerFactionId]!, diplomacyUsedThisTurn: true } },
    },
    events: [{ type: "antiHegemonyInvitationSent", invitationId, coalitionId, proposerFactionId, inviteeFactionId,
      targetFactionId, responseDueMonth: invitation.responseDueMonth }],
  };
}

export function respondAntiHegemonyInvitation(
  state: GameState,
  invitationId: string,
  response: "accept" | "reject",
  rng: RngState,
): StepGameResult {
  if (state.antiHegemonyRulesVersion !== 1) return reject({ code: "anti-hegemony-contract-unavailable", reason: "rules" });
  const invitation = invitationsOf(state).find((item) => item.invitationId === invitationId);
  if (invitation === undefined) return reject({ code: "anti-hegemony-contract-unavailable", reason: "invitation-id" });
  if (invitation.status !== "pending") return reject({ code: "anti-hegemony-contract-state", contractId: invitationId, status: invitation.status });
  if (state.activeFactionId !== invitation.inviteeFactionId || state.phase !== "strategy"
    || currentMonth(state) >= invitation.responseDueMonth) {
    return reject({ code: "anti-hegemony-contract-unavailable", reason: "response-expired" });
  }
  const now = currentMonth(state);
  if (response === "reject") {
    const closed = { ...invitation, status: "rejected" as const, closedAtMonth: now, closeReason: "rejected" as const };
    return { ok: true, nextRng: rng, nextState: { ...state,
      antiHegemonyInvitations: invitationsOf(state).map((item) => item.invitationId === invitationId ? closed : item),
    }, events: [{ type: "antiHegemonyInvitationRejected", invitationId, proposerFactionId: invitation.proposerFactionId,
      inviteeFactionId: invitation.inviteeFactionId, targetFactionId: invitation.targetFactionId }] };
  }
  if (!hasDiplomacyAction(state, invitation.inviteeFactionId)) {
    return reject({ code: "anti-hegemony-contract-unavailable", reason: "diplomacy-action" });
  }
  const error = invitationEligibility(state, invitation.proposerFactionId, invitation.inviteeFactionId,
    invitation.targetFactionId, invitation.coalitionId, invitationId, false);
  if (error !== null) return reject(error);
  const coalition = activeAntiHegemonyCoalitionForTarget(state, invitation.targetFactionId);
  const created = coalition === undefined;
  const expiresAtMonth = coalition?.expiresAtMonth ?? now + config.coalitionDurationMonths;
  const nextCoalition: AntiHegemonyCoalition = coalition === undefined
    ? { coalitionId: invitation.coalitionId, leaderFactionId: invitation.proposerFactionId,
      targetFactionId: invitation.targetFactionId, memberFactionIds: [invitation.proposerFactionId, invitation.inviteeFactionId],
      formedAtMonth: now, expiresAtMonth, status: "active" }
    : { ...coalition, memberFactionIds: [...coalition.memberFactionIds, invitation.inviteeFactionId] };
  const closed = { ...invitation, status: "accepted" as const, closedAtMonth: now };
  return { ok: true, nextRng: rng, nextState: {
    ...state,
    antiHegemonyCoalitions: created ? [...coalitionsOf(state), nextCoalition]
      : coalitionsOf(state).map((item) => item.coalitionId === coalition.coalitionId ? nextCoalition : item),
    antiHegemonyInvitations: invitationsOf(state).map((item) => item.invitationId === invitationId ? closed : item),
    factions: { ...state.factions, [invitation.inviteeFactionId]: {
      ...state.factions[invitation.inviteeFactionId]!, diplomacyUsedThisTurn: true,
    } },
  }, events: [{ type: "antiHegemonyInvitationAccepted", invitationId, coalitionId: nextCoalition.coalitionId,
    leaderFactionId: nextCoalition.leaderFactionId, inviteeFactionId: invitation.inviteeFactionId,
    targetFactionId: invitation.targetFactionId, expiresAtMonth, formed: created }] };
}

export function leaveAntiHegemonyCoalition(state: GameState, coalitionId: string, rng: RngState): StepGameResult {
  if (state.antiHegemonyRulesVersion !== 1) return reject({ code: "anti-hegemony-contract-unavailable", reason: "rules" });
  const coalition = activeCoalition(state, coalitionId);
  if (coalition === undefined) return reject({ code: "anti-hegemony-contract-unavailable", reason: "coalition" });
  const factionId = state.activeFactionId;
  if (!coalition.memberFactionIds.includes(factionId)) return reject({ code: "anti-hegemony-contract-unavailable", reason: "membership" });
  if (state.phase !== "strategy") return reject({ code: "anti-hegemony-contract-unavailable", reason: "phase" });
  if (!hasDiplomacyAction(state, factionId)) return reject({ code: "anti-hegemony-contract-unavailable", reason: "diplomacy-action" });
  const members = coalition.memberFactionIds.filter((member) => member !== factionId);
  const dissolved = members.length < 2;
  const leaderFactionId = coalition.leaderFactionId === factionId ? members[0] ?? factionId : coalition.leaderFactionId;
  const month = currentMonth(state);
  const replacement: AntiHegemonyCoalition = dissolved
    ? { ...coalition, status: "dissolved", closedAtMonth: month, closeReason: "too-few-members", memberFactionIds: members }
    : { ...coalition, leaderFactionId, memberFactionIds: members };
  const events: DomainEvent[] = [{ type: "antiHegemonyMemberLeft", coalitionId, factionId, leaderFactionId, dissolved }];
  if (dissolved) events.push({ type: "antiHegemonyCoalitionClosed" as const, coalitionId,
    targetFactionId: coalition.targetFactionId, reason: "too-few-members" as const });
  return { ok: true, nextRng: rng, nextState: { ...state,
    antiHegemonyCoalitions: coalitionsOf(state).map((item) => item.coalitionId === coalitionId ? replacement : item),
    antiHegemonyCooldowns: [...cooldownsOf(state), { factionId, targetFactionId: coalition.targetFactionId,
      expiresAtMonth: month + config.cooldownMonths }],
    factions: { ...state.factions, [factionId]: { ...state.factions[factionId]!, diplomacyUsedThisTurn: true } },
  }, events };
}

export function canProposeAntiHegemonyRenewal(state: GameState, coalitionId: string): boolean {
  if (state.antiHegemonyRulesVersion !== 1) return false;
  const coalition = activeCoalition(state, coalitionId);
  return coalition !== undefined && coalition.leaderFactionId === state.activeFactionId
    && state.phase === "strategy" && hasDiplomacyAction(state, state.activeFactionId)
    && coalition.expiresAtMonth - currentMonth(state) <= config.renewalWindowMonths
    && !activeRenewals(state).some((renewal) => renewal.coalitionId === coalitionId);
}

export function proposeAntiHegemonyRenewal(
  state: GameState,
  renewalId: string,
  coalitionId: string,
  rng: RngState,
): StepGameResult {
  if (state.antiHegemonyRulesVersion !== 1) return reject({ code: "anti-hegemony-contract-unavailable", reason: "rules" });
  if (state.phase !== "strategy") return reject({ code: "anti-hegemony-contract-unavailable", reason: "phase" });
  const coalition = activeCoalition(state, coalitionId);
  if (coalition === undefined) return reject({ code: "anti-hegemony-contract-unavailable", reason: "coalition" });
  if (coalition.leaderFactionId !== state.activeFactionId
    || !canProposeAntiHegemonyRenewal(state, coalitionId)) {
    return reject({ code: "anti-hegemony-contract-unavailable", reason: "renewal" });
  }
  if (renewalId.length === 0 || renewalId.length > 128 || renewalsOf(state).some((item) => item.renewalId === renewalId)) {
    return reject({ code: "anti-hegemony-contract-unavailable", reason: "renewal" });
  }
  const month = currentMonth(state);
  const renewal: AntiHegemonyRenewal = {
    renewalId, coalitionId, proposerFactionId: state.activeFactionId,
    requiredFactionIds: [...coalition.memberFactionIds], acceptedByFactionIds: [state.activeFactionId],
    proposedAtMonth: month, responseDueMonth: Math.min(month + config.invitationExpiresAfterMonths, coalition.expiresAtMonth),
    status: "pending",
  };
  return { ok: true, nextRng: rng, nextState: { ...state,
    antiHegemonyRenewals: [...renewalsOf(state), renewal],
    factions: { ...state.factions, [state.activeFactionId]: { ...state.factions[state.activeFactionId]!, diplomacyUsedThisTurn: true } },
  }, events: [{ type: "antiHegemonyRenewalProposed", renewalId, coalitionId,
    proposerFactionId: state.activeFactionId, requiredFactionIds: renewal.requiredFactionIds,
    responseDueMonth: renewal.responseDueMonth }] };
}

export function respondAntiHegemonyRenewal(
  state: GameState,
  renewalId: string,
  response: "accept" | "reject",
  rng: RngState,
): StepGameResult {
  if (state.antiHegemonyRulesVersion !== 1) return reject({ code: "anti-hegemony-contract-unavailable", reason: "rules" });
  const renewal = renewalsOf(state).find((item) => item.renewalId === renewalId);
  if (renewal === undefined) return reject({ code: "anti-hegemony-contract-unavailable", reason: "renewal" });
  if (renewal.status !== "pending") return reject({ code: "anti-hegemony-contract-state", contractId: renewalId, status: renewal.status });
  const coalition = activeCoalition(state, renewal.coalitionId);
  const factionId = state.activeFactionId;
  if (state.phase !== "strategy" || coalition === undefined || currentMonth(state) >= renewal.responseDueMonth
    || !renewal.requiredFactionIds.includes(factionId) || !coalition.memberFactionIds.includes(factionId)) {
    return reject({ code: "anti-hegemony-contract-unavailable", reason: "renewal" });
  }
  const now = currentMonth(state);
  if (response === "reject") {
    const closed = { ...renewal, status: "rejected" as const, closedAtMonth: now };
    return { ok: true, nextRng: rng, nextState: { ...state,
      antiHegemonyRenewals: renewalsOf(state).map((item) => item.renewalId === renewalId ? closed : item),
    }, events: [{ type: "antiHegemonyRenewalRejected", renewalId, coalitionId: renewal.coalitionId, factionId }] };
  }
  if (!hasDiplomacyAction(state, factionId)) {
    return reject({ code: "anti-hegemony-contract-unavailable", reason: "diplomacy-action" });
  }
  const acceptedByFactionIds = renewal.acceptedByFactionIds.includes(factionId)
    ? renewal.acceptedByFactionIds : [...renewal.acceptedByFactionIds, factionId];
  const unanimous = renewal.requiredFactionIds.every((required) => acceptedByFactionIds.includes(required));
  const acceptedRenewal = unanimous ? { ...renewal, acceptedByFactionIds, status: "accepted" as const, closedAtMonth: now }
    : { ...renewal, acceptedByFactionIds };
  const expiresAtMonth = now + config.coalitionDurationMonths;
  return { ok: true, nextRng: rng, nextState: {
    ...state,
    antiHegemonyRenewals: renewalsOf(state).map((item) => item.renewalId === renewalId ? acceptedRenewal : item),
    ...(unanimous ? { antiHegemonyCoalitions: coalitionsOf(state).map((item) => item.coalitionId === coalition.coalitionId
      ? { ...item, expiresAtMonth } : item) } : {}),
    factions: { ...state.factions, [factionId]: { ...state.factions[factionId]!, diplomacyUsedThisTurn: true } },
  }, events: unanimous ? [{ type: "antiHegemonyRenewalAccepted", renewalId, coalitionId: renewal.coalitionId, expiresAtMonth }] : [] };
}

export function reconcileAntiHegemonyContracts(result: StepGameResult): StepGameResult {
  if (!result.ok || result.nextState.antiHegemonyRulesVersion !== 1) return result;
  let state = result.nextState;
  const events = [...result.events];
  const month = currentMonth(state);
  for (const coalition of coalitionsOf(state)) {
    if (coalition.status !== "active") continue;
    let reason: AntiHegemonyCoalition["closeReason"];
    if (month >= coalition.expiresAtMonth) reason = "expired";
    else if (!activeFaction(state, coalition.targetFactionId)) reason = "target-eliminated";
    else if (!activeFaction(state, coalition.leaderFactionId)) reason = "leader-eliminated";
    if (reason !== undefined) {
      const closed: AntiHegemonyCoalition = { ...coalition, status: reason === "expired" ? "expired" : "dissolved",
        closedAtMonth: month, closeReason: reason };
      state = { ...state, antiHegemonyCoalitions: coalitionsOf(state).map((item) => item.coalitionId === coalition.coalitionId ? closed : item) };
      if (reason === "expired") state = { ...state, antiHegemonyCooldowns: [...cooldownsOf(state),
        ...coalition.memberFactionIds.filter((factionId) => activeFaction(state, factionId)).map((factionId) => ({
          factionId, targetFactionId: coalition.targetFactionId, expiresAtMonth: month + config.cooldownMonths,
        }))] };
      events.push({ type: "antiHegemonyCoalitionClosed", coalitionId: coalition.coalitionId,
        targetFactionId: coalition.targetFactionId, reason });
      continue;
    }
    const survivingMembers = coalition.memberFactionIds.filter((member) => activeFaction(state, member));
    if (survivingMembers.length < 2) {
      const closed: AntiHegemonyCoalition = { ...coalition, status: "dissolved", closedAtMonth: month,
        closeReason: "too-few-members", memberFactionIds: survivingMembers };
      state = { ...state, antiHegemonyCoalitions: coalitionsOf(state).map((item) => item.coalitionId === coalition.coalitionId ? closed : item) };
      events.push({ type: "antiHegemonyCoalitionClosed", coalitionId: coalition.coalitionId,
        targetFactionId: coalition.targetFactionId, reason: "too-few-members" });
    } else if (survivingMembers.length !== coalition.memberFactionIds.length) {
      state = { ...state, antiHegemonyCoalitions: coalitionsOf(state).map((item) => item.coalitionId === coalition.coalitionId
        ? { ...item, memberFactionIds: survivingMembers } : item) };
    }
  }
  for (const invitation of invitationsOf(state)) {
    if (invitation.status !== "pending") continue;
    const coalition = invitation.coalitionId.startsWith("anti-hegemony-")
      ? activeAntiHegemonyCoalitionForTarget(state, invitation.targetFactionId) : undefined;
    const proposerAlive = activeFaction(state, invitation.proposerFactionId);
    const inviteeAlive = activeFaction(state, invitation.inviteeFactionId);
    if (!proposerAlive || !inviteeAlive || !activeFaction(state, invitation.targetFactionId)) {
      const closed = { ...invitation, status: "cancelled" as const, closeReason: "faction-eliminated" as const, closedAtMonth: month };
      state = { ...state, antiHegemonyInvitations: invitationsOf(state).map((item) => item.invitationId === invitation.invitationId ? closed : item) };
      continue;
    }
    if (month >= invitation.responseDueMonth) {
      const expired = { ...invitation, status: "expired" as const, closeReason: "expired" as const, closedAtMonth: month };
      state = { ...state, antiHegemonyInvitations: invitationsOf(state).map((item) => item.invitationId === invitation.invitationId ? expired : item) };
      events.push({ type: "antiHegemonyInvitationExpired", invitationId: invitation.invitationId,
        proposerFactionId: invitation.proposerFactionId, inviteeFactionId: invitation.inviteeFactionId,
        targetFactionId: invitation.targetFactionId });
      continue;
    }
    const coalitionValid = coalition === undefined ? invitation.coalitionId === `anti-hegemony-${invitation.invitationId}`
      : coalition.coalitionId === invitation.coalitionId && coalition.memberFactionIds.includes(invitation.proposerFactionId);
    const eligible = coalitionValid && factionEligibility(state, invitation.proposerFactionId, invitation.targetFactionId) === null
      && factionEligibility(state, invitation.inviteeFactionId, invitation.targetFactionId) === null
      && membersNonHostile(state, [...(coalition?.memberFactionIds ?? [invitation.proposerFactionId]), invitation.inviteeFactionId]);
    if (!eligible) {
      const closed = { ...invitation, status: "cancelled" as const, closeReason: "eligibility-lost" as const, closedAtMonth: month };
      state = { ...state, antiHegemonyInvitations: invitationsOf(state).map((item) => item.invitationId === invitation.invitationId ? closed : item) };
    }
  }
  for (const renewal of renewalsOf(state)) {
    if (renewal.status !== "pending") continue;
    const coalition = activeCoalition(state, renewal.coalitionId);
    if (coalition === undefined || !renewal.requiredFactionIds.every((id) => coalition.memberFactionIds.includes(id))) {
      const closed = { ...renewal, status: "cancelled" as const, closedAtMonth: month };
      state = { ...state, antiHegemonyRenewals: renewalsOf(state).map((item) => item.renewalId === renewal.renewalId ? closed : item) };
      continue;
    }
    if (month < renewal.responseDueMonth) continue;
    const expired = { ...renewal, status: "expired" as const, closedAtMonth: month };
    state = { ...state, antiHegemonyRenewals: renewalsOf(state).map((item) => item.renewalId === renewal.renewalId ? expired : item) };
    events.push({ type: "antiHegemonyRenewalExpired", renewalId: renewal.renewalId, coalitionId: renewal.coalitionId });
  }
  return { ...result, nextState: state, events };
}

export function isAntiHegemonyInviteCommand(command: GameCommand): command is Extract<GameCommand, { type: "inviteAntiHegemony" }> {
  return command.type === "inviteAntiHegemony";
}
