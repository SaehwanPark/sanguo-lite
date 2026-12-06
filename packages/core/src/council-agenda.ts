import { absoluteMonth } from "./calendar.js";
import type {
  AdvisorDecisionOption,
  AdvisorDecisionOrder,
  AdvisorStyle,
  CityId,
  CouncilAgendaItem,
  CouncilOpinionRole,
  FactionId,
  GameCommand,
  GameState,
  IntelligenceReport,
} from "./model.js";
import { courtDirectiveAllows } from "./court-directive.js";

const isAdvisorDecisionOrder = (command: GameCommand): command is AdvisorDecisionOrder =>
  command.type === "march" || command.type === "negotiate" || command.type === "breakAlliance"
  || command.type === "declareHostility" || command.type === "recruitGeneral" || command.type === "approveStrategyPolicy"
  || command.type === "requestSupport" || command.type === "requestCooperation" || command.type === "transportTroops";

export function buildCouncilAgenda(
  state: GameState,
  reports: readonly IntelligenceReport[],
  legalCommands: readonly GameCommand[],
): readonly CouncilAgendaItem[] {
  const factionId = state.playerFactionId;
  const faction = state.factions[factionId];
  const advisorId = faction?.activeAdvisorId;
  if (state.councilRulesVersion !== 1 || state.phase === "ended" || state.campaignOutcome !== null
    || faction === undefined || advisorId == null
    || state.generals[advisorId]?.factionId !== factionId) return [];

  const currentMonth = absoluteMonth(state.year, state.month);
  const decisionOrders = legalCommands.filter(isAdvisorDecisionOrder)
    .filter((order) => courtDirectiveAllows(state, order));
  const agenda: CouncilAgendaItem[] = [];
  const reportsByPriority = [...reports]
    .filter((report) => report.observerFactionId === factionId && report.assessmentKind === "possible-march"
      && report.expiresAtMonth !== undefined && report.expiresAtMonth >= currentMonth)
    .sort((left, right) => (left.expiresAtMonth ?? 0) - (right.expiresAtMonth ?? 0)
      || right.confidence - left.confidence || left.reportId.localeCompare(right.reportId));

  for (const report of reportsByPriority) {
    if (agenda.length >= 2) break;
    const targetCity = report.predictedTargetCityIds.map((id) => state.cities[id])
      .find((city) => city !== undefined && city.factionId === factionId);
    if (targetCity === undefined) continue;
    const options = intelligenceResponseOptions(state, report, targetCity.id, decisionOrders);
    if (options.length === 0) continue;
    agenda.push(createAgendaItem(state, {
      id: `council-${factionId}-${currentMonth}-intel-${report.reportId}`,
      kind: "intelligence-response",
      title: `${targetCity.name} 방비 검토`,
      context: `${state.factions[report.subjectFactionId]?.name ?? "인접 세력"}의 ${evidenceLabel(report)} 신호를 ${targetCity.name} 방면에서 신뢰도 ${report.confidence}%로 관측했습니다. 출진 확정이 아닌 추정입니다.`,
      openedAtMonth: currentMonth,
      expiresAtMonth: Math.min(report.expiresAtMonth ?? currentMonth, currentMonth + 2),
      sourceReportId: report.reportId,
      subjectFactionId: report.subjectFactionId,
      targetCityId: targetCity.id,
      confidence: report.confidence,
      evidenceKind: report.evidenceKind,
      options,
    }));
  }

  const frontier = mostExposedCity(state, factionId);
  if (frontier !== undefined && agenda.length < 2 && !agenda.some((item) => item.targetCityId === frontier.id)) {
    const options = frontierOptions(state, frontier.id, decisionOrders);
    if (options.length > 0) {
      const rival = threateningFaction(state, frontier.id);
      agenda.push(createAgendaItem(state, {
        id: `council-${factionId}-${currentMonth}-front-${frontier.id}`,
        kind: "frontier-review",
        title: `${frontier.name} 접경 검토`,
        context: `${frontier.name} 주둔 ${frontier.troops.toLocaleString("en-US")}명 · 인접 적대 세력 ${rival === undefined ? "없음" : state.factions[rival]?.name ?? rival}.`,
        openedAtMonth: currentMonth,
        expiresAtMonth: currentMonth + 2,
        ...(rival === undefined ? {} : { subjectFactionId: rival }),
        targetCityId: frontier.id,
        options,
      }));
    }
  }

  if (agenda.length === 0) {
    const options = decisionOrders.filter((order) => order.type === "approveStrategyPolicy")
      .map((order) => ({ id: `policy-${order.policy}`, kind: "other" as const, order }))
      .slice(0, 3);
    if (options.length > 0) {
      const ownedCities = Object.values(state.cities).filter((city) => city.factionId === factionId);
      agenda.push(createAgendaItem(state, {
        id: `council-${factionId}-${currentMonth}-policy`,
        kind: "policy-review",
        title: "분기 운영 방향 검토",
        context: `영토 ${ownedCities.length}곳 · 금 ${faction.gold.toLocaleString("en-US")} · 군량 ${faction.food.toLocaleString("en-US")} 상태에서 다음 전략 정책을 고릅니다.`,
        openedAtMonth: currentMonth,
        expiresAtMonth: currentMonth + 2,
        options,
      }));
    }
  }

  return agenda;
}

