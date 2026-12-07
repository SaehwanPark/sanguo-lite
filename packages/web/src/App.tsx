import { MonthCloseResumeNotice } from "./MonthCloseResumeNotice.js";
import { AdvisorAdvice } from "./AdvisorAdvice.js";
import { BattleInspector, BattleMap, battleSelection } from "./BattleView.js";
import { cityActionCityId, commandIsAvailable } from "./command-availability.js";
import { projectCommittedCommand, type CommandFireImpact } from "./command-presentation.js";
import { formatNumber } from "./format-number.js";
import { StrategicMap } from "./StrategicMap.js";
import { reduceCampaignScreen, type CampaignScreen, type CampaignTab } from "./campaign-screen.js";
import { createBrowserCommandRun } from "./command-run.js";
import { advisorActive } from "../../core/src/advisor-court.js";
import { effectiveCitySpecialization } from "../../core/src/city-specialization.js";
import { absoluteMonth } from "../../core/src/calendar.js";
import { AdvisorCourt, AdvisorDecisionDialog, AdvisorDelegationCard, InitialAdvisorDialog } from "./AdvisorCourt.js";
import { cityActionCost, cityActionError, cityActionPoints, diminishingImprovementGain, trainingCost, trainingGain } from "../../core/src/city-actions.js";
import { recruitmentResourceCost } from "../../core/src/city-economy.js";
import { diplomacyReasonTags } from "../../core/src/diplomacy.js";
import { previewSupportRequest, supportDebtBetween, supportRejectionReputation } from "../../core/src/support-contracts.js";
import { SUPPORT_CONTRACT_CONFIG } from "../../core/src/support-contract-config.js";
import { COOPERATION_CONFIG } from "../../core/src/cooperation-config.js";
import { ANTI_HEGEMONY_CONFIG } from "../../core/src/anti-hegemony-config.js";
import { relationBetween } from "../../core/src/relations.js";
import { cityAdministrativeEfficiency, cityCivicMorale, foodStorageCapacity } from "../../core/src/economy.js";
import { MODELING_CONFIG } from "../../core/src/modeling-config.js";
import { useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState } from "preact/hooks";
import type { CampaignDifficulty, City, CityAction, CityId, CitySpecialization, DiplomaticPreference, DomainEvent, FactionId, GameCommand, DomainError, GameState, General, GeneralId } from "../../core/src/model.js";
import {
  MAX_KEY_RETAINERS,
  REWARD_GENERAL_GOLD,
  cityEconomicReasonTags,
  type CityEconomicReason,
  DEVELOPMENT_COST,
  GENERAL_RECRUITMENT_COST,
  GENERAL_SEARCH_COST,
  validateCommand,
  isGeneralActive,
  type BattleTargetAction,
  estimateMarchFoodCost,
  estimateCityImprovementIncomeChange,
  previewNegotiation,
  estimatePublicFactionPower,
  publicFactionPowerRatio,
  previewCoercionOffer,
  evaluateDiplomaticContract,
  previewDiplomaticContract,
  previewAnnexationOffer,
  annexationAcceptanceScore,
  antiHegemonyAcceptanceScore,
  estimateGeneralRecruitmentSuccessChance,
  estimateGeneralSearchSuccessChance,
  estimatePrisonerRecruitChance,
  listLegalCommands,
  listRecruitableTroopCounts,
  maximumMarchTroops,
  previewSowDiscord,
  INTRIGUE_CONFIG,
  previewPlantInfiltration,
  INFILTRATION_CONFIG,
} from "../../core/src/game.js";
import { CITY_GARRISON_CAP, availableMarchTroops, planMarchCommitment, siegeConcentrationEnabled } from "../../core/src/siege-concentration.js";
import { compactReplay, replayStepOptions, siegeRulesActive, type ReplayDocument } from "../../core/src/replay.js";
import { formatAbsoluteMonth, latestMonthOutcome, recentCampaignHistory, summarizeDomainEvent, summarizeEventChoice, summarizeResolvedBattle } from "./history.js";
import { ChronicleHighlights, ChronicleView, OfficerChronicle } from "./CampaignRecords.js";
import { projectChronicle } from "./chronicle.js";
import { appearedThisMonth, availableFreeGenerals, campaignAdvisor, cityAdvice, tacticalAdvice } from "./advice.js";
import { findVulnerableFronts } from "./frontline.js";
import type { CampaignAsset } from "../../data/src/catalog.js";
import { campaignCatalog, campaignName, defaultCampaign, recommendedFaction } from "./campaigns.js";
import { PresentationOptions, SpeedPicker } from "./PresentationOptions.js";
import { allottedTurnDelay, automaticTurnInterval, CampaignAudio, commandSound, deriveManualDomesticHighlight, eventMapCity, loadPresentationSettings, mapImpact, savePresentationSettings,
  selectBgmSlot, stepTurnSpeed, TurnPacer, type ActiveTrackSnapshot, type CombatAnimationEffect, type DomesticTurnStep, type MapImpact, type PresentationSettings, type TurnBeat, type TurnSpeed } from "./presentation.js";
import { CampaignHelp } from "./CampaignHelp.js";
import { CampaignIntroduction } from "./CampaignIntroduction.js";
import { CampaignTitle, difficultyLabels } from "./CampaignTitle.js";
import { RealmFronts } from "./RealmFronts.js";
import { StrategyBriefing } from "./StrategyBriefing.js";
import { RecruitmentPanel } from "./RecruitmentPanel.js";
import { BattleDeployment, battlefieldArchetypeLabel } from "./BattleDeployment.js";
import { assessMarchBattlefield } from "../../core/src/battle-map.js";
import { BattleSummaryModal } from "./BattleSummaryModal.js";
import { battlePlayback, confirmBattleReport, restoreBattleReport, type BattleReport } from "./battle-watch.js";
import {
  canExecuteAutoTick,
  canSaveManually,
  createBrowserSession,
  deriveGameControlMode,
  listManualSaves,
  loadCompletedReplayDocument,
  loadSavedGameSession,
  loadSavedReplayDocument,
  persistBrowserSession,
  persistReplayDocument,
  readManualSave,
  saveManualCampaign,
  restoreBrowserSession,
} from "./session.js";
import type { BrowserGameSession, BrowserSessionPersistence, ManualSaveSlotId, ManualSaveSummary, SavedGameRecord } from "./session.js";

interface SavedCheckpoint {
  readonly year: number;
  readonly month: number;
  readonly commandCount: number;
  readonly savedAt: string;
}

type SaveStatus =
  | { readonly kind: "new" }
  | { readonly kind: "saved"; readonly checkpoint: SavedCheckpoint }
  | { readonly kind: "failed"; readonly reason: string; readonly lastSaved: SavedCheckpoint | null }
  | { readonly kind: "conflict"; readonly latest: SavedCheckpoint | null }
  | { readonly kind: "recovery"; readonly raw: string; readonly reason: string }
  | { readonly kind: "unavailable"; readonly reason: string };

const citySpecializationLabels: Readonly<Record<CitySpecialization, string>> = {
  farmingLogistics: "둔전 병참",
  commercialTrade: "상업 교역",
  militaryFortress: "군사 요새",
  royalGovernance: "왕도 치세",
};

function checkpointFromReplay(replay: ReplayDocument, savedAt: string): SavedCheckpoint {
  const state = replay.snapshots.at(-1)?.state;
  return {
    year: state?.year ?? 0,
    month: state?.month ?? 0,
    commandCount: replay.commands.length,
    savedAt,
  };
}

function checkpointFromRecord(record: SavedGameRecord): SavedCheckpoint {
  return { year: record.checkpoint.state.year, month: record.checkpoint.state.month, commandCount: record.commandCount, savedAt: record.savedAt };
}

function formatSavedAt(savedAt: string): string {
  const date = new Date(savedAt);
  return Number.isNaN(date.getTime()) ? "기존 저장" : new Intl.DateTimeFormat("ko-KR", { dateStyle: "short", timeStyle: "short" }).format(date);
}

function diplomacyRelationBetween(state: GameState, factionA: FactionId, factionB: FactionId) {
  return state.diplomacy.find((relation) =>
    relation.factionA === factionA && relation.factionB === factionB
      || relation.factionA === factionB && relation.factionB === factionA);
}

function truceAvailabilityLabel(relation: GameState["diplomacy"][number] | undefined): string | null {
  if (relation === undefined || relation.status !== "neutral" || relation.expiresAtMonth === null) return null;
  return `${formatAbsoluteMonth(relation.expiresAtMonth)}부터 출진 가능`;
}

function formatSigned(value: number): string {
  return `${value < 0 ? "−" : "+"}${formatNumber(Math.abs(value))}`;
}

function cityActionUnavailableReason(state: GameState, city: City | undefined): string | undefined {
  if (city === undefined) return "도시를 선택하세요.";
  if (state.phase !== "strategy") return "전략 단계에서 사용할 수 있습니다.";
  if (city.factionId !== state.playerFactionId) return "아군 도시가 아닙니다.";
  if (state.activeFactionId !== state.playerFactionId) return "상대 행동 중 · 다음 플레이어 턴에 가능.";
  if (city.delegationPolicy !== null) return "위임 중 · 직접 명령으로 바꾸세요.";
  if (city.actedThisTurn) return city.actionPoints === undefined ? "이번 달 도시 명령 사용 · 다음 달 가능." : "이번 달 행동력을 모두 사용했습니다.";
  return undefined;
}

function getCityActionStatus(state: GameState, city: City | undefined, hasLegalAction: boolean): { readonly label: string; readonly state: "muted" | "ready" } {
  if (city === undefined) return { label: "도시 정보", state: "muted" };
  if (city.factionId !== state.playerFactionId) return { label: "대상 도시", state: "muted" };
  if (state.phase !== "strategy") return { label: "전략 명령 대기", state: "muted" };
  if (state.activeFactionId !== state.playerFactionId) return { label: "상대 행동 중", state: "muted" };
  if (city.delegationPolicy !== null) return { label: "위임 중", state: "muted" };
  if (city.actedThisTurn) return { label: "행동 완료", state: "muted" };
  if (hasLegalAction) return { label: "명령 가능", state: "ready" };
  return { label: "가능한 명령 없음", state: "muted" };
}

function actionPointsReason(city: City | undefined, action: CityAction, troops = 0): string | undefined {
  if (city?.actionPoints === undefined) return undefined;
  const error = cityActionError(city, action, troops);
  if (error?.code === "city-action-repeated") return "이번 달에 같은 명령을 실행했습니다.";
  if (error?.code === "insufficient-action-points") return `행동력 ${error.required} 필요 · 남은 행동력 ${error.available}`;
  return undefined;
}

function commandErrorLabel(error: DomainError | null, state?: GameState): string | undefined {
  if (error === null) return undefined;
  switch (error.code) {
    case "city-not-found": return "도시를 선택하세요.";
    case "city-not-owned": return "아군 도시에서만 실행할 수 있습니다.";
    case "city-delegated": return "위임 중 · 직접 명령으로 바꾸세요.";
    case "city-already-acted": return "이번 달 도시 명령 사용 · 다음 달 가능.";
    case "city-action-repeated": return "이번 달에 같은 명령을 실행했습니다.";
    case "insufficient-action-points": return `행동력 ${error.required} 필요 · 남은 행동력 ${error.available}`;
    case "insufficient-gold": return `금 ${formatNumber(error.required)} 필요 · 보유 ${formatNumber(error.available)}`;
    case "insufficient-food": return `군량 ${formatNumber(error.required)} 필요 · 보유 ${formatNumber(error.available)}`;
    case "intrigue-unavailable":
      switch (error.reason) {
        case "rules": return "이 저장 기록에는 이간 공작 규칙이 없습니다.";
        case "phase": return "전략 단계에서만 공작할 수 있습니다.";
        case "faction": return "공작에 참여하는 세력이 모두 생존해야 합니다.";
        case "relationship": return "이간 대상 두 세력이 동맹이어야 합니다.";
        case "evidence": return "최근 관찰한 공동 지원 이행 보고가 필요합니다.";
        case "burden": return "한쪽으로 기운 지원 채무가 부족합니다.";
        case "active-contract": return "두 세력 사이의 진행 중인 지원·합공 계약이 끝나야 합니다.";
        case "cooldown": return "이 세력 쌍은 이간 공작 재시도 대기 중입니다.";
        case "diplomacy-action": return "이번 달 외교 행동을 이미 썼습니다.";
        case "gold": return `이간 공작에는 금 ${INTRIGUE_CONFIG.discord.goldCost} 필요합니다.`;
      }
    case "infiltration-unavailable":
      switch (error.reason) {
        case "rules": return "이 저장 기록에는 내응 공작 규칙이 없습니다.";
        case "phase": return "전략 단계에서만 내응을 준비할 수 있습니다.";
        case "faction": return "공작을 실행할 세력이 생존해야 합니다.";
        case "target": return "인접한 적 도시의 실제 주둔 방어가 필요합니다.";
        case "relationship": return "적대 관계의 도시만 내응 대상으로 삼을 수 있습니다.";
        case "vulnerability": return "도시 민심과 현지 장수 충성도가 모두 취약해야 합니다.";
        case "active-operation": return "이 세력이 이미 해당 도시에 유효한 내응 작전을 두었습니다.";
        case "cooldown": return "해당 도시는 내응 재시도 대기 중입니다.";
        case "diplomacy-action": return "이번 달 외교 행동을 이미 썼습니다.";
        case "gold": return `내응 공작에는 금 ${INFILTRATION_CONFIG.attempt.goldCost} 필요합니다.`;
      }
    case "development-at-maximum": return (state?.realmEconomyRulesVersion ?? 0) >= 2 ? "농업도가 최대입니다." : "개발도가 최대입니다.";
    case "city-stat-at-maximum": return error.stat === "commerce" ? "상업이 최대입니다." : "치수가 최대입니다.";
    case "city-stabilization-unavailable": return "민심 안정 명령을 사용할 수 없습니다.";
    case "city-specialization-unavailable": return "이 전역에서는 도시 전문화를 사용할 수 없습니다.";
    case "city-specialization-change-throttled": return "이번 달 전문화 변경은 이미 예약했습니다.";
    case "training-unavailable": return "훈련 가능한 병력과 미완료 훈련도가 필요합니다.";
    case "city-troop-capacity-exceeded": return `도시 수용 한도 ${formatNumber(error.maximum)}명`;
    case "invalid-army-size": return "출진 병력 또는 집결 편성을 확인하세요.";
    case "invalid-formation": return "지원 장수와 병력 배분을 확인하세요.";
    case "target-not-hostile": return "상대와 교전 중이어야 출진할 수 있습니다.";
    case "general-already-acted": return "장수가 이번 달에 행동을 마쳤습니다.";
    case "no-hidden-general": return "탐색할 재야 장수가 없습니다.";
    case "general-search-unavailable": return "탐색을 맡을 아군 장수가 없습니다.";
    case "no-general-recruiter": return "등용을 맡을 아군 장수가 없습니다.";
    default: return "현재 명령을 실행할 수 없습니다.";
  }
}

const cityEconomicLabels: Readonly<Record<CityEconomicReason, string>> = {
  "administrative-distance": "변경 행정 부담",
  "diminishing-returns": "수확 체감",
};

function recruitmentLimitReason(state: GameState, city: City | undefined, availableCounts: readonly number[]): string | undefined {
  if (availableCounts.length > 0) return undefined;
  if (city === undefined) return "징병할 도시를 선택하세요.";
  if (city.factionId !== state.playerFactionId) return "아군 도시에서만 징병할 수 있습니다.";
  if (city.troops + 1_000 > CITY_GARRISON_CAP) return "도시 수용 한도까지 1,000명보다 적게 남았습니다.";
  const faction = state.factions[state.playerFactionId];
  if (faction !== undefined && (faction.gold < 1_000 || faction.food < 2_000)) {
    return `최소 징병은 금 1,000 · 군량 2,000 필요 · 보유 금 ${formatNumber(faction.gold)} · 군량 ${formatNumber(faction.food)}.`;
  }
  return "징병 가능한 규모가 없습니다.";
}

function searchUnavailableReason(state: GameState, city: City | undefined, searcher: GameState["generals"][string] | undefined): string {
  const actionReason = cityActionUnavailableReason(state, city);
  if (actionReason !== undefined) return actionReason;
  if (city === undefined) return "탐색할 도시를 선택하세요.";
  const hasHiddenGeneral = Object.values(state.generals).some((general) => general.cityId === city.id && general.factionId === null && !general.isKnown);
  if (!hasHiddenGeneral) return "탐색할 재야 장수가 없습니다.";
  if (searcher === undefined) return "탐색을 맡을 아군 장수가 없습니다.";
  const faction = state.factions[state.playerFactionId];
  if (faction !== undefined && faction.gold < GENERAL_SEARCH_COST) return `금 ${GENERAL_SEARCH_COST} 필요 · 보유 ${formatNumber(faction.gold)}.`;
  return "현재 탐색할 수 없습니다.";
}

function generalRecruitmentUnavailableReason(state: GameState, city: City | undefined, recruiter: GameState["generals"][string] | undefined): string {
  const actionReason = cityActionUnavailableReason(state, city);
  if (actionReason !== undefined) {
    return city?.actedThisTurn ? "이번 달 도시 명령 사용 · 다음 달부터 등용 가능." : actionReason;
  }
  if (recruiter === undefined) return "등용을 맡을 아군 장수가 없습니다.";
  const faction = state.factions[state.playerFactionId];
  if (faction !== undefined && faction.gold < GENERAL_RECRUITMENT_COST) return `등용에는 금 ${GENERAL_RECRUITMENT_COST} 필요 · 보유 ${formatNumber(faction.gold)}.`;
  return "현재 등용할 수 없습니다.";
}

function labelForCommand(command: GameCommand, state?: GameState): string {
  switch (command.type) {
    case "assignAdvisor": return "책사 임명";
    case "setCourtDirective": return "국정 방침 변경";
    case "executeAdvisorOrder": return `책사 · ${labelForCommand(command.order, state)}`;
    case "dismissAdvisor": return "책사 해임";
    case "advisorDecision": return "국운 결재";
    case "proposeAdvisorDecision": return "국운 결재 요청";
    case "proposeCourtAgendaDecision": return "어전회의 열기";
    case "delegateRemaining": return "남은 행동력 위임";
    case "delegateBattle": return "남은 전투 위임";
    case "setBattleControl": return command.control === "automatic" ? "전투 자동 해결" : "직접 지휘";
    case "shootBattleUnit": return "원거리 공격";
    case "moveGeneral": return "장수 이동";
    case "declareHostility": return "선전포고";
    case "setCitiesDelegation": return "일괄 위임";
    case "developCity": return (state?.realmEconomyRulesVersion ?? 0) >= 2 ? "농업 개간" : "도시 개발";
    case "improveCityCommerce": return "상업 확충";
    case "improveCityIrrigation": return "치수 정비";
    case "stabilizeCity": return "민심 안정";
    case "trainTroops": return "군사 훈련";
    case "recruitTroops": return `${formatNumber(command.count)}명 징병`;
    case "transportTroops": return "병력 수송";
    case "setCityDelegation": return "도시 위임 설정";
    case "setCitySpecialization": return command.specialization === null ? "자동 전문화 예약" : `${citySpecializationLabels[command.specialization]} 고정 예약`;
    case "searchGeneral": return "장수 탐색";
    case "recruitGeneral": return "장수 등용";
    case "negotiate": return command.objective === "truce" ? "휴전 교섭" : "동맹 교섭";
    case "breakAlliance": return "동맹 해제";
    case "sowDiscord": return "이간 공작";
    case "plantInfiltration": return "내응 공작";
    case "requestSupport": return "금·군량 지원 요청";
    case "respondSupport": return command.response === "accept" ? "지원 요청 수락" : "지원 요청 거절";
    case "fulfillSupport": return "지원 약속 이행";
    case "cancelSupport": return "지원 요청 취소";
    case "requestCooperation": return "합공 요청";
    case "respondCooperation": return command.response === "accept" ? "합공 수락" : "합공 거절";
    case "cancelCooperation": return "합공 약속 취소";
    case "requestCoercion": return "위압 종속 제안";
    case "proposeDiplomaticContract": return command.kind === "ultimatum" ? "최후통첩 발송" : "계약형 휴전 제안";
    case "respondDiplomaticContract": return "외교 계약 응답";
    case "respondCoercion": return command.response === "accept" ? "위압 요구 수락" : "위압 요구 거절";
    case "requestAnnexation": return "평화 합병 제안";
    case "respondAnnexation": return command.response === "accept" ? "평화 합병 수락" : "평화 합병 거절";
    case "inviteAntiHegemony": return "반패권 연합 초대";
    case "respondAntiHegemonyInvitation": return command.response === "accept" ? "연합 초대 수락" : "연합 초대 거절";
    case "leaveAntiHegemonyCoalition": return "반패권 연합 탈퇴";
    case "proposeAntiHegemonyRenewal": return "연합 기간 갱신 제안";
    case "respondAntiHegemonyRenewal": return command.response === "accept" ? "연합 갱신 동의" : "연합 갱신 거절";
    case "march": return "출진";
    case "moveBattleUnit": return "부대 이동";
    case "waitBattleUnit": return "부대 대기";
    case "attackBattleUnit": return "근접 공격";
    case "useBattleTactic": return command.tactic === "rally" ? "고무" : command.tactic === "fire" ? "화계" : "혼란";
    case "endBattleTurn": return "전술 턴 종료";
    case "retreatBattle": return "퇴각";
    case "chooseEvent": return "사건 선택";
    case "approveStrategyPolicy": return "전략 지침 결재";
    case "delegatedAction": return "위임 행동";
    case "aiAction": return "세력 AI 행동";
    case "resolvePrisoner": return command.disposition === "recruit" ? "포로 등용" : command.disposition === "execute" ? "포로 처형" : "포로 석방";
    case "rewardGeneral": return "장수 포상";
    case "designateKeyRetainer": return "중신 지정";
    case "endTurn": return "월 마감";
  }
}

const eventLabels: Readonly<Record<DomainEvent["type"], string>> = {
    advisorChanged: "책사 변경",
    courtDirectiveChanged: "국정 방침",
    advisorDecisionProposed: "국운 결재 요청",
    advisorDecisionResolved: "국운 결재",
    advisorAgendaResolved: "어전회의 안건",
    quarterlyBriefed: "분기 보고",
    capitalRelocated: "본거지 이동",
    factionEliminated: "세력 멸망",
    generalMoved: "장수 이동",
    hostilityDeclared: "선전포고",
    intrigueResolved: "이간 공작",
    infiltrationResolved: "내응 공작",
    infiltrationEffectApplied: "내응 효과",
    supportRequested: "지원 요청",
    supportAccepted: "지원 수락",
    supportRejected: "지원 거절",
    supportFulfilled: "지원 이행",
    supportExpired: "지원 만료",
    supportCancelled: "지원 취소",
    cooperationRequested: "합공 요청",
    cooperationAccepted: "합공 수락",
    cooperationRejected: "합공 거절",
    cooperationFulfilled: "합공 이행",
    cooperationExpired: "합공 만료",
    cooperationCancelled: "합공 취소",
    coercionOffered: "위압 요구",
    coercionAccepted: "조건부 불가침 성립",
    coercionRejected: "위압 요구 거절",
    coercionExpired: "위압 협약 만료",
    coercionCancelled: "위압 협약 취소",
    diplomaticContractProposed: "외교 계약 제안",
    diplomaticContractResolved: "외교 계약 결과",
    annexationOffered: "평화 합병 제안",
    annexationRejected: "평화 합병 거절",
    annexationExpired: "평화 합병 제안 만료",
    annexationCancelled: "평화 합병 제안 취소",
    annexationAccepted: "평화 합병 성립",
    antiHegemonyInvitationSent: "반패권 연합 초대",
    antiHegemonyInvitationAccepted: "반패권 연합 가입",
    antiHegemonyInvitationRejected: "반패권 연합 초대 거절",
    antiHegemonyInvitationExpired: "반패권 연합 초대 만료",
    antiHegemonyMemberLeft: "반패권 연합 탈퇴",
    antiHegemonyCoalitionClosed: "반패권 연합 종료",
    antiHegemonyRenewalProposed: "반패권 연합 갱신 제안",
    antiHegemonyRenewalAccepted: "반패권 연합 갱신",
    antiHegemonyRenewalRejected: "반패권 연합 갱신 거절",
    antiHegemonyRenewalExpired: "반패권 연합 갱신 만료",
    intelligenceReportRecorded: "첩보 판단",
    battleDelegated: "전투 위임",
    battleDeploymentConfirmed: "편성 확정",
    cityDevelopmentImproved: "개발 완료",
    cityCommerceImproved: "상업 확충",
    cityIrrigationImproved: "치수 정비",
    cityStabilized: "민심 안정",
    troopsRecruited: "병력 모집",
    troopsTrained: "군사 훈련",
    troopsTransported: "병력 수송",
    delegationChanged: "위임 변경",
    citySpecializationScheduled: "전문화 변경 예약",
    citySpecializationApplied: "전문화 배정",
    strategyPolicyApproved: "전략 지침 결재",
    generalSearchFailed: "장수 탐색 실패",
    generalDiscovered: "장수 발견",
    generalAppeared: "재야 인재 출현",
    generalRecruited: "장수 등용",
    generalRecruitmentFailed: "장수 등용 실패",
    diplomacySucceeded: "외교 성립",
    diplomacyFailed: "외교 결렬",
    truceExpired: "휴전 종료",
    allianceCancelled: "동맹 해제",
    campaignEnded: "캠페인 종료",
    battleStarted: "전투 시작",
    battleUnitMoved: "부대 이동",
    battleUnitWaited: "부대 대기",
    battleAttackResolved: "공격 결과",
    battleTacticResolved: "전술 결과",
    battleResolved: "전투 종료",
    cityCaptured: "도시 점령",
    eventTriggered: "사건 발생",
    eventChoiceResolved: "사건 선택",
    monthlySettlement: "월간 결산",
    citySupplyChanged: "보급 변화",
    battleRetreated: "퇴각",
    generalFateResolved: "전후 처우",
    prisonerResolved: "포로 처분",
    rulerSucceeded: "군주 계승",
    generalRewarded: "장수 포상",
    keyRetainerDesignated: "중신·태수",
    generalLoyaltyAdjusted: "충성 변동",
    turnAdvanced: "새 달 시작",
};

function labelForEvent(type: DomainEvent["type"], state?: GameState): string {
  if (type === "cityDevelopmentImproved" && (state?.realmEconomyRulesVersion ?? 0) >= 2) return "농업 완료";
  return eventLabels[type];
}

function eventDetail(state: GameState) {
  if (state.pendingEventId === null) return undefined;
  return state.events.find((candidate) => candidate.id === state.pendingEventId);
}

