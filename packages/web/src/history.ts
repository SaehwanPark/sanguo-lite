import { timeLimitDefenseLabel } from "./battle-rules-copy.js";
import { strategyPolicyLabels } from "./advice.js";
import { eventCostError } from "../../core/src/game.js";
import type { DomainEvent, EventChoice, EventEffect, GameState } from "../../core/src/model.js";
import type { ReplayDocument, ReplayEvent } from "../../core/src/replay.js";

export interface ReplayEventDate {
  readonly year: number;
  readonly month: number;
}

export interface MonthOutcomeSummary {
  readonly year: number;
  readonly month: number;
  readonly factionName: string;
  readonly goldIncome: number;
  readonly foodChange: number;
  readonly foodIncome: number;
  readonly maintenance: number;
  readonly outcome: string;
}

function absoluteMonthDate(absoluteMonth: number): ReplayEventDate {
  const zeroBasedMonth = Math.max(0, absoluteMonth - 1);
  return { year: Math.floor(zeroBasedMonth / 12), month: zeroBasedMonth % 12 + 1 };
}

export function formatAbsoluteMonth(absoluteMonth: number): string {
  const { year, month } = absoluteMonthDate(absoluteMonth);
  return `${year}년 ${month}월`;
}

interface EventTarget {
  readonly key: string;
  readonly targetName: string;
  readonly resourceName: string;
  readonly upperBound: number | null;
  read(state: GameState): number | undefined;
}

interface EventChoiceChange extends EventTarget {
  readonly valueBefore: number;
  readonly projectedValue: number;
  readonly requestedDelta: number;
}

function eventTarget(effect: EventEffect, state: GameState): EventTarget {
  if (effect.type === "adjustFactionGold" || effect.type === "adjustFactionFood") {
    const id = effect.factionId;
    const resource = effect.type === "adjustFactionGold" ? "gold" : "food";
    return { key: `${id}:${resource}`, targetName: state.factions[id]?.name ?? "세력",
      resourceName: resource === "gold" ? "金" : "糧", upperBound: null, read: (snapshot) => snapshot.factions[id]?.[resource] };
  }
  if (effect.type === "adjustGeneralLoyalty") {
    const id = effect.generalId;
    return { key: id, targetName: state.generals[id]?.name ?? "장수", resourceName: "충성",
      upperBound: 100, read: (snapshot) => snapshot.generals[id]?.loyalty };
  }
  const id = effect.cityId;
  const stat = effect.type === "adjustCityMorale" ? "morale" : "commerce";
  return { key: `${id}:${stat}`, targetName: state.cities[id]?.name ?? "도시", resourceName: stat === "morale" ? "민충성" : "상업",
    upperBound: 100, read: (snapshot) => snapshot.cities[id]?.[stat] };
}

export function summarizeEventChoice(state: GameState, choice: EventChoice, stateAfter?: GameState): string {
  const costError = stateAfter === undefined ? eventCostError(state, choice) : null;
  if (costError?.code === "insufficient-gold" || costError?.code === "insufficient-food") {
    return `${costError.code === "insufficient-gold" ? "금" : "군량"} 부족 · 필요 ${formatNumber(costError.required)} · 보유 ${formatNumber(costError.available)}`;
  }
  const projected = new Map<string, EventChoiceChange>();
  for (const effect of choice.effects) {
    const target = eventTarget(effect, state);
    const valueBefore = target.read(state);
    if (valueBefore === undefined) continue;
    const current = projected.get(target.key);
    projected.set(target.key, {
      ...target,
      valueBefore,
      projectedValue: Math.min(target.upperBound ?? Infinity, Math.max(0, (current?.projectedValue ?? valueBefore) + effect.delta)),
      requestedDelta: (current?.requestedDelta ?? 0) + effect.delta,
    });
  }

  const summaries = [...projected.values()].map((change) => {
    const actualValue = stateAfter === undefined ? change.projectedValue : change.read(stateAfter) ?? change.projectedValue;
    const delta = actualValue - change.valueBefore;
    if (delta === 0) {
      const limit = change.upperBound !== null && change.requestedDelta > 0 && actualValue === change.upperBound
        ? "상한"
        : change.requestedDelta < 0 && actualValue === 0
          ? "하한"
          : null;
      return `${change.targetName} · ${change.resourceName} 변화 없음${limit === null ? "" : ` (${formatNumber(actualValue)} ${limit})`}`;
    }
    const limit = change.upperBound !== null && change.requestedDelta > delta && actualValue === change.upperBound
      ? " · 상한"
      : change.requestedDelta < delta && actualValue === 0
        ? " · 하한"
        : "";
    return `${change.targetName} · ${change.resourceName} ${signed(delta)} (${formatNumber(change.valueBefore)} → ${formatNumber(actualValue)}${limit})`;
  });
  return summaries.length === 0 ? "자원과 수치 변화 없음" : summaries.join(" · ");
}

