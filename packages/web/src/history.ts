import { formatNumber } from "./format-number.js";
import { timeLimitDefenseLabel } from "./battle-rules-copy.js";
import { battleTerrainName } from "./BattleMarkers.js";
import { describeCourtDirective, strategyPolicyLabels } from "./advice.js";
import { DIPLOMACY_COST, eventCostError } from "../../core/src/game.js";
import type { CitySpecialization, DomainEvent, EventChoice, EventEffect, FactionId, GameState } from "../../core/src/model.js";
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
  readonly tradeGoldIncome?: number;
  readonly tradeRouteCount?: number;
  readonly goldChange: number;
  readonly spend: { readonly recruitment: number; readonly development: number; readonly diplomacy: number; readonly other: number };
  readonly marches: number;
  readonly foodChange: number;
  readonly foodIncome: number;
  readonly maintenance: number;
  readonly spoiledFood: number;
  readonly outcome: string;
  readonly otherFactionBattles: number;
  readonly otherFactionOrders: number;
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
      resourceName: resource === "gold" ? "금" : "군량", upperBound: null, read: (snapshot) => snapshot.factions[id]?.[resource] };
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

export function replayEventDate(replay: ReplayDocument, entry: ReplayEvent, index = replay.domainEvents.indexOf(entry)): ReplayEventDate | undefined {
  if (entry.event.type === "truceExpired") return absoluteMonthDate(entry.event.month);
  if (entry.event.type === "turnAdvanced" || entry.event.type === "campaignEnded") {
    return { year: entry.event.year, month: entry.event.month };
  }
  for (let nextIndex = index + 1; index >= 0 && nextIndex < replay.domainEvents.length; nextIndex += 1) {
    const next = replay.domainEvents[nextIndex]!;
    if (next.commandIndex !== entry.commandIndex) break;
    if (next.event.type === "turnAdvanced") return { year: next.event.previousYear, month: next.event.previousMonth };
  }
  const snapshot = replay.snapshots[entry.commandIndex + 1];
  const state = snapshot?.afterCommandCount === entry.commandIndex + 1 ? snapshot.state : undefined;
  return state === undefined ? undefined : { year: state.year, month: state.month };
}

function involvesFaction(event: DomainEvent, factionId: FactionId, before?: GameState, after?: GameState): boolean {
  if (event.type === "campaignEnded" || event.type === "turnAdvanced") return true;
  if (event.type === "intelligenceReportRecorded" && event.report.observerFactionId === factionId) return true;
  if ("battleId" in event && [before?.battle, after?.battle].some((battle) => battle?.id === event.battleId
    && (battle.attackerFactionId === factionId || battle.defenderFactionId === factionId))) return true;
  if ("factionId" in event && event.factionId === factionId) return true;
  if ("targetFactionId" in event && event.targetFactionId === factionId) return true;
  if ("factionId" in event && event.factionId === factionId) return true;
  if ("proposerFactionId" in event && event.proposerFactionId === factionId) return true;
  if ("inviteeFactionId" in event && event.inviteeFactionId === factionId) return true;
  if ("leaderFactionId" in event && event.leaderFactionId === factionId) return true;
  if ("requiredFactionIds" in event && event.requiredFactionIds.includes(factionId)) return true;
  if (event.type === "infiltrationEffectApplied"
    && (event.attackerFactionId === factionId || before?.cities[event.targetCityId]?.factionId === factionId)) return true;
  if ("attackerFactionId" in event && "defenderFactionId" in event
    && (event.attackerFactionId === factionId || event.defenderFactionId === factionId)) return true;
  if ("winnerFactionId" in event && event.winnerFactionId === factionId) return true;
  if (event.type === "battleResolved" && event.loserFactionId === factionId) return true;
  if ("newFactionId" in event && (event.newFactionId === factionId || event.previousFactionId === factionId)) return true;
  if ("factionA" in event && (event.factionA === factionId || event.factionB === factionId)) return true;
  if (("requesterFactionId" in event && event.requesterFactionId === factionId)
    || ("providerFactionId" in event && event.providerFactionId === factionId)) return true;
  if (event.type === "infiltrationResolved") {
    return event.initiatorFactionId === factionId
      || (event.outcome === "exposed" && before?.cities[event.targetCityId]?.factionId === factionId);
  }
  return "cityId" in event && event.cityId != null
    && (before?.cities[event.cityId]?.factionId === factionId || after?.cities[event.cityId]?.factionId === factionId);
}