export function App() {
  const [session, setSession] = useState<BrowserGameSession | null>(null);
  const [choosing, setChoosing] = useState(defaultCampaign);
  const [screen, dispatchScreen] = useReducer(reduceCampaignScreen, { kind: "title" } as CampaignScreen);
  const showTitle = screen.kind === "title";
  const pageMode = screen.kind === "audit" ? "audit" : "game";
  const viewMode = screen.kind === "play" ? screen.tab : "map";
  const reviewReplay = screen.kind === "audit" ? screen.replay : null;
  const replayStep = screen.kind === "audit" ? screen.step : 0;
  const setViewMode = (tab: CampaignTab) => dispatchScreen({ type: "play", tab });
  const setReplayStep = (step: number) => dispatchScreen({ type: "seek", step });
  const [helpOpen, setHelpOpen] = useState(false);
  const [presentationOpen, setPresentationOpen] = useState(false);
  const [settings, setSettings] = useState(loadPresentationSettings);
  const [audio] = useState(() => new CampaignAudio());
  const [activeTrack, setActiveTrack] = useState<ActiveTrackSnapshot | null>(() => audio.getTrackSnapshot());
  const [pacer] = useState(() => new TurnPacer());
  const settingsRef = useRef(settings);
  const [turnBeat, setTurnBeat] = useState<TurnBeat | null>(null);
  const [fireImpact, setFireImpact] = useState<CommandFireImpact | null>(null);
  const [combatFx, setCombatFx] = useState<CombatAnimationEffect | null>(null);
  const combatFxSeqRef = useRef(0);
  const combatFxTimerRef = useRef<number | null>(null);
  const [pendingBattleSummary, setPendingBattleSummary] = useState<BattleReport | null>(null);
  useEffect(() => {
    if (fireImpact === null) return;
    const timer = window.setTimeout(() => setFireImpact(null), 2200);
    return () => window.clearTimeout(timer);
  }, [fireImpact]);
  useEffect(() => () => {
    if (combatFxTimerRef.current !== null) window.clearTimeout(combatFxTimerRef.current);
  }, []);
  const [paused, setPaused] = useState(false);
  const [introductionOpen, setIntroductionOpen] = useState(false);
  const [autoPlaying, setAutoPlaying] = useState(false);
  const [advisorPulses, setAdvisorPulses] = useState<ReadonlyMap<CityId, string> | null>(null);
  const [activeDomesticStep, setActiveDomesticStep] = useState<DomesticTurnStep | null>(null);
  const [recentManualStep, setRecentManualStep] = useState<DomesticTurnStep | null>(null);
  useEffect(() => {
    if (advisorPulses === null) return;
    const timer = window.setTimeout(() => setAdvisorPulses(null), 1_700);
    return () => window.clearTimeout(timer);
  }, [advisorPulses]);
  useEffect(() => {
    if (recentManualStep === null) return;
    const timer = window.setTimeout(() => setRecentManualStep(null), 2_600);
    return () => window.clearTimeout(timer);
  }, [recentManualStep]);
  const [titleNotice, setTitleNotice] = useState("");
  const [manualSaves, setManualSaves] = useState<readonly ManualSaveSummary[]>([]);
  const [selectedFactionId, setSelectedFactionId] = useState<FactionId>(recommendedFaction(defaultCampaign));
  const [seed, setSeed] = useState(809);
  const [difficulty, setDifficulty] = useState<CampaignDifficulty>("normal");
  const [selectedCityId, setSelectedCityId] = useState<CityId>("city_xuchang" as CityId);
  const [selectedGeneralId, setSelectedGeneralId] = useState<GeneralId | null>(null);
  const [targetMode, setTargetMode] = useState<{ battle: string; actor: GeneralId; action: BattleTargetAction } | null>(null);
  const [selectedBattleTargetGeneralId, setSelectedBattleTargetGeneralId] = useState<GeneralId | null>(null);
  const [selectedTargetFactionId, setSelectedTargetFactionId] = useState<FactionId>(defaultCampaign.scenario.factions[1]!.id);
  const [recruitCount, setRecruitCount] = useState(1_000);
  const [savedReplay, setSavedReplay] = useState<ReplayDocument | null>(null);
  const [completedReplay, setCompletedReplay] = useState<ReplayDocument | null>(null);
  const [confirmNewGame, setConfirmNewGame] = useState(false);
  const [pendingInitialAdvisor, setPendingInitialAdvisor] = useState<{
    readonly campaign: CampaignAsset;
    readonly factionId: FactionId;
    readonly seed: number;
  } | null>(null);
  const [manualPlayerDefense, setManualPlayerDefense] = useState(false);
  const [notice, setNotice] = useState("도시를 선택해 다음 명령을 준비하세요.");
  const [saveStatus, setSaveStatus] = useState<SaveStatus>({ kind: "new" });
  const [saveFailureDialogOpen, setSaveFailureDialogOpen] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const [isApplying, setIsApplying] = useState(false);
  const isApplyingRef = useRef(false);
  const retrySaveRef = useRef<(() => void) | null>(null);
  const recoverySessionRef = useRef<BrowserGameSession | null>(null);
  const resumeOnLoad = useRef(false);
  const recoveryReplacement = useRef<BrowserSessionPersistence["replacementOf"]>(undefined);
  const saveConflictRef = useRef(false);
  const activeSessionIdRef = useRef<string | null>(null);
  const activeCommitIdRef = useRef<string | null>(null);
  const newGameButton = useRef<HTMLButtonElement>(null);
  const campaignNewGameButton = useRef<HTMLButtonElement>(null);
  const newGameDialogRef = useRef<HTMLElement>(null);
  const newGameDialogReturnFocusRef = useRef<HTMLElement | null>(null);
  const cancelNewGameButton = useRef<HTMLButtonElement>(null);
  const monthCloseButtonRef = useRef<HTMLButtonElement>(null);
  const eventReturnFocusRef = useRef<HTMLElement | null>(null);
  const searchCityRef = useRef<HTMLSelectElement>(null);
  const generalCommandsRef = useRef<HTMLButtonElement>(null);
  const advisorCandidateRef = useRef<HTMLSelectElement>(null);

  useEffect(() => {
    const unlock = () => audio.unlock();
    const click = (event: MouseEvent) => {
      if (event.target instanceof Element && event.target.closest("button:not(:disabled), [role=button]")) audio.selection();
    };
    const key = (event: KeyboardEvent) => {
      unlock();
      if ((event.key === "Enter" || event.key === " ") && event.target instanceof Element
        && event.target.closest("svg [role=button]")) audio.selection();
    };
    const visibility = () => audio.visibilityChanged();
    const unsubscribeTrack = audio.subscribeTrackSnapshot(() => setActiveTrack(audio.getTrackSnapshot()));
    document.addEventListener("pointerdown", unlock, true);
    document.addEventListener("keydown", key, true);
    document.addEventListener("click", click, true);
    document.addEventListener("visibilitychange", visibility);
    return () => {
      unsubscribeTrack();
      document.removeEventListener("pointerdown", unlock, true);
      document.removeEventListener("keydown", key, true);
      document.removeEventListener("click", click, true);
      document.removeEventListener("visibilitychange", visibility);
      audio.stop();
      pacer.skip();
    };
  }, [audio, pacer]);

  useEffect(() => {
    audio.setSettings(settings);
    document.documentElement.dataset.reducedMotion = String(settings.reducedMotion);
  }, [audio, settings]);

  const changeSettings = (next: PresentationSettings) => {
    settingsRef.current = next;
    savePresentationSettings(next);
    pacer.interrupt();
    setSettings(next);
  };

  const pausePresentation = () => {
    pacer.pause(!paused);
    setPaused(!paused);
  };

  const skipPresentation = () => {
    pacer.skip();
    setPaused(false);
  };

  const activate = (restored: BrowserGameSession, campaign: CampaignAsset, play: boolean) => {
    setAutoPlaying(false);
    setIntroductionOpen(play && restored.replay.commands.length === 0 && advisorActive(restored.state));
    setAdvisorPulses(null);
    setActiveDomesticStep(null);
    setRecentManualStep(null);
    const battleReport = play ? restoreBattleReport(restored, settingsRef.current.battleWatch) : null;
    setPendingBattleSummary(battleReport);
    setCombatFx(null);
    activeSessionIdRef.current = restored.persistence.sessionId;
    activeCommitIdRef.current = restored.commitId;
    resumeOnLoad.current = play && battleReport === null;
    setSession(restored);
    setManualPlayerDefense(restored.monthProgress === null
      ? restored.state.campaignRules.tactics !== undefined : restored.monthProgress.defensePolicy === "player");
    saveConflictRef.current = false;
    const factionId = restored.state.playerFactionId;
    setSelectedTargetFactionId(restored.scenario.factions.find((faction) => faction.id !== factionId)?.id ?? factionId);
    const home = restored.state.factions[factionId]?.capitalCityId ?? campaign.capitals[factionId];
    setSelectedCityId(home !== undefined && restored.state.cities[home]?.factionId === factionId ? home
      : Object.values(restored.state.cities).find((city) => city.factionId === factionId)?.id ?? ("city_xuchang" as CityId));
    setSelectedGeneralId(null);
    setSelectedBattleTargetGeneralId(null);
    setTargetMode(null);
    dispatchScreen(play ? { type: "play", tab: "map" } : { type: "title" });
  };

  const beginGame = async (
    campaign = choosing,
    factionId = selectedFactionId,
    nextSeed = seed,
    initialAdvisorId?: GeneralId | null,
  ) => {
    if (isApplyingRef.current) return;
    retrySaveRef.current = null;
    recoverySessionRef.current = null;
    setIsLoading(true);
    try {
      const replacementOf = session?.persistence ?? recoveryReplacement.current;
      const persistence = {
        ...(replacementOf === undefined ? {} : { replacementOf }),
        sessionId: crypto.randomUUID(),
        revision: 0,
        allowReplacement: true,
      } as const;
      const validSeed = Number.isFinite(nextSeed) ? Math.max(0, Math.min(0xffff_ffff, Math.floor(nextSeed))) : 809;
      const candidate = await createBrowserSession(
        campaign.scenario,
        campaign.source,
        validSeed,
        factionId,
        persistence,
        difficulty,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        initialAdvisorId,
      );
      const finish = async (): Promise<BrowserGameSession | null> => {
        const save = await persistBrowserSession(candidate);
        if (save.status === "saved") {
          setSaveStatus({ kind: "saved", checkpoint: checkpointFromRecord(save.record) });
          return {
            ...candidate, persistence: { sessionId: persistence.sessionId, revision: save.record.revision, allowReplacement: false },
          };
        }
        recoverySessionRef.current = candidate;
        if (save.status === "conflict") {
          saveConflictRef.current = true;
          setSaveStatus({ kind: "conflict", latest: save.latest === null ? null : checkpointFromRecord(save.latest) });
        } else {
          setSaveStatus({ kind: "failed", reason: save.reason, lastSaved: save.lastSaved === null ? null : checkpointFromRecord(save.lastSaved) });
          setSaveFailureDialogOpen(true);
        }
        return null;
      };
      const publish = async () => {
        if (isApplyingRef.current) return;
        isApplyingRef.current = true;
        setSaveFailureDialogOpen(false);
        try {
          const next = await finish();
          if (next === null) {
            retrySaveRef.current = saveConflictRef.current ? null : () => void publish();
            return;
          }
          retrySaveRef.current = null;
          recoverySessionRef.current = null;
          activate(next, campaign, true);
          setNotice(`‘${campaignName(campaign)}’ 캠페인을 시작했습니다. ${campaign.briefings.find((item) => item.factionId === factionId)?.goal ?? "도시를 선택해 첫 명령을 준비하세요."}`);
        } finally {
          isApplyingRef.current = false;
        }
      };
      await publish();
    } catch (error) {
      setNotice(`새 게임을 시작하지 못했습니다: ${error instanceof Error ? error.message : String(error)}`);
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    const startOrRestore = async () => {
      try {
        const [savedReplayDocument, saved] = await Promise.all([loadSavedReplayDocument(), loadSavedGameSession()]);
        setSavedReplay(savedReplayDocument);
        const fallback = saved.status === "ready" && saved.replay.snapshots.at(-1)?.state.phase === "ended"
          ? saved.replay : savedReplayDocument ?? undefined;
        setCompletedReplay(await loadCompletedReplayDocument(fallback));
        if (saved.status === "empty") {
          setIsLoading(false);
          return;
        }
        if (saved.status === "recovery") {
          recoveryReplacement.current = saved.replacementOf;
          setSaveStatus({ kind: "recovery", raw: saved.raw, reason: saved.reason });
          setNotice("저장된 진행을 자동으로 바꾸지 않았습니다. 원본을 내려받거나 새 게임을 명시적으로 선택하세요.");
          setIsLoading(false);
          return;
        }
        if (saved.status === "unavailable") {
          setSaveStatus({ kind: "unavailable", reason: saved.reason });
          setNotice(`저장소 상태를 확인하지 못했습니다: ${saved.reason}`);
          setIsLoading(false);
          return;
        }
        const campaign = campaignCatalog.get(saved.replay.scenarioId);
        const restored = campaign === undefined ? null
          : await restoreBrowserSession(campaign.scenario, campaign.source, saved.replay, saved.persistence);
        if (restored === null || campaign === undefined) {
          recoveryReplacement.current = saved.persistence;
          setSaveStatus({ kind: "recovery", raw: JSON.stringify(saved.replay, null, 2), reason: "저장된 진행에서 유효한 마지막 상태를 찾지 못했습니다." });
          setNotice("저장된 진행을 복원하지 못했습니다. 원본을 내려받은 뒤 새 게임을 선택할 수 있습니다.");
          setIsLoading(false);
          return;
        }
        activate(restored, campaign, false);
        setSaveStatus({ kind: "saved", checkpoint: checkpointFromReplay(restored.replay, saved.savedAt) });
        setNotice(`${restored.state.year}년 ${restored.state.month}월 진행을 복원했습니다.`);
        setIsLoading(false);
      } catch (error) {
        setSaveStatus({ kind: "unavailable", reason: error instanceof Error ? error.message : String(error) });
        setNotice("저장된 진행을 확인하지 못했습니다. 진행을 자동으로 덮어쓰지 않았습니다.");
        setIsLoading(false);
      }
    };
    void startOrRestore();
  }, []);

  const refreshManualSaves = async () => {
    try {
      setManualSaves(await listManualSaves());
    } catch (error) {
      setTitleNotice(error instanceof Error ? error.message : String(error));
    }
  };

  useEffect(() => {
    if (showTitle && !isLoading) void refreshManualSaves();
  }, [showTitle, isLoading]);

  const liveCampaign = campaignCatalog.get(session?.state.scenarioId ?? "") ?? choosing;
  const scenario = liveCampaign.scenario;
  const liveState = session?.state ?? null;
  const musicMode = selectBgmSlot({ showTitle, pageMode, viewMode, state: liveState });
  useEffect(() => { audio.setMode(musicMode); }, [audio, musicMode]);
  const replay = session?.replay;
  const monthClosePending = liveState?.phase === "strategy" && session?.monthProgress != null;
  const activeReplay = pageMode === "audit" ? reviewReplay : null;
  const reviewState = activeReplay?.snapshots[replayStep]?.state ?? null;
  const state = (pageMode === "audit" ? reviewState : liveState) ?? liveState;
  const activeBattleSummary = pageMode === "game" ? pendingBattleSummary : null;
  const displayedState = activeBattleSummary?.battleSnapshot != null && state !== null
    ? { ...state, phase: "battle" as const, battle: activeBattleSummary.battleSnapshot }
    : state;
  const battleView = pageMode === "game" && isApplying && activeBattleSummary === null && displayedState?.battle != null
    ? battlePlayback(displayedState, displayedState.battle, settings.battleWatch) : "full";
  const visibleBattle = battleView !== "summary" && displayedState?.phase === "battle"
    && (displayedState.battle?.attackerFactionId === displayedState.playerFactionId
      || displayedState.battle?.defenderFactionId === displayedState.playerFactionId);
  const visibleFire = fireImpact !== null && fireImpact.sessionId === session?.persistence.sessionId
    && fireImpact.battleId === displayedState?.battle?.id ? fireImpact : null;
  const visibleCombatFx = combatFx !== null && combatFx.sessionId === session?.persistence.sessionId
    && combatFx.battleId === displayedState?.battle?.id ? combatFx : null;
  const selectedCity = state?.cities[selectedCityId] ?? (state === null ? undefined : Object.values(state.cities).find((city) => city.factionId === state.playerFactionId));
  const playerFaction = state?.factions[state.playerFactionId];
  const foodCapacity = state === null ? null : foodStorageCapacity(state, state.playerFactionId);
  const courtEnabled = liveState?.campaignRules.advisorCourt !== undefined && pageMode === "game";
  const advisorRunning = courtEnabled && liveState !== null && advisorActive(liveState);
  const advisorDecision = pageMode === "game" ? liveState?.pendingDecision : null;
  const storyBlocked = introductionOpen || liveState?.phase !== "strategy" || advisorDecision != null || activeBattleSummary !== null;
  const uiBlocked = introductionOpen || showTitle || pageMode !== "game" || isLoading || helpOpen || presentationOpen
    || confirmNewGame || saveFailureDialogOpen || saveStatus.kind === "conflict" || saveStatus.kind === "failed";
  const controlMode = deriveGameControlMode({
    state: liveState,
    advisorDelegated: advisorRunning,
    autoPlaying,
    isApplying,
    hasTurnBeat: turnBeat !== null,
    monthClosePending,
    hasBattleSummary: activeBattleSummary !== null,
    uiBlocked,
  });
  const siegeRules = session?.replay === undefined ? true : siegeRulesActive(session.replay.simulationModelingRulesVersion);
  const battlefieldRules = session?.replay === undefined ? true : session.replay.battlefieldRulesVersion !== undefined;
  const legalCommands = useMemo(() => state === null || pageMode === "audit"
    ? [] : listLegalCommands(state, state.phase === "battle" ? state.battle?.activeFactionId ?? state.playerFactionId : state.playerFactionId, siegeRules),
  [state, pageMode, siegeRules]);
  const battleAdvisor = state === null || !visibleBattle ? undefined : campaignAdvisor(state);
  const currentBattleSelection = state === null || !visibleBattle ? null : battleSelection(state, selectedGeneralId, selectedBattleTargetGeneralId, legalCommands);
  const targetAction = targetMode !== null && targetMode.battle === state?.battle?.id
    && targetMode.actor === currentBattleSelection?.actor?.generalId && state.battle.activeFactionId === state.playerFactionId
    && !isApplying ? targetMode.action : null;
  const currentBattleAdvice = targetAction === null && state !== null && state.battle?.activeFactionId === state.playerFactionId && currentBattleSelection?.actor !== undefined
    ? tacticalAdvice(state, currentBattleSelection.actor.generalId, currentBattleSelection.target?.generalId, legalCommands, battleAdvisor?.stats.intellect ?? 0)
    : null;
  const liveStrategyCommands = liveState?.phase === "strategy"
    ? (state === liveState && pageMode !== "audit" ? legalCommands : listLegalCommands(liveState, liveState.playerFactionId, siegeRules))
    : [];
  const liveManualActionCities = liveState === null
    ? []
    : Object.values(liveState.cities)
      .filter((city) => city.factionId === liveState.playerFactionId
        && city.delegationPolicy === null
        && liveStrategyCommands.some((command) => cityActionCityId(command) === city.id))
      .sort((left, right) => left.id.localeCompare(right.id));
  const nextActionCity = liveManualActionCities.find((city) => city.id === selectedCity?.id) ?? liveManualActionCities[0];
  const selectedManualIndex = selectedCity === undefined
    ? -1
    : liveManualActionCities.findIndex((city) => city.id === selectedCity.id);
  const nextOtherActionCity = liveManualActionCities.length === 0
    ? undefined
    : selectedManualIndex >= 0
      ? (liveManualActionCities.length > 1
        ? liveManualActionCities[(selectedManualIndex + 1) % liveManualActionCities.length]
        : undefined)
      : liveManualActionCities[0];
  const delegatedCityCount = liveState === null
    ? 0
    : Object.values(liveState.cities).filter((city) => city.factionId === liveState.playerFactionId && city.delegationPolicy !== null).length;
  const monthCloseDetails = advisorDecision != null ? "군주의 국운 결재를 기다리는 중" : liveState?.phase === "strategy"
    ? monthClosePending
      ? isApplying ? "월 마감 진행 중" : "전투 종료 · 남은 행동 → 결산"
      : advisorRunning
        ? "책사 위임 실행 → 타 세력 턴 → 결산"
        : `직접 조종 ${liveManualActionCities.length}곳 · 위임 ${delegatedCityCount}곳 → 타 세력 턴 → 결산`
    : liveState?.phase === "event"
      ? "사건을 선택한 뒤 위임·타 세력 턴·결산"
      : liveState?.phase === "battle"
        ? "전투를 마친 뒤 위임·타 세력 턴·결산"
        : liveState?.phase === "ended"
          ? "캠페인이 종료되었습니다"
        : "현재 월을 마칠 수 없습니다";
  const monthCloseAriaLabel = advisorDecision != null ? monthCloseDetails : liveState?.phase === "strategy"
    ? monthClosePending
      ? "전투 후 월 마감 이어가기. 남은 타 세력 턴과 월간 결산을 진행합니다."
      : `이번 달 마치기. 직접 조종 가능 도시 ${liveManualActionCities.length}곳이 남았습니다. 월 마감은 위임 행동, 타 세력 턴, 월간 결산을 진행합니다.`
    : liveState?.phase === "ended"
      ? "캠페인이 종료되어 월 마감이 비활성화되었습니다."
      : `이번 달 마치기. ${monthCloseDetails}`;
  const firstCommand = pageMode === "game" && state?.phase === "strategy" && session?.replay.commands.length === 0;
  const selectedGeneral = selectedCity === undefined || state === null
    ? undefined
    : Object.values(state.generals).find((general) => general.id === selectedGeneralId)
      ?? Object.values(state.generals).find((general) =>
        general.cityId === selectedCity.id && general.factionId === selectedCity.factionId && isGeneralActive(general));
  const factionCityCount = state === null
    ? 0
    : Object.values(state.cities).filter((city) => city.factionId === state.playerFactionId).length;
  const vulnerableFronts = state !== null && replay !== undefined && pageMode === "game" && !monthClosePending
    ? findVulnerableFronts(state, replay)
    : [];
  const [historyScope, setHistoryScope] = useState<"own" | "all">("own");
  const history = useMemo(() => recentCampaignHistory(replay, historyScope === "own" ? state?.playerFactionId : undefined),
    [replay, historyScope, state?.playerFactionId]);
  const recentAdvisorLogs = useMemo(() => {
    if (replay === undefined || liveState === null) return [];
    const playerId = liveState.playerFactionId;
    const relevantTypes = new Set<DomainEvent["type"]>([
      "cityDevelopmentImproved",
      "cityCommerceImproved",
      "cityIrrigationImproved",
      "cityStabilized",
      "troopsTrained",
      "troopsRecruited",
      "troopsTransported",
      "generalMoved",
      "generalRecruited",
      "diplomacySucceeded",
      "battleStarted",
      "cityCaptured",
      "intelligenceReportRecorded",
    ]);
    const entries: string[] = [];
    for (let index = replay.domainEvents.length - 1; index >= 0 && entries.length < 4; index -= 1) {
      const entry = replay.domainEvents[index]!;
      const { event: item } = entry;
      if (!relevantTypes.has(item.type)) continue;
      const isPlayerEvent = ("factionId" in item && item.factionId === playerId)
        || ("newFactionId" in item && item.newFactionId === playerId)
        || ("attackerFactionId" in item && item.attackerFactionId === playerId)
        || ("observerFactionId" in item && item.observerFactionId === playerId);
      if (!isPlayerEvent) continue;
      const before = replay.snapshots[entry.commandIndex]?.state;
      const after = replay.snapshots[entry.commandIndex + 1]?.state;
      entries.push(summarizeDomainEvent(item, after, before));
    }
    return entries;
  }, [replay, liveState]);
  const delegationView = pageMode === "game" && advisorRunning && state !== null
    ? {
        state,
        autoPlaying,
        recentLogs: recentAdvisorLogs,
        disabled: monthClosePending || isApplying || advisorDecision != null || saveStatus.kind === "conflict",
        onSwitchAdvisor: () => advisorCandidateRef.current?.focus(),
        onDismissAdvisor: () => apply({ type: "dismissAdvisor" }),
      }
    : null;
  const monthOutcome = replay === undefined ? null : latestMonthOutcome(replay);

  useEffect(() => {
    document.title = showTitle || liveState === null ? "삼국지 라이트"
      : `삼국지 라이트 · ${campaignName(liveCampaign)} · ${liveState.year}년 ${liveState.month}월`;
  }, [showTitle, liveCampaign, liveState?.year, liveState?.month]);
  const event = state === null ? undefined : eventDetail(state);
  const availableRecruits = useMemo(() => state === null ? [] : availableFreeGenerals(state), [state]);
  const cityRecruits = availableRecruits.filter((general) => general.cityId === selectedCity?.id);
  const openRecruitment = (general: General) => {
    setSelectedCityId(general.cityId);
    setSelectedGeneralId(general.id);
    setViewMode("people");
    window.requestAnimationFrame(() => searchCityRef.current?.focus());
  };
  const pendingMapCity = eventMapCity(event);
  const mapHighlights = new Map<CityId, MapImpact>(pendingMapCity !== undefined
    ? [[pendingMapCity, "event"]]
    : turnBeat !== null ? turnBeat.cityIds.map((id) => [id, "battle"] as const)
    : []);
  if (state !== null && replay !== undefined && pendingMapCity === undefined && turnBeat === null) {
    for (let index = replay.domainEvents.length - 1; index >= 0; index -= 1) {
      const { event, commandIndex } = replay.domainEvents[index]!;
      if (commandIndex !== replay.commands.length - 1) break;
      for (const [cityId, impact] of mapImpact(state, event)) {
        if (!mapHighlights.has(cityId)) mapHighlights.set(cityId, impact);
      }
    }
  }

  const visibleDomesticStep = pageMode !== "game" || visibleBattle || state === null
    ? null
    : (isApplying && !paused && viewMode === "map" && turnBeat?.group !== "strategy" && activeDomesticStep?.actorMode !== "ai" ? activeDomesticStep : null)
      ?? (viewMode === "map" || viewMode === "diplomacy" || state.phase === "event"
        ? deriveManualDomesticHighlight(
          state,
          selectedCity?.id,
          recentManualStep !== null && recentManualStep.cityId === selectedCity?.id ? recentManualStep : null,
        )
        : null);
  const domesticBannerTag = visibleDomesticStep === null
    ? ""
    : visibleDomesticStep.actorMode === "manual"
      ? "직접 조종"
      : visibleDomesticStep.actorMode === "advisor"
        ? "책사 위임"
        : `${visibleDomesticStep.factionName} · 타 세력`;

  const apply = (command: GameCommand | null, options: { readonly manualPlayerDefense?: boolean } = {}) => {
    if (session === null || pageMode === "audit" || saveConflictRef.current || isApplyingRef.current) return;
    setTargetMode(null);
    if (command !== null) audio.consumeSelection();
    if (monthClosePending && command !== null && command.type !== "endTurn"
      && command.type !== "advisorDecision" && command.type !== "resolvePrisoner") {
      audio.play("reject");
      setNotice("전투 후 월 마감을 이어가세요. 남은 상대 행동과 결산이 기다리고 있습니다.");
      return;
    }
    if (command?.type === "endTurn" && document.activeElement instanceof HTMLElement) {
      eventReturnFocusRef.current = document.activeElement;
    }
    pacer.start();
    setPaused(false);
    const spentByGroup = new Map<string, number>();
    const cues = new Set<string>();
    if (command?.type === "endTurn") {
      setTurnBeat({ factionId: undefined, group: "strategy", label: "다른 세력 차례를 준비합니다",
        duration: 0, cityIds: [], generalIds: [], sound: null });
    }
    const runner = createBrowserCommandRun(session, command, options);
    const isCurrent = () => activeSessionIdRef.current === session.persistence.sessionId;
    let current = session;
    const events: DomainEvent[] = [];

    const run = async () => {
      if (isApplyingRef.current) return;
      isApplyingRef.current = true;
      setIsApplying(true);
      setSaveFailureDialogOpen(false);
      try {
        let error: string | null = null;
        while (isCurrent()) {
          const commit = await runner.commitNext();
          if (!isCurrent()) return;
          if (commit.kind === "done") {
            error = commit.error;
            break;
          }
          if (commit.kind === "blocked") {
            const { candidate, save } = commit;
            recoverySessionRef.current = candidate;
            if (save.status === "conflict") {
              retrySaveRef.current = null;
              saveConflictRef.current = true;
              setSaveStatus({ kind: "conflict", latest: save.latest === null ? null : checkpointFromRecord(save.latest) });
              setNotice("다른 탭의 최신 저장을 확인했습니다. 최신 진행을 다시 열 수 있습니다.");
            } else {
              retrySaveRef.current = () => void run();
              setSaveStatus({ kind: "failed", reason: save.reason, lastSaved: save.lastSaved === null ? null : checkpointFromRecord(save.lastSaved) });
              setSaveFailureDialogOpen(true);
              setNotice("자동 저장을 완료하지 못했습니다. 마지막 확정 지점에서 다시 저장할 수 있습니다.");
            }
            return;
          }
          retrySaveRef.current = null;
          recoverySessionRef.current = null;
          const { before, boundary } = commit;
          current = commit.current;
          events.push(...boundary.events);
          const presentation = projectCommittedCommand(before, current, boundary, settingsRef.current, `fx-${++combatFxSeqRef.current}`);
          const { pulses, fireImpact, fx, playerBattleSummary, domesticSteps, beat, eventCues, closingCue, silent } = presentation;
          if (pulses !== null && pulses.size > 0) setAdvisorPulses(pulses);
          if (fireImpact !== null) setFireImpact(fireImpact);
          if (fx !== null) {
            setCombatFx(fx);
            if (combatFxTimerRef.current !== null) window.clearTimeout(combatFxTimerRef.current);
            combatFxTimerRef.current = window.setTimeout(() => setCombatFx(null), fx.durationMs + 40);
          }
          activeCommitIdRef.current = current.commitId;
          setSession(current);
          if (current.state.phase === "ended") setCompletedReplay(compactReplay(current.replay));
          setSaveStatus({ kind: "saved", checkpoint: checkpointFromRecord(commit.record) });
          if (beat !== null) {
            setTurnBeat(beat);
            if (beat.sound !== null) {
              const key = `${beat.group}:${beat.factionId}:${beat.sound}`;
              if (!cues.has(key)) {
                cues.add(key);
                audio.play(beat.sound);
              }
            } else {
              for (const cue of eventCues) {
                if (cue === "diplomacy" || cue === "event" || cue === "decision-request" || cue === "result-negative") {
                  const key = `${beat.group}:${beat.factionId}:${cue}`;
                  if (!cues.has(key)) {
                    cues.add(key);
                    audio.play(cue);
                  }
                }
              }
            }
            const spent = spentByGroup.get(beat.group) ?? 0;
            const delay = allottedTurnDelay(beat, spent);
            spentByGroup.set(beat.group, spent + delay);
            if (domesticSteps.length > 0) {
              const stepDelay = delay > 0 ? Math.max(180, Math.floor(delay / domesticSteps.length)) : 0;
              for (const domesticStep of domesticSteps) {
                setActiveDomesticStep(domesticStep);
                if (stepDelay > 0) await pacer.wait(stepDelay, () => settingsRef.current);
                if (!isCurrent()) return;
              }
            } else {
              setActiveDomesticStep(null);
              await pacer.wait(delay, () => settingsRef.current);
            }
          } else if (silent) {
            await pacer.wait(0, () => settingsRef.current);
          } else if (boundary.command.type !== "endTurn" && boundary.outcome.ok) {
            const primaryCue = eventCues.find((cue) => cue === "decision-request")
              ?? eventCues[0] ?? commandSound(boundary.command, boundary.events);
            if (playerBattleSummary === null || fx !== null) audio.play(primaryCue);
            if (primaryCue !== "event" && eventCues.includes("event") && !cues.has("event")) {
              cues.add("event");
              audio.play("event");
            }
            if (domesticSteps.length > 0) {
              setRecentManualStep(domesticSteps.at(-1)!);
            }
            if (fx !== null && playerBattleSummary !== null) {
              await pacer.wait(fx.durationMs, () => settingsRef.current);
            }
          }
          if (!isCurrent()) return;
          if (playerBattleSummary !== null) {
            if (closingCue !== undefined) audio.play(closingCue);
            setAutoPlaying(false);
            setPendingBattleSummary({
              summary: playerBattleSummary,
              battleSnapshot: before.battle,
              shouldResumeMonthClose: current.monthProgress !== null,
              commandIndex: current.replay.commands.length - 1,
            });
            break;
          }
          if (boundary.events.some((event) => event.type === "eventTriggered" || event.type === "quarterlyBriefed") && !cues.has("event")) {
            cues.add("event");
            audio.play("event");
          }
        }
        if (!isCurrent()) return;
        if (error !== null) audio.play("reject");
        showResult(current, events, error);
      } finally {
        setTurnBeat(null);
        setActiveDomesticStep(null);
        setPaused(false);
        isApplyingRef.current = false;
        setIsApplying(false);
      }
    };
    const showResult = (committed: BrowserGameSession, events: readonly DomainEvent[], error: string | null) => {
      if (error !== null) {
        setNotice(error);
        return;
      }
      if (committed === session) return;
      const result = { session: committed, events };
      const finalState = committed.state;
      const involvedBattle = [...events].reverse().find((event) => event.type === "battleResolved"
        && (event.winnerFactionId === finalState.playerFactionId || event.loserFactionId === finalState.playerFactionId));
      const retreat = events.find((event) => event.type === "battleRetreated");
      const battleResult = involvedBattle?.type === "battleResolved"
        ? summarizeResolvedBattle(committed.replay, involvedBattle.battleId, finalState.playerFactionId)
        : retreat?.type === "battleRetreated" ? summarizeDomainEvent(retreat, finalState, session.state) : null;
      if (settingsRef.current.pauseOnQuarterlyBriefing && events.some(({ type }) => type === "quarterlyBriefed")) setAutoPlaying(false);
      if (!advisorActive(finalState)) setAutoPlaying(false);
      const monthAdvanced = events.some((event) => event.type === "turnAdvanced");
      const nextDefense = finalState.phase === "battle" && committed.monthProgress !== null
        && finalState.battle?.defenderFactionId === finalState.playerFactionId ? finalState.battle : null;
      if (monthAdvanced && finalState.campaignRules.tactics === undefined) setManualPlayerDefense(false);

      let resultNotice: string;
      if (finalState.phase === "ended") {
        resultNotice = "캠페인이 끝났습니다. 결말과 기록을 확인하세요.";
      } else if (finalState.pendingDecision != null) {
        resultNotice = "책사가 군주의 결재를 기다리고 있습니다.";
      } else if (nextDefense !== null) {
        const city = finalState.cities[nextDefense.targetCityId]?.name ?? "아군 도시";
        const next = nextDefense.formation?.control === "pending" ? "편성과 지휘 방식을 선택하세요." : "수비 부대에 전술 명령을 내리세요.";
        resultNotice = [battleResult, `다음 수비 · ${city}. ${next}`].filter(Boolean).join(" · ");
      } else if (monthAdvanced) {
        const monthResult = latestMonthOutcome(committed.replay);
        const closed = monthResult === null ? "월 결산 완료" : `${monthResult.year}년 ${monthResult.month}월 결산 완료`;
        const next = finalState.phase === "event" ? "사건 선택을 마치면 새 달 명령을 내릴 수 있습니다." : "이번 달 명령을 내릴 수 있습니다.";
        resultNotice = `${closed} · ${finalState.year}년 ${finalState.month}월 시작. ${next}`;
      } else if (finalState.phase === "strategy" && committed.monthProgress !== null) {
        resultNotice = `${battleResult ?? "수비전을 마쳤습니다."} · 월 마감 이어가기로 남은 상대 행동과 결산을 진행하세요.`;
      } else {
        const lastEvent = command?.type === "approveStrategyPolicy"
          ? events.find(({ type }) => type === "strategyPolicyApproved") : events.at(-1);
        resultNotice = battleResult ?? (lastEvent !== undefined ? summarizeDomainEvent(lastEvent, finalState, session.state)
          : command === null ? "중단된 진행을 이어갔습니다." : `${labelForCommand(command, session.state)} 명령을 실행했습니다.`);
      }
      setNotice(resultNotice);
      if (command?.type === "march") {
        setSelectedGeneralId(command.generalId);
        setSelectedBattleTargetGeneralId(result.session.state.battle?.defenderGeneralId ?? null);
      }
      if (session.state.phase === "battle" && finalState.battle?.activeFactionId === finalState.playerFactionId) {
        const next = battleSelection(finalState, selectedGeneralId, selectedBattleTargetGeneralId,
          listLegalCommands(finalState, finalState.playerFactionId));
        if (next.actor !== undefined) setSelectedGeneralId(next.actor.generalId);
        if (next.target !== undefined) setSelectedBattleTargetGeneralId(next.target.generalId);
      }
      if (command?.type === "recruitGeneral") {
        setSelectedGeneralId(command.generalId);
      }
      if (command?.type === "searchGeneral") {
        const discoveredGeneral = result.events.find((item) => item.type === "generalDiscovered");
        if (discoveredGeneral?.type === "generalDiscovered") {
          setSelectedCityId(command.cityId);
          setSelectedGeneralId(discoveredGeneral.generalId);
          setViewMode("people");
        }
      }
    };
    void run();
  };

  useEffect(() => {
    if (session === null || !resumeOnLoad.current) return;
    resumeOnLoad.current = false;
    if (session.state.phase === "battle"
      || (session.state.phase === "strategy" && session.monthProgress?.defensePolicy === "automatic")) apply(null);
  }, [session]);

  useEffect(() => {
    if (!advisorRunning && autoPlaying) setAutoPlaying(false);
  }, [advisorRunning, autoPlaying]);

  const autoControlsAvailable = advisorRunning && !uiBlocked;
  useEffect(() => {
    if (!canExecuteAutoTick(session, controlMode) || session === null) return;
    const timer = window.setTimeout(() => {
      if (activeCommitIdRef.current !== session.commitId || isApplyingRef.current) return;
      apply({ type: "endTurn" }, { manualPlayerDefense: true });
    }, automaticTurnInterval[settings.speed]);
    return () => window.clearTimeout(timer);
  }, [controlMode, session, settings.speed]);

  const speedShortcutMap: Record<string, TurnSpeed> = { "1": "x1", "2": "x2", "3": "x4", "4": "x8" };
  useEffect(() => {
    const inGameHud = !showTitle && pageMode === "game" && !isLoading && !helpOpen && !presentationOpen
      && !confirmNewGame && !saveFailureDialogOpen && saveStatus.kind !== "conflict" && saveStatus.kind !== "failed";
    if (!inGameHud || storyBlocked) return;
    const shortcut = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.repeat || event.ctrlKey || event.altKey || event.metaKey) return;
      const target = event.target instanceof Element ? event.target : null;
      if (target?.closest("input, select, textarea, [contenteditable]")) return;
      const preset = speedShortcutMap[event.key];
      if (preset !== undefined) {
        event.preventDefault();
        changeSettings({ ...settingsRef.current, speed: preset });
        return;
      }
      if (event.key === "-" || event.key === "_") {
        event.preventDefault();
        changeSettings({ ...settingsRef.current, speed: stepTurnSpeed(settingsRef.current.speed, -1) });
        return;
      }
      if (event.key === "+" || event.key === "=") {
        event.preventDefault();
        changeSettings({ ...settingsRef.current, speed: stepTurnSpeed(settingsRef.current.speed, 1) });
        return;
      }
      if (autoControlsAvailable && event.code === "Space" && !target?.closest("button, summary, [role=button]")) {
        event.preventDefault();
        setAutoPlaying((playing) => !playing);
      }
    };
    window.addEventListener("keydown", shortcut);
    return () => window.removeEventListener("keydown", shortcut);
  }, [autoControlsAvailable, confirmNewGame, helpOpen, isLoading, pageMode, presentationOpen, saveFailureDialogOpen, saveStatus.kind, showTitle, storyBlocked]);

  const openAudit = async (replay: ReplayDocument) => {
    const campaign = campaignCatalog.get(replay.scenarioId);
    if (campaign === undefined) {
      setNotice("현재 설치된 시나리오와 다른 리플레이입니다.");
      return;
    }
    const review = replay.formatVersion === 1 ? replay
      : (await restoreBrowserSession(campaign.scenario, campaign.source, replay))?.replay;
    if (review === undefined) {
      setNotice("리플레이 기록을 검증하지 못했습니다.");
      return;
    }
    dispatchScreen({ type: "audit", replay: review });
  };

  const saveCurrentReplay = async () => {
    if (session === null) return false;
    const archive = compactReplay(session.replay);
    const didSave = await persistReplayDocument(archive);
    setSavedReplay(didSave ? archive : await loadSavedReplayDocument());
    setNotice(didSave ? "현재 명령 열을 이 기기에 저장했습니다." : "브라우저 저장 공간에 리플레이를 저장하지 못했습니다.");
    return didSave;
  };

  const downloadCurrentReplay = () => {
    const recovery = recoverySessionRef.current;
    const replay = recovery?.replay ?? session?.replay;
    if (replay === undefined) return;
    const archive = compactReplay(replay);
    const payload = recovery === null ? archive : { replay: archive, monthProgress: recovery.monthProgress };
    const blob = new Blob([JSON.stringify(payload)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `sanguo-lite-${replay.seed}-${replay.commands.length}.json`;
    anchor.click();
    URL.revokeObjectURL(url);
  };

  const downloadRecoveryCopy = () => {
    if (saveStatus.kind !== "recovery") return;
    const blob = new Blob([saveStatus.raw], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = "sanguo-lite-recovery.json";
    anchor.click();
    URL.revokeObjectURL(url);
  };

  const showCampaignTitle = () => {
    if (isApplyingRef.current) return;
    setTitleNotice("");
    dispatchScreen({ type: "title" });
  };

  const requestStartGame = (campaign = choosing, factionId = selectedFactionId, nextSeed = seed) => {
    if (campaign.scenario.campaignRules.advisorCourt !== undefined) {
      setPendingInitialAdvisor({ campaign, factionId, seed: nextSeed });
      return;
    }
    void beginGame(campaign, factionId, nextSeed);
  };

  const startNewGame = () => {
    if (isApplyingRef.current) return;
    if (session !== null) {
      newGameDialogReturnFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      setConfirmNewGame(true);
    } else {
      requestStartGame();
    }
  };

  const cancelNewGame = () => {
    setConfirmNewGame(false);
    const returnTarget = newGameDialogReturnFocusRef.current;
    newGameDialogReturnFocusRef.current = null;
    window.requestAnimationFrame(() => {
      const focusTarget = returnTarget?.isConnected && returnTarget.closest("[inert]") === null
        ? returnTarget
        : campaignNewGameButton.current?.closest("[inert]") === null
          ? campaignNewGameButton.current
          : newGameButton.current;
      focusTarget?.focus();
    });
  };

  useEffect(() => {
    if (!confirmNewGame) return;
    cancelNewGameButton.current?.focus();
  }, [confirmNewGame]);

  const trapNewGameDialogFocus = (event: KeyboardEvent) => {
    if (event.key === "Escape") {
      event.preventDefault();
      cancelNewGame();
      return;
    }
    if (event.key !== "Tab") return;
    const focusable = Array.from(newGameDialogRef.current?.querySelectorAll<HTMLElement>(
      "button:not(:disabled), input:not(:disabled), select:not(:disabled), [tabindex]:not([tabindex='-1'])",
    ) ?? []);
    const first = focusable[0];
    const last = focusable.at(-1);
    if (first === undefined || last === undefined) {
      event.preventDefault();
      newGameDialogRef.current?.focus();
    } else if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  };

  const replaceCurrentGame = () => {
    setConfirmNewGame(false);
    newGameDialogReturnFocusRef.current = null;
    if (choosing.scenario.campaignRules.advisorCourt !== undefined) {
      setPendingInitialAdvisor({ campaign: choosing, factionId: selectedFactionId, seed });
      return;
    }
    void beginGame().then(() => {
      window.requestAnimationFrame(() => monthCloseButtonRef.current?.focus());
    });
  };

  const openLatestSavedGame = async () => {
    if (isApplyingRef.current) return;
    setIsLoading(true);
    const latest = await loadSavedGameSession();
    if (latest.status !== "ready") {
      setNotice(latest.status === "recovery"
        ? `최신 저장을 읽을 수 없습니다: ${latest.reason} 현재 탭의 명령은 JSON으로 내보낼 수 있습니다.`
        : latest.status === "unavailable" ? `최신 저장소를 확인하지 못했습니다: ${latest.reason}` : "다른 탭의 최신 저장을 찾지 못했습니다.");
      setIsLoading(false);
      return;
    }
    const campaign = campaignCatalog.get(latest.replay.scenarioId);
    const restored = campaign === undefined ? null
      : await restoreBrowserSession(campaign.scenario, campaign.source, latest.replay, latest.persistence);
    if (restored === null || campaign === undefined) {
      setNotice("최신 저장에서 복원할 상태를 찾지 못했습니다. 현재 탭의 명령은 JSON으로 내보낼 수 있습니다.");
      setIsLoading(false);
      return;
    }
    retrySaveRef.current = null;
    recoverySessionRef.current = null;
    activate(restored, campaign, true);
    setSaveFailureDialogOpen(false);
    setSaveStatus({ kind: "saved", checkpoint: checkpointFromReplay(restored.replay, latest.savedAt) });
    setNotice(`${restored.state.year}년 ${restored.state.month}월 최신 진행을 불러왔습니다.`);
    setIsLoading(false);
  };

  const writeManualSlot = async (slot: ManualSaveSlotId, name: string, revision: number) => {
    if (session === null || isApplyingRef.current) return;
    setIsLoading(true);
    try {
      const saved = await saveManualCampaign(slot, name, revision, session);
      setTitleNotice(saved === null ? "다른 탭에서 저장을 변경했습니다. 그 저장을 먼저 확인하세요." : `${saved.name}에 저장했습니다.`);
    } catch (error) {
      setTitleNotice(error instanceof Error ? error.message : String(error));
    } finally {
      setIsLoading(false);
    }
  };

  const openManualSlot = async (slot: ManualSaveSlotId, revision: number) => {
    if (isApplyingRef.current) return;
    setIsLoading(true);
    try {
      const stored = await readManualSave(slot);
      if (stored === null || stored.summary.revision !== revision) {
        setTitleNotice("저장 내용이 변경되었습니다. 다시 확인하세요.");
        return;
      }
      const campaign = campaignCatalog.get(stored.replay.scenarioId);
      if (campaign === undefined) throw new Error("저장에 필요한 시나리오를 찾을 수 없습니다.");
      const persistence: BrowserSessionPersistence = {
        sessionId: crypto.randomUUID(), revision: 0, allowReplacement: true, formatVersion: 2,
        monthProgress: stored.monthProgress, ...(session === null ? {} : { replacementOf: session.persistence }),
      };
      const restored = await restoreBrowserSession(campaign.scenario, campaign.source, stored.replay, persistence);
      if (restored === null) throw new Error("수동 저장을 재생할 수 없습니다.");
      const save = await persistBrowserSession(restored);
      if (save.status === "conflict") {
        await openLatestSavedGame();
        setNotice("다른 탭의 최신 자동 저장을 열었습니다. 수동 저장을 열려면 타이틀에서 다시 확인하세요.");
        return;
      }
      if (save.status === "failed") throw new Error(save.reason);
      activate({
        ...restored, persistence: { sessionId: persistence.sessionId, revision: save.record.revision, allowReplacement: false },
      }, campaign, true);
      setSaveStatus({ kind: "saved", checkpoint: checkpointFromRecord(save.record) });
      setNotice(`${stored.summary.name}에서 이어갑니다.`);
    } catch (error) {
      setTitleNotice(error instanceof Error ? error.message : String(error));
    } finally {
      setIsLoading(false);
    }
  };

  const saveStatusMessage = (() => {
    switch (saveStatus.kind) {
      case "new": return session === null ? "진행 저장 상태 확인 중" : "첫 명령 뒤 자동 저장됩니다.";
      case "saved": return `복원 가능 · ${saveStatus.checkpoint.year}년 ${saveStatus.checkpoint.month}월 · 명령 ${saveStatus.checkpoint.commandCount}개 · ${formatSavedAt(saveStatus.checkpoint.savedAt)}`;
      case "failed": return saveStatus.lastSaved === null
        ? `자동 저장 실패 · ${saveStatus.reason} · 현재 진행을 JSON으로 내보내세요.`
        : `자동 저장 실패 · 마지막 복원 가능: ${saveStatus.lastSaved.year}년 ${saveStatus.lastSaved.month}월 · 명령 ${saveStatus.lastSaved.commandCount}개 · 현재 진행을 JSON으로 내보내세요.`;
      case "conflict": return saveStatus.latest === null
        ? "다른 탭의 저장을 확인했습니다. 이 탭의 자동 저장을 멈췄습니다."
        : `다른 탭의 최신 진행 · ${saveStatus.latest.year}년 ${saveStatus.latest.month}월 · 명령 ${saveStatus.latest.commandCount}개`;
      case "recovery": return "저장된 원본을 보존했습니다. 내려받거나 새 게임을 직접 선택하세요.";
      case "unavailable": return `저장소를 확인할 수 없습니다 · ${saveStatus.reason}`;
    }
  })();

  const endTurnCommand: GameCommand = { type: "endTurn" };
  const canEndTurn = state?.phase === "strategy" && pageMode === "game" && advisorDecision == null;
  const isEventDialogOpen = pageMode === "game" && state?.phase === "event" && event !== undefined;
  const displayedReplay = reviewReplay ?? session?.replay ?? null;

  const isSaveDialogOpen = saveStatus.kind === "conflict"
    || saveFailureDialogOpen
    || (session === null && (saveStatus.kind === "recovery" || saveStatus.kind === "unavailable"));
  const isCampaignOutcomeOpen = pageMode === "game" && state?.phase === "ended";

  const backgroundInactive = introductionOpen || advisorDecision != null || isEventDialogOpen || isSaveDialogOpen || confirmNewGame || pendingInitialAdvisor !== null || isCampaignOutcomeOpen || activeBattleSummary !== null;
  const backgroundAccessibility = { inert: backgroundInactive, "aria-hidden": backgroundInactive ? "true" as const : undefined };

  useEffect(() => {
    if (isEventDialogOpen) {
      if (eventReturnFocusRef.current === null) {
        const active = document.activeElement instanceof HTMLElement && document.activeElement !== document.body
          ? document.activeElement
          : monthCloseButtonRef.current;
        eventReturnFocusRef.current = active;
      }
      return;
    }
    const returnTarget = eventReturnFocusRef.current;
    if (returnTarget === null) return;
    window.requestAnimationFrame(() => {
      const focusTarget = returnTarget.isConnected && returnTarget.closest("[inert]") === null
        ? returnTarget
        : monthCloseButtonRef.current;
      focusTarget?.focus();
    });
    eventReturnFocusRef.current = null;
  }, [isEventDialogOpen]);

  const archivedState = completedReplay?.snapshots.at(-1)?.state;
  const archive = archivedState?.campaignOutcome;
  const completedLabel = archivedState === undefined || archive == null ? null
    : `${campaignCatalog.get(archivedState.scenarioId)?.scenario.title ?? archivedState.scenarioId} · ${archivedState.factions[archivedState.playerFactionId]?.name ?? archivedState.playerFactionId} · ${archive.result === "victory" ? "승리" : "패배"} · ${archive.year}년 ${archive.month}월`;
  const leaveAudit = () => {
    dispatchScreen({ type: "leave-audit" });
  };

  if (showTitle && !confirmNewGame && !isSaveDialogOpen) {
    return <><CampaignTitle campaign={choosing} factionId={selectedFactionId} seed={seed} difficulty={difficulty} onDifficulty={setDifficulty}
      busy={isLoading || isApplying} notice={titleNotice}
      continueLabel={session === null ? null : `${campaignName(liveCampaign)} · ${session.state.factions[session.state.playerFactionId]?.name}${session.state.difficulty === undefined ? "" : ` · ${difficultyLabels[session.state.difficulty]}`} · ${session.state.year}년 ${session.state.month}월`}
      completedLabel={completedLabel} onReviewCompleted={() => { if (completedReplay !== null) void openAudit(completedReplay); }}
      slots={manualSaves} canSave={session !== null && saveStatus.kind === "saved" && canSaveManually(session)}
      onCampaign={(campaign) => { setChoosing(campaign); setSelectedFactionId(recommendedFaction(campaign)); }}
      onFaction={setSelectedFactionId} onSeed={setSeed} onStart={startNewGame} onHelp={() => setHelpOpen(true)} onSettings={() => setPresentationOpen(true)}
      onContinue={() => { if (session !== null) activate(session, liveCampaign, true); }}
      onSave={(slot, name, revision) => void writeManualSlot(slot, name, revision)}
      onLoad={(slot, revision) => void openManualSlot(slot, revision)} />
      {pendingInitialAdvisor !== null && (
        <InitialAdvisorDialog
          scenario={pendingInitialAdvisor.campaign.scenario}
          factionId={pendingInitialAdvisor.factionId}
          onCancel={() => setPendingInitialAdvisor(null)}
          onConfirm={(advisorId) => {
            const pending = pendingInitialAdvisor;
            setPendingInitialAdvisor(null);
            void beginGame(pending.campaign, pending.factionId, pending.seed, advisorId).then(() => {
              window.requestAnimationFrame(() => monthCloseButtonRef.current?.focus());
            });
          }}
        />
      )}
      {helpOpen && <CampaignHelp onClose={() => setHelpOpen(false)} />}
      {presentationOpen && <PresentationOptions settings={settings} activeTrack={activeTrack} onPreview={() => { audio.unlock(); audio.play("decision-request"); }} onChange={changeSettings} onClose={() => setPresentationOpen(false)} />}
    </>;
  }

  return (
    <div className={`app-shell${pageMode === "game" && visibleBattle ? " battle-shell" : ""}`} data-testid="game-shell" data-state={state?.phase ?? "loading"} aria-busy={isApplying}>
      <header {...backgroundAccessibility} className="topbar" data-court={courtEnabled}>
        <div className="brand-block">
          <div className="brand-seal" aria-hidden="true">SL</div>
          <div>
            <p className="eyebrow">{campaignName(liveCampaign)}</p>
            <h1>삼국지 <span>라이트</span></h1>
            <small className="campaign-objective" data-testid="campaign-objective">승리: 전 도시 통일 {factionCityCount}/{scenario.cities.length} · 패배: 영토 상실</small>
          </div>
        </div>
        <div className="campaign-status">
          <div className="campaign-status-metrics">
            <div className="month-readout"><span className="status-dot" />{state ? `${state.year}년 ${state.month}월` : "불러오는 중"}</div>
            <div className="resource-pair">
              <span className="resource-item"><span className="resource-symbol gold">금</span>{formatNumber(playerFaction?.gold ?? 0)}</span>
              <span className="resource-item" title={foodCapacity === null ? undefined : `현재 도시의 월말 군량 저장 한도 ${formatNumber(foodCapacity)}`}>
                <span className="resource-symbol food">군량</span>{formatNumber(playerFaction?.food ?? 0)}
                {foodCapacity !== null && <small> / {formatNumber(foodCapacity)}</small>}
              </span>
            </div>
            <div className="territory-count">영토 <strong>{factionCityCount}</strong></div>
          </div>
          <div
            className={`game-mode-badge mode-${controlMode.dataMode}`}
            data-testid="game-mode-badge"
            data-mode={controlMode.dataMode}
            data-owner={controlMode.owner}
            data-flow={controlMode.flow}
            data-phase={controlMode.systemPhase}
            role="status"
            aria-live="polite"
          >
            <span className="mode-badge-dot" aria-hidden="true" />
            <span>{controlMode.badgeLabel}</span>
          </div>
        </div>
        <div className="top-controls">
          <span className="state-pill">{playerFaction?.name}</span>
          <button type="button" className="quiet-button small" onClick={() => setHelpOpen(true)} data-testid="open-campaign-help">도움말</button>
          <button type="button" className="quiet-button small" aria-label="음향과 연출 설정" onClick={() => setPresentationOpen(true)} data-testid="open-game-settings">설정</button>
          <button ref={newGameButton} className="quiet-button" type="button" onClick={showCampaignTitle} disabled={isLoading || isApplying} data-testid="open-title">타이틀·저장</button>
          <button type="button" className="quiet-button small" aria-pressed={settings.muted === true}
            data-testid="audio-mute" onClick={() => changeSettings({ ...settings, muted: !settings.muted })}>
            {settings.muted ? "음소거 해제" : "음소거"}
          </button>
          <SpeedPicker value={settings.speed} onChange={(speed) => changeSettings({ ...settings, speed })} testId="hud-speed-slider" compact />
          {advisorRunning && <button className="quiet-button small auto-play-button" type="button"
            onClick={() => setAutoPlaying((playing) => !playing)} aria-keyshortcuts="Space" aria-pressed={autoPlaying}
            aria-label={autoPlaying ? "자동 진행 일시정지" : "자동 진행 재개"}
            title={autoPlaying ? "자동 진행 일시정지 (Space)" : "자동 진행 재개 (Space)"}
            data-testid="toggle-auto-play" data-state={storyBlocked ? "interrupted" : autoPlaying ? "playing" : "paused"}>
            {autoPlaying ? "일시정지" : "자동 진행 재개"}
          </button>}
          {courtEnabled && !advisorRunning && canEndTurn && !monthClosePending && <button className="quiet-button small" type="button"
            disabled={isApplying} data-testid="delegate-remaining" data-state={isApplying ? "waiting" : "ready"}
            onClick={() => apply({ type: "endTurn", delegateRemaining: true }, { manualPlayerDefense })}>남은 행동 위임</button>}
          <button ref={monthCloseButtonRef} className="turn-button month-close-button" type="button" disabled={!canEndTurn || isLoading || isApplying || saveStatus.kind === "conflict"} onClick={() => apply(endTurnCommand, { manualPlayerDefense: advisorRunning || manualPlayerDefense })} aria-label={monthCloseAriaLabel} title={monthCloseAriaLabel} data-testid="end-turn" data-state={canEndTurn ? monthClosePending ? "resume" : "ready" : "disabled"}>
            <span className="turn-main">{advisorDecision != null ? "결재 대기" : monthClosePending ? "월 마감 이어가기" : "이번 달 마치기"} <span aria-hidden="true">↗</span></span>
            <span className="turn-details" data-testid="turn-guidance">{monthCloseDetails}</span>
          </button>
        </div>
      </header>

      <main {...backgroundAccessibility} className="main-grid">
        <section className="map-panel panel" aria-label="전략 화면">
          <div className="panel-toolbar">
            <div>
              <p className="eyebrow">{pageMode === "audit" ? "전황 검토" : visibleBattle ? "전술 전장" : "전장 현황"} · {scenario.title}</p>
              <h2>{pageMode === "audit" ? "리플레이 감사" : visibleBattle ? "전술 상황" : viewMode === "map" || state?.phase === "event" ? (liveCampaign.world ? "전역 전략 지도" : "중원 전략 지도") : viewMode === "people" ? "장수 명부" : viewMode === "fronts" ? "전황과 보급" : "세력 외교"}</h2>
              {pageMode === "game" && visibleBattle && <p className="view-return-note" data-testid="battle-return-view">전투 종료 후 {viewMode === "map" ? "지도" : viewMode === "people" ? "장수" : viewMode === "fronts" ? "전황" : "외교"} 화면으로 돌아갑니다.</p>}
            </div>
            <div className="view-switch" role="tablist" aria-label="중앙 화면">
              {pageMode === "audit"
                ? <button type="button" role="tab" aria-selected="true" className="selected" onClick={leaveAudit} data-testid="view-replay">리플레이</button>
                : <>
                    {visibleBattle && <button type="button" role="tab" aria-selected="true" className="selected" data-testid="view-battle">전투</button>}
                    <button type="button" role="tab" aria-selected={pageMode === "game" && !visibleBattle && viewMode === "map"} aria-label={visibleBattle && viewMode === "map" ? "지도 · 전투 종료 후 표시" : undefined} className={pageMode === "game" && !visibleBattle && viewMode === "map" ? "selected" : ""} data-state={visibleBattle && viewMode === "map" ? "after-battle" : undefined} onClick={() => { setViewMode("map"); }} data-testid="view-map">지도</button>
                    <button type="button" role="tab" aria-selected={pageMode === "game" && !visibleBattle && viewMode === "people"} aria-label={visibleBattle && viewMode === "people" ? "장수 · 전투 종료 후 표시" : undefined} className={pageMode === "game" && !visibleBattle && viewMode === "people" ? "selected" : ""} data-state={visibleBattle && viewMode === "people" ? "after-battle" : undefined} onClick={() => { setViewMode("people"); if (!visibleBattle) window.requestAnimationFrame(() => generalCommandsRef.current?.focus()); }} data-testid="view-people">장수</button>
                    {state?.campaignRules.strategy === "realm" && <button type="button" role="tab" aria-selected={viewMode === "fronts" && state.phase !== "battle"}
                      className={viewMode === "fronts" && state.phase !== "battle" ? "selected" : ""} onClick={() => setViewMode("fronts")} data-testid="view-fronts" title="국경·보급 현황">전황</button>}
                    <button type="button" role="tab" aria-selected={pageMode === "game" && !visibleBattle && viewMode === "diplomacy"} aria-label={visibleBattle && viewMode === "diplomacy" ? "외교 · 전투 종료 후 표시" : undefined} className={pageMode === "game" && !visibleBattle && viewMode === "diplomacy" ? "selected" : ""} data-state={visibleBattle && viewMode === "diplomacy" ? "after-battle" : undefined} onClick={() => { setViewMode("diplomacy"); }} data-testid="view-diplomacy">외교</button>
                  </>}
            </div>
          </div>
          {turnBeat !== null && <div className="opponent-progress" data-testid="opponent-progress" data-state={paused ? "paused" : "playing"}>
            <span role="status"><i aria-hidden="true" style={{ backgroundColor: state?.factions[turnBeat.factionId ?? ""]?.color ?? "#ad9a72" }} />
              {paused ? "일시정지 · " : ""}{turnBeat.label}
              {turnBeat.group === "strategy" && turnBeat.cityIds.length === 2 && <small>
                {turnBeat.cityIds.map((id) => state?.cities[id]?.name).join(" → ")}
              </small>}</span>
            <div>
              <button type="button" className="quiet-button small" onClick={pausePresentation} data-testid="turn-pause">{paused ? "턴 연출 재개" : "턴 연출 멈춤"}</button>
              <button type="button" className="quiet-button small" onClick={skipPresentation} data-testid="turn-skip">건너뛰기</button>
            </div>
          </div>}
          <div className="map-stage" data-testid="main-viewport" data-state={state?.phase ?? "loading"} data-battle-view={battleView}>
            {visibleDomesticStep !== null && visibleDomesticStep === activeDomesticStep && state?.phase === "strategy" && viewMode === "map" && (
              <div
                className={`domestic-turn-banner mode-${visibleDomesticStep.actorMode}`}
                data-testid="domestic-turn-banner"
                data-actor-mode={visibleDomesticStep.actorMode}
                data-city-id={visibleDomesticStep.cityId}
                role="status"
                aria-live="polite"
              >
                <span className="domestic-banner-tag">{domesticBannerTag}</span>
                <span className="domestic-banner-text">
                  <strong>[내정 {visibleDomesticStep.currentIndex}/{visibleDomesticStep.totalCities}]</strong>{" "}
                  {visibleDomesticStep.cityName} 처리 중 — {visibleDomesticStep.actionSummary}
                  {visibleDomesticStep.remainingAp !== null && (
                    <small> (잔여 AP {visibleDomesticStep.remainingAp}/{visibleDomesticStep.maxAp})</small>
                  )}
                </span>
              </div>
            )}
            {isLoading || state === null ? <LoadingState /> : pageMode === "audit" && activeReplay !== null
              ? <ReplayView replay={activeReplay} step={replayStep} onStep={setReplayStep} state={state} />
              : visibleBattle && displayedState !== null
                ? <BattleMap key={displayedState.battle?.id} attritionEnabled={siegeConcentrationEnabled(displayedState, siegeRules)} targetAction={targetAction} onApplyTarget={apply} onCancelTarget={() => setTargetMode(null)} advice={currentBattleAdvice} highlight={turnBeat?.generalIds ?? []} fire={visibleFire} combatFx={visibleCombatFx} state={displayedState} playerColor={playerFaction?.color ?? "#caa66b"} selectedGeneralId={selectedGeneralId} selectedTargetGeneralId={selectedBattleTargetGeneralId} onSelectActor={(id) => { setTargetMode(null); setSelectedGeneralId(id); }} onSelectTarget={setSelectedBattleTargetGeneralId} onSelectHex={(generalId, destination) => apply({ type: "moveBattleUnit", generalId, destination })} legal={legalCommands} />
                : viewMode === "map" || state.phase === "event"
                ? <StrategicMap activeDomesticStep={visibleDomesticStep} advisorPulses={pageMode === "game" ? advisorPulses : null} highlights={mapHighlights} recruits={availableRecruits} activeFactionId={turnBeat?.factionId ?? state.activeFactionId} campaign={liveCampaign} state={state} selectedCityId={selectedCity?.id} onSelect={setSelectedCityId} />
                  : viewMode === "people"
                    ? <PeopleView state={state} playerFactionId={state.playerFactionId} selectedGeneralId={selectedGeneralId} onSelectCity={setSelectedCityId} onSelectGeneral={setSelectedGeneralId}
                        canJumpToCommands={state.campaignRules.recruitment === undefined || availableRecruits.some(({ id }) => id === selectedGeneralId)}
                        onJumpToCommands={() => searchCityRef.current?.focus()} commandsRef={generalCommandsRef} />
                    : viewMode === "fronts"
                      ? <RealmFronts state={state} replay={replay} selected={selectedCity?.id} onCity={setSelectedCityId} onApply={apply}
                          busy={isApplying || monthClosePending || saveStatus.kind === "conflict"} autoPlay={delegationView !== null} />
                      : <div className="diplomacy-map-layout">
                          <StrategicMap activeDomesticStep={visibleDomesticStep} advisorPulses={pageMode === "game" ? advisorPulses : null} highlights={mapHighlights} recruits={availableRecruits} activeFactionId={turnBeat?.factionId ?? state.activeFactionId} campaign={liveCampaign} state={state}
                            selectedCityId={selectedCity?.id}
                            onSelect={(id) => {
                              setSelectedCityId(id);
                              const owner = state.cities[id]?.factionId;
                              if (owner !== undefined && owner !== state.playerFactionId) setSelectedTargetFactionId(owner);
                            }} />
                          <DiplomacyView state={state} playerFactionId={state.playerFactionId} selectedFactionId={selectedTargetFactionId} onSelectFaction={(id) => {
                            setSelectedTargetFactionId(id);
                            const capital = state.factions[id]?.capitalCityId;
                            if (capital != null) setSelectedCityId(capital);
                          }} />
                        </div>}
          </div>
          {pageMode === "audit" && displayedReplay !== null && (
            <div className="audit-stepper" data-testid="replay-stepper">
              <span>명령 {replayStep} / {displayedReplay.commands.length}</span>
              <input aria-label="리플레이 단계" type="range" min={0} max={displayedReplay.commands.length} value={replayStep} onInput={(event) => setReplayStep(Number(event.currentTarget.value))} />
              <button type="button" className="quiet-button small" disabled={replayStep <= 0} onClick={() => setReplayStep(Math.max(0, replayStep - 1))}>이전</button>
              <button type="button" className="quiet-button small" disabled={replayStep >= displayedReplay.commands.length} onClick={() => setReplayStep(Math.min(displayedReplay.commands.length, replayStep + 1))}>다음</button>
              <button type="button" className="quiet-button small" onClick={leaveAudit}>돌아가기</button>
            </div>
          )}
          {pageMode === "game" && (visibleBattle || viewMode === "map" || viewMode === "diplomacy" || state?.phase === "event") && (visibleBattle ? <div className="map-legend battle-legend" aria-label="전술 지도 범례">
            <span><i className="legend-move" />이동 가능</span><span><i className="legend-target" />지정 가능</span>
            {displayedState?.battle?.formation !== undefined && <span><i className="legend-castle" />본성 (점령 시 승리)</span>}
            {(displayedState?.battle?.formation?.objectives?.some((entry) => !entry.isVictoryObjective) ?? false) && <span><i className="legend-outpost" />전술 거점 (엄폐·사기 +3)</span>}
            <span><i className="legend-morale" />부대 사기</span>
          </div> : (
            <div className="map-legend" aria-label="지도 범례">
              {availableRecruits.length > 0 && <span className="legend-entry"><b className="legend-recruit">人</b>재야 인재</span>}
              {scenario.factions.filter((faction) => state === null || faction.id === state.playerFactionId
                || Object.values(state.cities).some((city) => city.factionId === state.playerFactionId
                  && city.adjacentCityIds.some((id) => state.cities[id]?.factionId === faction.id)))
                .map((faction) => <span className="legend-entry" key={faction.id}><i style={{ backgroundColor: faction.color }} />{faction.name}</span>)}
              <span className="legend-entry"><i className="legend-action" />행동 가능</span>
              <span className="legend-entry"><i className="legend-done" />행동 완료</span>
              <span className="legend-entry"><i className="legend-delegated" />위임</span>
            </div>
          ))}
        </section>

        <aside className="context-panel panel" aria-label="명령과 선택 정보" data-testid="context-panel">
          {courtEnabled && displayedState?.phase === "strategy" && <AdvisorCourt state={state!} disabled={monthClosePending || isApplying || advisorDecision != null || saveStatus.kind === "conflict"} advancing={autoPlaying} apply={apply} candidateRef={advisorCandidateRef} />}
          {!courtEnabled && pageMode === "game" && displayedState?.phase === "strategy" && displayedState.campaignRules.strategyBriefing !== undefined
            && !monthClosePending && <StrategyBriefing key={`${displayedState.scenarioId}:${displayedState.playerFactionId}:${displayedState.year}:${displayedState.month}`} state={displayedState} disabled={isApplying || saveStatus.kind === "conflict"} apply={apply} recruits={availableRecruits} onRecruit={openRecruitment} />}
          {pageMode === "audit" && activeReplay !== null
            ? <AuditInspector replay={activeReplay} step={replayStep} />
            : advisorDecision != null
              ? null
              : monthClosePending && activeBattleSummary === null
              ? <MonthCloseResumeNotice
                  onResume={() => apply(endTurnCommand, { manualPlayerDefense: advisorRunning || manualPlayerDefense })}
                  busy={isApplying}
                  manualDefenseEnabled={manualPlayerDefense}
                  onToggleManualDefense={setManualPlayerDefense}
                />
            : state === null || isLoading
              ? <LoadingState />
              : state.phase === "event"
                ? null
              : visibleBattle && displayedState !== null
                ? displayedState.battle?.formation?.control === "pending" && !isApplying
                    && (displayedState.battle.attackerFactionId === displayedState.playerFactionId || displayedState.battle.defenderFactionId === displayedState.playerFactionId)
                  ? <BattleDeployment key={displayedState.battle.id} attritionEnabled={siegeConcentrationEnabled(displayedState, siegeRules)} state={displayedState} apply={apply} />
                  : <BattleInspector key={displayedState.battle?.id} targetAction={targetAction} onTargetMode={(actor, action) => setTargetMode(action === null || displayedState.battle === null ? null : { battle: displayedState.battle.id, actor, action })} advice={currentBattleAdvice} advisor={battleAdvisor} state={displayedState} selectedGeneralId={selectedGeneralId} selectedTargetGeneralId={selectedBattleTargetGeneralId} onSelectActor={setSelectedGeneralId} onSelectTarget={setSelectedBattleTargetGeneralId} legal={legalCommands} apply={apply} />
                : viewMode === "people"
                  ? <PeopleInspector state={state} replay={replay} cityId={selectedCity?.id} generalId={selectedGeneralId} legal={legalCommands} apply={apply}
                      disabled={isApplying || saveStatus.kind === "conflict"} onSelectCity={setSelectedCityId} searchCityRef={searchCityRef} delegation={delegationView} />
                  : viewMode === "diplomacy"
                    ? <DiplomacyInspector state={state} targetFactionId={selectedTargetFactionId} legal={legalCommands} apply={apply} delegation={delegationView} />
                    : <CityInspector
                        state={state}
                        cityId={selectedCity?.id}
                        recruits={cityRecruits}
                        onRecruit={openRecruitment}
                        onSelectCity={setSelectedCityId}
                        firstCommand={firstCommand}
                        remainingDirectCityCount={liveManualActionCities.length}
                        nextActionCity={nextActionCity}
                        nextOtherActionCity={nextOtherActionCity}
                        generalId={selectedGeneral?.id ?? null}
                        legal={legalCommands}
                        recruitCount={recruitCount}
                        onRecruitCount={setRecruitCount}
                        apply={apply}
                        saveReplay={saveCurrentReplay}
                        downloadReplay={downloadCurrentReplay}
                        savedReplay={savedReplay}
                        openAudit={openAudit}
                        delegation={delegationView}
                        siegeRules={siegeRules}
                        battlefieldRules={battlefieldRules}
                      />}
        </aside>
      </main>

      <footer {...backgroundAccessibility} className="history-panel panel" aria-label="명령 결과 기록" data-testid="event-log">
        <div className={`history-heading ${vulnerableFronts.length > 0 ? "has-frontline-risk" : ""} ${monthOutcome !== null ? "has-month-outcome" : ""}`}>
          <div>
            <h2>전황 기록</h2>
            <label className="history-scope">표시 범위 <select value={historyScope}
              onChange={(event) => setHistoryScope(event.currentTarget.value === "all" ? "all" : "own")} data-testid="history-scope">
              <option value="own">내 세력</option><option value="all">전체</option>
            </select></label>
          </div>
          {monthOutcome !== null && <div className="month-outcome" data-testid="month-outcome" data-state="latest">
            <strong>{monthOutcome.year}년 {monthOutcome.month}월 결산 · {monthOutcome.factionName}</strong>
            <span>금 {formatSigned(monthOutcome.goldChange)} (정산 수입 +{formatNumber(monthOutcome.goldIncome)}{monthOutcome.tradeGoldIncome === undefined ? "" : ` · 교역 +${formatNumber(monthOutcome.tradeGoldIncome)} (${monthOutcome.tradeRouteCount ?? 0}개 경로)`}) · 군량 순증 {formatSigned(monthOutcome.foodChange)} (수입 +{formatNumber(monthOutcome.foodIncome)} · 유지비 −{formatNumber(monthOutcome.maintenance)}{monthOutcome.spoiledFood > 0 && ` · 부패 −${formatNumber(monthOutcome.spoiledFood)}`})</span>
            <span>금 지출 · 징병 {formatNumber(monthOutcome.spend.recruitment)} · 개발 {formatNumber(monthOutcome.spend.development)} · 외교 {formatNumber(monthOutcome.spend.diplomacy)} · 기타 {formatNumber(monthOutcome.spend.other)}</span>
            <span>출진 {monthOutcome.marches}회 · {monthOutcome.outcome}</span>
            {historyScope === "own" && <span>타 세력 명령 {monthOutcome.otherFactionOrders}건 · 타 세력 간 전투 {monthOutcome.otherFactionBattles}건</span>}
          </div>}
          <p className="notice-line" role="status" data-testid="action-notice">{notice}</p>
          {vulnerableFronts[0] !== undefined && (
            <div className="frontline-risk-actions" data-testid="frontline-risk-group">
              <button type="button" className="frontline-risk-link" onClick={() => { setViewMode("map"); setSelectedCityId(vulnerableFronts[0]!.cityId); }} data-testid="frontline-risk" data-state="possible-attack" aria-label={`${vulnerableFronts[0].cityName} 전선 확인. ${vulnerableFronts[0].threats[0]!.cityName}에서 ${formatNumber(vulnerableFronts[0].threats[0]!.troops)}명 출진 가능. 상대 공격은 확정되지 않았습니다.`}>
                <strong>취약 전선 · {vulnerableFronts[0].cityName}</strong>
                <small>{vulnerableFronts[0].threats[0]!.cityName} 출진 가능 {formatNumber(vulnerableFronts[0].threats[0]!.troops)} · 주둔 {formatNumber(vulnerableFronts[0].garrison)}</small>
              </button>
              <label className="manual-defense-toggle" data-testid="manual-defense-toggle">
                <input type="checkbox" checked={manualPlayerDefense} onChange={(event) => setManualPlayerDefense(event.currentTarget.checked)} />
                <span>{state?.campaignRules.tactics === undefined ? "수비전 직접 지휘" : "수비전 처리 방식 확인"}</span>
              </label>
            </div>
          )}
          <button className="quiet-button small" type="button" onClick={() => session && openAudit(session.replay)} disabled={!session} data-testid="open-replay">연대기·리플레이</button>
        </div>
        <div className={`save-status-line save-status-${saveStatus.kind}`} role={saveStatus.kind === "saved" || saveStatus.kind === "new" ? "status" : "alert"} aria-live="polite" data-testid="save-status" data-state={saveStatus.kind}>
          <span>{saveStatusMessage}</span>
          {saveStatus.kind === "failed" && session !== null && <button type="button" onClick={downloadCurrentReplay}>현재 진행 JSON 내보내기</button>}
          {saveStatus.kind === "conflict" && <button type="button" onClick={() => void openLatestSavedGame()}>최신 진행 다시 열기</button>}
        </div>
        <ol className="event-list">
          {history.length === 0
            ? <li className="empty-log">{advisorRunning ? autoPlaying ? "책사 명령을 처리하면 여기에 기록됩니다." : "자동 진행을 켜면 책사 명령이 여기에 기록됩니다." : "도시에서 첫 명령을 내려보세요."}</li>
            : history.map(({ sequence, event, before, after, date }, index) => <li className="event-row" data-testid="event-row" data-sequence={sequence} data-state={index === 0 ? "latest" : "past"}>
                <span className="event-index" aria-label={`사건 순서 ${sequence}`}>{String(sequence).padStart(2, "0")}</span>
                <span className="event-type">{labelForEvent(event.type, state ?? undefined)}</span>
                <span className="event-copy">{summarizeDomainEvent(event, after, before)}</span>
                <span className="event-date" aria-label={date === undefined ? "월 정보 없음" : `${date.year}년 ${date.month}월`}>{date === undefined ? "—" : `${date.year}.${String(date.month).padStart(2, "0")}`}</span>
              </li>)}
        </ol>
      </footer>

      {state !== null && activeBattleSummary !== null && !isSaveDialogOpen && (
        <BattleSummaryModal
          summary={activeBattleSummary.summary}
          battleSnapshot={activeBattleSummary.battleSnapshot}
          state={state}
          apply={apply}
          busy={isApplying}
          onConfirm={() => {
            const { summary, shouldResumeMonthClose } = activeBattleSummary;
            if (session !== null) confirmBattleReport(session, activeBattleSummary);
            setPendingBattleSummary(null);
            if (state.cities[summary.targetCityId]?.factionId === state.playerFactionId) {
              setSelectedCityId(summary.targetCityId);
            } else if (state.cities[summary.sourceCityId]?.factionId === state.playerFactionId) {
              setSelectedCityId(summary.sourceCityId);
            }
            if (shouldResumeMonthClose && session?.monthProgress != null) {
              apply(null);
            }
          }}
        />
      )}
      {introductionOpen && !isSaveDialogOpen && <CampaignIntroduction
        onDelegate={() => { setIntroductionOpen(false); setAutoPlaying(true); }}
        onManual={() => { setIntroductionOpen(false); apply({ type: "dismissAdvisor" }); }} />}
      {state !== null && session !== null && advisorDecision != null && !isSaveDialogOpen && activeBattleSummary === null && <AdvisorDecisionDialog state={state}
        rules={replayStepOptions(session.replay)}
        decision={advisorDecision} disabled={isApplying} apply={apply} />}
      {state?.phase === "event" && event !== undefined && pageMode === "game" && (
        <EventDialog state={state} cityName={pendingMapCity === undefined ? undefined : state.cities[pendingMapCity]?.name} title={event.title} narrative={event.narrative} choices={event.choices} legal={legalCommands} apply={apply} onOpenTitle={showCampaignTitle} />
      )}
      {isCampaignOutcomeOpen && state !== null && (
        <CampaignOutcomeDialog
          state={state}
          replay={session?.replay}
          newGameButtonRef={campaignNewGameButton}
          isInactive={confirmNewGame || isSaveDialogOpen || pendingInitialAdvisor !== null}
          replaySaved={completedReplay !== null && replay !== undefined && completedReplay.seed === replay.seed
            && completedReplay.activeFactionId === replay.activeFactionId && completedReplay.scenarioDigest === replay.scenarioDigest
            && completedReplay.commands.length === replay.commands.length}
          onNewGame={showCampaignTitle}
          onReviewReplay={() => session !== null && openAudit(session.replay)}
          onDownloadReplay={downloadCurrentReplay}
        />
      )}
      {confirmNewGame && (
        <div className="dialog-backdrop new-game-confirm-backdrop" data-testid="new-game-modal">
          <section ref={newGameDialogRef} id="new-game-dialog" className="event-dialog replace-dialog" role="dialog" aria-modal="true" aria-labelledby="new-game-title" aria-describedby="new-game-description" tabIndex={-1} onKeyDown={trapNewGameDialogFocus}>
            <div className="dialog-ornament">저장 · {session?.state.year}년 {session?.state.month}월</div>
            <p className="eyebrow">{saveStatus.kind === "saved"
              ? `복원 가능 · ${saveStatus.checkpoint.year}년 ${saveStatus.checkpoint.month}월 · ${formatSavedAt(saveStatus.checkpoint.savedAt)}`
              : saveStatus.kind === "failed" && saveStatus.lastSaved !== null
                ? `마지막 복원 가능 · ${saveStatus.lastSaved.year}년 ${saveStatus.lastSaved.month}월 · 명령 ${saveStatus.lastSaved.commandCount}개`
                : saveStatus.kind === "conflict"
                  ? "다른 탭의 진행과 충돌"
                  : saveStatus.kind === "new" ? "아직 저장된 진행 없음" : "저장 상태 확인 필요"}</p>
            <h2 id="new-game-title">새 게임을 시작할까요?</h2>
            <p className="event-narrative" id="new-game-description">현재 저장을 새 판으로 교체합니다. 취소하면 진행과 명령 기록이 그대로 남습니다. 아직 저장하지 못한 명령이 있으면 먼저 JSON으로 내보내세요.</p>
            <p className="muted-note">{campaignName(choosing)} · {choosing.scenario.factions.find(({ id }) => id === selectedFactionId)?.name} · {choosing.scenario.startYear}년 {choosing.scenario.startMonth}월</p>
            <div className="replace-actions">
              <button ref={cancelNewGameButton} type="button" className="quiet-button" onClick={cancelNewGame} data-testid="cancel-new-game">취소</button>
              {session !== null && session.replay.commands.length > 0 && <button type="button" className="quiet-button" onClick={downloadCurrentReplay}>현재 판 내보내기</button>}
              <button type="button" className="turn-button" onClick={replaceCurrentGame} data-testid="confirm-new-game">새 게임 시작</button>
            </div>
          </section>
        </div>
      )}
      {saveStatus.kind === "conflict" && (
        <div className="dialog-backdrop save-dialog-backdrop" data-testid="save-conflict-modal">
          <section className="event-dialog replace-dialog" role="dialog" aria-modal="true" aria-labelledby="save-conflict-title" aria-describedby="save-conflict-description">
            <p className="eyebrow">자동 저장 일시 중지</p>
            <h2 id="save-conflict-title">다른 탭에서 최신 진행을 저장했습니다</h2>
            <p className="event-narrative" id="save-conflict-description">{saveStatus.latest === null
              ? "현재 저장을 읽을 수 없습니다. 이 탭의 명령 열을 JSON으로 보관하거나 최신 저장을 다시 확인하세요."
              : `최신 진행은 ${saveStatus.latest.year}년 ${saveStatus.latest.month}월, 명령 ${saveStatus.latest.commandCount}개입니다. 이 탭에서 내린 명령은 최신 저장을 덮어쓰지 않았습니다.`}</p>
            <div className="replace-actions">
              <button type="button" className="quiet-button" onClick={downloadCurrentReplay}>이 탭 진행 JSON 내보내기</button>
              <button type="button" className="turn-button" onClick={() => void openLatestSavedGame()}>최신 진행 다시 열기</button>
            </div>
          </section>
        </div>
      )}
      {saveFailureDialogOpen && saveStatus.kind === "failed" && (
        <div className="dialog-backdrop save-dialog-backdrop" data-testid="save-failure-modal">
          <section className="event-dialog replace-dialog" role="dialog" aria-modal="true" aria-labelledby="save-failure-title" aria-describedby="save-failure-description">
            <p className="eyebrow">자동 저장 실패</p>
            <h2 id="save-failure-title">{saveStatus.lastSaved === null ? "자동 저장을 완료하지 못했습니다" : "마지막 복원 지점을 보존했습니다"}</h2>
            <p className="event-narrative" id="save-failure-description">{saveStatus.lastSaved === null
              ? `저장 오류: ${saveStatus.reason}. 현재 판을 JSON으로 내보내 복구본을 만드세요.`
              : `${saveStatus.lastSaved.year}년 ${saveStatus.lastSaved.month}월 · 명령 ${saveStatus.lastSaved.commandCount}개까지 복원할 수 있습니다. 저장을 다시 시도하거나 복구본을 내보낼 수 있습니다.`}</p>
            <div className="replace-actions">
              {(session !== null || recoverySessionRef.current !== null) && <button type="button" className="quiet-button" onClick={downloadCurrentReplay}>현재 판 JSON 내보내기</button>}
              {retrySaveRef.current !== null && <button type="button" className="turn-button" onClick={() => retrySaveRef.current?.()} data-testid="retry-save">저장 다시 시도</button>}
              {saveStatus.lastSaved !== null
                ? <button type="button" className="quiet-button" onClick={() => void openLatestSavedGame()}>마지막 저장 열기</button>
                : <button type="button" className="quiet-button" onClick={() => setSaveFailureDialogOpen(false)}>현재 화면으로 돌아가기</button>}
            </div>
          </section>
        </div>
      )}
      {session === null && saveStatus.kind === "recovery" && (
        <div className="dialog-backdrop save-dialog-backdrop" data-testid="saved-game-recovery-modal">
          <section className="event-dialog replace-dialog" role="dialog" aria-modal="true" aria-labelledby="saved-recovery-title" aria-describedby="saved-recovery-description">
            <p className="eyebrow">기존 저장 보존됨</p>
            <h2 id="saved-recovery-title">저장된 진행을 복원할 수 없습니다</h2>
            <p className="event-narrative" id="saved-recovery-description">{saveStatus.reason} 원본을 JSON으로 내려받거나, 새 게임을 선택해 현재 저장 슬롯을 교체할 수 있습니다.</p>
            <div className="replace-actions">
              <button type="button" className="quiet-button" onClick={downloadRecoveryCopy}>저장 원본 내려받기</button>
              <button type="button" className="turn-button" onClick={() => requestStartGame()}>새 게임 시작</button>
            </div>
          </section>
        </div>
      )}
      {session === null && saveStatus.kind === "unavailable" && (
        <div className="dialog-backdrop save-dialog-backdrop" data-testid="storage-unavailable-modal">
          <section className="event-dialog replace-dialog" role="dialog" aria-modal="true" aria-labelledby="storage-unavailable-title" aria-describedby="storage-unavailable-description">
            <p className="eyebrow">저장소 확인 필요</p>
            <h2 id="storage-unavailable-title">저장된 진행을 확인하지 못했습니다</h2>
            <p className="event-narrative" id="storage-unavailable-description">{saveStatus.reason} 현재 진행을 덮어쓰지 않았습니다. 새 게임을 시작하면 저장 상태를 다시 확인합니다.</p>
            <div className="replace-actions">
              <button type="button" className="turn-button" onClick={() => requestStartGame()}>새 게임 시작</button>
            </div>
          </section>
        </div>
      )}
      {pendingInitialAdvisor !== null && (
        <InitialAdvisorDialog
          scenario={pendingInitialAdvisor.campaign.scenario}
          factionId={pendingInitialAdvisor.factionId}
          onCancel={() => setPendingInitialAdvisor(null)}
          onConfirm={(advisorId) => {
            const pending = pendingInitialAdvisor;
            setPendingInitialAdvisor(null);
            void beginGame(pending.campaign, pending.factionId, pending.seed, advisorId).then(() => {
              window.requestAnimationFrame(() => monthCloseButtonRef.current?.focus());
            });
          }}
        />
      )}
      {helpOpen && <CampaignHelp onClose={() => setHelpOpen(false)} />}
      {presentationOpen && <PresentationOptions settings={settings} activeTrack={activeTrack} onPreview={() => { audio.unlock(); audio.play("decision-request"); }} onChange={changeSettings} onClose={() => setPresentationOpen(false)} />}
    </div>
  );
}

function LoadingState() {
  return <div className="loading-state"><span className="loading-orb" /><p>시나리오 상태를 불러오는 중</p></div>;
}

function generalRoleBadges(state: GameState, general: General): string[] {
  const badges: string[] = [];
  if (general.status === "dead") return ["전사"];
  if (general.status === "captured") return ["포로"];
  const faction = general.factionId === null ? undefined : state.factions[general.factionId];
  if (faction === undefined) return badges;
  if (faction.rulerGeneralId === general.id) badges.push("군주");
  if (faction.activeAdvisorId === general.id) badges.push("책사");
  if (faction.keyRetainerIds?.includes(general.id)) badges.push("중신");
  if (state.cities[general.cityId]?.governorGeneralId === general.id) badges.push("태수");
  return badges;
}

function PeopleView({ state, playerFactionId, selectedGeneralId, onSelectCity, onSelectGeneral, canJumpToCommands, onJumpToCommands, commandsRef }: { state: GameState; playerFactionId: FactionId; selectedGeneralId: GeneralId | null; onSelectCity: (cityId: CityId) => void; onSelectGeneral: (generalId: GeneralId) => void; canJumpToCommands: boolean; onJumpToCommands: () => void; commandsRef: { current: HTMLButtonElement | null } }) {
  const [query, setQuery] = useState("");
  const [scope, setScope] = useState<"own" | "all" | "free" | "prisoners">("own");
  const [sortBy, setSortBy] = useState<"name" | "might" | "intellect" | "charisma" | "loyalty">("name");
  const name = query.trim().toLocaleLowerCase("ko-KR");
  const roster = Object.values(state.generals).filter((general) =>
    general.status !== "dead" && (general.isKnown || general.factionId !== null || (general.status === "captured" && general.capturedByFactionId === playerFactionId)));
  const isPrisoner = (general: General) => general.status === "captured" && general.capturedByFactionId === playerFactionId;
  const generals = roster.filter((general) => general.name.toLocaleLowerCase("ko-KR").includes(name)
    && (scope === "all" || (scope === "own" && (general.factionId === playerFactionId || isPrisoner(general)))
      || (scope === "free" && general.factionId === null) || (scope === "prisoners" && isPrisoner(general))))
    .sort((left, right) => {
      const order = sortBy === "name" ? 0 : sortBy === "loyalty" ? right.loyalty - left.loyalty : right.stats[sortBy] - left.stats[sortBy];
      return order || left.name.localeCompare(right.name, "ko");
    });
  return (
    <div className="people-view" data-testid="general-roster">
      <div className="roster-controls">
        {canJumpToCommands && <button type="button" className="quiet-button" ref={commandsRef} onClick={onJumpToCommands} data-testid="jump-to-general-commands">장수 명령으로 이동</button>}
        <label>장수 이름 <input type="search" value={query} onInput={(event) => setQuery(event.currentTarget.value)} data-testid="general-search" /></label>
        <label>소속 <select data-testid="general-filter" value={scope} onChange={(event) => setScope(event.currentTarget.value as typeof scope)}>
          <option value="own">내 세력</option><option value="all">전체</option><option value="free">재야</option><option value="prisoners">보유 포로</option>
        </select></label>
        <label>정렬 <select data-testid="general-sort" value={sortBy} onChange={(event) => setSortBy(event.currentTarget.value as typeof sortBy)}>
          <option value="name">이름</option><option value="might">무력</option><option value="intellect">지력</option><option value="charisma">매력</option><option value="loyalty">충성도</option>
        </select></label>
        <span role="status">{generals.length}명</span>
      </div>
      {generals.length === 0 && <p className="muted-note">해당하는 장수가 없습니다.</p>}
      <div className="general-list">
        {generals.map((general) => {
          const faction = general.factionId === null ? undefined : state.factions[general.factionId];
          const city = state.cities[general.cityId];
          const roles = generalRoleBadges(state, general);
          const trait = state.traits.find(({ id }) => id === general.traitId);
          const isCaptured = general.status === "captured";
          const lowLoyalty = faction?.id === playerFactionId && isGeneralActive(general) && faction.rulerGeneralId !== general.id && general.loyalty < 75;
          const locationLabel = isCaptured
            ? `${state.factions[general.capturedByFactionId ?? ""]?.name ?? "아군"} 포로`
            : `${faction?.name ?? "재야 인재"} · ${city?.name ?? "위치 미상"}`;
          return <button type="button" className={`general-row ${general.id === selectedGeneralId ? "is-selected" : ""}`} key={general.id} aria-pressed={general.id === selectedGeneralId} onClick={() => { onSelectGeneral(general.id); if (faction?.id === playerFactionId) onSelectCity(general.cityId); }} data-testid={`general-${general.id}`} data-state={general.id === selectedGeneralId ? "selected" : isCaptured ? "captured" : general.id === state.factions[playerFactionId]?.rulerGeneralId ? "ruler" : faction === undefined ? "neutral" : "known"}>
              <span className="general-seal" style={{ borderColor: faction?.color ?? "#c29d64", color: faction?.color ?? "#c29d64" }}>{general.name.slice(0, 1)}</span>
              <span className="general-name">
                <strong>{general.name}{roles.map((role) => <span key={role} className="role-tag">{role}</span>)}</strong>
                <small>{locationLabel}</small>
              </span>
              {faction !== undefined && isGeneralActive(general) && (
                <span className={`stat-mini loyalty-chip${lowLoyalty ? " is-low" : ""}`} data-testid={`general-loyalty-${general.id}`}>
                  <b>{general.loyalty}</b><abbr title="충성도">충</abbr>
                </span>
              )}
              <span className="stat-mini"><b>{general.stats.might}</b><abbr title="무력">무</abbr></span>
              <span className="stat-mini"><b>{general.stats.intellect}</b><abbr title="지력">지</abbr></span>
              <span className="stat-mini"><b>{general.stats.charisma}</b><abbr title="매력">매</abbr></span>
              <span className="trait-tag" title={trait?.description}>{trait?.name ?? "특기 없음"}</span>
            </button>;
        })}
      </div>
    </div>
  );
}

function DiplomacyView({ state, playerFactionId, selectedFactionId, onSelectFaction }: { state: GameState; playerFactionId: FactionId; selectedFactionId: FactionId; onSelectFaction: (factionId: FactionId) => void }) {
  const playerTroops = Object.values(state.cities).filter((city) => city.factionId === playerFactionId).reduce((sum, city) => sum + city.troops, 0);
  const targets = Object.values(state.factions).filter((faction) => faction.id !== playerFactionId && faction.capitalCityId !== null);
  return (
    <div className="diplomacy-view" data-testid="diplomacy-board">
      <div className="section-intro"><span className="section-count">外</span><div><p className="eyebrow">관계와 교섭</p><p>한 달에 한 번, 금 200으로 세력 간 관계를 조정합니다.</p></div></div>
      <div className="diplomacy-links">
        {targets.map((target) => {
          const relation = state.diplomacy.find((item) => (item.factionA === playerFactionId && item.factionB === target.id) || (item.factionB === playerFactionId && item.factionA === target.id));
          const status = relation?.status ?? "neutral";
          const truceAvailability = truceAvailabilityLabel(relation);
          return <button type="button" className={`relation-card ${selectedFactionId === target.id ? "is-selected" : ""}`} key={target.id} aria-pressed={selectedFactionId === target.id} onClick={() => onSelectFaction(target.id)} data-testid={`relation-${target.id}`} data-state={status}>
              <span className="relation-emblem" style={{ backgroundColor: target.color }}>{target.name.slice(0, 1)}</span>
              <span className="relation-main"><strong>{target.name}</strong><small>{truceAvailability === null ? status === "hostile" ? "적대 관계" : status === "allied" ? "동맹 관계" : "중립 관계" : `휴전 · ${truceAvailability}`}</small></span>
              <span className={`relation-state ${status}`}>{status === "hostile" ? "교전" : status === "allied" ? "동맹" : truceAvailability === null ? "중립" : "휴전"}</span>
            </button>;
        })}
      </div>
      <div className="balance-card">
        <div><span className="eyebrow">군사 균형</span><strong>{formatNumber(playerTroops)} <small>아군 병력</small></strong></div>
        <span className="balance-divider">↔</span>
        {targets.map((target) => {
          const total = Object.values(state.cities).filter((city) => city.factionId === target.id).reduce((sum, city) => sum + city.troops, 0);
          return <div key={target.id}><span className="eyebrow">{target.name}</span><strong>{formatNumber(total)} <small>병력</small></strong></div>;
        })}
      </div>
      <div className="map-note"><span className="note-glyph">文</span>외교 명령은 우측 패널에서 교섭 장수와 예상 성공률을 확인할 수 있습니다.</div>
    </div>
  );
}

interface AdvisorDelegationView {
  readonly state: GameState;
  readonly autoPlaying: boolean;
  readonly recentLogs: readonly string[];
  readonly disabled: boolean;
  readonly onSwitchAdvisor: () => void;
  readonly onDismissAdvisor: () => void;
}

function PeopleInspector({ state, replay, cityId, generalId, legal, apply, disabled, onSelectCity, searchCityRef, delegation }: {
  state: GameState;
  replay: ReplayDocument | undefined;
  cityId: CityId | undefined;
  generalId: GeneralId | null;
  legal: readonly GameCommand[];
  apply: (command: GameCommand) => void;
  disabled: boolean;
  onSelectCity: (cityId: CityId) => void;
  searchCityRef: { current: HTMLSelectElement | null };
  delegation: AdvisorDelegationView | null;
}) {
  const selectedCity = cityId === undefined ? undefined : state.cities[cityId];
  const playerCities = Object.values(state.cities).filter((candidate) => candidate.factionId === state.playerFactionId);
  const firstSearchCityId = legal.find((command) => command.type === "searchGeneral")?.cityId;
  const city = selectedCity?.factionId === state.playerFactionId
    ? selectedCity
    : playerCities.find((candidate) => candidate.id === firstSearchCityId) ?? playerCities[0] ?? selectedCity;
  const cityOwner = city === undefined ? undefined : state.factions[city.factionId];
  const selectedGeneral = generalId === null ? undefined : state.generals[generalId];
  const selectedGeneralFaction = selectedGeneral?.factionId === null || selectedGeneral?.factionId === undefined
    ? undefined
    : state.factions[selectedGeneral.factionId];
  const searchCommand: GameCommand | null = city === undefined || city.factionId !== state.playerFactionId
    ? null
    : { type: "searchGeneral", cityId: city.id };
  const searcher = city === undefined ? undefined : Object.values(state.generals)
    .filter((general) => general.cityId === city.id && general.factionId === state.playerFactionId)
    .sort((left, right) => right.stats.intellect - left.stats.intellect || left.id.localeCompare(right.id))[0];
  const searchCommandAvailable = searchCommand !== null && searcher !== undefined && commandIsAvailable(legal, searchCommand);
  const searchChance = !searchCommandAvailable || searcher === undefined || city === undefined
    ? null
    : estimateGeneralSearchSuccessChance(state, city.id);
  const recruitCity = selectedGeneral === undefined ? undefined : state.cities[selectedGeneral.cityId];
  const recruiter = recruitCity === undefined ? undefined : Object.values(state.generals)
    .filter((general) => general.cityId === recruitCity.id && general.factionId === state.playerFactionId)
    .sort((left, right) => right.stats.charisma - left.stats.charisma || left.id.localeCompare(right.id))[0];
  const canRecruitSelectedGeneral = selectedGeneral !== undefined
    && selectedGeneral.factionId === null
    && selectedGeneral.isKnown
    && recruitCity?.factionId === state.playerFactionId;
  const recruitCommand: GameCommand | null = canRecruitSelectedGeneral && recruitCity !== undefined
    ? { type: "recruitGeneral", cityId: recruitCity.id, generalId: selectedGeneral.id }
    : null;
  const recruitCommandAvailable = recruitCommand !== null && commandIsAvailable(legal, recruitCommand);
  const recruitmentChance = recruitCommand === null || recruitCity === undefined || selectedGeneral === undefined
    ? null
    : estimateGeneralRecruitmentSuccessChance(state, recruitCity.id, selectedGeneral.id);
  const playerFaction = state.factions[state.playerFactionId];
  const advisor = campaignAdvisor(state);
  const envoyRecruitment = state.campaignRules.recruitment === "envoys";
  const selectedRoles = selectedGeneral === undefined ? [] : generalRoleBadges(state, selectedGeneral);
  const isCapturedByPlayer = selectedGeneral !== undefined
    && selectedGeneral.status === "captured"
    && selectedGeneral.capturedByFactionId === state.playerFactionId;
  const prisonerRecruitChance = isCapturedByPlayer && selectedGeneral !== undefined && !selectedGeneral.recruitRefused
    ? estimatePrisonerRecruitChance(state, state.playerFactionId, selectedGeneral.id)
    : null;
  const isActiveOwnedOfficer = selectedGeneral !== undefined
    && selectedGeneral.factionId === state.playerFactionId
    && isGeneralActive(selectedGeneral)
    && selectedGeneral.id !== playerFaction?.rulerGeneralId;
  const isRetainer = selectedGeneral !== undefined && (playerFaction?.keyRetainerIds?.includes(selectedGeneral.id) ?? false);
  const generalStationCity = selectedGeneral === undefined ? undefined : state.cities[selectedGeneral.cityId];
  const isGovernor = selectedGeneral !== undefined && generalStationCity?.governorGeneralId === selectedGeneral.id;
  const rewardCmd: GameCommand | null = isActiveOwnedOfficer && selectedGeneral !== undefined
    ? { type: "rewardGeneral", generalId: selectedGeneral.id }
    : null;
  const rewardAvailable = rewardCmd !== null && !disabled && commandIsAvailable(legal, rewardCmd);
  const retainerCmd: GameCommand | null = isActiveOwnedOfficer && selectedGeneral !== undefined
    ? { type: "designateKeyRetainer", generalId: selectedGeneral.id, role: "retainer", assign: !isRetainer }
    : null;
  const retainerAvailable = retainerCmd !== null && !disabled && commandIsAvailable(legal, retainerCmd);
  const governorCmd: GameCommand | null = isActiveOwnedOfficer && selectedGeneral !== undefined
    ? { type: "designateKeyRetainer", generalId: selectedGeneral.id, role: "governor", assign: !isGovernor }
    : null;
  const governorAvailable = governorCmd !== null && !disabled && commandIsAvailable(legal, governorCmd);

  return (
    <div className="context-content people-inspector" data-testid="people-inspector">
      <div className="panel-kicker"><span className="kicker-icon" aria-hidden="true">人</span><span>장수와 인재</span></div>
      <div className="inspector-title">
        <span className="eyebrow">{selectedGeneral === undefined ? envoyRecruitment ? "장수 명부" : "인재 탐색" : "선택한 장수"}</span>
        <h3>{selectedGeneral?.name ?? "장수 명령"}</h3>
        <p>{selectedGeneral === undefined
          ? `${cityOwner?.name ?? "선택된 세력 없음"} · ${city?.name ?? "도시를 선택하세요"}`
          : isCapturedByPlayer
            ? `${playerFaction?.name ?? "아군"} 포로 · 구금 중`
            : `${selectedGeneralFaction?.name ?? "재야 인재"} · ${state.cities[selectedGeneral.cityId]?.name ?? "위치 미상"}`}</p>
      </div>

      {advisor !== undefined && <p className="muted-note" data-testid="current-advisor">책사 {advisor.name} · 지력 {advisor.stats.intellect}</p>}
      {selectedGeneral !== undefined && (
        <section className="selected-person-card" data-testid="selected-general" data-state={isCapturedByPlayer ? "captured" : selectedGeneralFaction === undefined ? "neutral" : "known"}>
          <span className="general-seal" style={{ borderColor: selectedGeneralFaction?.color ?? "#c29d64", color: selectedGeneralFaction?.color ?? "#c29d64" }}>{selectedGeneral.name.slice(0, 1)}</span>
          <div className="selected-person-main">
            <strong>{selectedGeneral.name}{selectedRoles.map((role) => <span key={role} className="role-tag">{role}</span>)}</strong>
            <small>{isCapturedByPlayer ? "포로 구금 중" : `${selectedGeneralFaction?.name ?? "재야 인재"} · ${state.cities[selectedGeneral.cityId]?.name ?? "위치 미상"}`}</small>
            {selectedGeneralFaction !== undefined && isGeneralActive(selectedGeneral) && (
              <small className={isActiveOwnedOfficer && selectedGeneral.loyalty < 75 ? "loyalty-warning-text" : ""} data-testid="selected-general-loyalty">
                충성 {selectedGeneral.loyalty}{isActiveOwnedOfficer && selectedGeneral.loyalty < 75 ? " · 이반 주의" : ""}
              </small>
            )}
          </div>
          <div className="selected-person-stats"><span>무 <b>{selectedGeneral.stats.might}</b></span><span>지 <b>{selectedGeneral.stats.intellect}</b></span><span>매 <b>{selectedGeneral.stats.charisma}</b></span></div>
        </section>
      )}

      {selectedGeneral !== undefined && replay !== undefined && <OfficerChronicle key={selectedGeneral.id} replay={replay} generalId={selectedGeneral.id} />}

      {delegation !== null ? (
        <AdvisorDelegationCard {...delegation} compact />
      ) : (
        <>
          {isCapturedByPlayer && selectedGeneral !== undefined && (
            <section className="people-command-feature prisoner-management" aria-label="포로 처분" data-testid="prisoner-actions">
              <div className="people-feature-heading">
                <div><span className="eyebrow">포로 처분</span><strong>{selectedGeneral.name}</strong></div>
                <span className="feature-cost">{selectedGeneral.recruitRefused ? "등용 거절" : `등용 ${prisonerRecruitChance ?? 0}%`}</span>
              </div>
              <div className="loyalty-actions-grid">
                {!selectedGeneral.recruitRefused && (
                  <button type="button" className="secondary-button small" disabled={disabled} onClick={() => apply({ type: "resolvePrisoner", generalId: selectedGeneral.id, disposition: "recruit" })} data-testid="inspector-prisoner-recruit">
                    등용 ({prisonerRecruitChance ?? 0}%)
                  </button>
                )}
                <button type="button" className="quiet-button small" disabled={disabled} onClick={() => apply({ type: "resolvePrisoner", generalId: selectedGeneral.id, disposition: "execute" })} data-testid="inspector-prisoner-execute">
                  처형
                </button>
                <button type="button" className="quiet-button small" disabled={disabled} onClick={() => apply({ type: "resolvePrisoner", generalId: selectedGeneral.id, disposition: "release" })} data-testid="inspector-prisoner-release">
                  석방
                </button>
              </div>
            </section>
          )}

          {isActiveOwnedOfficer && selectedGeneral !== undefined && (
            <section className="people-command-feature loyalty-management" aria-label="포상 및 예우" data-testid="loyalty-management">
              <div className="people-feature-heading">
                <div><span className="eyebrow">포상 및 중신 예우</span><strong>{selectedGeneral.name}</strong></div>
                <span className="feature-cost">중신 {(playerFaction?.keyRetainerIds?.length ?? 0)}/{MAX_KEY_RETAINERS}</span>
              </div>
              <button type="button" className="secondary-button people-action-button" disabled={!rewardAvailable} onClick={() => rewardCmd && apply(rewardCmd)} data-testid="reward-general" data-state={rewardAvailable ? "ready" : "disabled"}>
                <strong>하사품 포상</strong>
                <small>{selectedGeneral.rewardedThisTurn ? "이번 달 이미 포상함" : selectedGeneral.loyalty >= 100 ? "충성도 최대 (100)" : (playerFaction?.gold ?? 0) < REWARD_GENERAL_GOLD ? `금 ${REWARD_GENERAL_GOLD} 필요` : `충성 +12 · 금 ${REWARD_GENERAL_GOLD}`}</small>
              </button>
              <div className="loyalty-actions-grid">
                <button type="button" className="quiet-button small" disabled={!retainerAvailable} onClick={() => retainerCmd && apply(retainerCmd)} data-testid="designate-retainer">
                  {isRetainer ? "중신 해제" : "중신 지정 (분기 +4)"}
                </button>
                <button type="button" className="quiet-button small" disabled={!governorAvailable} onClick={() => governorCmd && apply(governorCmd)} data-testid="designate-governor">
                  {isGovernor ? "태수 해제" : `${generalStationCity?.name ?? "도시"} 태수 지정`}
                </button>
              </div>
            </section>
          )}

          {!envoyRecruitment && <section className="people-command-feature" aria-label="장수 탐색">
            <div className="people-feature-heading"><div><span className="eyebrow">탐색 명령 도시</span><strong>{cityOwner?.name ?? "아군 도시를 선택하세요"} · {city?.name ?? "지도에서 선택"}</strong></div><span className="feature-cost">금 50</span></div>
            <label className="compact-select people-city-select"><span>탐색할 아군 도시</span><select ref={searchCityRef} aria-label="탐색할 아군 도시" value={city?.id ?? ""} disabled={playerCities.length === 0} onChange={(event) => onSelectCity(event.currentTarget.value as CityId)} data-testid="search-city">
              {playerCities.map((candidate) => {
                const searchCommandForCity: GameCommand = { type: "searchGeneral", cityId: candidate.id };
                const hasSearcher = Object.values(state.generals).some((general) => general.cityId === candidate.id && general.factionId === state.playerFactionId);
                const available = hasSearcher && commandIsAvailable(legal, searchCommandForCity);
                const stateLabel = available ? "탐색 가능" : candidate.delegationPolicy !== null ? "위임 중" : candidate.actedThisTurn ? "행동 완료" : hasSearcher ? "대기" : "담당 장수 없음";
                return <option value={candidate.id}>{candidate.name} · {stateLabel}</option>;
              })}
            </select></label>
            <div className="people-role-line"><span>탐색 담당 장수</span><strong>{searcher?.name ?? "배치된 아군 장수 없음"}{searcher !== undefined && <small>지력 {searcher.stats.intellect}</small>}</strong></div>
            <button className="secondary-button people-action-button" type="button" disabled={!searchCommandAvailable} onClick={() => searchCommand && apply(searchCommand)} data-testid="search-general" data-state={searchCommandAvailable ? "ready" : "disabled"}>
              <strong>장수 탐색</strong><small>{searchChance === null ? "지금 탐색할 수 없음 · 금 50" : `예상 성공률 ${searchChance}% · 금 50`}</small>
            </button>
            {!searchCommandAvailable && <p className="muted-note command-reason" data-testid="search-unavailable-reason">{searchUnavailableReason(state, city, searcher)}</p>}
          </section>}

          {envoyRecruitment && canRecruitSelectedGeneral && <RecruitmentPanel key={selectedGeneral.id} state={state}
            candidate={selectedGeneral} disabled={disabled} onSubmit={apply} envoyRef={searchCityRef} />}
          {!envoyRecruitment && canRecruitSelectedGeneral && selectedGeneral !== undefined && recruitCity !== undefined && (
            <section className="people-command-feature recruit-feature" aria-label="선택한 장수 등용">
              <div className="people-feature-heading"><div><span className="eyebrow">등용 명령 도시</span><strong>{playerFaction?.name ?? "아군"} · {recruitCity.name}</strong></div><span className="feature-cost">금 300</span></div>
              <div className="people-role-line"><span>등용 담당 장수</span><strong>{recruiter?.name ?? "배치된 아군 장수 없음"}{recruiter !== undefined && <small>매력 {recruiter.stats.charisma}</small>}</strong></div>
              <button className="secondary-button people-action-button" type="button" disabled={!recruitCommandAvailable} onClick={() => recruitCommand && apply(recruitCommand)} data-testid={`recruit-${selectedGeneral.id}`} data-state={recruitCommandAvailable ? "ready" : "disabled"}>
                <strong>{selectedGeneral.name} 등용</strong><small>{recruitmentChance === null ? "등용 성공률 계산 불가" : `예상 성공률 ${recruitmentChance}% · 금 300`}</small>
              </button>
              {!recruitCommandAvailable && <p className="muted-note command-reason" data-testid="recruit-general-unavailable-reason">{generalRecruitmentUnavailableReason(state, recruitCity, recruiter)}</p>}
            </section>
          )}
        </>
      )}
    </div>
  );
}

function negotiationUnavailableReason(error: DomainError, status: string, inTruce: boolean): string {
  switch (error.code) {
    case "insufficient-action-points": return `본거지 행동력 ${error.required} 필요 · 남은 행동력 ${error.available}`;
    case "city-action-repeated": return "이번 달에 같은 명령을 실행했습니다.";
    case "invalid-phase": return "전략 단계에서 교섭 가능";
    case "faction-not-found": return "교섭 대상 또는 담당 장수 없음";
    case "diplomacy-already-used": return "이번 달 외교 행동 사용 · 다음 달 가능";
    case "insufficient-gold": return `금 ${formatNumber(error.required)} 필요 · 보유 ${formatNumber(error.available)}`;
    case "diplomacy-objective-unavailable": return inTruce ? "이미 휴전 중" : status === "neutral" ? "이미 중립입니다" : "현재 관계에서 제안 불가";
    default: return "지금은 교섭할 수 없습니다";
  }
}

const diplomaticPreferenceLabels: Record<DiplomaticPreference, string> = {
  expansion: "확장",
  statusQuo: "현상 유지",
  legitimacy: "명분",
  opportunism: "기회주의",
};

function supportRequestUnavailableLabel(error: DomainError | undefined): string {
  if (error?.code === "insufficient-gold") return `공동 적 견제 요청에는 금 ${formatNumber(error.required)} 필요 · 보유 ${formatNumber(error.available)}.`;
  if (error?.code !== "support-request-unavailable") return "현재 지원 요청을 만들 수 없습니다.";
  switch (error.reason) {
    case "phase": return "우리 세력이 행동하는 달에 요청할 수 있습니다.";
    case "faction": return "지원할 세력이 생존 중이어야 합니다.";
    case "rules": return "이 저장 기록에는 지원 계약 규칙이 없습니다.";
    case "relationship": return "동맹 세력 또는 인접한 중립 세력에 요청할 수 있습니다.";
    case "amount": return `금 ${formatNumber(SUPPORT_CONTRACT_CONFIG.maxGold)} 이하, 군량 ${formatNumber(SUPPORT_CONTRACT_CONFIG.maxFood)} 이하로 요청하세요.`;
    case "request-id": return "지원 요청 식별자를 만들지 못했습니다. 다시 시도하세요.";
    case "active-contract": return "이 세력 쌍에 진행 중인 요청이 있습니다.";
    case "cooldown": return "이 세력과의 지원 재요청 대기 기간입니다.";
    case "debt-limit": return "양자 지원 채무 상한에 도달했습니다.";
    case "diplomacy-action": return "이번 달 외교 행동을 이미 썼습니다.";
    case "strategic-target": return "요청국과 제공국이 모두 적대하는 공동 적을 선택하세요.";
  }
}

function coercionUnavailableLabel(error: DomainError | undefined): string {
  if (error?.code !== "coercion-offer-unavailable") return "현재 위압 요구를 만들 수 없습니다.";
  switch (error.reason) {
    case "phase": return "우리 세력이 행동하는 달에 요구할 수 있습니다.";
    case "faction": return "두 세력이 모두 생존해야 합니다.";
    case "rules": return "이 저장 기록에는 비대칭 외교 규칙이 없습니다.";
    case "relationship": return "동맹 중이거나 기존 휴전 기간인 세력에는 제안할 수 없습니다.";
    case "power": return `공개 국력 차가 ${MODELING_CONFIG.diplomacy.coercion.minimumPowerRatio}~${MODELING_CONFIG.diplomacy.coercion.maximumPowerRatio}배 범위를 벗어났습니다.`;
    case "offer-id": return "요구 식별자를 만들지 못했습니다. 다시 시도하세요.";
    case "active-offer": return "이 세력 쌍에 진행 중인 위압 요구가 있습니다.";
    case "cooldown": return "이 세력 쌍의 위압 재요구 대기 기간입니다.";
    case "diplomacy-action": return "이번 달 외교 행동을 이미 사용했거나 본거지 행동력이 부족합니다.";
    case "response-expired": return "응답 기한이 지났습니다.";
  }
}

function annexationUnavailableLabel(error: DomainError | undefined): string {
  if (error?.code !== "annexation-offer-unavailable") return "현재 평화 합병을 제안할 수 없습니다.";
  switch (error.reason) {
    case "phase": return "우리 세력이 행동하는 달에 제안할 수 있습니다.";
    case "faction": return "두 세력이 모두 생존해야 합니다.";
    case "power": return `공개 국력이 ${MODELING_CONFIG.diplomacy.annexation.minimumPowerRatio}배 이상이어야 합니다.`;
    case "isolation": return "대상 세력에 제3세력 동맹이나 지원 약속이 없어야 합니다.";
    case "safety": return "전투·결재가 없고 합병할 인물과 영토 참조가 안전해야 합니다.";
    case "references": return "대상 수도·도시·장수 참조를 안전하게 옮길 수 없습니다.";
    case "offer-id": return "제안 식별자를 만들지 못했습니다. 다시 시도하세요.";
    case "active-offer": return "이 세력 쌍에 진행 중인 합병 제안이 있습니다.";
    case "cooldown": return "이 세력 쌍의 재제안 대기 기간입니다.";
    case "diplomacy-action": return "이번 달 외교 행동을 이미 사용했거나 본거지 행동력이 부족합니다.";
    case "rules": return "이 저장 기록에는 평화 합병 규칙이 없습니다.";
    case "response-expired": return "응답 기한이 지났습니다.";
  }
}

function newSupportRequestId(): string {
  return globalThis.crypto?.randomUUID?.() ?? `support-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

function newCooperationOperationId(): string {
  return globalThis.crypto?.randomUUID?.() ?? `cooperation-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

function DiplomacyInspector({ state, targetFactionId, legal, apply, delegation }: {
  state: GameState;
  targetFactionId: FactionId;
  legal: readonly GameCommand[];
  apply: (command: GameCommand) => void;
  delegation: AdvisorDelegationView | null;
}) {
  const [supportGold, setSupportGold] = useState(500);
  const [supportFood, setSupportFood] = useState(5_000);
  const [supportStrategicTargetFactionId, setSupportStrategicTargetFactionId] = useState<FactionId | "">("");
  const [supportRequestId, setSupportRequestId] = useState(newSupportRequestId);
  const [cooperationOperationId, setCooperationOperationId] = useState(newCooperationOperationId);
  const [cooperationTargetCityId, setCooperationTargetCityId] = useState<CityId | "">("");
  useEffect(() => setSupportRequestId(newSupportRequestId()), [targetFactionId, state.year, state.month]);
  useEffect(() => setCooperationOperationId(newCooperationOperationId()), [targetFactionId, state.year, state.month]);
  const player = state.factions[state.playerFactionId];
  const target = state.factions[targetFactionId];
  const hostility = legal.find((command) => command.type === "declareHostility" && command.targetFactionId === targetFactionId);
  const relation = state.diplomacy.find((item) => (item.factionA === state.playerFactionId && item.factionB === targetFactionId)
    || (item.factionB === state.playerFactionId && item.factionA === targetFactionId));
  const status = relation?.status ?? "neutral";
  const envoy = Object.values(state.generals).filter((general) => general.factionId === state.playerFactionId)
    .sort((left, right) => right.stats.charisma - left.stats.charisma || left.id.localeCompare(right.id))[0];
  const targetRuler = target === undefined ? undefined : state.generals[target.rulerGeneralId];
  const supportContracts = (state.supportContracts ?? []).filter((contract) =>
    (contract.requesterFactionId === state.playerFactionId && contract.providerFactionId === targetFactionId)
    || (contract.providerFactionId === state.playerFactionId && contract.requesterFactionId === targetFactionId))
    .sort((left, right) => right.requestedAtMonth - left.requestedAtMonth || right.requestId.localeCompare(left.requestId));
  const activeSupportContracts = supportContracts.filter((contract) => contract.status === "pending" || contract.status === "accepted");
  const sharedHostileTargetOptions = state.intrigueRulesVersion !== 1 ? [] : Object.values(state.factions).filter((faction) => faction.id !== state.playerFactionId
    && faction.id !== targetFactionId && faction.capitalCityId != null
    && relationBetween(state.diplomacy, state.playerFactionId, faction.id) === "hostile"
    && relationBetween(state.diplomacy, targetFactionId, faction.id) === "hostile")
    .sort((left, right) => left.name.localeCompare(right.name) || left.id.localeCompare(right.id));
  const selectedStrategicTargetFactionId: FactionId | undefined = supportStrategicTargetFactionId !== ""
    && sharedHostileTargetOptions.some((faction) => faction.id === supportStrategicTargetFactionId)
    ? supportStrategicTargetFactionId : undefined;
  const supportPreview = previewSupportRequest(state, state.playerFactionId, targetFactionId,
    { gold: supportGold, food: supportFood }, selectedStrategicTargetFactionId || undefined);
  const discordCommands = state.intrigueRulesVersion === 1 && delegation === null
    ? legal.filter((command): command is Extract<GameCommand, { type: "sowDiscord" }> => command.type === "sowDiscord") : [];
  const infiltrationCommands = state.infiltrationRulesVersion === 1 && delegation === null
    ? legal.filter((command): command is Extract<GameCommand, { type: "plantInfiltration" }> => command.type === "plantInfiltration") : [];
  const ownInfiltrationOperations = (state.infiltrationOperations ?? []).filter((operation) =>
    operation.infiltratorFactionId === state.playerFactionId && absoluteMonth(state.year, state.month) < operation.expiresAtMonth);
  const ownInfiltrationCooldowns = (state.infiltrationCooldowns ?? []).filter((cooldown) =>
    cooldown.infiltratorFactionId === state.playerFactionId && absoluteMonth(state.year, state.month) < cooldown.retryAfterMonth);
  const providerCommands = target === undefined || state.cooperationRulesVersion !== 1 ? []
    : listLegalCommands({ ...state, activeFactionId: targetFactionId }, targetFactionId);
  const providerFrontCityIds = new Set(providerCommands.flatMap((command) => command.type === "march"
    && state.cities[command.targetCityId]?.factionId !== undefined ? [command.targetCityId] : []));
  const cooperationTargetOptions = [...new Set(legal.flatMap((command) => {
    if (command.type !== "march") return [];
    const city = state.cities[command.targetCityId];
    return city?.factionId !== undefined && relationBetween(state.diplomacy, state.playerFactionId, city.factionId) === "hostile"
      && relationBetween(state.diplomacy, targetFactionId, city.factionId) === "hostile"
      && command.targetCityId !== "" && [...providerFrontCityIds].some((id) => id !== command.targetCityId)
      ? [command.targetCityId] : [];
  }))].sort((left, right) => (state.cities[left]?.name ?? left).localeCompare(state.cities[right]?.name ?? right));
  const chosenCooperationTargetCityId = cooperationTargetOptions.includes(cooperationTargetCityId as CityId)
    ? cooperationTargetCityId as CityId : cooperationTargetOptions[0];
  const cooperationOperations = (state.cooperationOperations ?? []).filter((operation) =>
    (operation.requesterFactionId === state.playerFactionId && operation.providerFactionId === targetFactionId)
    || (operation.providerFactionId === state.playerFactionId && operation.requesterFactionId === targetFactionId))
    .sort((left, right) => right.requestedAtMonth - left.requestedAtMonth || right.operationId.localeCompare(left.operationId));
  const activeCooperationOperations = cooperationOperations.filter((operation) => operation.status === "pending" || operation.status === "accepted");
  const coercionOffers = (state.coercionOffers ?? []).filter((offer) =>
    (offer.proposerFactionId === state.playerFactionId && offer.targetFactionId === targetFactionId)
    || (offer.targetFactionId === state.playerFactionId && offer.proposerFactionId === targetFactionId))
    .sort((left, right) => right.requestedAtMonth - left.requestedAtMonth || right.offerId.localeCompare(left.offerId));
  const activeCoercionOffers = coercionOffers.filter((offer) => offer.status === "pending" || offer.status === "accepted");
  const coercionPreviewState = state.activeFactionId === state.playerFactionId ? state : { ...state, activeFactionId: state.playerFactionId };
  const coercionPreview = previewCoercionOffer(coercionPreviewState, state.playerFactionId, targetFactionId);
  const playerPowerEstimate = estimatePublicFactionPower(state, state.playerFactionId);
  const targetPowerEstimate = estimatePublicFactionPower(state, targetFactionId);
  const coercionPowerRatio = publicFactionPowerRatio(state, state.playerFactionId, targetFactionId);
  const requestCoercionCommand = legal.find((command) => command.type === "requestCoercion" && command.targetFactionId === targetFactionId);
  const annexationOffers = (state.annexationOffers ?? []).filter((offer) =>
    (offer.proposerFactionId === state.playerFactionId && offer.targetFactionId === targetFactionId)
    || (offer.targetFactionId === state.playerFactionId && offer.proposerFactionId === targetFactionId))
    .sort((left, right) => right.requestedAtMonth - left.requestedAtMonth || right.offerId.localeCompare(left.offerId));
  const activeAnnexationOffers = annexationOffers.filter((offer) => offer.status === "pending");
  const annexationPreviewState = state.activeFactionId === state.playerFactionId ? state : { ...state, activeFactionId: state.playerFactionId };
  const annexationPreview = previewAnnexationOffer(annexationPreviewState, state.playerFactionId, targetFactionId);
  const annexationPowerRatio = publicFactionPowerRatio(state, state.playerFactionId, targetFactionId);
  const requestAnnexationCommand = legal.find((command) => command.type === "requestAnnexation" && command.targetFactionId === targetFactionId);
  const antiHegemonyCoalition = (state.antiHegemonyCoalitions ?? []).find((item) => item.targetFactionId === targetFactionId
    && item.status === "active" && absoluteMonth(state.year, state.month) < item.expiresAtMonth);
  const antiHegemonyInvitations = (state.antiHegemonyInvitations ?? []).filter((item) => item.targetFactionId === targetFactionId
    && item.status === "pending" && (item.proposerFactionId === state.playerFactionId || item.inviteeFactionId === state.playerFactionId))
    .sort((left, right) => left.responseDueMonth - right.responseDueMonth || left.invitationId.localeCompare(right.invitationId));
  const antiHegemonyInviteCommands = legal.filter((command): command is Extract<GameCommand, { type: "inviteAntiHegemony" }> =>
    command.type === "inviteAntiHegemony" && command.targetFactionId === targetFactionId);
  const antiHegemonyRenewal = (state.antiHegemonyRenewals ?? []).find((item) => item.coalitionId === antiHegemonyCoalition?.coalitionId
    && item.status === "pending");
  const owedToTarget = target === undefined ? 0 : supportDebtBetween(state, state.playerFactionId, target.id);
  const owedByTarget = target === undefined ? 0 : supportDebtBetween(state, target.id, state.playerFactionId);
  const diplomacyUsed = player?.diplomacyUsedThisTurn ?? true;
  const truce: GameCommand | null = target === undefined ? null : { type: "negotiate", targetFactionId: target.id, objective: "truce" };
  const alliance: GameCommand | null = target === undefined ? null : { type: "negotiate", targetFactionId: target.id, objective: "alliance" };
  const breakAlliance: GameCommand | null = target === undefined ? null : { type: "breakAlliance", targetFactionId: target.id };

  const breakAllianceAvailable = breakAlliance !== null && commandIsAvailable(legal, breakAlliance) && !diplomacyUsed;
  const trucePreview = previewNegotiation(state, targetFactionId, "truce");
  const alliancePreview = previewNegotiation(state, targetFactionId, "alliance");
  const truceAvailable = truce !== null && trucePreview.available && commandIsAvailable(legal, truce) && !diplomacyUsed;
  const allianceAvailable = alliance !== null && alliancePreview.available && commandIsAvailable(legal, alliance) && !diplomacyUsed;
  const hostilityAvailable = hostility !== undefined && !diplomacyUsed;
  const availableActionCount = status === "allied"
    ? Number(breakAllianceAvailable)
    : Number(truceAvailable) + Number(allianceAvailable) + Number(hostilityAvailable);
  const truceAvailability = truceAvailabilityLabel(relation);
  const relationLabel = status === "hostile" ? "적대" : status === "allied" ? "동맹" : truceAvailability === null ? "중립" : "휴전";
  const diplomacyTags = target === undefined ? [] : diplomacyReasonTags(state, state.playerFactionId, target.id);

  const playerPreferences = player?.diplomaticPreferences ?? [];
  const negotiationLabel = (preview: ReturnType<typeof previewNegotiation>) => {
    if (!preview.available) return negotiationUnavailableReason(preview.error, status, truceAvailability !== null);
    return `성공률 ${preview.successChance}%${preview.durationMonths === null ? "" : ` · ${preview.durationMonths}개월`} · 금 ${preview.goldCost}`;
  };

  return (
    <div className="context-content diplomacy-inspector" data-testid="diplomacy-inspector" data-state={status}>
      <div className="panel-kicker"><span className="kicker-icon" aria-hidden="true">外</span><span>세력 교섭</span><span className={`state-pill ${status}`}>{relationLabel}</span></div>
      <div className="inspector-title">
        <span className="eyebrow">선택한 상대</span>
        <h3>{target?.name ?? "대상 세력"}</h3>
        <p>{[`${player?.name ?? "우리 세력"}과 ${target?.name ?? "상대 세력"}의 관계 · ${relationLabel}`, ...diplomacyTags].join(" · ")}</p>
      </div>
      <div className="envoy-brief diplomacy-role-card">
        <span className="envoy-avatar">{envoy?.name.slice(0, 1) ?? "使"}</span>
        <span><small>교섭 담당 · 우리 세력</small><strong>{envoy?.name ?? "교섭 담당 장수 없음"} · 매력 {envoy?.stats.charisma ?? "—"}</strong></span>
      </div>
      <div className="diplomacy-target-role"><span>상대 군주</span><strong>{targetRuler?.name ?? "군주 정보 없음"} · 매력 {targetRuler?.stats.charisma ?? "—"}</strong></div>
      {playerPreferences.length > 0 && <div className="diplomacy-preferences" data-testid="diplomacy-preferences">
        <span>우리 외교 기조</span>
        <div>{playerPreferences.map((preference) => <span className="diplomacy-preference-tag" key={preference}>{diplomaticPreferenceLabels[preference]}</span>)}</div>
        <small>책사와 세력 AI의 외교 후보 우선순위에 반영됩니다.</small>
      </div>}
      {truceAvailability !== null && <p className="truce-status-note" data-testid="diplomacy-truce-status">{target?.name ?? "상대 세력"}와 휴전 중 · {truceAvailability}</p>}
      {delegation !== null ? (
        <AdvisorDelegationCard {...delegation} compact />
      ) : (
        <section className="diplomacy-command-feature" aria-label={`${target?.name ?? "상대 세력"} 교섭 명령`}>
          <div className="subsection-heading"><span>교섭 명령</span><small>세력당 한 달 1회 · 금 200{state.campaignRules.cityActions === "ap5" ? " · 본거지 3 AP" : ""}</small></div>
          {status === "allied"
            ? breakAllianceAvailable && <button className="secondary-button diplomacy-action-button" type="button" onClick={() => breakAlliance && apply(breakAlliance)} data-testid="break-alliance" data-state="ready"><strong>동맹 해제</strong><small>적대 관계 복귀 · 금 200 · 출진 재개 가능</small></button>
            : <div className="diplomacy-actions">
              {truceAvailable && <button className="secondary-button" type="button" onClick={() => truce && apply(truce)} data-testid="propose-truce" data-state="ready"><strong>휴전 제안</strong><small>{negotiationLabel(trucePreview)}</small></button>}
              {allianceAvailable && <button className="secondary-button" type="button" onClick={() => alliance && apply(alliance)} data-testid="propose-alliance" data-state="ready"><strong>동맹 제안</strong><small>{negotiationLabel(alliancePreview)}</small></button>}
              {hostilityAvailable && <button type="button" className="secondary-button diplomacy-action-button" onClick={() => apply(hostility)} data-testid="declare-hostility" data-state="ready">
                <strong>선전포고</strong><small>적대로 전환 · 금 200 · 상대의 접경 출진 위험</small></button>}
            </div>}
          {availableActionCount === 0 && !diplomacyUsed && <p className="muted-note">현재 관계와 자원 조건에서 실행할 수 있는 외교 명령이 없습니다.</p>}
          {diplomacyUsed && <p className="muted-note">이번 달 외교 행동을 사용했습니다. 다음 달에 다시 교섭할 수 있습니다.</p>}
        </section>
      )}
      {state.supportContractsRulesVersion === 1 && <section className="support-contract-panel" aria-label="금·군량 지원 계약" data-testid="support-contract-panel">
        <div className="subsection-heading"><span>금·군량 지원</span><small>요청·수락은 월 외교 행동 1회</small></div>
        <p className="support-contract-guidance">동맹은 원거리까지, 중립은 인접 세력만 요청할 수 있습니다. 자원은 이행할 때 옮기며, 수락 후에도 잔액과 관계를 다시 확인합니다. 지원 채무는 금과 군량(10:1 환산)으로 쌍방 관리합니다.</p>
        {(owedToTarget > 0 || owedByTarget > 0) && <p className="support-contract-debt" data-testid="support-contract-debt">
          {owedToTarget > 0 && <>우리의 상환 채무 {formatNumber(owedToTarget)} · </>}
          {owedByTarget > 0 && <>상대의 상환 채무 {formatNumber(owedByTarget)}</>}
        </p>}
        {target !== undefined && delegation === null && activeSupportContracts.length === 0 && <form className="support-request-form" data-testid="support-request-form"
          onSubmit={(event) => {
            event.preventDefault();
            if (supportPreview.available) apply({ type: "requestSupport", requestId: supportRequestId,
              providerFactionId: target.id, gold: supportGold, food: supportFood,
              ...(selectedStrategicTargetFactionId === undefined ? {} : { strategicTargetFactionId: selectedStrategicTargetFactionId }) });
          }}>
          <label>요청 대상<select aria-label="공동 적 견제 대상" value={selectedStrategicTargetFactionId ?? ""}
            disabled={sharedHostileTargetOptions.length === 0}
            onChange={(event) => setSupportStrategicTargetFactionId(event.currentTarget.value as FactionId | "")}
            data-testid="support-strategic-target">
            <option value="">일반 지원 요청</option>
            {sharedHostileTargetOptions.map((faction) => <option value={faction.id} key={faction.id}>{faction.name} 견제</option>)}
          </select></label>
          <label>요청 금<input aria-label="요청 금" type="number" min={0} max={SUPPORT_CONTRACT_CONFIG.maxGold} step={100} value={supportGold}
            onInput={(event) => setSupportGold(Math.max(0, Math.min(SUPPORT_CONTRACT_CONFIG.maxGold, Number(event.currentTarget.value) || 0)))} /></label>
          <label>요청 군량<input aria-label="요청 군량" type="number" min={0} max={SUPPORT_CONTRACT_CONFIG.maxFood} step={1_000} value={supportFood}
            onInput={(event) => setSupportFood(Math.max(0, Math.min(SUPPORT_CONTRACT_CONFIG.maxFood, Number(event.currentTarget.value) || 0)))} /></label>
          <button className="secondary-button support-request-submit" type="submit" disabled={!supportPreview.available} data-testid="request-support">
            <strong>{selectedStrategicTargetFactionId === undefined ? "지원 요청" : "공동 적 견제 요청"}</strong>
            <small>요청 후 {SUPPORT_CONTRACT_CONFIG.expiresAfterMonths}개월 내 응답·이행
              {selectedStrategicTargetFactionId === undefined ? "" : ` · 요청 비용 금 ${INTRIGUE_CONFIG.rivalSupportGoldCost}`}</small>
          </button>
          {!supportPreview.available && <p className="muted-note" data-testid="support-request-unavailable">{supportRequestUnavailableLabel(supportPreview.error)}</p>}
          {supportPreview.available && <p className="muted-note">{selectedStrategicTargetFactionId === undefined ? "지금 지출하거나 예약하지 않습니다" : `${state.factions[selectedStrategicTargetFactionId]?.name ?? "공동 적"} 견제용 요청 표식 · 요청 시 추가 금 ${formatNumber(supportPreview.strategicGoldCost ?? 0)} · 계약은 기존 지원 규칙을 따릅니다`} · 이행 시 예상 채무 {formatNumber(supportPreview.debtAfterFulfilment ?? 0)} / {formatNumber(supportPreview.debtLimit ?? SUPPORT_CONTRACT_CONFIG.debtLimit)}</p>}
        </form>}
        {activeSupportContracts.length > 0 && <ul className="support-contract-list" data-testid="support-contract-list">
          {activeSupportContracts.map((contract) => {
            const isProvider = contract.providerFactionId === state.playerFactionId;
            const partner = isProvider ? contract.requesterFactionId : contract.providerFactionId;
            const details = [contract.gold > 0 ? `금 ${formatNumber(contract.gold)}` : "", contract.food > 0 ? `군량 ${formatNumber(contract.food)}` : ""]
              .filter(Boolean).join(" · ");
            const strategicTarget = contract.strategicTargetFactionId === undefined ? ""
              : ` · ${state.factions[contract.strategicTargetFactionId]?.name ?? "공동 적"} 견제`;
            const canAfford = player !== undefined && player.gold >= contract.gold && player.food >= contract.food;
            const acceptCommand: GameCommand = { type: "respondSupport", requestId: contract.requestId, response: "accept" };
            const rejectCommand: GameCommand = { type: "respondSupport", requestId: contract.requestId, response: "reject" };
            const fulfillCommand: GameCommand = { type: "fulfillSupport", requestId: contract.requestId };
            const cancelCommand: GameCommand = { type: "cancelSupport", requestId: contract.requestId };
            return <li className="support-contract-row" key={contract.requestId} data-request-id={contract.requestId}>
              <div><strong>{isProvider ? `요청: ${state.factions[partner]?.name ?? "세력"}` : `제공: ${state.factions[partner]?.name ?? "세력"}`}</strong>
                <span>{details}{strategicTarget} · {contract.status === "pending" ? "응답 대기" : "수락됨"} · {formatAbsoluteMonth(contract.expiresAtMonth)} 만료</span></div>
              {contract.status === "pending" && isProvider && <div className="support-contract-actions">
                {commandIsAvailable(legal, acceptCommand) && <button className="secondary-button" type="button" onClick={() => apply(acceptCommand)} data-testid="accept-support">수락</button>}
                {commandIsAvailable(legal, rejectCommand) && <button className="quiet-button small" type="button" onClick={() => apply(rejectCommand)} data-testid="reject-support">
                  거절{supportRejectionReputation(state, contract) > 0 ? ` · 신뢰도 -${supportRejectionReputation(state, contract)}` : ""}</button>}
              </div>}
              {contract.status === "accepted" && isProvider && <div className="support-contract-actions">
                {commandIsAvailable(legal, fulfillCommand)
                  ? <button className="secondary-button" type="button" onClick={() => apply(fulfillCommand)} data-testid="fulfill-support">지금 이행</button>
                  : <small>이행할 때 금·군량 잔액을 다시 확인합니다{!canAfford ? ` · 금 ${formatNumber(player?.gold ?? 0)} / 군량 ${formatNumber(player?.food ?? 0)} 보유` : ""}</small>}
              </div>}
              {!isProvider && commandIsAvailable(legal, cancelCommand) && <button className="quiet-button small" type="button" onClick={() => apply(cancelCommand)} data-testid="cancel-support">취소</button>}
            </li>;
          })}
        </ul>}
        {activeSupportContracts.length === 0 && supportContracts.length > 0 && <p className="muted-note" data-testid="support-contract-last-result">
          최근 계약: {supportContracts[0]!.status === "fulfilled" ? "이행 완료" : supportContracts[0]!.status === "rejected" ? "거절" : supportContracts[0]!.status === "expired" ? "만료" : "취소"}
          {supportContracts[0]!.closedAtMonth === undefined ? "" : ` · ${formatAbsoluteMonth(supportContracts[0]!.closedAtMonth)}`}
        </p>}
      </section>}
      {state.intrigueRulesVersion === 1 && delegation === null && <section className="support-contract-panel" aria-label="동맹 이간 공작" data-testid="sow-discord-panel">
        <div className="subsection-heading"><span>지원 채무 이간</span><small>관찰한 지원 이전만 이용 · 금 {INTRIGUE_CONFIG.discord.goldCost} · 실패 시 6개월 대기</small></div>
        <p className="support-contract-guidance">최근 첩보로 확인한 두 다른 세력 사이의 지원 채무를 근거로 동맹을 흔듭니다. 성공하면 두 세력은 중립이 되며, 발각되면 우리 신뢰도가 낮아집니다. 실패해도 공작 상대와 출처는 드러나지 않습니다.</p>
        {discordCommands.length === 0
          ? <p className="muted-note" data-testid="sow-discord-unavailable">최근 공동 지원 보고와 충분한 순채무가 있는 동맹 쌍이 없습니다.</p>
          : <ul className="support-contract-list" data-testid="sow-discord-options">{discordCommands.map((command) => {
            const preview = previewSowDiscord(state, command.debtorFactionId, command.creditorFactionId);
            const debtor = state.factions[command.debtorFactionId]?.name ?? command.debtorFactionId;
            const creditor = state.factions[command.creditorFactionId]?.name ?? command.creditorFactionId;
            return <li className="support-contract-row" key={`${command.debtorFactionId}:${command.creditorFactionId}`}>
              <div><strong>{debtor} → {creditor} · 채무 {formatNumber(preview.netSupportDebt ?? 0)}</strong>
                <span>성공 {preview.successChance ?? 0}% · 발각 {preview.exposureChance ?? 0}% · 금 {preview.goldCost ?? INTRIGUE_CONFIG.discord.goldCost}</span></div>
              <button className="secondary-button" type="button" disabled={!preview.available || player?.diplomacyUsedThisTurn === true}
                onClick={() => apply(command)} data-testid={`sow-discord-${command.debtorFactionId}-${command.creditorFactionId}`}>공작</button>
            </li>;
          })}</ul>}
      </section>}
      {state.infiltrationRulesVersion === 1 && <section className="support-contract-panel" aria-label="내응 공작" data-testid="infiltration-panel">
        <div className="subsection-heading"><span>인접 도시 내응</span><small>민심 ≤{INFILTRATION_CONFIG.target.maximumCityMorale} · 현지 장수 충성 ≤{INFILTRATION_CONFIG.target.maximumGeneralLoyalty} · 금 {INFILTRATION_CONFIG.attempt.goldCost} · {INFILTRATION_CONFIG.attempt.durationMonths}개월 유효</small></div>
        <p className="support-contract-guidance">현지 방어 장수의 낮은 충성도와 도시의 낮은 민심이 함께 확인된 적 도시만 노립니다. 성공한 작전은 출진 시 방어 초기 사기를 최대 {INFILTRATION_CONFIG.battle.defenderMoralePenalty} 낮춘 뒤 소진됩니다. 금과 월 외교 행동을 쓰며 발각되면 신뢰도가 낮아집니다. 방어자는 민심 안정으로 작전을 무력화할 수 있습니다.</p>
        {infiltrationCommands.length === 0
          ? <p className="muted-note" data-testid="infiltration-unavailable">인접한 적 도시 가운데 민심과 현지 장수 충성도가 모두 취약한 곳이 없습니다.</p>
          : <ul className="support-contract-list" data-testid="infiltration-options">{infiltrationCommands.map((command) => {
            const preview = previewPlantInfiltration(state, command.targetCityId);
            const city = state.cities[command.targetCityId];
            const general = preview.vulnerableGeneralId === undefined ? undefined : state.generals[preview.vulnerableGeneralId];
            return <li className="support-contract-row" key={command.targetCityId}>
              <div><strong>{city?.name ?? command.targetCityId} · 민심 {city?.morale ?? "—"} · {general?.name ?? "현지 장수"} 충성 {preview.vulnerableGeneralLoyalty ?? "—"}</strong>
                <span>성공 {preview.successChance ?? 0}% · 발각 {preview.exposureChance ?? 0}% · 방어 사기 -최대 {preview.defenderMoralePenalty ?? INFILTRATION_CONFIG.battle.defenderMoralePenalty} · 만료 {formatAbsoluteMonth(preview.expiresAtMonth ?? 0)}</span></div>
              <button className="secondary-button" type="button" disabled={!preview.available || diplomacyUsed}
                onClick={() => apply(command)} data-testid={`plant-infiltration-${command.targetCityId}`}>내응 준비</button>
            </li>;
          })}</ul>}
        {ownInfiltrationOperations.length > 0 && <ul className="support-contract-list" data-testid="infiltration-active-operations">
          {ownInfiltrationOperations.map((operation) => <li className="support-contract-row" key={operation.operationId}>
            <div><strong>{state.cities[operation.targetCityId]?.name ?? operation.targetCityId} · {state.generals[operation.vulnerableGeneralId]?.name ?? "현지 장수"}</strong>
              <span>작전 유효 · 출진 시 1회 적용 · {formatAbsoluteMonth(operation.expiresAtMonth)} 만료</span></div>
          </li>)}
        </ul>}
        {ownInfiltrationCooldowns.length > 0 && <p className="muted-note" data-testid="infiltration-cooldowns">재시도 대기: {ownInfiltrationCooldowns.map((cooldown) =>
          `${state.cities[cooldown.targetCityId]?.name ?? cooldown.targetCityId} · ${formatAbsoluteMonth(cooldown.retryAfterMonth)}부터`).join(" / ")}</p>}
      </section>}
      {state.cooperationRulesVersion === 1 && status === "allied" && <section className="cooperation-panel" aria-label="합공·방어 협력" data-testid="cooperation-panel">
        <div className="subsection-heading"><span>합공·방어 협력</span><small>서로 다른 적 도시 · 기한 {COOPERATION_CONFIG.expiresAfterMonths}개월</small></div>
        <p className="support-contract-guidance">합공 요청은 금 {COOPERATION_CONFIG.requestGoldCost}을 씁니다. 수락 시 두 세력이 각각 기존 합법 출진으로 서로 다른 적 도시를 공격해야 이행됩니다. 병력은 합치지 않으며, 요청만으로 출진이 완료되지는 않습니다.</p>
        {delegation === null && activeCooperationOperations.length === 0 && <form className="cooperation-request-form" data-testid="cooperation-request-form"
          onSubmit={(event) => {
            event.preventDefault();
            if (chosenCooperationTargetCityId !== undefined) apply({ type: "requestCooperation", operationId: cooperationOperationId,
              providerFactionId: targetFactionId, targetFactionId: state.cities[chosenCooperationTargetCityId]!.factionId!,
              requesterTargetCityId: chosenCooperationTargetCityId });
          }}>
          {cooperationTargetOptions.length > 0 ? <>
            <label>우리의 공격 전선<select aria-label="우리의 공격 전선" value={chosenCooperationTargetCityId}
              onChange={(event) => setCooperationTargetCityId(event.currentTarget.value as CityId)}>
              {cooperationTargetOptions.map((cityId) => <option key={cityId} value={cityId}>{state.cities[cityId]?.name ?? cityId}</option>)}
            </select></label>
            <button className="secondary-button support-request-submit" type="submit" disabled={diplomacyUsed || (player?.gold ?? 0) < COOPERATION_CONFIG.requestGoldCost}
              data-testid="request-cooperation" data-state={diplomacyUsed ? "waiting" : "ready"}>
              <strong>별도 전선 합공 요청</strong><small>{diplomacyUsed ? "이번 달 외교 행동 사용" : `금 ${COOPERATION_CONFIG.requestGoldCost} · ${formatAbsoluteMonth(absoluteMonth(state.year, state.month) + COOPERATION_CONFIG.expiresAfterMonths)}까지 유효`}</small>
            </button>
          </> : <p className="muted-note" data-testid="cooperation-unavailable">양쪽에서 지금 합법 출진할 수 있는 서로 다른 적 도시가 없습니다.</p>}
        </form>}
        {activeCooperationOperations.length > 0 && <ul className="support-contract-list cooperation-list" data-testid="cooperation-list">
          {activeCooperationOperations.map((operation) => {
            const isProvider = operation.providerFactionId === state.playerFactionId;
            const partner = isProvider ? operation.requesterFactionId : operation.providerFactionId;
            const requestCity = state.cities[operation.requesterTargetCityId]?.name ?? operation.requesterTargetCityId;
            const providerCity = operation.providerTargetCityId === undefined ? "수락 후 후보 확인"
              : state.cities[operation.providerTargetCityId]?.name ?? operation.providerTargetCityId;
            const accept: GameCommand = { type: "respondCooperation", operationId: operation.operationId, response: "accept" };
            const reject: GameCommand = { type: "respondCooperation", operationId: operation.operationId, response: "reject" };
            const cancel: GameCommand = { type: "cancelCooperation", operationId: operation.operationId };
            return <li className="support-contract-row cooperation-row" key={operation.operationId} data-operation-id={operation.operationId}>
              <div><strong>{isProvider ? `요청: ${state.factions[partner]?.name ?? "세력"}` : `협력: ${state.factions[partner]?.name ?? "세력"}`}</strong>
                <span>{state.factions[operation.targetFactionId]?.name ?? "적 세력"} · {requestCity} / {providerCity}</span>
                <span>{operation.status === "pending" ? "응답 대기" : "수락됨 · 실제 출진 대기"} · {formatAbsoluteMonth(operation.expiresAtMonth)} 만료</span></div>
              {operation.status === "pending" && isProvider && <div className="support-contract-actions">
                {commandIsAvailable(legal, accept) && <button className="secondary-button" type="button" onClick={() => apply(accept)} data-testid="accept-cooperation">수락</button>}
                {commandIsAvailable(legal, reject) && <button className="quiet-button small" type="button" onClick={() => apply(reject)} data-testid="reject-cooperation">
                  거절 · 신뢰도 -{COOPERATION_CONFIG.rejectionReputationCost}</button>}
              </div>}
              {!isProvider && commandIsAvailable(legal, cancel) && <button className="quiet-button small" type="button" onClick={() => apply(cancel)} data-testid="cancel-cooperation">취소</button>}
            </li>;
          })}
        </ul>}
        {activeCooperationOperations.length === 0 && cooperationOperations.length > 0 && <p className="muted-note" data-testid="cooperation-last-result">
          최근 협약: {cooperationOperations[0]!.status === "fulfilled" ? "별도 전선 출진 이행" : cooperationOperations[0]!.status === "rejected" ? "거절"
            : cooperationOperations[0]!.status === "expired" ? "기한 만료" : "취소"}
          {cooperationOperations[0]!.closedAtMonth === undefined ? "" : ` · ${formatAbsoluteMonth(cooperationOperations[0]!.closedAtMonth)}`}
        </p>}
      </section>}
      {state.coercionRulesVersion === 1 && (status !== "allied" || coercionOffers.length > 0) && <section className="support-contract-panel coercion-panel" aria-label="위압 종속 협약" data-testid="coercion-panel">
        <div className="subsection-heading"><span>위압 종속</span><small>제안 국력 차 {MODELING_CONFIG.diplomacy.coercion.minimumPowerRatio}~{MODELING_CONFIG.diplomacy.coercion.maximumPowerRatio}배 · 1회 조공 · 기간제 불가침</small></div>
        <p className="support-contract-guidance">국력 근사는 병력·상업과 개발·도시 수·보급을 공개 지도 정보로 정규화합니다. 수락하면 대상 세력이 금 {MODELING_CONFIG.diplomacy.coercion.tributeGold}을 한 번 지급하고, 양측은 {MODELING_CONFIG.diplomacy.coercion.agreementDurationMonths}개월 동안 서로에게 선전포고하거나 출진할 수 없습니다. 반복 지급은 없습니다.</p>
        <div className="coercion-power-comparison" data-testid="coercion-power-estimate">
          <span>{player?.name ?? "우리 세력"} <strong>{playerPowerEstimate.score}/100</strong></span>
          <span>{target?.name ?? "상대 세력"} <strong>{targetPowerEstimate.score}/100</strong></span>
          <span>비율 <strong>{coercionPowerRatio.toFixed(1)}배</strong></span>
          <small>병력 {Math.round(playerPowerEstimate.troops * 100)} / {Math.round(targetPowerEstimate.troops * 100)} · 경제 {Math.round(playerPowerEstimate.economy * 100)} / {Math.round(targetPowerEstimate.economy * 100)} · 도시 {Math.round(playerPowerEstimate.cities * 100)} / {Math.round(targetPowerEstimate.cities * 100)} · 보급 {Math.round(playerPowerEstimate.supply * 100)} / {Math.round(targetPowerEstimate.supply * 100)}</small>
        </div>
        {delegation === null && activeCoercionOffers.length === 0 && status !== "allied" && <div className="coercion-actions">
          {coercionPreview.available && requestCoercionCommand !== undefined
            ? <button className="secondary-button" type="button" onClick={() => apply(requestCoercionCommand)} data-testid="request-coercion" data-state="ready">
              <strong>조공·불가침 요구</strong><small>외교 행동 1회 · {formatAbsoluteMonth(coercionPreview.responseDueMonth ?? 0)}까지 응답</small></button>
            : <p className="muted-note" data-testid="coercion-unavailable">{coercionUnavailableLabel(coercionPreview.error)}</p>}
        </div>}
        {activeCoercionOffers.length > 0 && <ul className="support-contract-list coercion-list" data-testid="coercion-list">
          {activeCoercionOffers.map((offer) => {
            const isProposer = offer.proposerFactionId === state.playerFactionId;
            const partner = isProposer ? offer.targetFactionId : offer.proposerFactionId;
            const accept: GameCommand = { type: "respondCoercion", offerId: offer.offerId, response: "accept" };
            const decline: GameCommand = { type: "respondCoercion", offerId: offer.offerId, response: "reject" };
            return <li className="support-contract-row coercion-row" key={offer.offerId} data-offer-id={offer.offerId}>
              <div><strong>{offer.status === "pending" ? (isProposer ? `요구 응답 대기 · ${state.factions[partner]?.name ?? "세력"}` : `요구 도착 · ${state.factions[partner]?.name ?? "세력"}`)
                : `${state.factions[partner]?.name ?? "세력"}과 조건부 불가침`}</strong>
                <span>국력 {offer.powerRatioAtOffer.toFixed(1)}배 · 조공 금 {formatNumber(offer.tributeGold)}</span>
                <span>{offer.status === "pending" ? `${formatAbsoluteMonth(offer.responseDueMonth)}까지 응답` : `${formatAbsoluteMonth(offer.expiresAtMonth ?? offer.responseDueMonth)}까지 유효`}</span></div>
              {offer.status === "pending" && !isProposer && <div className="support-contract-actions">
                {commandIsAvailable(legal, accept) && <button className="secondary-button" type="button" onClick={() => apply(accept)} data-testid="accept-coercion">수락 · 조공 지급</button>}
                {commandIsAvailable(legal, decline) && <button className="quiet-button small" type="button" onClick={() => apply(decline)} data-testid="reject-coercion">거절</button>}
              </div>}
            </li>;
          })}
        </ul>}
        {activeCoercionOffers.length === 0 && coercionOffers.length > 0 && <p className="muted-note" data-testid="coercion-last-result">
          최근 요구: {coercionOffers[0]!.status === "rejected" ? "거절" : coercionOffers[0]!.status === "expired" ? "만료" : "취소"}
          {coercionOffers[0]!.closedAtMonth === undefined ? "" : ` · ${formatAbsoluteMonth(coercionOffers[0]!.closedAtMonth)}`}
        </p>}
      </section>}
      {state.diplomaticContractRulesVersion === 1 && target !== undefined && status !== "allied" && (
        <DiplomaticContractPanel state={state} targetFactionId={target.id} status={status} disabled={delegation !== null} apply={apply} />
      )}
      {state.annexationRulesVersion === 1 && (state.campaignRules.strategy === "realm") && (target !== undefined || annexationOffers.length > 0) && <section className="support-contract-panel annexation-panel" aria-label="평화 합병 협약" data-testid="annexation-panel">
        <div className="subsection-heading"><span>평화 합병</span><small>공개 국력 {MODELING_CONFIG.diplomacy.annexation.minimumPowerRatio}배 이상 · 응답 {MODELING_CONFIG.diplomacy.annexation.offerExpiresAfterMonths}개월</small></div>
        <p className="support-contract-guidance">고립된 세력만 제안할 수 있습니다. 제안은 자동 성공하지 않으며, 대상은 안전성·관계·군주 성향·제안자의 평판을 따져 결정합니다. 수락하면 도시·병력·금·군량과 현지 장수들이 한 번에 합류합니다.</p>
        <div className="annexation-power-comparison" data-testid="annexation-preview">
          <span>공개 국력 비율 <strong>{annexationPowerRatio.toFixed(1)}배</strong></span>
          <span>대상 도시 <strong>{target === undefined ? 0 : Object.values(state.cities).filter((city) => city.factionId === targetFactionId).length}곳</strong></span>
          <span>합류 장수 <strong>{target === undefined ? 0 : Object.values(state.generals).filter((general) => general.factionId === targetFactionId && (general.status === undefined || general.status === "active")).length}명</strong></span>
        </div>
        {delegation === null && activeAnnexationOffers.length === 0 && target !== undefined && <div className="coercion-actions">
          {annexationPreview.available && requestAnnexationCommand !== undefined
            ? <button className="secondary-button" type="button" onClick={() => apply(requestAnnexationCommand)} data-testid="request-annexation" data-state="ready">
              <strong>평화 합병 제안</strong><small>외교 행동 1회 · {formatAbsoluteMonth(annexationPreview.responseDueMonth ?? 0)}까지 응답</small></button>
            : <p className="muted-note" data-testid="annexation-unavailable">{state.activeFactionId !== state.playerFactionId && annexationPreview.available
              ? "우리 세력의 다음 행동 차례에 제안할 수 있습니다."
              : annexationUnavailableLabel(annexationPreview.error)}</p>}
        </div>}
        {activeAnnexationOffers.length > 0 && <ul className="support-contract-list annexation-list" data-testid="annexation-list">
          {activeAnnexationOffers.map((offer) => {
            const isProposer = offer.proposerFactionId === state.playerFactionId;
            const partner = isProposer ? offer.targetFactionId : offer.proposerFactionId;
            const accept: GameCommand = { type: "respondAnnexation", offerId: offer.offerId, response: "accept" };
            const reject: GameCommand = { type: "respondAnnexation", offerId: offer.offerId, response: "reject" };
            const retainedCities = Object.values(state.cities).filter((city) => city.factionId === offer.targetFactionId).length;
            const retainedGenerals = Object.values(state.generals).filter((general) => general.factionId === offer.targetFactionId && (general.status === undefined || general.status === "active")).length;
            const acceptanceScore = annexationAcceptanceScore(state, offer);
            return <li className="support-contract-row annexation-row" key={offer.offerId} data-offer-id={offer.offerId}>
              <div><strong>{isProposer ? `응답 대기 · ${state.factions[partner]?.name ?? "세력"}` : `합병 제안 도착 · ${state.factions[partner]?.name ?? "세력"}`}</strong>
                <span>도시 {retainedCities}곳 · 장수 {retainedGenerals}명 · 국력 {offer.powerRatioAtOffer.toFixed(1)}배</span>
                <span>{isProposer ? "대상의 선택을 기다립니다" : `현재 수락 평가 ${acceptanceScore} / 100`} · {formatAbsoluteMonth(offer.responseDueMonth)}까지 응답</span></div>
              {!isProposer && <div className="support-contract-actions">
                {commandIsAvailable(legal, accept) && <button className="secondary-button" type="button" onClick={() => apply(accept)} data-testid="accept-annexation">수락 · 세력 합류</button>}
                {commandIsAvailable(legal, reject) && <button className="quiet-button small" type="button" onClick={() => apply(reject)} data-testid="reject-annexation">거절</button>}
              </div>}
            </li>;
          })}
        </ul>}
        {activeAnnexationOffers.length === 0 && annexationOffers.length > 0 && <p className="muted-note" data-testid="annexation-last-result">
          최근 제안: {annexationOffers[0]!.status === "accepted" ? "합병 성립" : annexationOffers[0]!.status === "rejected" ? "거절" : annexationOffers[0]!.status === "expired" ? "만료" : "취소"}
          {annexationOffers[0]!.closedAtMonth === undefined ? "" : ` · ${formatAbsoluteMonth(annexationOffers[0]!.closedAtMonth)}`}
        </p>}
      </section>}
      {state.antiHegemonyRulesVersion === 1 && state.campaignRules.strategy === "realm"
        && (target !== undefined || antiHegemonyCoalition !== undefined || antiHegemonyInvitations.length > 0)
        && <section className="support-contract-panel anti-hegemony-panel" aria-label="반패권 연합" data-testid="anti-hegemony-panel">
          <div className="subsection-heading"><span>반패권 연합</span><small>위협 {ANTI_HEGEMONY_CONFIG.hegemonThreshold}+ · 거리 {ANTI_HEGEMONY_CONFIG.maximumTargetDistanceHops}홉 이내 · {ANTI_HEGEMONY_CONFIG.coalitionDurationMonths}개월</small></div>
          <p className="support-contract-guidance">가입해도 양자 동맹이나 적대 관계는 바뀌지 않습니다. 회원끼리는 계약 기간 동안 선전포고와 출진이 막히며, 연합 가입만으로 대상에게 전쟁을 시작하지 않습니다. P3A 합공은 직접 동맹과 각자의 합법 전선을 계속 요구합니다.</p>
          {antiHegemonyCoalition !== undefined && <div className="anti-hegemony-status" data-testid="anti-hegemony-status">
            <strong>{state.factions[antiHegemonyCoalition.leaderFactionId]?.name ?? "세력"} 주도 · {state.factions[targetFactionId]?.name ?? "대상"} 견제</strong>
            <span>회원: {antiHegemonyCoalition.memberFactionIds.map((id) => state.factions[id]?.name ?? id).join(" · ")}</span>
            <span>{formatAbsoluteMonth(antiHegemonyCoalition.expiresAtMonth)} 만료 · 양자 외교 관계 유지</span>
            {state.playerFactionId === antiHegemonyCoalition.leaderFactionId && commandIsAvailable(legal,
              { type: "proposeAntiHegemonyRenewal", renewalId: `anti-hegemony-renewal-${antiHegemonyCoalition.coalitionId}-${absoluteMonth(state.year, state.month)}`, coalitionId: antiHegemonyCoalition.coalitionId })
              && <button className="secondary-button" type="button" onClick={() => apply({ type: "proposeAntiHegemonyRenewal",
                renewalId: `anti-hegemony-renewal-${antiHegemonyCoalition.coalitionId}-${absoluteMonth(state.year, state.month)}`,
                coalitionId: antiHegemonyCoalition.coalitionId })} data-testid="propose-anti-hegemony-renewal">기간 갱신 제안</button>}
            {antiHegemonyRenewal !== undefined && <div className="anti-hegemony-renewal" data-testid="anti-hegemony-renewal">
              <span>갱신 동의: {antiHegemonyRenewal.acceptedByFactionIds.map((id) => state.factions[id]?.name ?? id).join(" · ") || "아직 없음"}</span>
              {(["accept", "reject"] as const).map((response) => {
                const command: GameCommand = { type: "respondAntiHegemonyRenewal", renewalId: antiHegemonyRenewal.renewalId, response };
                return commandIsAvailable(legal, command) ? <button key={response} className={response === "accept" ? "secondary-button" : "quiet-button small"}
                  type="button" onClick={() => apply(command)} data-testid={`anti-hegemony-renewal-${response}`}>
                  {response === "accept" ? "갱신 동의" : "거절"}</button> : null;
              })}
            </div>}
            {antiHegemonyCoalition.memberFactionIds.includes(state.playerFactionId)
              && commandIsAvailable(legal, { type: "leaveAntiHegemonyCoalition", coalitionId: antiHegemonyCoalition.coalitionId })
              && <button className="quiet-button small" type="button" onClick={() => apply({ type: "leaveAntiHegemonyCoalition", coalitionId: antiHegemonyCoalition.coalitionId })}
                data-testid="leave-anti-hegemony">연합 탈퇴</button>}
          </div>}
          {antiHegemonyInviteCommands.length > 0 && <ul className="support-contract-list anti-hegemony-invite-list" data-testid="anti-hegemony-invite-options">
            {antiHegemonyInviteCommands.map((command) => {
              const score = antiHegemonyAcceptanceScore(state, command.inviteeFactionId, command.targetFactionId, state.playerFactionId);
              return <li className="support-contract-row" key={command.invitationId}>
                <div><strong>{state.factions[command.inviteeFactionId]?.name ?? command.inviteeFactionId} 초대</strong>
                  <span>예상 수락 평가 {score} / 100 · 응답 {ANTI_HEGEMONY_CONFIG.invitationExpiresAfterMonths}개월</span></div>
                <button className="secondary-button" type="button" onClick={() => apply(command)} data-testid="invite-anti-hegemony">초대 보내기</button>
              </li>;
            })}
          </ul>}
          {antiHegemonyInvitations.length > 0 && <ul className="support-contract-list anti-hegemony-invitation-list" data-testid="anti-hegemony-invitations">
            {antiHegemonyInvitations.map((invitation) => {
              const isProposer = invitation.proposerFactionId === state.playerFactionId;
              const accept: GameCommand = { type: "respondAntiHegemonyInvitation", invitationId: invitation.invitationId, response: "accept" };
              const reject: GameCommand = { type: "respondAntiHegemonyInvitation", invitationId: invitation.invitationId, response: "reject" };
              const score = antiHegemonyAcceptanceScore(state, state.playerFactionId, targetFactionId, invitation.proposerFactionId);
              return <li className="support-contract-row" key={invitation.invitationId} data-invitation-id={invitation.invitationId}>
                <div><strong>{isProposer ? `${state.factions[invitation.inviteeFactionId]?.name ?? "세력"} 응답 대기` : `${state.factions[invitation.proposerFactionId]?.name ?? "세력"}의 초대`}</strong>
                  <span>{isProposer ? "대상의 선택을 기다립니다" : `현재 수락 평가 ${score} / 100`} · {formatAbsoluteMonth(invitation.responseDueMonth)}까지 응답</span></div>
                {!isProposer && <div className="support-contract-actions">
                  {commandIsAvailable(legal, accept) && <button className="secondary-button" type="button" onClick={() => apply(accept)} data-testid="accept-anti-hegemony">수락</button>}
                  {commandIsAvailable(legal, reject) && <button className="quiet-button small" type="button" onClick={() => apply(reject)} data-testid="reject-anti-hegemony">거절</button>}
                </div>}
              </li>;
            })}
          </ul>}
          {antiHegemonyCoalition === undefined && antiHegemonyInviteCommands.length === 0 && antiHegemonyInvitations.length === 0
            && <p className="muted-note" data-testid="anti-hegemony-unavailable">우리와 후보 세력이 모두 위협 기준을 충족하고 회원 간 직접 적대 관계가 없어야 초대할 수 있습니다.</p>}
        </section>}
    </div>
  );
}

function CityInspector({ state, cityId, onSelectCity, recruits, onRecruit, firstCommand, remainingDirectCityCount, nextActionCity, nextOtherActionCity, generalId, legal, recruitCount, onRecruitCount, apply, saveReplay, downloadReplay, savedReplay, openAudit, delegation, siegeRules = true, battlefieldRules = true }: {
  state: GameState;
  cityId: CityId | undefined;
  onSelectCity: (cityId: CityId) => void;
  recruits: readonly General[];
  onRecruit: (general: General) => void;
  firstCommand: boolean;
  remainingDirectCityCount: number;
  nextActionCity: GameState["cities"][string] | undefined;
  nextOtherActionCity: GameState["cities"][string] | undefined;
  generalId: GeneralId | null;
  legal: readonly GameCommand[];
  recruitCount: number;
  onRecruitCount: (count: number) => void;
  apply: (command: GameCommand) => void;
  saveReplay: () => void;
  downloadReplay: () => void;
  savedReplay: ReplayDocument | null;
  openAudit: (replay: ReplayDocument) => void;
  delegation: AdvisorDelegationView | null;
  siegeRules?: boolean;
  battlefieldRules?: boolean;
}) {
  const city = cityId === undefined ? undefined : state.cities[cityId];
  const owner = city === undefined ? undefined : state.factions[city.factionId];
  const isPlayerCity = city?.factionId === state.playerFactionId;
  const specializationEnabled = state.campaignRules.strategy === "realm" && (state.realmEconomyRulesVersion ?? 0) >= 4;
  const currentSpecialization = city === undefined || !specializationEnabled
    ? undefined : city.specialization ?? effectiveCitySpecialization(state, city);
  const specializationSelectValue = city === undefined ? "auto" : city.pendingSpecialization !== undefined
    ? city.pendingSpecialization ?? "auto" : city.specializationPinned === true ? city.specialization ?? "auto" : "auto";
  const specializationChangeLocked = city !== undefined
    && city.specializationChangeMonth === absoluteMonth(state.year, state.month);
  const cityActionReason = cityActionUnavailableReason(state, city);
  const hasLegalCityAction = city !== undefined && legal.some((command) => cityActionCityId(command) === city.id);
  const cityActionStatus = getCityActionStatus(state, city, hasLegalCityAction);
  const apCost = (action: CityAction, troops = 0) => city?.actionPoints === undefined ? "" : ` · ${cityActionCost(action, troops)} AP`;
  const cityGenerals = city === undefined ? [] : Object.values(state.generals).filter((general) => general.cityId === city.id && (general.isKnown || general.factionId !== null)).sort((left, right) => right.stats.might - left.stats.might);
  const marchTargets = city === undefined || !isPlayerCity ? [] : city.adjacentCityIds
    .map((neighborId) => state.cities[neighborId])
    .filter((neighbor): neighbor is NonNullable<typeof neighbor> => neighbor !== undefined
      && neighbor.factionId !== state.playerFactionId
      && (state.campaignRules.strategy === "realm" || neighbor.troops > 0)
      && state.diplomacy.some((item) => (item.factionA === state.playerFactionId && item.factionB === neighbor.factionId
        || item.factionB === state.playerFactionId && item.factionA === neighbor.factionId) && item.status === "hostile")
      && (state.campaignRules.strategy === "realm"
        || Object.values(state.generals).some((general) => general.cityId === neighbor.id && general.factionId === neighbor.factionId)));
  const adjacentFactionIds = city === undefined || !isPlayerCity ? [] : [...new Set(city.adjacentCityIds.flatMap((neighborId) => {
    const factionId = state.cities[neighborId]?.factionId;
    return factionId === undefined || factionId === state.playerFactionId ? [] : [factionId];
  }))];
  const truceBlocks = adjacentFactionIds.flatMap((factionId) => {
    const relation = diplomacyRelationBetween(state, state.playerFactionId, factionId);
    const faction = state.factions[factionId];
    return relation === undefined || relation.status !== "neutral" || relation.expiresAtMonth === null || faction === undefined
      ? []
      : [{ factionId, factionName: faction.name, expiresAtMonth: relation.expiresAtMonth }];
  });
  const marchCommanders = cityGenerals.filter((general) => general.factionId === state.playerFactionId && !general.actedThisTurn);
  const [marchTargetCityId, setMarchTargetCityId] = useState<CityId | null>(null);
  const [marchCommanderId, setMarchCommanderId] = useState<GeneralId | null>(generalId);
  const [marchTroops, setMarchTroops] = useState(1_000);
  const [wings, setWings] = useState<readonly GeneralId[]>([]);
  const tactics = state.campaignRules.tactics;
  const troopPerFood = tactics === undefined ? 5 : 10;
  const marchTarget = marchTargets.find((target) => target.id === marchTargetCityId) ?? marchTargets[0];
  const marchCommander = marchCommanders.find((general) => general.id === marchCommanderId)
    ?? marchCommanders.find((general) => general.id === generalId)
    ?? marchCommanders[0];
  const playerFood = state.factions[state.playerFactionId]?.food ?? 0;
  const maxMarchCapacity = Math.floor((city === undefined ? 0 : siegeRules
    ? availableMarchTroops(state, city.id, true)
    : Math.min(maximumMarchTroops(state), city.troops)) / 1_000);
  const marchTroopOptions = Array.from({ length: maxMarchCapacity }, (_, index) => (index + 1) * 1_000)
    .filter((count) => city !== undefined && marchTarget !== undefined
      ? estimateMarchFoodCost(state, city.id, marchTarget.id, count) <= playerFood
      : state.campaignRules.strategy !== "realm" || count <= playerFood * troopPerFood);
  const marchCount = marchTroopOptions.includes(marchTroops) ? marchTroops : marchTroopOptions[0] ?? 0;
  const marchPlan = city !== undefined && marchCount > 0 ? planMarchCommitment(state, city.id, marchCount, siegeRules) : null;
  const soloMarch: GameCommand | null = city !== undefined && marchTarget !== undefined && marchCommander !== undefined
    && marchPlan?.ok === true
    ? {
      type: "march",
      sourceCityId: city.id,
      targetCityId: marchTarget.id,
      generalId: marchCommander.id,
      troops: marchCount,
      ...(marchPlan.reinforcements.length === 0 ? {} : { reinforcements: marchPlan.reinforcements }),
    }
    : null;
  const wingCapacity = Math.max(0, Math.min(2, Math.floor(marchCount / 1_000) - 1));
  const wingOfficers = marchCommanders.filter(({ id }) => id !== marchCommander?.id);
  const orderedWings = wingOfficers.filter(({ id }) => wings.includes(id)).slice(0, wingCapacity);
  const share = Math.floor(marchCount / (orderedWings.length + 1) / 1_000) * 1_000;
  const marchCommand = soloMarch === null || orderedWings.length === 0 || tactics === undefined ? soloMarch
    : { ...soloMarch, wings: orderedWings.map(({ id: generalId }) => ({ generalId, troops: share })) };
  const marchError = marchCommand === null ? null : validateCommand(state, marchCommand, { siegeRules });
  const marchLegal = marchCommand !== null && marchError === null;
  const archetypesActive = battlefieldRules !== false && state.campaignRules.battlefieldArchetypes !== undefined;
  const crossingActive = battlefieldRules !== false
    && (state.campaignRules.battlefieldArchetypes === "archetypes-v2"
      || state.campaignRules.battlefieldArchetypes === "archetypes-v3");
  const fortressActive = battlefieldRules !== false && state.campaignRules.battlefieldArchetypes === "archetypes-v3";
  const terrain = city === undefined || marchTarget === undefined ? undefined
    : tactics?.roadKinds[[city.id, marchTarget.id].sort().join(":")];
  const marchAssessment = city === undefined || marchTarget === undefined
    ? null
    : assessMarchBattlefield(state, city.id, marchTarget.id, battlefieldRules !== false);
  const marchTerrainLabel = terrain === undefined ? "평야" : battlefieldArchetypeLabel(terrain, archetypesActive, crossingActive, fortressActive);
  const marchUnavailableReason = marchLegal
    ? undefined
    : actionPointsReason(city, "march", marchCount) ?? cityActionReason ?? (marchCommanders.length === 0 ? "이번 달 지휘 장수 행동 완료 · 다음 달 가능." : undefined)
      ?? (marchCount === 0 ? "출진할 병력이 없습니다." : undefined)
      ?? "현재 출진할 수 없습니다.";
  const transportTargets = city === undefined || !isPlayerCity ? [] : city.adjacentCityIds
    .map((neighborId) => state.cities[neighborId])
    .filter((neighbor): neighbor is NonNullable<typeof neighbor> => neighbor !== undefined
      && neighbor.factionId === state.playerFactionId
      && neighbor.troops < 30_000);
  const [transportTargetCityId, setTransportTargetCityId] = useState<CityId | null>(null);
  const [transportTroopCount, setTransportTroopCount] = useState(1_000);
  const transportTarget = transportTargets.find((target) => target.id === transportTargetCityId) ?? transportTargets[0];
  const transportMaximum = Math.min(20_000, city?.troops ?? 0, transportTarget === undefined ? 0 : 30_000 - transportTarget.troops);
  const transportOptions = Array.from({ length: Math.floor(transportMaximum / 1_000) }, (_, index) => (index + 1) * 1_000);
  const transportCount = transportOptions.includes(transportTroopCount) ? transportTroopCount : transportOptions[0] ?? 0;
  const transportCommand: GameCommand | null = city !== undefined && transportTarget !== undefined && transportCount > 0
    ? { type: "transportTroops", sourceCityId: city.id, targetCityId: transportTarget.id, count: transportCount }
    : null;
  const transportError = transportCommand === null ? null : validateCommand(state, transportCommand);
  const transportLegal = transportCommand !== null && transportError === null;
  const transportUnavailableReason = transportLegal
    ? undefined
    : commandErrorLabel(transportError) ?? cityActionReason ?? actionPointsReason(city, "transportTroops", transportCount) ?? (transportCount === 0 ? "수송할 병력이 없거나 도착 도시가 가득 찼습니다." : "현재 수송할 수 없습니다.");
  const agricultureRules = (state.realmEconomyRulesVersion ?? 0) >= 2;
  const developmentImpact = city === undefined ? { gold: 0, food: 0 } : estimateCityImprovementIncomeChange(state, city.id, "development");
  const developmentIncome = agricultureRules ? developmentImpact.food : developmentImpact.gold;
  const commerceIncomeIncrease = city === undefined ? 0 : estimateCityImprovementIncomeChange(state, city.id, "commerce").gold;
  const irrigationIncomeIncrease = city === undefined ? 0 : estimateCityImprovementIncomeChange(state, city.id, "irrigation").food;
  const recruitableTroopCounts = city === undefined ? [] : listRecruitableTroopCounts(state, city.id);
  const effectiveRecruitCount = recruitableTroopCounts.includes(recruitCount) ? recruitCount : recruitableTroopCounts[0] ?? 0;
  const recruitmentCost = city === undefined || effectiveRecruitCount <= 0 ? undefined
    : recruitmentResourceCost(state, city, effectiveRecruitCount);
  const recruitCommand: GameCommand | null = city !== undefined && effectiveRecruitCount > 0
    ? { type: "recruitTroops", cityId: city.id, count: effectiveRecruitCount }
    : null;
  const recruitError = recruitCommand === null ? null : validateCommand(state, recruitCommand);
  const recruitCommandAvailable = recruitCommand !== null && recruitError === null;
  const recruitUnavailableReason = recruitCommandAvailable
    ? undefined
    : commandErrorLabel(recruitError) ?? cityActionReason ?? actionPointsReason(city, "recruitTroops") ?? recruitmentLimitReason(state, city, recruitableTroopCounts) ?? "현재 징병할 수 없습니다.";
  const showCompactFrontlineChoices = state.phase === "strategy" && isPlayerCity && cityActionReason === undefined && marchTargets.length > 0;
  const marchFeature = marchTargets.length === 0 ? null : (
    <div className={`march-command-feature ${showCompactFrontlineChoices ? "march-command-feature-compact" : ""}`} data-testid="march-feature" data-state={showCompactFrontlineChoices ? "operation-choice" : undefined}>
      <div className="subsection-heading"><span>군사 작전 · 인접 적 도시</span><small data-testid="march-availability">{marchLegal ? `${marchTargets.length}곳 작전 선택 가능` : marchUnavailableReason}</small></div>
      {marchTarget !== undefined && marchCount > 0 && marchTarget.troops > marchCount * 2 && <p className="march-risk-warning" role="status">수비 병력이 출진 병력의 두 배를 넘습니다. 출진 병력을 확인하세요.</p>}
      <div className="march-select-row">
        <label className="compact-select"><span>목표 도시</span><select value={marchTarget?.id ?? ""} onChange={(event) => setMarchTargetCityId(event.currentTarget.value as CityId)} data-testid="march-target">
          {marchTargets.map((targetCity) => {
            const targetRoadKind = city === undefined || tactics === undefined ? undefined
              : tactics.roadKinds[[city.id, targetCity.id].sort().join(":")];
            const targetRoadText = archetypesActive && targetRoadKind !== undefined
              ? ` · ${battlefieldArchetypeLabel(targetRoadKind, true, crossingActive, fortressActive)}`
              : "";
            return <option value={targetCity.id}>{targetCity.name} · {formatNumber(targetCity.troops)}명{targetRoadText}</option>;
          })}
        </select></label>
        <label className="compact-select"><span>지휘 장수</span><select value={marchCommander?.id ?? ""} onChange={(event) => setMarchCommanderId(event.currentTarget.value as GeneralId)} data-testid="march-general">
          {marchCommanders.map((commander) => <option value={commander.id}>{commander.name}</option>)}
        </select></label>
      </div>
      <div className="recruit-row march-action-row">
        <label className="compact-select"><span>출진 병력</span><select value={marchCount} onChange={(event) => setMarchTroops(Number(event.currentTarget.value))} data-testid="march-troops">
          {marchTroopOptions.map((count) => <option value={count}>{formatNumber(count)}명</option>)}
        </select></label>
        <button className="secondary-button march-submit" type="button" disabled={!marchLegal} onClick={() => marchCommand && apply(marchCommand)} data-testid="march-command" data-state={marchLegal ? "ready" : "disabled"} aria-label={marchCommand === null ? "출진 명령" : `${formatNumber(marchCount)}명으로 ${marchTarget?.name ?? "적 도시"}에 출진`}>
          <strong>{formatNumber(marchCount)}명으로 출진</strong><small>{marchTarget === undefined ? "목표 없음" : `${marchTarget.name} 수비 ${formatNumber(marchTarget.troops)}명${state.campaignRules.strategy === "realm" ? ` · 군량 ${formatNumber(Math.ceil(marchCount / troopPerFood))}` : ""}${apCost("march", marchCount)}`}</small>
        </button>
      </div>
      {tactics !== undefined && <div className="formation-controls">
        <span><strong className={`march-battlefield-badge ${marchAssessment?.isChokepoint ? "is-chokepoint" : ""}`} data-testid="march-battlefield-badge" data-terrain={terrain ?? "plain"}>{marchTerrainLabel}</strong> · 주력 {formatNumber(marchCount - share * orderedWings.length)}명</span>
        {wingOfficers.map((general) => {
          const assigned = orderedWings.some(({ id }) => id === general.id);
          return <label key={general.id}><input type="checkbox" checked={assigned}
            disabled={!assigned && orderedWings.length >= wingCapacity} onChange={(event) => {
              setWings(event.currentTarget.checked ? [...orderedWings.map(({ id }) => id), general.id] : wings.filter((id) => id !== general.id));
            }} /> {general.name}{assigned ? ` · 지원 ${formatNumber(share)}명` : " 지원"}</label>;
        })}
      </div>}
      {marchAssessment?.isChokepoint && (
        <p className="march-terrain-risk" data-testid="march-terrain-risk" data-terrain={marchAssessment.kind} role="status">
          {marchTerrainLabel} 요충지 — {marchAssessment.kind === "crossing" ? "도하 중 원거리·화계 피해 증가로 수비 유리." : marchAssessment.kind === "fortress" ? "제한된 진입로와 성벽 방어로 수비 유리." : "좁은 관문 돌파 시 수비 방어 유리."}{" "}
          {marchAssessment.alternateRoutes.length > 0
            ? `우회로: ${marchAssessment.alternateRoutes.map((route) => `${state.cities[route.sourceCityId]?.name ?? route.sourceCityId}(${battlefieldArchetypeLabel(route.kind, true, crossingActive, fortressActive)})`).join(" · ")}.`
            : "충분한 병력 우세 또는 인접 집결을 권장합니다."}
        </p>
      )}
      {city !== undefined && marchTarget !== undefined && marchCount > 0 && (
        <div className="march-force-preview" data-testid="march-force-preview" aria-label="출진 병력 비교">
          <div><small>출진</small><strong>{formatNumber(marchCount)}명</strong></div>
          <span aria-hidden="true">vs</span>
          <div><small>{marchTarget.name} 수비</small><strong>{formatNumber(marchTarget.troops)}명</strong></div>
          {city.training !== undefined && marchTarget.training !== undefined && <p data-testid="march-training-preview">
            훈련 피해 보정 · 출진 +{city.training / 4}% · 수비 +{marchTarget.training / 4}%
          </p>}
          <div className="march-force-reserve"><small>{city.name} 잔류</small><strong>{formatNumber(city.troops - (marchPlan?.ok ? marchPlan.sourceTroops : marchCount))}명</strong></div>
          {marchPlan?.ok && marchPlan.reinforcements.length > 0 && <p data-testid="march-muster-preview">
            인접 집결 {marchPlan.reinforcements.map((entry) => `${state.cities[entry.cityId]?.name ?? entry.cityId} ${formatNumber(entry.troops)}명`).join(" · ")}
          </p>}
          <p data-state={marchTarget.troops > marchCount * 2 ? "danger" : marchTarget.troops === marchCount ? "balanced" : "advantage"}>
            {marchTarget.troops > marchCount * 2
              ? `수비 우세 · 출진 병력의 ${formatNumber(Math.ceil(marchTarget.troops / marchCount))}배`
              : marchTarget.troops > marchCount
                ? `수비 병력 ${formatNumber(marchTarget.troops - marchCount)}명 우세`
                : marchTarget.troops === marchCount
                  ? "양측 병력이 같습니다."
                  : `출진 병력 ${formatNumber(marchCount - marchTarget.troops)}명 우세`}
          </p>
        </div>
      )}
      {!marchLegal && <p className="muted-note command-reason" data-testid="march-unavailable-reason">{marchUnavailableReason}</p>}
    </div>
  );

  const advisor = campaignAdvisor(state);
  const advice = city === undefined ? null : cityAdvice(state, city, legal, advisor?.stats.intellect ?? 0);
  const primaryAdvice = advice ?? (nextActionCity === undefined
    ? { action: "이번 달 마치기", detail: "상단 버튼을 누르면 상대 행동과 결산을 진행합니다." }
    : nextActionCity.id === city?.id
      ? { action: `${city.name}에 명령 내리기`, detail: "아래에서 지금 실행할 수 있는 명령을 고르세요." }
      : { action: `${nextActionCity.name} 열기`, detail: "이번 달 직접 명령을 내릴 수 있습니다." });
  const guideCommand = primaryAdvice.command;
  const showNextCity = advice === null && nextActionCity !== undefined && nextActionCity.id !== city?.id;

  const cityEfficiency = city === undefined ? 1 : cityAdministrativeEfficiency(state, city);
  const cityTags = city === undefined ? [] : cityEconomicReasonTags(state, city.id).map((reason) => cityEconomicLabels[reason]);
  const citySubtitle = city === undefined
    ? "지도에서 도시를 고르세요"
    : [city.isSupplied ? "보급 연결 유지 중" : "보급 경로가 끊겼습니다", ...cityTags].join(" · ");

  return (
    <div className="context-content" data-testid="city-inspector" data-state={cityActionStatus.state}>
      <header className="city-context-header" data-testid="city-context-header">
        <div className="panel-kicker"><span className="kicker-icon" aria-hidden="true">城</span><span>{city === undefined ? "도시 정보" : owner?.name ?? "도시 정보"}</span><span className={`state-pill ${cityActionStatus.state}`}>{cityActionStatus.label}</span></div>
        <div className="city-title-row"><div><h3>{city?.name ?? "도시를 선택하세요"}</h3><p>{citySubtitle}</p></div>{city !== undefined && <span className="city-crest" style={{ backgroundColor: owner?.color }}>{city.name.slice(0, 1)}</span>}</div>
        {city !== undefined && isPlayerCity && (
          <div className="city-ap-bar">
            {city.actionPoints !== undefined ? (
              <p className="city-action-points" data-testid="city-action-points"
                data-state={city.actionPoints === 0 ? "spent" : "available"} aria-label={`남은 행동력 ${city.actionPoints}/${cityActionPoints}`}>
                <span aria-hidden="true">{"●".repeat(city.actionPoints)}{"○".repeat(cityActionPoints - city.actionPoints)}</span>{" "}
                <strong>행동력 {city.actionPoints}/{cityActionPoints}</strong>
              </p>
            ) : (
              <p className="city-action-points" data-state={city.actedThisTurn ? "spent" : "available"}>
                <strong>{city.actedThisTurn ? "이번 달 행동 완료" : "행동 가능"}</strong>
              </p>
            )}
            {delegation === null && state.phase === "strategy" && nextOtherActionCity !== undefined && (
              <button
                type="button"
                className="quiet-button next-ap-city-button"
                onClick={() => onSelectCity(nextOtherActionCity.id)}
                data-testid="next-ap-city-button"
              >
                다음 행동 도시 ({nextOtherActionCity.name}) ▶
              </button>
            )}
          </div>
        )}
      </header>
      {delegation === null && state.phase === "strategy" && (state.campaignRules.strategyBriefing === undefined || city?.delegationPolicy === null) && (
        <section className="month-guide" aria-label="이번 달 도시 행동" data-testid="month-guide" data-state={firstCommand ? "first-command" : "in-progress"}>
          <p className="direct-actions-count" data-testid="remaining-city-actions">직접 명령 가능 {remainingDirectCityCount}곳</p>
          <AdvisorAdvice advisor={advisor} advice={primaryAdvice}
            {...(guideCommand !== undefined ? { onAction: () => apply(guideCommand), testId: firstCommand ? "recommended-first-command" : "recommended-city-commerce" }
              : showNextCity ? { onAction: () => onSelectCity(nextActionCity.id), testId: "next-action-city" } : {})} />
        </section>
      )}
      {recruits.length > 0 && <section className="city-recruitment" aria-label="이 도시의 재야 인재" data-testid="city-recruitment" data-state="available">
        <div className="subsection-heading"><span>재야 인재</span></div>
        {delegation !== null
          ? <p className="muted-note">{recruits.map((general) => general.name).join(", ")} 체류 중</p>
          : <div className="recruitment-links">{recruits.map((general) => <button key={general.id} type="button" className="quiet-button"
              data-testid={`city-recruit-${general.id}`} data-state={appearedThisMonth(state, general) ? "new" : "available"}
              onClick={() => onRecruit(general)}>{general.name} 등용 조건 보기</button>)}</div>}
      </section>}
      {city !== undefined && <>
        {delegation === null && <div className="delegation-row">
          <div><strong>내정 위임</strong><small>{state.campaignRules.advisorStyles !== undefined ? "결산 시 도시 행동력 자동 배분" : state.campaignRules.strategyBriefing === undefined ? "턴 종료 시 정책별 행동 1회" : "결재 시 도시별 자동 행동 1회"}</small></div>
          <select aria-label={`${city.name} 위임 정책`} value={city.delegationPolicy ?? "none"} disabled={!isPlayerCity} onChange={(event) => apply({ type: "setCityDelegation", cityId: city.id, policy: event.currentTarget.value === "none" ? null : event.currentTarget.value as "economy" | "military" | "balanced" })} data-testid="delegation-policy" data-state={city.delegationPolicy === null ? "manual" : "delegated"}>
            <option value="none">직접 조종</option><option value="economy">경제 우선</option><option value="military">군사 우선</option><option value="balanced">균형</option>
          </select>
        </div>}

        {specializationEnabled && currentSpecialization !== undefined && <div className="delegation-row specialization-row" data-testid="city-specialization" data-state={city.pendingSpecialization !== undefined ? "pending" : city.specializationPinned === true ? "pinned" : "automatic"}>
          <div>
            <strong>도시 전문화 · {citySpecializationLabels[currentSpecialization]}</strong>
            <small>{city.pendingSpecialization !== undefined
              ? `현재 ${city.specializationPinned === true ? "고정" : "책사 자동"} · 다음 결산부터 ${city.pendingSpecialization === null ? "책사 자동" : `${citySpecializationLabels[city.pendingSpecialization]} 고정`}`
              : `${city.specializationPinned === true ? "도시별 고정" : "책사 자동 배정"} · 다음 월 결산까지 유지`}</small>
          </div>
          <select aria-label={`${city.name} 도시 전문화`} value={specializationSelectValue}
            disabled={!isPlayerCity || state.phase !== "strategy" || state.activeFactionId !== state.playerFactionId || specializationChangeLocked}
            onChange={(event) => apply({ type: "setCitySpecialization", cityId: city.id,
              specialization: event.currentTarget.value === "auto" ? null : event.currentTarget.value as CitySpecialization })}
            data-testid="city-specialization-select" data-state={city.pendingSpecialization !== undefined ? "pending" : city.specializationPinned === true ? "pinned" : "automatic"}>
            <option value="auto">책사 자동 · {citySpecializationLabels[currentSpecialization]}</option>
            {Object.entries(citySpecializationLabels).map(([specialization, label]) => <option key={specialization} value={specialization}>{label} 고정</option>)}
          </select>
        </div>}

        <div className="city-stat-grid" data-training={city.training !== undefined}>
          <StatMeter label={agricultureRules ? "농업" : "개발"} value={city.development} accent="cream" />
          <StatMeter label="상업" value={city.commerce} accent="gold" />
          <StatMeter label="치수" value={city.irrigation} accent="blue" />
          {city.training !== undefined && <StatMeter label="훈련도" value={city.training} accent="cream" />}
        </div>
        <div className="city-resource-row"><div><small>민충성</small><strong>{city.morale}<em>/100</em></strong></div><div><small>주둔 병력</small><strong>{formatNumber(city.troops)}<em>명</em></strong></div><div><small>연결 도시</small><strong>{city.adjacentCityIds.length}<em>곳</em></strong></div></div>
        {truceBlocks.map((truce) => <p className="truce-sortie-notice" key={truce.factionId} data-testid={`truce-sortie-blocked-${truce.factionId}`}>{truce.factionName}과 휴전 중 · {formatAbsoluteMonth(truce.expiresAtMonth)}부터 출진 가능</p>)}
        {delegation !== null ? (
          <AdvisorDelegationCard {...delegation} />
        ) : (
          <>
            <div className="command-section">
              <div className="subsection-heading"><span>도시 명령</span><small>{city.actionPoints === undefined ? "한 턴에 주요 내정 1회" : "같은 명령은 한 달에 한 번"}</small></div>
              <div className="action-grid">
                <CommandTile command={{ type: "developCity", cityId: city.id }} label={agricultureRules ? "농업" : "개발"} detail={agricultureRules
                  ? `농업 ${city.development} → ${Math.min(100, city.development + diminishingImprovementGain(city, city.development, cityEfficiency))} · 기대 군량 +${formatNumber(developmentIncome)}/월`
                  : `개발도 ${city.development} → ${Math.min(100, city.development + diminishingImprovementGain(city, city.development, cityEfficiency))} · ${developmentIncome > 0 ? `금 수입 +${formatNumber(developmentIncome)}/월` : "현재 결산 수입 변화 없음"}`} cost={`금 ${DEVELOPMENT_COST}${apCost("developCity")}`} unavailableReason={commandErrorLabel(validateCommand(state, { type: "developCity", cityId: city.id }), state)} apply={apply} />
                <CommandTile command={{ type: "improveCityCommerce", cityId: city.id }} label="상업" detail={`상업 ${city.commerce} → ${Math.min(100, city.commerce + diminishingImprovementGain(city, city.commerce, cityEfficiency))} · 금 수입 +${formatNumber(commerceIncomeIncrease)}/월`} cost={`금 ${DEVELOPMENT_COST}${apCost("improveCityCommerce")}`} unavailableReason={commandErrorLabel(validateCommand(state, { type: "improveCityCommerce", cityId: city.id }))} apply={apply} />
                <CommandTile command={{ type: "improveCityIrrigation", cityId: city.id }} label="치수" detail={agricultureRules
                  ? `치수 ${city.irrigation} → ${Math.min(100, city.irrigation + diminishingImprovementGain(city, city.irrigation, cityEfficiency))} · 수확 재해 완화 · 기대 군량 +${formatNumber(irrigationIncomeIncrease)}/월`
                  : `치수 ${city.irrigation} → ${Math.min(100, city.irrigation + diminishingImprovementGain(city, city.irrigation, cityEfficiency))} · 군량 수입 +${formatNumber(irrigationIncomeIncrease)}/월`} cost={`금 ${DEVELOPMENT_COST}${apCost("improveCityIrrigation")}`} unavailableReason={commandErrorLabel(validateCommand(state, { type: "improveCityIrrigation", cityId: city.id }))} apply={apply} />
                {state.realmEconomyRulesVersion !== undefined && cityCivicMorale(city) < MODELING_CONFIG.economy.occupation.stabilizationPriorityMorale && <CommandTile
                  command={{ type: "stabilizeCity", cityId: city.id }} label="민심 안정"
                  detail={`민충성 ${city.morale} → ${Math.min(100, city.morale + MODELING_CONFIG.economy.occupation.stabilizationMoraleGain)}`}
                  cost={`금 ${MODELING_CONFIG.economy.occupation.stabilizationCost}${apCost("stabilizeCity")}`}
                  unavailableReason={commandErrorLabel(validateCommand(state, { type: "stabilizeCity", cityId: city.id }))} apply={apply} />}
                {city.training !== undefined && <CommandTile command={{ type: "trainTroops", cityId: city.id }} label="군사 훈련"
                  detail={`훈련도 ${city.training} → ${Math.min(100, city.training + trainingGain)}`} cost={`금 ${trainingCost}${apCost("trainTroops")}`}
                  unavailableReason={commandErrorLabel(validateCommand(state, { type: "trainTroops", cityId: city.id }))} apply={apply} />}
              </div>
              <div className="recruit-row">
                <label className="compact-select"><span>{recruitableTroopCounts.length > 0 ? `징병 최대 ${formatNumber(recruitableTroopCounts.at(-1)!)}명` : "징병 불가"}</span><select value={effectiveRecruitCount} disabled={recruitableTroopCounts.length === 0 || cityActionReason !== undefined} onChange={(event) => onRecruitCount(Number(event.currentTarget.value))} data-testid="recruit-troop-count">
                  {recruitableTroopCounts.length === 0
                    ? <option value={0}>가능한 규모 없음</option>
                    : recruitableTroopCounts.map((count) => <option value={count}>{formatNumber(count)}명</option>)}
                </select></label>
                <button className="secondary-button" type="button" disabled={!recruitCommandAvailable} onClick={() => recruitCommand && apply(recruitCommand)} data-testid="recruit-troops" data-state={recruitCommandAvailable ? "ready" : "disabled"} aria-label={recruitCommandAvailable ? `${formatNumber(effectiveRecruitCount)}명 징병` : `징병 불가 · ${recruitUnavailableReason}`}>
                  <strong>징병</strong><small>{recruitmentCost !== undefined ? `금 ${formatNumber(recruitmentCost.gold)} · 군량 ${formatNumber(recruitmentCost.food)}${apCost("recruitTroops")}` : "가능한 규모 없음"}</small>
                </button>
              </div>
              {recruitableTroopCounts.length === 0 && <p className="muted-note" data-testid="recruitment-guidance">{recruitmentLimitReason(state, city, recruitableTroopCounts)}</p>}
              {!recruitCommandAvailable && <p className="muted-note command-reason" data-testid="recruit-unavailable-reason">{recruitUnavailableReason}</p>}
            </div>

            {marchFeature !== null && <details className="city-operation-details" open={state.campaignRules.strategy !== "realm"}>
              <summary data-testid="open-march-orders">출진 · 인접 적 도시 {marchTargets.length}곳</summary>
              {marchFeature}
            </details>}
            <details className="command-section compact-section city-operation-details" open={state.campaignRules.strategy !== "realm"}>
              <summary>인접 아군 도시 수송 · 금·군량 소모 없음</summary>
              {transportTargets.length === 0 ? <p className="empty-inline">수송 가능한 인접 아군 도시가 없습니다.</p> : <div className="recruit-row transport-row">
                <label className="compact-select"><span>도착 도시</span><select value={transportTarget?.id ?? ""} onChange={(event) => setTransportTargetCityId(event.currentTarget.value as CityId)} data-testid="transport-target">
                  {transportTargets.map((targetCity) => <option value={targetCity.id}>{targetCity.name} · {formatNumber(targetCity.troops)}</option>)}
                </select></label>
                <label className="compact-select"><span>병력 규모</span><select value={transportCount} onChange={(event) => setTransportTroopCount(Number(event.currentTarget.value))} data-testid="transport-count">
                  {transportOptions.map((count) => <option value={count}>{formatNumber(count)}명</option>)}
                </select></label>
                <p className="transport-preview" data-testid="transport-preview">{transportTarget === undefined ? "도착 도시 없음" : `${formatNumber(city?.troops ?? 0)}명 → ${formatNumber((city?.troops ?? 0) - transportCount)}명 · ${transportTarget.name} ${formatNumber(transportTarget.troops)} → ${formatNumber(transportTarget.troops + transportCount)}명`}</p>
                <button className="secondary-button transport-command" type="button" disabled={!transportLegal} onClick={() => transportCommand && apply(transportCommand)} data-testid="transport-command" data-state={transportLegal ? "ready" : "disabled"}>
                  <strong>병력 수송</strong><small>{formatNumber(transportCount)}명{city.actionPoints === undefined ? " · 도시 행동 1회" : apCost("transportTroops", transportCount)}</small>
                </button>
                {!transportLegal && <p className="muted-note command-reason" data-testid="transport-unavailable-reason">{transportUnavailableReason}</p>}
              </div>}
            </details>

            {state.campaignRules.strategy === "realm" && <GeneralTransfer state={state} cityId={city.id} legal={legal} apply={apply} />}
          </>
        )}
      </>}

      <div className="replay-tools">
        <button type="button" className="quiet-button small" onClick={saveReplay} data-testid="save-replay">기록 저장</button>
        <button type="button" className="quiet-button small" onClick={downloadReplay} data-testid="download-replay">JSON 내보내기</button>
        {savedReplay !== null && <button type="button" className="quiet-button small" onClick={() => openAudit(savedReplay)} data-testid="load-saved-replay">저장 기록 열기</button>}
      </div>
    </div>
  );
}

function StatMeter({ label, value, accent }: { label: string; value: number; accent: string }) {
  return <div className="stat-meter" data-state={value >= 90 ? "high" : value < 40 ? "low" : "normal"}><div><span>{label}</span><strong>{value}</strong></div><div className="meter-track"><i className={accent} style={{ width: `${value}%` }} /></div></div>;
}

function CommandTile({ command, label, detail, cost, unavailableReason, apply }: { command: GameCommand; label: string; detail: string; cost: string; unavailableReason: string | undefined; apply: (command: GameCommand) => void }) {
  const enabled = unavailableReason === undefined;
  return <button className="command-tile" type="button" disabled={!enabled} onClick={() => apply(command)} data-testid={`command-${command.type}`} data-state={enabled ? "ready" : "disabled"}>
      <span className="tile-symbol" aria-hidden="true">{command.type === "developCity" ? "築" : command.type === "improveCityCommerce" ? "市" : command.type === "trainTroops" ? "兵" : command.type === "stabilizeCity" ? "安" : "水"}</span><strong>{label}</strong><small>{detail}</small><em>{cost}</em>
      {!enabled && <span className="command-reason tile-command-reason">{unavailableReason}</span>}
    </button>;
}

function GeneralTransfer({ state, cityId, legal, apply }: {
  state: GameState; cityId: CityId; legal: readonly GameCommand[]; apply: (command: GameCommand) => void;
}) {
  const [selected, setSelected] = useState("");
  const moves = legal.filter((command): command is Extract<GameCommand, { type: "moveGeneral" }> =>
    command.type === "moveGeneral" && command.sourceCityId === cityId);
  const key = (command: typeof moves[number]) => `${command.generalId}:${command.targetCityId}`;
  const move = moves.find((command) => key(command) === selected) ?? moves[0];
  return <div className="command-section compact-section" data-testid="general-transfer">
    <div className="subsection-heading"><span>장수 이동</span><small>{state.cities[cityId]?.actionPoints === undefined ? "출발 도시 행동 1회" : "출발 도시 1 AP"}</small></div>
    {move === undefined ? <p className="muted-note">이동 가능한 장수와 인접 아군 도시가 필요합니다.</p>
      : <div className="recruit-row">
        <label className="compact-select"><span>장수 · 도착 도시</span><select data-testid="general-transfer-order"
          value={key(move)} onChange={(event) => setSelected(event.currentTarget.value)}>
          {moves.map((command) => <option key={key(command)} value={key(command)}>
            {state.generals[command.generalId]?.name} → {state.cities[command.targetCityId]?.name}
          </option>)}
        </select></label>
        <button className="secondary-button" type="button" onClick={() => apply(move)} data-testid="move-general">이동</button>
      </div>}
  </div>;
}

function EventDialog({ state, cityName, title, narrative, choices, legal, apply, onOpenTitle }: { state: GameState; cityName: string | undefined; title: string; narrative: string; choices: GameState["events"][number]["choices"]; legal: readonly GameCommand[]; apply: (command: GameCommand) => void; onOpenTitle: () => void }) {
  const dialogRef = useRef<HTMLElement>(null);
  useEffect(() => {
    const focus = window.requestAnimationFrame(() => {
      (dialogRef.current?.querySelector<HTMLButtonElement>(".event-choice:not(:disabled)") ?? dialogRef.current)?.focus();
    });
    return () => window.cancelAnimationFrame(focus);
  }, [state.pendingEventId]);
  const trapChoiceFocus = (event: KeyboardEvent) => {
    if (event.key !== "Tab") return;
    const enabledChoices = Array.from(dialogRef.current?.querySelectorAll<HTMLButtonElement>("button:not(:disabled)") ?? []);
    const firstChoice = enabledChoices[0];
    const lastChoice = enabledChoices.at(-1);
    if (firstChoice === undefined || lastChoice === undefined) {
      event.preventDefault();
      dialogRef.current?.focus();
    } else if (event.shiftKey && document.activeElement === firstChoice) {
      event.preventDefault();
      lastChoice.focus();
    } else if (!event.shiftKey && document.activeElement === lastChoice) {
      event.preventDefault();
      firstChoice.focus();
    }
  };

  return <div className={cityName === undefined ? "dialog-backdrop" : "dialog-backdrop city-event-backdrop"} data-testid="event-modal" data-state="pending" data-event-id={state.pendingEventId ?? undefined}><section ref={dialogRef} className="event-dialog" role="dialog" aria-modal="true" aria-labelledby="event-title" aria-describedby="event-description" tabIndex={-1} onKeyDown={trapChoiceFocus}><div className="dialog-ornament">令 · {state.year}년 {state.month}월{cityName === undefined ? "" : ` · ${cityName}`}</div><p className="eyebrow">군주의 결정</p><h2 id="event-title">{title}</h2><p className="event-narrative" id="event-description">{narrative}</p><div className="event-choices">{choices.map((choice) => { const command: GameCommand = { type: "chooseEvent", choiceId: choice.id }; const enabled = commandIsAvailable(legal, command); return <button type="button" className="event-choice" disabled={!enabled} onClick={() => apply(command)} data-testid={`event-choice-${choice.id}`} data-state={enabled ? "ready" : "disabled"}><span className="choice-mark" aria-hidden="true">{choice.id.endsWith("gold") ? "金" : "策"}</span><span><strong>{choice.label}</strong><small>{summarizeEventChoice(state, choice)}</small></span><span className="choice-arrow">→</span></button>; })}</div><div className="replace-actions"><button className="quiet-button" type="button" onClick={onOpenTitle} data-testid="event-open-title">타이틀·저장</button></div></section></div>;
}

function CampaignOutcomeDialog({ state, replay, newGameButtonRef, isInactive, replaySaved, onNewGame, onReviewReplay, onDownloadReplay }: {
  state: GameState;
  replay: ReplayDocument | undefined;
  newGameButtonRef: { current: HTMLButtonElement | null };
  isInactive: boolean;
  replaySaved: boolean;
  onNewGame: () => void;
  onReviewReplay: () => void;
  onDownloadReplay: () => void;
}) {
  const dialogRef = useRef<HTMLElement>(null);
  const chronicle = useMemo(() => replay === undefined ? undefined : projectChronicle(replay), [replay]);
  useEffect(() => {
    newGameButtonRef.current?.focus();
  }, []);
  const trapOutcomeFocus = (event: KeyboardEvent) => {
    if (event.key !== "Tab") return;
    const focusable = Array.from(dialogRef.current?.querySelectorAll<HTMLButtonElement>("button:not(:disabled)") ?? []);
    const first = focusable[0];
    const last = focusable.at(-1);
    if (first === undefined || last === undefined) {
      event.preventDefault();
      dialogRef.current?.focus();
    } else if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  };
  const outcome = state.campaignOutcome;
  if (outcome === null) return null;

  const campaign = campaignCatalog.get(state.scenarioId) ?? defaultCampaign;
  const scenario = campaign.scenario;
  const cityName = state.cities[outcome.cityId]?.name ?? scenario.cities.find((city) => city.id === outcome.cityId)?.name ?? "알 수 없는 도시";
  const territoryCount = Object.values(state.cities).filter((city) => city.factionId === state.playerFactionId).length;
  const elapsedMonths = Math.max(1, (outcome.year - scenario.startYear) * 12 + outcome.month - scenario.startMonth + 1);
  const isVictory = outcome.result === "victory";
  const title = isVictory ? "천하 통일" : "캠페인 패배";
  const epilogue = campaign.epilogue?.[outcome.result];

  return (
    <div className="dialog-backdrop campaign-outcome-backdrop" data-testid="campaign-outcome" data-state={outcome.result} aria-hidden={isInactive ? "true" : undefined} inert={isInactive}>
      <section ref={dialogRef} className={`event-dialog campaign-outcome-dialog ${outcome.result}`} role="dialog" aria-modal="true" aria-labelledby="campaign-outcome-title" aria-describedby="campaign-outcome-description" tabIndex={-1} onKeyDown={trapOutcomeFocus}>
        <span className="campaign-result-seal" aria-hidden="true">{isVictory ? "統" : "失"}</span>
        <p className="eyebrow">{isVictory ? "승리" : "패배"} · {campaignName(campaign)}</p>
        <h2 id="campaign-outcome-title">{title}</h2>
        <p className="event-narrative" id="campaign-outcome-description">{isVictory ? "모든 도시를 장악했습니다." : `마지막 영토 ${cityName}을 잃어 캠페인이 끝났습니다.`}</p>
        {epilogue !== undefined && <p className="campaign-epilogue" data-testid="campaign-epilogue">{epilogue}</p>}
        <div className="campaign-outcome-body">
          <CampaignOutcomeMap state={state} campaign={campaign} />
          <div className="campaign-outcome-details">
            <div><span>마지막 변동 도시</span><strong>{cityName}</strong></div>
            <div><span>플레이 기간</span><strong>{elapsedMonths}개월 · {outcome.year}년 {outcome.month}월</strong></div>
            <div><span>종료 시 영토</span><strong>{territoryCount} / {Object.keys(state.cities).length}</strong></div>
            {chronicle !== undefined && <>
              <div><span>도시 획득·상실</span><strong>{chronicle.totals.taken}곳 · {chronicle.totals.lost}곳</strong></div>
              <div><span>전투 승패</span><strong>{chronicle.totals.wins}승 {chronicle.totals.losses}패</strong></div>
              <div><span>장수 합류</span><strong>{chronicle.totals.recruits}회</strong></div>
            </>}
          </div>
        </div>
        {replay !== undefined && chronicle !== undefined && <ChronicleHighlights replay={replay} records={chronicle} />}
        <div className="campaign-outcome-actions">
          <button type="button" className="quiet-button" onClick={onReviewReplay} data-testid="review-completed-replay">연대기·리플레이 보기</button>
          <button type="button" className="quiet-button" onClick={onDownloadReplay} data-testid="download-completed-replay">JSON 내려받기</button>
          <button ref={newGameButtonRef} className="turn-button campaign-new-game" type="button" onClick={onNewGame} data-testid="campaign-new-game">새 게임</button>
        </div>
        <p className="replay-save-message" role="status" data-testid="completed-replay-status">{replaySaved ? "이 기기에 완료된 판 기록을 자동 보관했습니다." : "JSON으로 내려받아 이 판을 보관할 수 있습니다."}</p>

      </section>
    </div>
  );
}

function CampaignOutcomeMap({ state, campaign }: { state: GameState; campaign: CampaignAsset }) {
  const { width, height, cities } = campaign.map;
  const positions = new Map(cities.map((city) => [city.id, city]));
  const current = Object.values(state.cities);
  return <svg className="campaign-outcome-map" viewBox={`0 0 ${width} ${height}`} role="img" aria-label="최종 세력 지도" data-testid="campaign-outcome-map">
    <rect width={width} height={height} fill="#152221" />
    {current.flatMap((city) => city.adjacentCityIds.filter((id) => city.id < id).flatMap((id) => {
      const start = positions.get(city.id), end = positions.get(id);
      return start === undefined || end === undefined ? [] : [
        <line key={`${city.id}-${id}`} x1={start.x} y1={start.y} x2={end.x} y2={end.y} className="route-line" />,
      ];
    }))}
    {current.map((city) => {
      const position = positions.get(city.id);
      const owner = state.factions[city.factionId];
      return position === undefined ? null : <circle key={city.id} cx={position.x} cy={position.y} r={campaign.world ? 16 : 30} fill={owner?.color ?? "#7c8072"} stroke="#dbc599" stroke-width={city.id === state.campaignOutcome?.cityId ? 5 : 2}>
        <title>{city.name} · {owner?.name}</title>
      </circle>;
    })}
  </svg>;
}

function ReplayView({ replay, step, onStep, state }: { replay: ReplayDocument; step: number; onStep: (step: number) => void; state: GameState }) {
  const [mode, setMode] = useState<"chronicle" | "commands">("chronicle");
  return <div className="replay-layout" data-testid="replay-viewer" data-state="reviewing">
    <div className="replay-navigation" role="group" aria-label="캠페인 기록">
      <button type="button" className="quiet-button small" aria-pressed={mode === "chronicle"} onClick={() => setMode("chronicle")} data-testid="replay-show-chronicle">캠페인 연대기</button>
      <button type="button" className="quiet-button small" aria-pressed={mode === "commands"} onClick={() => setMode("commands")} data-testid="replay-show-commands">명령 리플레이</button>
    </div>
    {mode === "chronicle"
      ? <div className="replay-view"><ChronicleView replay={replay} step={step} onStep={onStep} /></div>
      : <ReplayCommands replay={replay} step={step} onStep={onStep} state={state} />}
  </div>;
}

function ReplayCommands({ replay, step, onStep, state }: { replay: ReplayDocument; step: number; onStep: (step: number) => void; state: GameState }) {
  const viewRef = useRef<HTMLDivElement>(null);
  const rows = replay.commands;
  const eventsByCommand = useMemo(() => {
    const byCommand = new Map<number, string[]>();
    for (const { commandIndex, event } of replay.domainEvents) {
      const labels = byCommand.get(commandIndex) ?? [];
      labels.push(labelForEvent(event.type, state));
      byCommand.set(commandIndex, labels);
    }
    return byCommand;
  }, [replay]);
  useLayoutEffect(() => {
    if (step === 0) viewRef.current?.scrollTo({ top: 0 });
    else viewRef.current?.querySelector('[data-state="selected"]')?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [replay, step]);
  return <div ref={viewRef} className="replay-view">
      <div className="replay-cover"><span className="replay-glyph">回</span><div><p className="eyebrow">시드 {replay.seed} · {campaignCatalog.get(replay.scenarioId)?.scenario.title ?? replay.scenarioId}</p><h3>{state.year}년 {state.month}월 · {state.phase === "battle" ? "전투" : state.phase === "event" ? "사건" : state.phase === "ended" ? "캠페인 종료" : "전략"}</h3><p>현재 단계의 명령과 상태 스냅샷을 확인합니다.</p></div></div>
      <div className="replay-timeline">{rows.length === 0 ? <p className="empty-inline">저장된 명령이 없습니다.</p> : rows.map((entry, index) => {
        const events = eventsByCommand.get(entry.index);
        return <button type="button" className="timeline-row" key={entry.index} onClick={() => onStep(index + 1)} data-testid={`replay-command-${entry.index}`} data-state={step === index + 1 ? "selected" : index + 1 < step ? "past" : "future"}>
            <span className="timeline-index">{String(index + 1).padStart(2, "0")}</span><span className="timeline-command">{labelForCommand(entry.command, state)}</span><span className={`timeline-outcome ${entry.outcome.ok ? "success" : "failed"}`}>{entry.outcome.ok ? "완료" : "거절"}</span><small>{events?.join(" · ") || "상태 전이"}</small>
          </button>;
      })}</div>
    </div>;
}

function AuditInspector({ replay, step }: { replay: ReplayDocument; step: number }) {
  const command = replay.commands[step - 1];
  const events = replay.domainEvents.filter((item) => item.commandIndex === step - 1);
  const stateAfter = replay.snapshots[step]?.state ?? replay.snapshots[0]!.state;
  const stateBefore = replay.snapshots[step - 1]?.state;
  return <div className="context-content" data-testid="audit-inspector"><div className="panel-kicker"><span className="kicker-icon" aria-hidden="true">回</span><span>재생 감사</span><span className="state-pill muted">{step === 0 ? "시작 상태" : `${step} / ${replay.commands.length}`}</span></div><h3>{command === undefined ? "시작 스냅샷" : labelForCommand(command.command, stateBefore ?? stateAfter)}</h3><p className="panel-copy">명령 결과와 연결된 도메인 사건을 시간 순서대로 살펴봅니다.</p>{command !== undefined && <div className="audit-command"><small>COMMAND {String(command.index + 1).padStart(2, "0")}</small><pre>{JSON.stringify(command.command, null, 2)}</pre><span className={command.outcome.ok ? "outcome-good" : "outcome-bad"}>{command.outcome.ok ? "명령 성공" : `거절: ${command.outcome.error.code}`}</span></div>}<div className="audit-events"><div className="subsection-heading"><span>연결된 사건</span><small>{events.length}건</small></div>{events.length === 0 ? <p className="empty-inline">이 단계에서 발생한 도메인 사건이 없습니다.</p> : events.map(({ event }) => <div className="audit-event"><span className="timeline-node" /><div><strong>{labelForEvent(event.type, stateBefore ?? stateAfter)}</strong><small>{eventSummary(event, stateAfter, stateBefore)}</small></div></div>)}</div><div className="audit-digest"><span>시나리오 다이제스트</span><code>{replay.scenarioDigest.slice(0, 20)}…</code></div></div>;
}

function eventSummary(event: DomainEvent, state?: GameState, before?: GameState): string {
  return summarizeDomainEvent(event, state, before);
}

function DiplomaticContractPanel({ state, targetFactionId, status, disabled, apply }: {
  state: GameState;
  targetFactionId: FactionId;
  status: "hostile" | "neutral";
  disabled: boolean;
  apply: (command: GameCommand) => void;
}) {
  const kind = status === "hostile" ? "truce" : "ultimatum";
  const [goldDelta, setGoldDelta] = useState(status === "hostile" ? 200 : -500);
  const [foodDelta, setFoodDelta] = useState(0);
  const [durationMonths, setDurationMonths] = useState<3 | 6 | 12>(6);
  const [cedeCityId, setCedeCityId] = useState<string>("");
  const terms = {
    goldDelta,
    foodDelta,
    durationMonths,
    ...(cedeCityId === "" ? {} : { cedeCityId: cedeCityId as CityId }),
  };
  const preview = previewDiplomaticContract(state, state.playerFactionId, targetFactionId, kind, terms);
  const activeContracts = (state.diplomaticContracts ?? []).filter((contract) =>
    (contract.status === "pending" || contract.status === "countered")
    && ((contract.proposerFactionId === state.playerFactionId && contract.targetFactionId === targetFactionId)
      || (contract.proposerFactionId === targetFactionId && contract.targetFactionId === state.playerFactionId)));
  const eligibleCedeCities = Object.values(state.cities).filter((city) => {
    if (city.factionId !== state.playerFactionId && city.factionId !== targetFactionId) return false;
    const owner = state.factions[city.factionId];
    const receiverId = city.factionId === state.playerFactionId ? targetFactionId : state.playerFactionId;
    const ownerCities = Object.values(state.cities).filter((c) => c.factionId === city.factionId);
    return owner?.capitalCityId !== city.id && ownerCities.length > 1
      && city.adjacentCityIds.some((adjId) => state.cities[adjId]?.factionId === receiverId);
  });
  const contractId = `contract-${kind}-${state.playerFactionId}-${targetFactionId}-${state.year}-${state.month}`;
  return <section className="support-contract-panel" aria-label={kind === "truce" ? "계약형 휴전" : "전쟁 전 최후통첩"} data-testid="diplomatic-contract-panel">
    <div className="subsection-heading">
      <span>{kind === "truce" ? "계약형 휴전" : "최후통첩 · 전쟁 전 교섭"}</span>
      <small>{kind === "truce" ? "양방향 조건 · 합의 시 100% 이행" : "요구/양보 조건 · 결렬 시 개전 또는 철회"}</small>
    </div>
    {activeContracts.length === 0 ? <>
      <div className="diplomatic-contract-inputs">
        <label><span>금 (+제공 / -요구)</span><input type="number" step={100} value={goldDelta} onChange={(e) => setGoldDelta(Number(e.currentTarget.value) || 0)} /></label>
        <label><span>군량 (+제공 / -요구)</span><input type="number" step={200} value={foodDelta} onChange={(e) => setFoodDelta(Number(e.currentTarget.value) || 0)} /></label>
        <label><span>기간</span><select value={durationMonths} onChange={(e) => setDurationMonths(Number(e.currentTarget.value) as 3 | 6 | 12)}>
          <option value={3}>3개월</option><option value={6}>6개월</option><option value={12}>12개월</option>
        </select></label>
        {eligibleCedeCities.length > 0 && <label><span>인접 거점 할양 (선택)</span><select value={cedeCityId} onChange={(e) => setCedeCityId(e.currentTarget.value)}>
          <option value="">없음</option>
          {eligibleCedeCities.map((city) => <option key={city.id} value={city.id}>{city.name} ({state.factions[city.factionId]?.name})</option>)}
        </select></label>}
      </div>
      <p className="support-contract-guidance" data-testid="diplomatic-contract-assessment">
        {preview.available
          ? `${preview.evaluation.tier === "acceptable" ? "수락 가능" : preview.evaluation.tier === "counterable" ? "추가 조건 필요 (역제안 가능)" : "거절 예상"}${preview.evaluation.reasonTags.length > 0 ? ` · ${preview.evaluation.reasonTags.join(" · ")}` : ""}`
          : "현재 조건으로 제안할 수 없습니다."}
      </p>
      <button type="button" className="secondary-button" disabled={disabled || !preview.available}
        data-testid="propose-diplomatic-contract"
        onClick={() => apply({ type: "proposeDiplomaticContract", contractId, targetFactionId, kind, terms })}>
        {kind === "truce" ? "계약형 휴전 제안" : "최후통첩 발송"}
      </button>
    </> : <ul className="support-contract-list" data-testid="diplomatic-contract-list">
      {activeContracts.map((contract) => {
        const responder = contract.counterCount % 2 === 0 ? contract.targetFactionId : contract.proposerFactionId;
        const canRespond = responder === state.playerFactionId;
        const evalResult = evaluateDiplomaticContract(state, contract.proposerFactionId, contract.targetFactionId, contract.kind, contract.terms, responder);
        return <li className="support-contract-row" key={contract.contractId}>
          <div>
            <strong>{contract.kind === "truce" ? "계약형 휴전" : "최후통첩"} · 개정 {contract.revision}</strong>
            <span>금 {formatNumber(contract.terms.goldDelta)} · 군량 {formatNumber(contract.terms.foodDelta)} · {contract.terms.durationMonths}개월{contract.terms.cedeCityId === undefined ? "" : ` · 할양 ${state.cities[contract.terms.cedeCityId]?.name}`}</span>
          </div>
          <div className="support-contract-actions">
            {canRespond ? <>
              <button type="button" className="secondary-button small" disabled={disabled}
                onClick={() => apply({ type: "respondDiplomaticContract", contractId: contract.contractId, response: "accept", expectedRevision: contract.revision })}>수락</button>
              {evalResult.counterTerms !== undefined && contract.counterCount < 2 && <button type="button" className="quiet-button small" disabled={disabled}
                onClick={() => apply({ type: "respondDiplomaticContract", contractId: contract.contractId, response: "counter", expectedRevision: contract.revision, ...(evalResult.counterTerms === undefined ? {} : { counterTerms: evalResult.counterTerms }) })}>역제안</button>}
              <button type="button" className="quiet-button small" disabled={disabled}
                onClick={() => apply({ type: "respondDiplomaticContract", contractId: contract.contractId, response: "reject", expectedRevision: contract.revision })}>거절</button>
            </> : <button type="button" className="quiet-button small" disabled={disabled}
              onClick={() => apply({ type: "respondDiplomaticContract", contractId: contract.contractId, response: "withdraw", expectedRevision: contract.revision })}>철회</button>}
          </div>
        </li>;
      })}
    </ul>}
  </section>;
}