export function replayEventDate(replay: ReplayDocument, entry: ReplayEvent): ReplayEventDate | undefined {
  if (entry.event.type === "truceExpired") return absoluteMonthDate(entry.event.month);
  if (entry.event.type === "turnAdvanced") {
    return { year: entry.event.year, month: entry.event.month };
  }
  const eventIndex = replay.domainEvents.indexOf(entry);
  const sameCommandAdvance = replay.domainEvents.findIndex((candidate) =>
    candidate.commandIndex === entry.commandIndex && candidate.event.type === "turnAdvanced");
  if (sameCommandAdvance >= 0 && eventIndex >= 0 && eventIndex < sameCommandAdvance) {
    const advance = replay.domainEvents[sameCommandAdvance]!.event;
    if (advance.type === "turnAdvanced") return { year: advance.previousYear, month: advance.previousMonth };
  }
  const state = replay.snapshots[entry.commandIndex + 1]?.state;
  return state === undefined ? undefined : { year: state.year, month: state.month };
}

const battleReasons = {
  routed: "전멸·패주", retreat: "퇴각", objective: "본성 점령", timeLimit: timeLimitDefenseLabel, attrition: "소모전 함락", empty: "빈 도시 진입",
} as const;

export function summarizeDomainEvent(
  event: DomainEvent,
  stateAfter?: GameState,
  stateBefore?: GameState,
): string {
  const factionName = (factionId: string | undefined) => factionId === undefined
    ? "세력"
    : stateBefore?.factions[factionId]?.name ?? stateAfter?.factions[factionId]?.name ?? "세력";
  const cityName = (cityId: string | undefined) => cityId === undefined
    ? "도시"
    : stateBefore?.cities[cityId]?.name ?? stateAfter?.cities[cityId]?.name ?? cityId;
  const generalName = (generalId: string | undefined) => generalId === undefined
    ? "장수"
    : stateBefore?.generals[generalId]?.name ?? stateAfter?.generals[generalId]?.name ?? "장수";

  if (event.type === "advisorChanged") return event.generalId === null ? "군주가 직접 지휘합니다." : `${generalName(event.generalId)} 책사 임명`;
  if (event.type === "advisorDecisionProposed") return "책사가 군주의 결재를 요청했습니다.";
  if (event.type === "advisorDecisionResolved") return event.choice === "decline" ? "책사의 제안을 보류했습니다." : "군주의 결재를 집행했습니다.";
  if (event.type === "quarterlyBriefed") return `지난 분기 명령 ${event.briefing.orders}건 · 국력 ${signed(event.briefing.strengthChange)}`;
  if (event.type === "strategyPolicyApproved") return `${factionName(event.factionId)} · ${strategyPolicyLabels[event.policy]} · 명령 ${event.actionCount}건`;
  if (event.type === "generalMoved") return `${generalName(event.generalId)} · ${cityName(event.sourceCityId)} → ${cityName(event.targetCityId)}`;
  if (event.type === "hostilityDeclared") return `${factionName(event.factionId)}이 ${factionName(event.targetFactionId)}에 선전포고했습니다.`;
  if (event.type === "capitalRelocated") return `${factionName(event.factionId)} 본거지 · ${cityName(event.previousCityId)} → ${cityName(event.cityId)}`;
  if (event.type === "factionEliminated") return `${factionName(event.factionId)} 멸망 · 마지막 도시 ${cityName(event.cityId)}`;
  if (event.type === "battleDelegated") return "남은 전투를 책사에게 위임했습니다.";
  if (event.type === "battleDeploymentConfirmed") return event.control === "automatic" ? "전투 자동 해결" : "직접 지휘 편성 확정";
  if (event.type === "turnAdvanced") return `${event.year}년 ${event.month}월로 진행`;
  if (event.type === "monthlySettlement") {
    const factionBefore = stateBefore?.factions[event.factionId];
    const factionAfter = stateAfter?.factions[event.factionId];
    const foodChange = factionBefore === undefined || factionAfter === undefined
      ? event.foodIncome - event.maintenance
      : factionAfter.food - factionBefore.food;
    return `${factionName(event.factionId)} · 金 ${signed(event.goldIncome)} · 糧 순증 ${signed(foodChange)} (수입 ${signed(event.foodIncome)} · 유지비 ${signed(-event.maintenance)})`;
  }
  if (event.type === "battleStarted") {
    return `${factionName(event.attackerFactionId)} · ${cityName(event.sourceCityId)} → ${cityName(event.targetCityId)} · ${formatNumber(event.attackerTroops)} vs ${formatNumber(event.defenderTroops)}명`;
  }
  if (event.type === "battleRetreated") {
    const battle = stateBefore?.battle?.id === event.battleId ? stateBefore.battle : undefined;
    const returnedTo = event.destinationCityId ?? battle?.sourceCityId;
    const returnRoute = returnedTo === undefined ? "" : ` · ${cityName(returnedTo)} 귀환`;
    return `${factionName(event.factionId)} · ${battle === undefined ? "전장" : cityName(battle.targetCityId)} 퇴각${returnRoute} · ${formatNumber(event.survivors)}명 생존 · ${formatNumber(event.casualties)}명 손실`;
  }
  if (event.type === "battleResolved") {
    return `${factionName(event.winnerFactionId)} 승리 · ${cityName(event.targetCityId)} · ${battleReasons[event.cause]}로 종료`;
  }
  if (event.type === "cityCaptured") {
    return `${cityName(event.cityId)} · ${factionName(event.previousFactionId)} → ${factionName(event.newFactionId)} · 생존 병력 ${formatNumber(event.survivingTroops)}명`;
  }
  if (event.type === "battleAttackResolved") {
    const counter = event.counterCasualties === undefined ? "" : ` · 반격 피해 ${formatNumber(event.counterCasualties)}명`;
    return `${generalName(event.attackerGeneralId)} → ${generalName(event.targetGeneralId)} · 피해 ${formatNumber(event.casualties)}명 · 사기 -${event.moraleLoss}${counter}`;
  }
  if (event.type === "battleTacticResolved") {
    const tacticName = event.tactic === "fire" ? "화계" : event.tactic === "confuse" ? "혼란" : "고무";
    const result = event.success ? "성공" : "실패";
    const target = event.targetGeneralId === null ? "" : ` → ${generalName(event.targetGeneralId)}`;
    return `${generalName(event.generalId)}${target} ${tacticName} ${result} · 피해 ${formatNumber(event.casualties)}명 · 사기 ${signed(event.moraleChange)}`;
  }
  if (event.type === "cityDevelopmentImproved") return `${cityName(event.cityId)} · 개발 ${event.previousDevelopment} → ${event.newDevelopment}`;
  if (event.type === "cityCommerceImproved") return `${cityName(event.cityId)} · 상업 ${event.previousCommerce} → ${event.newCommerce}`;
  if (event.type === "cityIrrigationImproved") return `${cityName(event.cityId)} · 치수 ${event.previousIrrigation} → ${event.newIrrigation}`;
  if (event.type === "troopsTrained") return `${cityName(event.cityId)} 훈련 +${event.newTraining - event.previousTraining}`;
  if (event.type === "troopsRecruited") return `${cityName(event.cityId)} 징병 +${formatNumber(event.count)}명`;
  if (event.type === "troopsTransported") {
    return `${cityName(event.sourceCityId)} → ${cityName(event.targetCityId)} · ${formatNumber(event.count)}명`;
  }
  if (event.type === "diplomacyFailed") {
    const objective = event.objective === "truce" ? "휴전" : "동맹";
    return `${factionName(event.factionId)} · ${factionName(event.targetFactionId)}의 ${objective} 제안 거절 · 金 ${signed(-event.goldSpent)}`;
  }
  if (event.type === "diplomacySucceeded") {
    const targetName = factionName(event.targetFactionId);
    const objective = event.objective === "truce" ? "휴전" : "동맹";
    const effect = event.objective === "truce" && event.expiresAtMonth !== null
      ? ` · ${formatAbsoluteMonth(event.expiresAtMonth)}부터 출진 가능`
      : "";
    return `${factionName(event.factionId)} · ${targetName}과 ${objective} 성립${effect} · 金 ${signed(-event.goldSpent)}`;
  }
  if (event.type === "allianceCancelled") {
    return `${factionName(event.factionId)} · ${factionName(event.targetFactionId)}과 동맹 해제 · 적대 관계 복귀 · 金 ${signed(-event.goldSpent)}`;
  }
  if (event.type === "truceExpired") {
    return `${factionName(event.factionA)} · ${factionName(event.factionB)} 휴전 만료 · 적대 관계 복귀`;
  }
  if (event.type === "battleUnitMoved") return `${generalName(event.generalId)} · ${event.from.q},${event.from.r} → ${event.to.q},${event.to.r}`;
  if (event.type === "battleUnitWaited") return `${generalName(event.generalId)} · 이번 라운드 행동을 넘김`;
  if (event.type === "generalAppeared") return `${cityName(event.cityId)} · ${generalName(event.generalId)}이(가) 나타났습니다.`;
  if ((event.type === "generalRecruited" || event.type === "generalRecruitmentFailed") && event.envoyId !== undefined) {
    const outcome = event.type === "generalRecruited" ? "합류" : "초빙 거절";
    return `${cityName(event.cityId)} · ${generalName(event.generalId)} ${outcome} · 사신 ${generalName(event.envoyId)} · 금 ${signed(-event.goldSpent)}`;
  }
  if (event.type === "generalDiscovered" || event.type === "generalRecruited") return generalName(event.generalId);
  if (event.type === "generalFateResolved") {
    const fateText = event.fate === "captured" ? "포획" : event.fate === "kia" ? "전사" : "도주";
    const destination = event.destinationCityId === undefined ? "" : ` (${cityName(event.destinationCityId)})`;
    return `${generalName(event.generalId)} (${factionName(event.factionId)}) ${fateText}${destination}`;
  }
  if (event.type === "prisonerResolved") {
    const result = event.disposition === "recruit"
      ? event.success ? "등용 합류" : "등용 거절"
      : event.disposition === "execute" ? "처형" : "석방";
    return `${factionName(event.factionId)} · 포로 ${generalName(event.generalId)} ${result}`;
  }
  if (event.type === "rulerSucceeded") {
    return `${factionName(event.factionId)} · ${generalName(event.previousRulerId)} 뒤를 이어 ${generalName(event.newRulerId)} 즉위`;
  }
  if (event.type === "generalRewarded") {
    return `${factionName(event.factionId)} · ${generalName(event.generalId)} 포상 (충성 ${event.previousLoyalty}→${event.newLoyalty} · 금 -${formatNumber(event.goldSpent)})`;
  }
  if (event.type === "keyRetainerDesignated") {
    const roleLabel = event.role === "retainer" ? "중신" : "태수";
    const actionLabel = event.assigned ? "지정" : "해제";
    return `${factionName(event.factionId)} · ${generalName(event.generalId)} ${roleLabel} ${actionLabel}`;
  }
  if (event.type === "generalLoyaltyAdjusted") {
    return `${factionName(event.factionId)} · ${generalName(event.generalId)} 충성 ${event.previousLoyalty}→${event.newLoyalty}`;
  }
  if (event.type === "eventTriggered") {
    const gameEvent = stateBefore?.events.find((candidate) => candidate.id === event.eventId)
      ?? stateAfter?.events.find((candidate) => candidate.id === event.eventId);
    const heading = event.cityId === undefined ? event.title : `${cityName(event.cityId)} · ${event.title}`;
    return gameEvent === undefined ? heading : `${heading} · ${gameEvent.narrative}`;
  }
  if (event.type === "eventChoiceResolved") {
    const eventBefore = stateBefore?.events.find((candidate) => candidate.id === event.eventId);
    const choice = eventBefore?.choices.find((candidate) => candidate.id === event.choiceId);
    const result = event.resultText ?? `선택 ${choice?.label ?? event.choiceId}`;
    const headline = event.cityId === undefined ? result : `${cityName(event.cityId)} · ${result}`;
    return choice === undefined || stateBefore === undefined ? headline
      : `${headline} · ${summarizeEventChoice(stateBefore, choice, stateAfter)}`;
  }
  if (event.type === "citySupplyChanged") return `${cityName(event.cityId)} · ${event.isSupplied ? "보급 연결" : "보급 단절"}`;
  if (event.type === "campaignEnded") {
    const result = event.result === "victory" ? "전 도시 통일 승리" : "마지막 영토 상실로 패배";
    return `${factionName(event.playerFactionId)} · ${cityName(event.cityId)} · ${result}`;
  }
  if ("factionId" in event) return factionName(event.factionId);
  return "명령 결과가 상태에 반영되었습니다.";
}

