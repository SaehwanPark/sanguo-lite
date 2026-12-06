import { absoluteMonth } from "./calendar.js";
import { cityActionError } from "./city-actions.js";
import { reject } from "./command-context.js";
import { adjustFactionReputation } from "./diplomacy.js";
import { INTRIGUE_CONFIG } from "./intrigue-config.js";
import { INTELLIGENCE_CONFIG } from "./intelligence-config.js";
import { clamp } from "./numbers.js";
import { pairKey, relationBetween } from "./relations.js";
import { nextInt } from "./rng.js";
import { supportDebtBetween } from "./support-contracts.js";
import type { DomainError, FactionId, GameState, RngState, StepGameResult } from "./model.js";

const activeStatuses = new Set(["pending", "accepted"]);

function activeFaction(state: GameState, factionId: FactionId): boolean {
  return state.factions[factionId]?.capitalCityId != null
    && Object.values(state.cities).some((city) => city.factionId === factionId);
}

function hasObservedSupportTransfer(state: GameState, observerId: FactionId, debtorId: FactionId, creditorId: FactionId): boolean {
  const now = absoluteMonth(state.year, state.month);
  return (state.advisorQuarter?.intelligenceReports ?? []).some((report) =>
    report.observerFactionId === observerId && report.evidenceKind === "food-support-delivery"
    && report.relatedFactionIds.includes(debtorId) && report.relatedFactionIds.includes(creditorId)
    && now <= (report.expiresAtMonth ?? report.observedAtMonth + INTELLIGENCE_CONFIG.predictionHorizonMonths));
}

function activeContractBetween(state: GameState, left: FactionId, right: FactionId): boolean {
  return (state.supportContracts ?? []).some((contract) => activeStatuses.has(contract.status)
      && pairKey(contract.requesterFactionId, contract.providerFactionId) === pairKey(left, right))
    || (state.cooperationOperations ?? []).some((operation) => activeStatuses.has(operation.status)
      && pairKey(operation.requesterFactionId, operation.providerFactionId) === pairKey(left, right));
}

function leadingIntellect(state: GameState, factionId: FactionId): number {
  return Math.max(0, ...Object.values(state.generals).filter((general) => general.factionId === factionId && general.isKnown)
    .map((general) => general.stats.intellect));
}

function rulerIntellect(state: GameState, factionId: FactionId): number {
  const rulerId = state.factions[factionId]?.rulerGeneralId;
  return rulerId === undefined ? 0 : state.generals[rulerId]?.stats.intellect ?? 0;
}

function influenceChances(state: GameState, actorId: FactionId, debtorId: FactionId, creditorId: FactionId, netDebt: number) {
  const { discord } = INTRIGUE_CONFIG;
  const intellectBonus = Math.floor((leadingIntellect(state, actorId) - discord.intellectBaseline) / discord.intellectSuccessDivisor);
  const debtBonus = Math.min(discord.maximumDebtBonus,
    Math.floor(netDebt / discord.debtBonusDivisor) * discord.debtBonusPerUnit);
  const successChance = clamp(discord.baseSuccessChance + intellectBonus + debtBonus,
    discord.minimumSuccessChance, discord.maximumSuccessChance);
  const oppositionIntellect = Math.max(rulerIntellect(state, debtorId), rulerIntellect(state, creditorId));
  const exposureChance = clamp(discord.baseExposureChance + Math.floor(oppositionIntellect / discord.rulerIntellectExposureDivisor),
    discord.baseExposureChance, discord.maximumExposureChance);
  return { successChance, exposureChance };
}

export interface DiscordPreview {
  readonly available: boolean;
  readonly error?: DomainError;
  readonly netSupportDebt?: number;
  readonly successChance?: number;
  readonly exposureChance?: number;
  readonly goldCost?: number;
  readonly retryAfterMonth?: number;
}