export function recentCampaignHistory(replay: ReplayDocument | undefined, factionId?: FactionId) {
  if (replay === undefined) return [];
  const history = [];
  for (let index = replay.domainEvents.length - 1; index >= 0 && history.length < 12; index -= 1) {
    const entry = replay.domainEvents[index]!;
    const before = replay.snapshots[entry.commandIndex]?.state;
    const after = replay.snapshots[entry.commandIndex + 1]?.state;
    if (factionId !== undefined && !involvesFaction(entry.event, factionId, before, after)) continue;
    history.push({ ...entry, sequence: index + 1, before, after, date: replayEventDate(replay, entry, index) });
  }
  return history;
}

const battleReasons = {
  routed: "전멸·패주", retreat: "퇴각", objective: "본성 점령", timeLimit: timeLimitDefenseLabel, attrition: "소모전 함락", empty: "빈 도시 진입",
} as const;

const citySpecializationLabels: Readonly<Record<CitySpecialization, string>> = {
  farmingLogistics: "둔전 병참",
  commercialTrade: "상업 교역",
  militaryFortress: "군사 요새",
  royalGovernance: "왕도 치세",
};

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
  if (event.type === "courtDirectiveChanged") return `국정 방침 · ${describeCourtDirective(stateAfter ?? stateBefore, event.directive)}`;
  if (event.type === "advisorDecisionProposed") return "책사가 군주의 결재를 요청했습니다.";
  if (event.type === "advisorDecisionResolved") {
    if (event.choice === "decline") return "책사의 제안을 보류했습니다.";
    if (event.choice === "alternative") return "군주가 고른 대안을 집행했습니다.";
    if (event.choice === "delegate") return "책사 추천안에 결재를 일임했습니다.";
    if (event.choice === "select") {
      const option = stateBefore?.pendingDecision?.kind === "strategy"
        ? stateBefore.pendingDecision.choices?.find((candidate) => candidate.id === event.optionId) : undefined;
      const label = option === undefined ? "선택한 안" : option.kind === "solo" ? "단독 출진" : option.kind === "support" ? "물자 지원"
        : option.kind === "cooperation" ? "합공" : option.kind === "defense" ? "방비" : option.kind === "truce" ? "휴전" : "책사 대안";
      return `군주가 ${label}을 선택해 집행했습니다.`;
    }
    return "군주의 결재를 집행했습니다.";
  }
  if (event.type === "advisorAgendaResolved") {
    return event.outcome === "resolved" ? "어전회의 안건의 결정을 집행했습니다."
      : event.outcome === "ignored" ? "어전회의 진언을 무시했습니다." : "기한이 지나 어전회의 안건이 만료되었습니다.";
  }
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
      ? event.foodIncome - event.maintenance - (event.spoiledFood ?? 0)
      : factionAfter.food - factionBefore.food;
    return `${factionName(event.factionId)} · 금 ${signed(event.goldIncome)}${event.tradeGoldIncome === undefined ? "" : ` (교역 ${signed(event.tradeGoldIncome)} · 경로 ${event.tradeRouteCount ?? 0}개)`} · 군량 순증 ${signed(foodChange)} (수입 ${signed(event.foodIncome)}${event.harvestLoss ? ` · 수확 재해 ${signed(-event.harvestLoss)}` : ""} · 유지비 ${signed(-event.maintenance)}${event.spoiledFood ? ` · 부패 ${signed(-event.spoiledFood)}` : ""})`;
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
    const battle = stateBefore?.battle;
    const casualties = battle?.id === event.battleId && event.attackerSurvivors !== undefined && event.defenderSurvivors !== undefined
      ? ` · 공격군 손실 ${formatNumber(Math.max(0, battle.initialAttackerTroops - event.attackerSurvivors))}명 · 수비군 손실 ${formatNumber(Math.max(0, battle.initialDefenderTroops - event.defenderSurvivors))}명`
      : "";
    return `${factionName(event.winnerFactionId)} 승리 · ${cityName(event.targetCityId)} · ${battleReasons[event.cause]}로 종료${casualties}`;
  }
  if (event.type === "cityCaptured") {
    return `${cityName(event.cityId)} · ${factionName(event.previousFactionId)} → ${factionName(event.newFactionId)} · 생존 병력 ${formatNumber(event.survivingTroops)}명`;
  }
  if (event.type === "citySpecializationScheduled") {
    const assignment = event.specialization === null ? "책사 자동" : `${citySpecializationLabels[event.specialization]} 고정`;
    return `${cityName(event.cityId)} · ${assignment} 예약 · ${formatAbsoluteMonth(event.effectiveAtMonth)}부터 적용`;
  }
  if (event.type === "citySpecializationApplied") {
    return `${cityName(event.cityId)} · ${citySpecializationLabels[event.specialization]} · ${event.pinned ? "도시별 고정" : "책사 자동 배정"}`;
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
  if (event.type === "cityDevelopmentImproved") return `${cityName(event.cityId)} · ${((stateBefore?.realmEconomyRulesVersion ?? stateAfter?.realmEconomyRulesVersion ?? 0) >= 2) ? "농업" : "개발"} ${event.previousDevelopment} → ${event.newDevelopment}`;
  if (event.type === "cityCommerceImproved") return `${cityName(event.cityId)} · 상업 ${event.previousCommerce} → ${event.newCommerce}`;
  if (event.type === "cityIrrigationImproved") return `${cityName(event.cityId)} · 치수 ${event.previousIrrigation} → ${event.newIrrigation}`;
  if (event.type === "cityStabilized") return `${cityName(event.cityId)} · 민충성 ${event.previousMorale} → ${event.newMorale}`;
  if (event.type === "troopsTrained") return `${cityName(event.cityId)} 훈련 +${event.newTraining - event.previousTraining}`;
  if (event.type === "troopsRecruited") return `${cityName(event.cityId)} 징병 +${formatNumber(event.count)}명`;
  if (event.type === "troopsTransported") {
    return `${cityName(event.sourceCityId)} → ${cityName(event.targetCityId)} · ${formatNumber(event.count)}명`;
  }
  if (event.type === "diplomacyFailed") {
    const objective = event.objective === "truce" ? "휴전" : "동맹";
    return `${factionName(event.factionId)} · ${factionName(event.targetFactionId)}의 ${objective} 제안 거절 · 금 ${signed(-event.goldSpent)}`;
  }
  if (event.type === "diplomacySucceeded") {
    const targetName = factionName(event.targetFactionId);
    const objective = event.objective === "truce" ? "휴전" : "동맹";
    const effect = event.objective === "truce" && event.expiresAtMonth !== null
      ? ` · ${formatAbsoluteMonth(event.expiresAtMonth)}부터 출진 가능`
      : "";
    return `${factionName(event.factionId)} · ${targetName}과 ${objective} 성립${effect} · 금 ${signed(-event.goldSpent)}`;
  }
  if (event.type === "allianceCancelled") {
    return `${factionName(event.factionId)} · ${factionName(event.targetFactionId)}과 동맹 해제 · 적대 관계 복귀 · 금 ${signed(-event.goldSpent)}`;
  }
  if (event.type === "coercionOffered") {
    return `${factionName(event.proposerFactionId)} → ${factionName(event.targetFactionId)} 위압 요구 · 국력 ${event.powerRatio.toFixed(1)}배 · 조공 금 ${formatNumber(event.tributeGold)} · ${formatAbsoluteMonth(event.responseDueMonth)}까지 응답`;
  }
  if (event.type === "coercionAccepted") {
    return `${factionName(event.targetFactionId)} → ${factionName(event.proposerFactionId)} 조공 금 ${formatNumber(event.tributeGold)} · ${formatAbsoluteMonth(event.expiresAtMonth)}까지 상호 불가침`;
  }
  if (event.type === "coercionRejected") {
    return `${factionName(event.targetFactionId)}이 ${factionName(event.proposerFactionId)}의 위압 요구를 거절했습니다.`;
  }
  if (event.type === "coercionExpired") {
    return event.phase === "offer"
      ? `위압 요구 만료 · ${factionName(event.proposerFactionId)} → ${factionName(event.targetFactionId)}`
      : `조건부 불가침 만료 · ${factionName(event.proposerFactionId)} ↔ ${factionName(event.targetFactionId)}`;
  }
  if (event.type === "coercionCancelled") {
    const reason = event.reason === "alliance-formed" ? "동맹 성립" : "세력 소멸";
    return `위압 협약 종료 · ${reason} · ${factionName(event.proposerFactionId)} ↔ ${factionName(event.targetFactionId)}`;
  }
  if (event.type === "diplomaticContractProposed") {
    const kind = event.kind === "ultimatum" ? "최후통첩" : "계약형 휴전";
    return `${factionName(event.proposerFactionId)} → ${factionName(event.targetFactionId)} ${kind} 제안 (${event.terms.durationMonths}개월 · ${formatAbsoluteMonth(event.expiresAtMonth)}까지)`;
  }
  if (event.type === "diplomaticContractResolved") {
    const kind = event.kind === "ultimatum" ? "최후통첩" : "계약형 휴전";
    const outcomeLabels = {
      "accepted-executed": "합의 이행",
      countered: "역제안",
      rejected: "거절",
      expired: "만료",
      withdrawn: "철회",
    } as const;
    return `${kind} ${outcomeLabels[event.status]} · ${factionName(event.proposerFactionId)} ↔ ${factionName(event.targetFactionId)}`;
  }
  if (event.type === "annexationOffered") {
    return `${factionName(event.proposerFactionId)} → ${factionName(event.targetFactionId)} 평화 합병 제안 · 국력 ${event.powerRatio.toFixed(1)}배 · ${formatAbsoluteMonth(event.responseDueMonth)}까지 응답`;
  }
  if (event.type === "annexationRejected") {
    return `${factionName(event.targetFactionId)}이 ${factionName(event.proposerFactionId)}의 평화 합병 제안을 거절했습니다.`;
  }
  if (event.type === "annexationExpired") {
    return `평화 합병 제안 만료 · ${factionName(event.proposerFactionId)} → ${factionName(event.targetFactionId)}`;
  }
  if (event.type === "annexationCancelled") {
    const reason = event.reason === "faction-eliminated" ? "세력 소멸" : "제안 자격 상실";
    return `평화 합병 제안 취소 · ${reason} · ${factionName(event.proposerFactionId)} → ${factionName(event.targetFactionId)}`;
  }
  if (event.type === "annexationAccepted") {
    const transferred = [event.goldTransferred > 0 ? `금 ${formatNumber(event.goldTransferred)}` : "",
      event.foodTransferred > 0 ? `군량 ${formatNumber(event.foodTransferred)}` : ""].filter(Boolean).join(" · ");
    return `${factionName(event.targetFactionId)} → ${factionName(event.proposerFactionId)} 평화 합병 · 도시 ${event.cityIds.length}곳 · 병력 ${formatNumber(event.troopsTransferred)}명 · 장수 ${event.generalsRetained}명${transferred === "" ? "" : ` · ${transferred}`}${event.supportDebtInherited > 0 ? ` · 지원 채무 승계 ${formatNumber(event.supportDebtInherited)}` : ""}${event.supportDebtExtinguished > 0 ? ` · 양자 채무 소멸 ${formatNumber(event.supportDebtExtinguished)}` : ""}`;
  }
  if (event.type === "antiHegemonyInvitationSent") {
    return `${factionName(event.proposerFactionId)} → ${factionName(event.inviteeFactionId)} 반패권 연합 초대 · ${factionName(event.targetFactionId)} 견제 · ${formatAbsoluteMonth(event.responseDueMonth)}까지 응답`;
  }
  if (event.type === "antiHegemonyInvitationAccepted") {
    return `${factionName(event.inviteeFactionId)} · ${factionName(event.targetFactionId)} 견제 연합 ${event.formed ? "결성" : "가입"} · ${formatAbsoluteMonth(event.expiresAtMonth)}까지`;
  }
  if (event.type === "antiHegemonyInvitationRejected") {
    return `${factionName(event.inviteeFactionId)} · ${factionName(event.proposerFactionId)}의 연합 초대 거절`;
  }
  if (event.type === "antiHegemonyInvitationExpired") {
    return `반패권 연합 초대 만료 · ${factionName(event.proposerFactionId)} → ${factionName(event.inviteeFactionId)}`;
  }
  if (event.type === "antiHegemonyMemberLeft") {
    return `${factionName(event.factionId)} 연합 탈퇴 · ${event.dissolved ? "연합 해산" : `새 맹주 ${factionName(event.leaderFactionId)}`}`;
  }
  if (event.type === "antiHegemonyCoalitionClosed") {
    const reason = event.reason === "expired" ? "기간 만료"
      : event.reason === "leader-eliminated" ? "맹주 멸망"
        : event.reason === "target-eliminated" ? "대상 멸망" : "회원 부족";
    return `${factionName(event.targetFactionId)} 견제 연합 종료 · ${reason}`;
  }
  if (event.type === "antiHegemonyRenewalProposed") {
    return `${factionName(event.proposerFactionId)} 연합 기간 갱신 제안 · ${formatAbsoluteMonth(event.responseDueMonth)}까지 회원 동의`;
  }
  if (event.type === "antiHegemonyRenewalAccepted") {
    return `반패권 연합 갱신 · ${formatAbsoluteMonth(event.expiresAtMonth)}까지`;
  }
  if (event.type === "antiHegemonyRenewalRejected") {
    return `${factionName(event.factionId)} 연합 갱신 거절`;
  }
  if (event.type === "antiHegemonyRenewalExpired") {
    return `반패권 연합 갱신 응답 만료`;
  }
  if (event.type === "intelligenceReportRecorded") {
    const report = event.report;
    const subject = factionName(report.subjectFactionId);
    const evidence = report.evidenceKind === "garrison-buildup" ? "접경 병력 증강"
      : report.evidenceKind === "troop-transfer" ? "병력 이동"
        : report.evidenceKind === "frontier-march" ? "출진 관측"
          : report.evidenceKind === "food-support-delivery" ? "공개 군량 지원" : "공개 외교 교섭";
    const location = report.locationCityId === undefined ? "" : ` · ${cityName(report.locationCityId)}`;
    const movement = report.troopCount === undefined
      ? report.foodCount === undefined ? "" : ` · 군량 ${formatNumber(report.foodCount)} 이전`
      : ` ${formatNumber(report.troopCount)}명`;
    const assessment = report.assessmentKind === "possible-march"
      ? ` · ${report.predictedTargetCityIds.map(cityName).join("·") || "접경"} 출진 추정 · 신뢰도 ${report.confidence}%`
      : report.assessmentKind === "march-observed" ? " · 출진 사실 관측 · 신뢰도 100%"
        : report.assessmentKind === "supply-transfer-observed" ? " · 군량 지원 이행 관측 · 신뢰도 100%"
          : ` · 외교 압박 해석 · 신뢰도 ${report.confidence}%`;
    const reasonLabels: Record<(typeof report.rationale)[number], string> = {
      "within-two-hops": "2홉 관찰권",
      "adjacent-frontier": "접경 인접",
      "hostile-relationship": "적대 관계",
      "garrison-increase": "주둔 증강",
      "troop-transfer": "병력 수송",
      "public-diplomacy-event": "공개 외교 사건",
      "food-support": "지원 계약 군량 이전",
      "nearby-march": "인접 출진",
      "adviser-style-match": "책사 성향과 맞는 해석",
    };
    const reasons = report.rationale.length === 0 ? "" : ` · 근거: ${report.rationale.map((reason) => reasonLabels[reason]).join("/ ")}`;
    const alternatives = report.alternatives.length === 0 ? "" : ` · 대안: ${report.alternatives.join("/")}`;
    const expiry = report.expiresAtMonth === undefined ? "" : ` · ${formatAbsoluteMonth(report.expiresAtMonth)}까지 관찰`;
    return `${subject} ${evidence}${location}${movement}${assessment}${reasons}${expiry}${alternatives}`;
  }
  if (event.type === "supportRequested") {
    const requested = [event.gold > 0 ? `금 ${formatNumber(event.gold)}` : "", event.food > 0 ? `군량 ${formatNumber(event.food)}` : ""]
      .filter(Boolean).join(" · ");
    const rival = event.strategicTargetFactionId === undefined ? ""
      : ` · ${factionName(event.strategicTargetFactionId)} 견제 지원 · 금 -${formatNumber(event.goldSpent ?? 0)}`;
    return `${factionName(event.requesterFactionId)} → ${factionName(event.providerFactionId)} 지원 요청 · ${requested}${rival} · ${formatAbsoluteMonth(event.expiresAtMonth)}까지`;
  }
  if (event.type === "intrigueResolved") {
    const pair = `${factionName(event.factionA)}·${factionName(event.factionB)}`;
    const source = event.initiatorFactionId === undefined ? "출처 미상" : factionName(event.initiatorFactionId);
    if (event.outcome === "alliance-weakened") return `${pair} 동맹이 중립으로 약화 · ${source}의 이간 · 근거 채무 ${formatNumber(event.netSupportDebt)}`;
    if (event.outcome === "exposed") return `${source}의 이간이 발각됨 · 금 -${formatNumber(event.goldSpent)} · 신뢰도 -${event.reputationCost}`;
    return `${source}의 이간 공작 실패 · 금 -${formatNumber(event.goldSpent)}`;
  }
  if (event.type === "infiltrationResolved") {
    const city = cityName(event.targetCityId);
    const source = event.initiatorFactionId === undefined ? "출처 미상" : factionName(event.initiatorFactionId);
    if (event.outcome === "planted") {
      return `${city} 내응 작전 준비 · ${formatAbsoluteMonth(event.expiresAtMonth ?? 0)}까지 · 성공 ${event.successChance}% · 금 -${formatNumber(event.goldSpent)}`;
    }
    if (event.outcome === "exposed") {
      return `${city} 내응 공작 발각 · ${source} · 금 -${formatNumber(event.goldSpent)} · 신뢰도 -${event.reputationCost}`;
    }
    return `${city} 내응 공작 실패 · 금 -${formatNumber(event.goldSpent)}`;
  }
  if (event.type === "infiltrationEffectApplied") {
    return `${cityName(event.targetCityId)} · 성내 내응으로 방어 초기 사기 -${event.defenderMoraleLoss}`;
  }
  if (event.type === "supportAccepted") return `${factionName(event.providerFactionId)} · 지원 요청 수락`;
  if (event.type === "supportRejected") {
    return `${factionName(event.providerFactionId)} · 지원 요청 거절${event.reputationCost > 0 ? ` · 신뢰도 -${event.reputationCost}` : ""}`;
  }
  if (event.type === "supportFulfilled") {
    const transfer = [event.gold > 0 ? `금 ${formatNumber(event.gold)}` : "", event.food > 0 ? `군량 ${formatNumber(event.food)}` : ""]
      .filter(Boolean).join(" · ");
    return `${factionName(event.providerFactionId)} → ${factionName(event.requesterFactionId)} 지원 이행 · ${transfer}${event.debtRepaid > 0 ? ` · 채무 상환 ${formatNumber(event.debtRepaid)}` : event.debtAdded > 0 ? ` · 채무 +${formatNumber(event.debtAdded)}` : ""}`;
  }
  if (event.type === "supportExpired") {
    return `지원 요청 만료 · ${factionName(event.requesterFactionId)} → ${factionName(event.providerFactionId)}${event.reputationCost > 0 ? ` · 신뢰도 -${event.reputationCost}` : ""}`;
  }
  if (event.type === "supportCancelled") {
    const reason = event.reason === "requester-cancelled" ? "요청자 취소"
      : event.reason === "relationship-lost" ? "관계 자격 상실" : "세력 소멸";
    return `지원 요청 취소 · ${reason} · ${factionName(event.requesterFactionId)} ↔ ${factionName(event.providerFactionId)}`;
  }
  if (event.type === "cooperationRequested") {
    return `${factionName(event.requesterFactionId)} → ${factionName(event.providerFactionId)} 합공 요청 · ${factionName(event.targetFactionId)}의 ${cityName(event.requesterTargetCityId)} 전선 · 금 -200 · ${formatAbsoluteMonth(event.expiresAtMonth)}까지`;
  }
  if (event.type === "cooperationAccepted") {
    return `${factionName(event.providerFactionId)} 합공 수락 · 별도 전선 ${cityName(event.providerTargetCityId)} · 각자 기존 합법 출진`;
  }
  if (event.type === "cooperationRejected") {
    return `${factionName(event.providerFactionId)} 합공 거절${event.reputationCost > 0 ? ` · 신뢰도 -${event.reputationCost}` : ""}`;
  }
  if (event.type === "cooperationFulfilled") {
    return `${factionName(event.requesterFactionId)} · ${factionName(event.providerFactionId)} ${factionName(event.targetFactionId)}에 별도 전선 출진 · 합공 이행`;
  }
  if (event.type === "cooperationExpired") {
    const missed = event.missingFactionIds.map(factionName).join(" · ");
    return `합공 약속 만료 · ${missed === "" ? "수락 전 만료" : `불이행 ${missed} · 신뢰도 -2`}`;
  }
  if (event.type === "cooperationCancelled") {
    const reason = event.reason === "requester-cancelled" ? "요청자 취소"
      : event.reason === "relationship-lost" ? "관계·전선 변경" : "세력 소멸";
    return `합공 약속 취소 · ${reason} · ${factionName(event.requesterFactionId)} ↔ ${factionName(event.providerFactionId)}`;
  }
  if (event.type === "truceExpired") {
    return `${factionName(event.factionA)} · ${factionName(event.factionB)} 휴전 만료 · 적대 관계 복귀`;
  }
  if (event.type === "battleUnitMoved") {
    const battle = stateAfter?.battle?.id === event.battleId ? stateAfter.battle : stateBefore?.battle;
    const samePosition = ({ q, r }: typeof event.to) => q === event.to.q && r === event.to.r;
    const objective = battle?.formation?.objectives?.find(samePosition);
    const terrain = battle?.tiles.find(({ position }) => samePosition(position))?.terrain;
    const destination = objective === undefined ? (terrain === undefined ? "전장" : battleTerrainName(terrain, battle?.formation?.stronghold !== undefined))
      : objective.isVictoryObjective ? "본성" : "전술 거점";
    return `${generalName(event.generalId)} 이동 · 도착 ${destination}`;
  }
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

  const previousGold = stateBefore.factions[playerFaction.id]?.gold ?? playerFaction.gold;
  const spend = { recruitment: 0, development: 0, diplomacy: 0, other: 0 };
  let marches = 0;
  for (const { event } of monthEvents) {
    if (event.type === "battleStarted" && event.attackerFactionId === playerFaction.id) marches += 1;
    if (!("factionId" in event) || event.factionId !== playerFaction.id) continue;
    switch (event.type) {
      case "troopsRecruited":
        spend.recruitment += event.goldSpent;
        break;
      case "cityCommerceImproved":
      case "cityDevelopmentImproved":
      case "cityIrrigationImproved":
      case "cityStabilized":
        spend.development += event.goldSpent;
        break;
      case "allianceCancelled":
      case "diplomacyFailed":
      case "diplomacySucceeded":
        spend.diplomacy += event.goldSpent;
        break;
      case "hostilityDeclared":
        spend.diplomacy += DIPLOMACY_COST;
        break;
      default:
        if ("goldSpent" in event) spend.other += event.goldSpent;
    }
  }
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
    ...(settlement.event.tradeGoldIncome === undefined ? {} : {
      tradeGoldIncome: settlement.event.tradeGoldIncome,
      tradeRouteCount: settlement.event.tradeRouteCount ?? 0,
    }),
    goldChange: playerFaction.gold - previousGold,
    spend,
    marches,
    foodChange: settlementFoodChange(replay, settlement, stateAfter, playerFaction.id, settlement.event),
    foodIncome: settlement.event.foodIncome,
    maintenance: settlement.event.maintenance,
    spoiledFood: settlement.event.spoiledFood ?? 0,
    outcome: outcomeParts.length === 0 ? "전투·영토 변화 없음" : outcomeParts.slice(0, 2).join(" · "),
    otherFactionBattles: monthEvents.filter(({ event }) => event.type === "battleResolved"
      && event.winnerFactionId !== playerFaction.id && event.loserFactionId !== playerFaction.id).length,
    otherFactionOrders: replay.commands.slice(firstCommandIndex + 1, currentAdvance.commandIndex + 1)
      .filter(({ command, outcome }) => command.type === "aiAction" && outcome.ok).length,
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

function signed(value: number): string {
  return `${value < 0 ? "−" : "+"}${formatNumber(Math.abs(value))}`;
}