export function latestMonthOutcome(replay: ReplayDocument): MonthOutcomeSummary | null {
  const advances = replay.domainEvents.filter((entry) => entry.event.type === "turnAdvanced");
  const currentAdvance = advances.at(-1);
  if (currentAdvance === undefined || currentAdvance.event.type !== "turnAdvanced") return null;
  const previousAdvance = advances.at(-2);
  const stateAfter = replay.snapshots[currentAdvance.commandIndex + 1]?.state;
  const stateBefore = previousAdvance === undefined
    ? replay.snapshots[0]?.state
    : replay.snapshots[previousAdvance.commandIndex + 1]?.state;
  if (stateAfter === undefined || stateBefore === undefined) return null;

  const playerFaction = stateAfter.factions[stateAfter.playerFactionId];
  if (playerFaction === undefined) return null;
  const firstCommandIndex = previousAdvance?.commandIndex ?? -1;
  const monthEvents = replay.domainEvents.filter((entry) =>
    entry.commandIndex > firstCommandIndex && entry.commandIndex <= currentAdvance.commandIndex);
  const settlement = [...monthEvents].reverse().find((entry) =>
    entry.event.type === "monthlySettlement" && entry.event.factionId === stateAfter.playerFactionId);
  if (settlement === undefined || settlement.event.type !== "monthlySettlement") return null;

  const battleOutcomes = monthEvents
    .filter((entry) => entry.event.type === "battleResolved")
    .map((entry) => battleOutcomeSummary(replay, entry, stateAfter.playerFactionId, monthEvents))
    .filter((summary): summary is string => summary !== null);
  const battleCityIds = new Set(monthEvents.flatMap((entry) =>
    entry.event.type === "battleResolved" ? [entry.event.targetCityId] : []));
  const territoryChanges = territorySummary(stateBefore, stateAfter, playerFaction.id, battleCityIds);
  const outcomeParts = [...battleOutcomes, ...territoryChanges];

  return {
    year: currentAdvance.event.previousYear,
    month: currentAdvance.event.previousMonth,
    factionName: playerFaction.name,
    goldIncome: settlement.event.goldIncome,
    foodChange: settlementFoodChange(replay, settlement, stateAfter, playerFaction.id, settlement.event),
    foodIncome: settlement.event.foodIncome,
    maintenance: settlement.event.maintenance,
    outcome: outcomeParts.length === 0 ? "전투·영토 변화 없음" : outcomeParts.slice(0, 2).join(" · "),
  };
}