function discordError(state: GameState, debtorId: FactionId, creditorId: FactionId): DomainError | null {
  const actorId = state.activeFactionId;
  if (state.intrigueRulesVersion !== 1 || state.supportContractsRulesVersion !== 1 || state.intelligenceRulesVersion !== 1) {
    return { code: "intrigue-unavailable", reason: "rules" };
  }
  if (state.phase !== "strategy" || state.pendingDecision !== null || state.campaignOutcome !== null) {
    return { code: "intrigue-unavailable", reason: "phase" };
  }
  if (actorId === debtorId || actorId === creditorId || debtorId === creditorId
    || !activeFaction(state, actorId) || !activeFaction(state, debtorId) || !activeFaction(state, creditorId)) {
    return { code: "intrigue-unavailable", reason: "faction" };
  }
  if (relationBetween(state.diplomacy, debtorId, creditorId) !== "allied") {
    return { code: "intrigue-unavailable", reason: "relationship" };
  }
  if (!hasObservedSupportTransfer(state, actorId, debtorId, creditorId)) {
    return { code: "intrigue-unavailable", reason: "evidence" };
  }
  const netDebt = supportDebtBetween(state, debtorId, creditorId) - supportDebtBetween(state, creditorId, debtorId);
  if (netDebt < INTRIGUE_CONFIG.discord.minimumNetSupportDebt) {
    return { code: "intrigue-unavailable", reason: "burden" };
  }
  if (activeContractBetween(state, debtorId, creditorId)) {
    return { code: "intrigue-unavailable", reason: "active-contract" };
  }
  const pair = pairKey(debtorId, creditorId);
  const cooldown = (state.intrigueCooldowns ?? []).find((entry) => pairKey(entry.factionA, entry.factionB) === pair);
  if (cooldown !== undefined && absoluteMonth(state.year, state.month) < cooldown.retryAfterMonth) {
    return { code: "intrigue-unavailable", reason: "cooldown" };
  }
  const actor = state.factions[actorId]!;
  const capital = actor.capitalCityId == null ? undefined : state.cities[actor.capitalCityId];
  if (actor.diplomacyUsedThisTurn || (capital?.actionPoints !== undefined && cityActionError(capital, "negotiate") !== null)) {
    return { code: "intrigue-unavailable", reason: "diplomacy-action" };
  }
  if (actor.gold < INTRIGUE_CONFIG.discord.goldCost) return { code: "intrigue-unavailable", reason: "gold" };
  return null;
}

export function previewSowDiscord(state: GameState, debtorId: FactionId, creditorId: FactionId): DiscordPreview {
  const error = discordError(state, debtorId, creditorId);
  if (error !== null) return { available: false, error };
  const netSupportDebt = supportDebtBetween(state, debtorId, creditorId) - supportDebtBetween(state, creditorId, debtorId);
  return {
    available: true,
    netSupportDebt,
    ...influenceChances(state, state.activeFactionId, debtorId, creditorId, netSupportDebt),
    goldCost: INTRIGUE_CONFIG.discord.goldCost,
    retryAfterMonth: absoluteMonth(state.year, state.month) + INTRIGUE_CONFIG.discord.pairCooldownMonths,
  };
}

export function sowDiscord(state: GameState, debtorId: FactionId, creditorId: FactionId, rng: RngState): StepGameResult {
  const preview = previewSowDiscord(state, debtorId, creditorId);
  if (!preview.available) return reject(preview.error!);

  const actorId = state.activeFactionId;
  const random = nextInt(rng, 1, 100);
  const successChance = preview.successChance!;
  const exposureChance = preview.exposureChance!;
  const outcome: "alliance-weakened" | "exposed" | "failed" = random.value <= successChance ? "alliance-weakened"
    : random.value <= successChance + exposureChance ? "exposed" : "failed";
  const factionA = debtorId.localeCompare(creditorId) < 0 ? debtorId : creditorId;
  const factionB = debtorId.localeCompare(creditorId) < 0 ? creditorId : debtorId;
  const cooldowns = (state.intrigueCooldowns ?? []).filter((entry) => pairKey(entry.factionA, entry.factionB) !== pairKey(debtorId, creditorId));
  const actor = state.factions[actorId]!;
  const reputationCost = outcome === "exposed" ? INTRIGUE_CONFIG.discord.exposedReputationCost : 0;
  const chargedActor = {
    ...actor,
    gold: actor.gold - INTRIGUE_CONFIG.discord.goldCost,
    diplomacyUsedThisTurn: true,
  };
  const nextActor = reputationCost > 0 ? adjustFactionReputation(chargedActor, -reputationCost) : chargedActor;
  const diplomacy = outcome === "alliance-weakened" ? state.diplomacy.map((relation) =>
    pairKey(relation.factionA, relation.factionB) === pairKey(debtorId, creditorId)
      ? { ...relation, status: "neutral" as const, expiresAtMonth: null } : relation) : state.diplomacy;
  const nextState: GameState = {
    ...state,
    diplomacy,
    factions: { ...state.factions, [actorId]: nextActor },
    intrigueCooldowns: [...cooldowns, { factionA, factionB, retryAfterMonth: preview.retryAfterMonth! }],
  };

  const events = actorId !== state.playerFactionId && outcome === "failed" ? [] : [{
    type: "intrigueResolved" as const,
    factionA: debtorId,
    factionB: creditorId,
    ...(actorId === state.playerFactionId || outcome === "exposed" ? { initiatorFactionId: actorId } : {}),
    outcome,
    netSupportDebt: preview.netSupportDebt!,
    roll: random.value,
    successChance,
    exposureChance,
    goldSpent: INTRIGUE_CONFIG.discord.goldCost,
    reputationCost,
  }];
  return { ok: true, nextState, nextRng: random.nextState, events };
}