function intelligenceResponseOptions(
  state: GameState,
  report: IntelligenceReport,
  targetCityId: CityId,
  orders: readonly AdvisorDecisionOrder[],
): AdvisorDecisionOption[] {
  const targetCity = state.cities[targetCityId];
  const options: AdvisorDecisionOption[] = [];
  const defense = orders.filter((order): order is Extract<AdvisorDecisionOrder, { type: "transportTroops" }> =>
    order.type === "transportTroops" && order.targetCityId === targetCityId)
    .sort((left, right) => left.sourceCityId.localeCompare(right.sourceCityId))[0];
  if (defense?.type === "transportTroops") options.push({ id: `defend-${defense.sourceCityId}-${defense.targetCityId}`, kind: "defense", order: defense });

  const truce = orders.filter((order) => order.type === "negotiate" && order.objective === "truce"
    && order.targetFactionId === report.subjectFactionId)[0];
  if (truce?.type === "negotiate") options.push({ id: `truce-${truce.targetFactionId}`, kind: "truce", order: truce });

  const counterattack = orders.filter((order): order is Extract<AdvisorDecisionOrder, { type: "march" }> => order.type === "march"
    && state.cities[order.targetCityId]?.factionId === report.subjectFactionId
    && (targetCity?.adjacentCityIds.includes(order.targetCityId) === true
      || state.cities[order.targetCityId]?.adjacentCityIds.includes(targetCityId) === true))
    .sort((left, right) => left.targetCityId.localeCompare(right.targetCityId) || left.sourceCityId.localeCompare(right.sourceCityId))[0];
  if (counterattack?.type === "march") options.push({ id: `counter-${counterattack.sourceCityId}-${counterattack.targetCityId}`, kind: "solo", order: counterattack });
  return options;
}

function frontierOptions(
  state: GameState,
  targetCityId: CityId,
  orders: readonly AdvisorDecisionOrder[],
): AdvisorDecisionOption[] {
  const defense = orders.filter((order): order is Extract<AdvisorDecisionOrder, { type: "transportTroops" }> =>
    order.type === "transportTroops" && order.targetCityId === targetCityId)
    .sort((left, right) => left.sourceCityId.localeCompare(right.sourceCityId))[0];
  const truceFactionId = threateningFaction(state, targetCityId);
  const truce = orders.filter((order) => order.type === "negotiate" && order.objective === "truce"
    && order.targetFactionId === truceFactionId)[0];
  const options: AdvisorDecisionOption[] = [];
  if (defense?.type === "transportTroops") options.push({ id: `reinforce-${defense.sourceCityId}-${targetCityId}`, kind: "defense", order: defense });
  if (truce?.type === "negotiate") options.push({ id: `truce-${truce.targetFactionId}`, kind: "truce", order: truce });
  return options;
}