export function summarizeResolvedBattle(replay: ReplayDocument, battleId: string, factionId: GameState["playerFactionId"]): string | null {
  const resolution = [...replay.domainEvents].reverse().find((entry) =>
    entry.event.type === "battleResolved" && entry.event.battleId === battleId);
  return resolution === undefined ? null : battleOutcomeSummary(replay, resolution, factionId, replay.domainEvents);
}

function battleOutcomeSummary(
  replay: ReplayDocument,
  resolution: ReplayEvent,
  playerFactionId: GameState["playerFactionId"],
  entries: readonly ReplayEvent[],
): string | null {
  return summarizePlayerBattle(replay, entries, resolution, playerFactionId);
}

function settlementFoodChange(
  replay: ReplayDocument,
  settlement: ReplayEvent,
  stateAfter: GameState,
  factionId: GameState["playerFactionId"],
  event: Extract<DomainEvent, { readonly type: "monthlySettlement" }>,
): number {
  const stateBefore = replay.snapshots[settlement.commandIndex]?.state;
  const stateAfterCommand = replay.snapshots[settlement.commandIndex + 1]?.state ?? stateAfter;
  const foodBefore = stateBefore?.factions[factionId]?.food;
  const foodAfter = stateAfterCommand.factions[factionId]?.food;
  return foodBefore === undefined || foodAfter === undefined ? event.foodIncome - event.maintenance : foodAfter - foodBefore;
}

