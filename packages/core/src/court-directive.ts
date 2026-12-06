import { courtObjectives, courtRiskLevels } from "./model.js";
import type { AdvisorDecisionOrder, CourtDirective, FactionId, GameCommand, GameState } from "./model.js";

export function courtDirectiveFor(state: GameState, factionId: FactionId): CourtDirective | undefined {
  return factionId === state.playerFactionId ? state.factions[factionId]?.courtDirective : undefined;
}

export function courtRivalIsPresent(state: GameState, factionId: FactionId | undefined): factionId is FactionId {
  return factionId !== undefined && factionId !== state.playerFactionId
    && state.factions[factionId] !== undefined && Object.values(state.cities).some((city) => city.factionId === factionId);
}

export function validCourtDirective(state: GameState, directive: CourtDirective | null): boolean {
  if (directive === null) return true;
  return typeof directive === "object" && directive !== undefined && directive.version === 1
    && courtObjectives.includes(directive.objective) && courtRiskLevels.includes(directive.risk)
    && (directive.rivalFactionId === undefined || courtRivalIsPresent(state, directive.rivalFactionId))
    && (directive.protectedFactionId === undefined || courtRivalIsPresent(state, directive.protectedFactionId));
}

/** Defense and negotiations remain available when the ruler prohibits opening an offensive. */
export function courtDirectiveAllows(state: GameState, command: GameCommand): boolean {
  const protectedFactionId = courtDirectiveFor(state, state.playerFactionId)?.protectedFactionId;
  if (protectedFactionId === undefined) return true;
  switch (command.type) {
    case "march": return state.cities[command.targetCityId]?.factionId !== protectedFactionId;
    case "declareHostility":
    case "breakAlliance":
    case "requestAnnexation": return command.targetFactionId !== protectedFactionId;
    default: return true;
  }
}

export function courtMarchCaution(directive: CourtDirective | undefined): number {
  const objective = directive?.objective === "expand" ? -0.015 : directive?.objective === "build" ? 0.025
    : directive?.objective === "preserve" ? 0.045 : directive?.objective === "isolate" ? 0.02 : 0;
  const risk = directive?.risk === "cautious" ? 0.04 : directive?.risk === "bold" ? -0.02 : 0;
  return objective + risk;
}

export function courtDiplomacyPriority(directive: CourtDirective | undefined, order: AdvisorDecisionOrder): number {
  if (directive === undefined) return 0;
  if (order.type === "negotiate") {
    if (directive.objective === "preserve" && order.objective === "truce") return 20;
    if (directive.objective === "isolate" && order.targetFactionId !== directive.rivalFactionId) return 20;
  }
  if ((order.type === "breakAlliance" || order.type === "declareHostility") && directive.objective === "expand") {
    return order.targetFactionId === directive.rivalFactionId ? 20 : 10;
  }
  return 0;
}