function createAgendaItem(
  state: GameState,
  input: Omit<CouncilAgendaItem, "opinions" | "advisorSummary" | "status">,
): CouncilAgendaItem {
  const advisor = state.generals[state.factions[state.playerFactionId]?.activeAdvisorId ?? ""];
  const recommendation = advisor === undefined ? input.options[0] : preferredOption(input.options, advisor.advisorStyle ?? "balanced");
  const options = recommendation === undefined ? input.options : [recommendation,
    ...input.options.filter((option) => option.id !== recommendation.id)];
  const agendaInput = { ...input, options };
  const speakers = selectSpeakers(state, agendaInput.targetCityId);
  const opinions = speakers.map(({ general, role, cityId }) => {
    const preferred = preferredOption(agendaInput.options, general.advisorStyle ?? "balanced");
    return {
      generalId: general.id,
      role,
      optionId: preferred.id,
      stance: preferred.id === agendaInput.options[0]?.id ? "recommend" as const : "caution" as const,
      ...(cityId === undefined ? {} : { cityId }),
      text: opinionText(general.name, role, cityId === undefined ? "궁정" : state.cities[cityId]?.name ?? "소속 도시", general.advisorStyle ?? "balanced", preferred.kind),
    };
  });
  const summaryRecommendation = advisor === undefined ? agendaInput.options[0] : preferredOption(agendaInput.options, advisor.advisorStyle ?? "balanced");
  const advisorSummary = advisor === undefined || summaryRecommendation === undefined
    ? "책사가 없어 진언을 종합하지 않았습니다."
    : `${advisor.name} 책사: ${optionLabel(summaryRecommendation.kind)}을 우선 검토하되, 최종 선택은 군주에게 맡깁니다.`;
  return { ...agendaInput, status: "open", opinions, advisorSummary };
}

type ActiveGeneral = NonNullable<GameState["generals"][string]>;

function selectSpeakers(state: GameState, targetCityId: CityId | undefined): { general: ActiveGeneral; role: CouncilOpinionRole; cityId?: CityId }[] {
  const factionId = state.playerFactionId;
  const faction = state.factions[factionId];
  const selected = new Map<string, { general: ActiveGeneral; role: CouncilOpinionRole; cityId?: CityId }>();
  const add = (generalId: string | null | undefined, role: CouncilOpinionRole, cityId?: CityId) => {
    if (generalId == null || selected.size >= 4 || selected.has(generalId)) return;
    const general = state.generals[generalId];
    if (general === undefined || general.factionId !== factionId || general.status === "dead" || general.status === "captured") return;
    const assignedCityId = cityId ?? general.cityId ?? undefined;
    selected.set(general.id, { general, role, ...(assignedCityId === undefined ? {} : { cityId: assignedCityId }) });
  };

  const target = targetCityId === undefined ? undefined : state.cities[targetCityId];
  if (target !== undefined) add(target.governorGeneralId, isFrontline(state, target.id) ? "front-governor" : "rear-governor", target.id);
  const governors = Object.values(state.cities).filter((city) => city.factionId === factionId && city.governorGeneralId != null)
    .sort((left, right) => Number(isFrontline(state, right.id)) - Number(isFrontline(state, left.id)) || left.id.localeCompare(right.id));
  const targetFront = target === undefined ? undefined : isFrontline(state, target.id);
  const counterpart = governors.find((city) => city.id !== target?.id
    && (targetFront === undefined || isFrontline(state, city.id) !== targetFront)) ?? governors.find((city) => city.id !== target?.id);
  if (counterpart !== undefined) add(counterpart.governorGeneralId, isFrontline(state, counterpart.id) ? "front-governor" : "rear-governor", counterpart.id);
  add(faction?.activeAdvisorId, "advisor");
  const highIntellectIds = [...(faction?.keyRetainerIds ?? []), ...Object.values(state.generals)
    .filter((general) => general.factionId === factionId && general.stats.intellect >= 85 && general.cityId != null
      && state.cities[general.cityId]?.factionId === factionId).map(({ id }) => id)];
  const highIntellectGenerals = highIntellectIds.map((id) => state.generals[id])
    .filter((general): general is ActiveGeneral => general !== undefined && general.stats.intellect >= 85 && general.cityId != null
      && general.factionId === factionId && state.cities[general.cityId]?.factionId === factionId
      && general.status !== "dead" && general.status !== "captured")
    .sort((left, right) => Number((faction?.keyRetainerIds ?? []).includes(right.id)) - Number((faction?.keyRetainerIds ?? []).includes(left.id))
      || right.stats.intellect - left.stats.intellect || left.id.localeCompare(right.id));
  add(highIntellectGenerals.find((general) => !selected.has(general.id))?.id, "high-intellect");
  for (const city of governors) add(city.governorGeneralId, isFrontline(state, city.id) ? "front-governor" : "rear-governor", city.id);
  return [...selected.values()].slice(0, 4);
}