function summarizePlayerBattle(
  replay: ReplayDocument,
  monthEvents: readonly ReplayEvent[],
  resolution: ReplayEvent,
  playerFactionId: GameState["playerFactionId"],
): string | null {
  if (resolution.event.type !== "battleResolved") return null;
  const resolved = resolution.event;
  const start = monthEvents.find((entry) =>
    entry.event.type === "battleStarted" && entry.event.battleId === resolved.battleId);
  if (start?.event.type !== "battleStarted") return null;
  const stateBefore = replay.snapshots[start.commandIndex]?.state;
  const stateAfter = replay.snapshots[resolution.commandIndex + 1]?.state;
  if (stateBefore === undefined || stateAfter === undefined) return null;
  const battle = start.event;
  if (battle.attackerFactionId !== playerFactionId && battle.defenderFactionId !== playerFactionId) return null;
  const targetCityName = stateBefore.cities[battle.targetCityId]?.name ?? battle.targetCityId;
  const playerWon = resolved.winnerFactionId === playerFactionId;
  const playerWasAttacker = battle.attackerFactionId === playerFactionId;
  if (resolved.attackerSurvivors !== undefined && resolved.defenderSurvivors !== undefined) {
    const original = playerWasAttacker ? battle.attackerTroops : battle.defenderTroops;
    const survivors = playerWasAttacker ? resolved.attackerSurvivors : resolved.defenderSurvivors;
    const destination = !playerWasAttacker && resolved.defenderRetreatCityId !== undefined
      ? stateAfter.cities[resolved.defenderRetreatCityId]?.name
      : playerWasAttacker && !playerWon ? stateAfter.cities[battle.sourceCityId]?.name : undefined;
    return `${targetCityName} ${playerWon ? "승리" : "패배"} · ${battleReasons[resolved.cause]} · 손실 ${formatNumber(Math.max(0, original - survivors))}명 · 생존 ${formatNumber(survivors)}명${destination === undefined ? "" : ` · ${destination}로 귀환`}`;
  }
  const retreat = monthEvents.find((entry) =>
    entry.event.type === "battleRetreated" && entry.event.battleId === battle.battleId && entry.event.factionId === playerFactionId);
  if (retreat?.event.type === "battleRetreated") {
    return `${targetCityName}에서 퇴각 · ${formatNumber(retreat.event.survivors)}명 귀환 · ${formatNumber(retreat.event.casualties)}명 손실`;
  }

  const capture = monthEvents.find((entry) => entry.commandIndex === resolution.commandIndex
    && entry.event.type === "cityCaptured" && entry.event.cityId === battle.targetCityId);
  if (capture?.event.type === "cityCaptured" && capture.event.newFactionId === playerFactionId) {
    return `${targetCityName} 점령 · 생존 병력 ${formatNumber(capture.event.survivingTroops)}명`;
  }
  if (capture?.event.type === "cityCaptured" && capture.event.previousFactionId === playerFactionId) {
    return `${targetCityName} 함락 · 적 생존 병력 ${formatNumber(capture.event.survivingTroops)}명`;
  }

  if (playerWon && !playerWasAttacker) {
    const casualties = battleLosses(monthEvents, replay, battle.battleId, playerFactionId);
    const casualtySummary = casualties === 0 ? "병력 피해 없음" : `병력 -${formatNumber(casualties)}명`;
    return `${targetCityName} 방어 성공 · ${casualtySummary}`;
  }
  if (!playerWon && playerWasAttacker) {
    const sourceCity = stateBefore.cities[battle.sourceCityId];
    const sourceAfter = stateAfter.cities[battle.sourceCityId];
    const survivors = sourceCity === undefined || sourceAfter === undefined
      ? 0
      : Math.max(0, sourceAfter.troops - (sourceCity.troops - battle.attackerTroops));
    const casualties = Math.max(0, battle.attackerTroops - survivors);
    return `${targetCityName} 공격 실패 · ${formatNumber(survivors)}명 귀환 · ${formatNumber(casualties)}명 손실`;
  }
  return `${targetCityName} 전투 ${playerWon ? "승리" : "패배"}`;
}

