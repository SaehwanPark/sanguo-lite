import { absoluteMonth } from "./calendar.js";
import { trainingDamageMultiplier } from "./city-actions.js";
import { courtDirectiveFor } from "./court-directive.js";
import { INTELLIGENCE_CONFIG } from "./intelligence-config.js";
import type { AdvisorDecisionOrder, AdvisorQuarter, BattleState, CourtDirective, CourtDirectiveMetrics, CourtDirectivePeriod, FactionId, GameCommand, GameState, GeneralId, StepGameResult } from "./model.js";
import { buildCouncilAgenda } from "./council-agenda.js";

export function advisorActive(state: GameState): boolean {
  const advisor = state.factions[state.playerFactionId]?.activeAdvisorId;
  return advisor != null && state.generals[advisor]?.factionId === state.playerFactionId;
}

export function strategistEligible(state: GameState, generalId: GeneralId, factionId: FactionId): boolean {
  return state.generals[generalId]?.factionId === factionId && state.factions[factionId]?.rulerGeneralId !== generalId;
}

export function setCourtAdvisor(state: GameState, generalId: GeneralId | null, cooldown: number): GameState {
  const player = state.playerFactionId;
  const faction = state.factions[player]!;
  const delegatedCityIds = generalId === null ? [] : Object.values(state.cities)
    .filter((city) => city.factionId === player).map(({ id }) => id).sort();
  return {
    ...state,
    factions: { ...state.factions, [player]: { ...faction, activeAdvisorId: generalId, advisorCooldownTurns: cooldown, delegatedCityIds } },
    cities: Object.fromEntries(Object.entries(state.cities).map(([id, city]) => [id, city.factionId !== player ? city
      : { ...city, delegationPolicy: generalId === null ? null : city.delegationPolicy ?? "balanced" }])),
  };
}

export function canAskAdvisorDecision(state: GameState): boolean {
  return advisorActive(state) && absoluteMonth(state.year, state.month) - (state.factions[state.playerFactionId]?.lastAdvisorDecisionMonth ?? 0) >= 3;
}

export function requiresMarchApproval(state: GameState, order: AdvisorDecisionOrder): boolean {
  if (order.type !== "march") return false;
  const target = state.cities[order.targetCityId];
  return order.troops >= 12_000 || (target !== undefined && state.factions[target.factionId]?.capitalCityId === target.id);
}

export function decisiveBattle(state: GameState, battle: BattleState): boolean {
  const player = state.playerFactionId;
  return battle.defenderFactionId === player
    ? state.factions[player]?.capitalCityId === battle.targetCityId || battle.initialAttackerTroops >= 12_000
    : battle.attackerFactionId === player && (battle.initialAttackerTroops >= 12_000
      || state.factions[battle.defenderFactionId]?.capitalCityId === battle.targetCityId);
}

function nationalStrength(state: GameState): number {
  const player = state.playerFactionId;
  const faction = state.factions[player]!;
  return Math.round(Math.sqrt(faction.gold) * 10 + Math.sqrt(faction.food) * 8
    + Object.values(state.cities).filter((city) => city.factionId === player)
      .reduce((sum, city) => sum + 1000 + city.troops * trainingDamageMultiplier(city.training) / 10
        + city.development + city.commerce + city.irrigation, 0));
}

function newQuarter(state: GameState): AdvisorQuarter {
  const directive = courtDirectiveFor(state, state.playerFactionId);
  return { months: 0, startStrength: nationalStrength(state), orders: 0, trained: 0, newTroops: 0, citiesTaken: 0,
    ...(directive === undefined ? {} : { directiveReview: beginDirectiveReview(state, directive) }) };
}

function directiveMetrics(state: GameState, directive: CourtDirective): CourtDirectiveMetrics {
  const player = state.playerFactionId;
  const cities = Object.values(state.cities).filter((city) => city.factionId === player);
  const { gold, food } = state.factions[player]!;
  const rival = directive.rivalFactionId;
  const rivalFrontTroops = rival === undefined ? undefined : cities.reduce((sum, city) =>
    sum + (city.adjacentCityIds.some((id) => state.cities[id]?.factionId === rival) ? city.troops : 0), 0);
  return { cities: cities.length, troops: cities.reduce((sum, city) => sum + city.troops, 0), gold, food,
    ...(rivalFrontTroops === undefined ? {} : { rivalFrontTroops }) };
}

function beginDirectiveReview(state: GameState, directive: CourtDirective): CourtDirectivePeriod {
  return { directive, sinceYear: state.year, sinceMonth: state.month, starting: directiveMetrics(state, directive), delegatedMonths: 0 };
}