function preferredOption(options: readonly AdvisorDecisionOption[], style: AdvisorStyle): AdvisorDecisionOption {
  const preference: Record<AdvisorStyle, readonly string[]> = {
    offensive: ["solo", "muster", "arm", "defense", "truce", "expand", "protect", "build"],
    domestic: ["stabilize", "defense", "truce", "build", "protect", "expand", "arm", "solo", "muster"],
    defensive: ["defense", "arm", "truce", "protect", "build", "expand", "stabilize", "solo", "muster"],
    diplomatic: ["truce", "stabilize", "defense", "build", "protect", "expand", "arm", "solo", "muster"],
    balanced: ["defense", "truce", "stabilize", "build", "protect", "expand", "arm", "solo", "muster"],
  };
  return [...options].sort((left, right) => optionRank(left, preference[style]) - optionRank(right, preference[style])
    || left.id.localeCompare(right.id))[0]!;
}

function optionRank(option: AdvisorDecisionOption, preference: readonly string[]): number {
  const key = option.order.type === "approveStrategyPolicy" ? option.order.policy : option.kind;
  const index = preference.indexOf(key);
  return index < 0 ? preference.length : index;
}

function opinionText(name: string, role: CouncilOpinionRole, cityName: string, style: AdvisorStyle, kind: AdvisorDecisionOption["kind"]): string {
  const roleText = role === "front-governor" ? `${cityName} 접경을 맡은 태수` : role === "rear-governor" ? `${cityName} 후방을 맡은 태수`
    : role === "advisor" ? "군주 책사" : `${cityName}에 주둔한 고지력 장수`;
  const actionText = kind === "defense" ? "예비 병력을 옮겨 방어선을 두텁게 하자고" : kind === "truce" ? "교섭으로 전선을 늦추고 비용을 아끼자고"
    : kind === "solo" ? "합법 출진으로 상대 집결 전에 선수를 잡자고" : "해당 운영 방향을 우선 검토하자고";
  const styleText = style === "offensive" ? "공세 기회를" : style === "diplomatic" ? "외교 여지를" : style === "domestic" ? "후방 안정" : "전선 균형";
  return `${name}(${roleText})는 ${styleText} 고려해 ${actionText} 진언합니다.`;
}

function optionLabel(kind: AdvisorDecisionOption["kind"]): string {
  return kind === "defense" ? "방비" : kind === "truce" ? "휴전 교섭" : kind === "solo" ? "단독 출진"
    : kind === "support" ? "지원 요청" : kind === "cooperation" ? "합공" : "책사 대안";
}

function evidenceLabel(report: IntelligenceReport): string {
  return report.evidenceKind === "garrison-buildup" ? "병력 증강" : report.evidenceKind === "troop-transfer" ? "병력 이동"
    : report.evidenceKind === "frontier-march" ? "접경 출진" : "공개 외교";
}

function mostExposedCity(state: GameState, factionId: FactionId) {
  return Object.values(state.cities).filter((city) => city.factionId === factionId && isFrontline(state, city.id))
    .map((city) => ({ city, pressure: city.adjacentCityIds.reduce((sum, id) => {
      const neighbor = state.cities[id];
      return neighbor !== undefined && isHostile(state, factionId, neighbor.factionId) ? sum + neighbor.troops : sum;
    }, 0) }))
    .filter(({ pressure }) => pressure > 0)
    .sort((left, right) => right.pressure - right.city.troops - (left.pressure - left.city.troops)
      || left.city.id.localeCompare(right.city.id))[0]?.city;
}

function threateningFaction(state: GameState, cityId: string): FactionId | undefined {
  const city = state.cities[cityId];
  if (city === undefined) return undefined;
  return city.adjacentCityIds.map((id) => state.cities[id])
    .filter((neighbor): neighbor is NonNullable<typeof neighbor> => neighbor !== undefined && isHostile(state, city.factionId, neighbor.factionId))
    .sort((left, right) => right.troops - left.troops || left.factionId.localeCompare(right.factionId))[0]?.factionId;
}

function isFrontline(state: GameState, cityId: string): boolean {
  const city = state.cities[cityId];
  return city !== undefined && city.adjacentCityIds.some((id) => {
    const neighbor = state.cities[id];
    return neighbor !== undefined && isHostile(state, city.factionId, neighbor.factionId);
  });
}

function isHostile(state: GameState, factionA: FactionId, factionB: FactionId): boolean {
  return state.diplomacy.some((relation) => relation.status === "hostile"
    && ((relation.factionA === factionA && relation.factionB === factionB)
      || (relation.factionA === factionB && relation.factionB === factionA)));
}