function battleLosses(
  monthEvents: readonly ReplayEvent[],
  replay: ReplayDocument,
  battleId: string,
  factionId: GameState["playerFactionId"],
): number {
  return monthEvents.reduce((total, entry) => {
    const event = entry.event;
    if (event.type !== "battleAttackResolved" && event.type !== "battleTacticResolved") return total;
    if (event.battleId !== battleId || event.targetGeneralId === null) return total;
    const before = replay.snapshots[entry.commandIndex]?.state;
    const targetFactionId = before?.battle?.units[event.targetGeneralId]?.factionId
      ?? before?.generals[event.targetGeneralId]?.factionId;
    if (targetFactionId === factionId) return total + event.casualties;
    if (event.type !== "battleAttackResolved") return total;
    const attackerFactionId = before?.battle?.units[event.attackerGeneralId]?.factionId
      ?? before?.generals[event.attackerGeneralId]?.factionId;
    return attackerFactionId === factionId ? total + (event.counterCasualties ?? 0) : total;
  }, 0);
}

function territorySummary(
  before: GameState,
  after: GameState,
  factionId: GameState["playerFactionId"],
  citiesExplainedByBattles: ReadonlySet<string> = new Set(),
): string[] {
  const gained = Object.values(after.cities)
    .filter((city) => city.factionId === factionId
      && before.cities[city.id]?.factionId !== factionId
      && !citiesExplainedByBattles.has(city.id))
    .map((city) => `${city.name} 확보`);
  const lost = Object.values(before.cities)
    .filter((city) => city.factionId === factionId
      && after.cities[city.id]?.factionId !== factionId
      && !citiesExplainedByBattles.has(city.id))
    .map((city) => `${city.name} 상실`);
  return [...gained, ...lost];
}

function formatNumber(value: number): string {
  return new Intl.NumberFormat("ko-KR").format(Math.abs(value));
}

function signed(value: number): string {
  return `${value < 0 ? "−" : "+"}${formatNumber(value)}`;
}