export function recordCourtOutcome(
  before: GameState,
  result: StepGameResult,
  prisonerLoyaltyRules = true,
  legalCommandsForState: (state: GameState) => readonly GameCommand[] = () => [],
): StepGameResult {
  if (!result.ok || before.campaignRules.advisorCourt === undefined) return result;
  const player = before.playerFactionId;
  let nextState = result.nextState;
  const events = [...result.events];
  const faction = nextState.factions[player]!;
  if (faction.activeAdvisorId != null && nextState.generals[faction.activeAdvisorId]?.factionId !== player) {
    nextState = setCourtAdvisor(nextState, null, 0);
    events.push({ type: "advisorChanged", factionId: player, generalId: null });
  }
  const capture = events.find((event) => event.type === "cityCaptured" && event.newFactionId === player);
  if (!prisonerLoyaltyRules && capture?.type === "cityCaptured" && advisorActive(nextState) && nextState.phase === "strategy") {
    const generalIds = Object.values(nextState.generals).filter((general) => general.factionId === null
      && general.cityId === capture.cityId && before.generals[general.id]?.factionId === capture.previousFactionId)
      .map(({ id }) => id).sort();
    if (generalIds.length > 0) {
      const decision = { kind: "prisoners" as const, cityId: capture.cityId, generalIds };
      nextState = { ...nextState, pendingDecision: decision };
      events.push({ type: "advisorDecisionProposed", factionId: player, decision });
    }
  }
  const advanced = events.some((event) => event.type === "turnAdvanced");
  const old = before.advisorQuarter ?? newQuarter(before);
  const currentMonth = absoluteMonth(nextState.year, nextState.month);
  const agenda = nextState.quarterlyBriefing?.councilAgenda;
  const expiredAgendaIds = nextState.councilRulesVersion === 1 && agenda !== undefined
    ? agenda.filter((item) => item.status === "open" && item.expiresAtMonth < currentMonth).map(({ id }) => id)
    : [];
  if (expiredAgendaIds.length > 0) {
    const expiredIds = new Set(expiredAgendaIds);
    const briefing = nextState.quarterlyBriefing!;
    nextState = { ...nextState, quarterlyBriefing: { ...briefing,
      councilAgenda: agenda!.map((item) => expiredIds.has(item.id) ? { ...item, status: "expired" as const } : item) } };
    events.push(...expiredAgendaIds.map((agendaItemId) => ({ type: "advisorAgendaResolved" as const,
      factionId: player, agendaItemId, outcome: "expired" as const })));
  }
  const quarterReports = [...(old.intelligenceReports ?? []), ...events.flatMap((event) => event.type === "intelligenceReportRecorded"
    && (event.report.assessmentKind === "possible-march" || event.report.evidenceKind === "food-support-delivery") ? [event.report] : [])]
    .filter((report) => (report.expiresAtMonth ?? (report.evidenceKind === "food-support-delivery"
      ? report.observedAtMonth + INTELLIGENCE_CONFIG.predictionHorizonMonths : -1)) >= currentMonth)
    .filter((report, index, all) => all.findIndex((candidate) => candidate.reportId === report.reportId) === index)
    .slice(-16);
  let { orders, trained, newTroops, citiesTaken } = old;
  for (const event of events) {
    if (event.type === "cityCaptured" && event.newFactionId === player) citiesTaken += 1;
    if (!("factionId" in event) || event.factionId !== player) continue;
    switch (event.type) {
      case "troopsTrained":
        trained += 1;
        orders += 1;
        break;
      case "troopsRecruited":
        newTroops += event.count;
        orders += 1;
        break;
      case "cityDevelopmentImproved":
      case "cityCommerceImproved":
      case "cityIrrigationImproved":
      case "troopsTransported":
      case "generalRecruited":
      case "generalRecruitmentFailed":
      case "diplomacySucceeded":
      case "diplomacyFailed":
      case "hostilityDeclared":
      case "allianceCancelled":
      case "generalMoved":
        orders += 1;
    }
  }
  const months = old.months + Number(advanced);
  const { directiveReview: oldReview, ...oldQuarter } = old;
  const directiveChange = events.find((event) => event.type === "courtDirectiveChanged");
  const review = directiveChange === undefined ? oldReview
    : directiveChange.directive === null ? undefined : beginDirectiveReview(nextState, directiveChange.directive);
  const directiveReview = review !== undefined && advanced && advisorActive(before)
    ? { ...review, delegatedMonths: review.delegatedMonths + 1 } : review;
  if (months < 3) return { ...result, nextState: { ...nextState, advisorQuarter: {
    ...oldQuarter, months, orders, trained, newTroops, citiesTaken,
    ...(nextState.councilRulesVersion === 1 ? { intelligenceReports: quarterReports } : {}),
    ...(directiveReview === undefined ? {} : { directiveReview }),
  } }, events };
  const strengthChange = nationalStrength(nextState) - old.startStrength;
  const intent = strengthChange < 0 ? "reinforce" : citiesTaken > 0 ? "expand" : "develop";
  const councilAgenda = nextState.councilRulesVersion === 1
    ? buildCouncilAgenda(nextState, quarterReports, legalCommandsForState(nextState)) : undefined;
  const briefing = { year: nextState.year, month: nextState.month, orders, trained, newTroops, citiesTaken, strengthChange, intent,
    ...(councilAgenda === undefined ? {} : { councilAgenda }),
    ...(directiveReview === undefined ? {} : { directiveReview: { ...directiveReview, observed: directiveMetrics(nextState, directiveReview.directive) } }),
  } as const;
  return {
    ...result,
    nextState: { ...nextState, quarterlyBriefing: briefing, advisorQuarter: newQuarter(nextState) },
    events: [...events, { type: "quarterlyBriefed", factionId: player, briefing }],
  };
}
