import { equalJson } from "../../core/src/equal-json.js";
import type { JSX } from "preact";
import { advisorActive } from "../../core/src/advisor-court.js";
import { AdvisorCourt, AdvisorDecisionDialog, AdvisorDelegationCard } from "./AdvisorCourt.js";
import { cityActionCost, cityActionError, cityActionPoints, diminishingImprovementGain, trainingCost, trainingGain } from "../../core/src/city-actions.js";
import { diplomacyReasonTags } from "../../core/src/diplomacy.js";
import { cityAdministrativeEfficiency, foodStorageCapacity } from "../../core/src/economy.js";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import type { BattleId, BattleState, BattleSummary, CampaignDifficulty, City, CityAction, CityId, DomainEvent, FactionId, GameCommand, DomainError, GameState, General, GeneralId, HexCoordinate } from "../../core/src/model.js";
import { coordinateKey, findVictoryObjective, hexDistance, isTacticalOutpost } from "../../core/src/battle-map.js";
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
  isPlayerInvolvedBattleSummary,
  listBattleTargets,
  type BattleTargetAction,
  estimateFormationRetreat,
  estimateMarchFoodCost,
  estimateCityImprovementIncomeChange,
  previewNegotiation,
  estimateGeneralRecruitmentSuccessChance,
  estimateGeneralSearchSuccessChance,
  estimatePrisonerRecruitChance,
  listLegalCommands,
  listRecruitableTroopCounts,
  maximumMarchTroops,
  summarizeBattleEnd,
} from "../../core/src/game.js";
import { CITY_GARRISON_CAP, FORMATION_ROUND_LIMIT, assessBattleAttrition, availableMarchTroops, planMarchCommitment, siegeConcentrationEnabled } from "../../core/src/siege-concentration.js";
import { compactReplay, replayStepOptions, siegeRulesActive, type ReplayDocument } from "../../core/src/replay.js";
import { formatAbsoluteMonth, latestMonthOutcome, recentCampaignHistory, summarizeDomainEvent, summarizeEventChoice, summarizeResolvedBattle } from "./history.js";
import { appearedThisMonth, availableFreeGenerals, campaignAdvisor, cityAdvice, preferredBattleAttack, tacticalAdvice, type Advice } from "./advice.js";
import { findVulnerableFronts } from "./frontline.js";
import type { CampaignAsset } from "../../data/src/catalog.js";
import { campaignCatalog, campaignName, defaultCampaign, recommendedFaction } from "./campaigns.js";
import { PresentationOptions, SpeedPicker } from "./PresentationOptions.js";
import { allottedTurnDelay, automaticTurnInterval, CampaignAudio, commandSound, deriveManualDomesticHighlight, describeTurnBeat, eventMapCity, extractCombatAnimation, extractDomesticTurnSteps, extractEventSfxCues, loadPresentationSettings, mapImpact, savePresentationSettings,
  selectBgmSlot, stepTurnSpeed, TurnPacer, type ActiveTrackSnapshot, type CombatAnimationEffect, type DomesticTurnStep, type MapImpact, type PresentationSettings, type TurnBeat, type TurnSpeed } from "./presentation.js";
import { CampaignHelp } from "./CampaignHelp.js";
import { CampaignIntroduction } from "./CampaignIntroduction.js";
import { CampaignTitle, difficultyLabels } from "./CampaignTitle.js";
import { RealmFronts } from "./RealmFronts.js";
import { StrategyBriefing } from "./StrategyBriefing.js";
import { RecruitmentPanel } from "./RecruitmentPanel.js";
import { BattleDeployment, battlefieldLabels } from "./BattleDeployment.js";
import { battleTerrainDetails, battleTerrainName, battleUnitStatus, CombatEffectOverlay, FireMark, TerrainMark } from "./BattleMarkers.js";
import { BattleSummaryModal } from "./BattleSummaryModal.js";
import { attritionRuleCopy, formatAttrition } from "./battle-rules-copy.js";
import {
  advanceBrowserCommand,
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
import type { BrowserCommandBoundary, BrowserGameSession, BrowserSessionPersistence, ManualSaveSlotId, ManualSaveSummary, SavedGameRecord } from "./session.js";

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

interface FireImpact {
  readonly sessionId: string;
  readonly battleId: BattleId;
  readonly position: HexCoordinate;
  readonly casualties: number;
}
type ViewMode = "map" | "people" | "diplomacy" | "fronts";
type PageMode = "game" | "audit";

function formatNumber(value: number): string {
  return new Intl.NumberFormat("ko-KR").format(value);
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

function commandIsAvailable(commands: readonly GameCommand[], command: GameCommand): boolean {
  return commands.some((candidate) => candidate.type === command.type && equalJson(candidate, command));
}

function cityActionCityId(command: GameCommand): CityId | null {
  switch (command.type) {
    case "developCity":
    case "trainTroops":
    case "improveCityCommerce":
    case "improveCityIrrigation":
    case "recruitTroops":
    case "searchGeneral":
    case "recruitGeneral":
      return command.cityId;
    case "march":
    case "transportTroops":
    case "moveGeneral":
      return command.sourceCityId;
    default:
      return null;
  }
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

function commandErrorLabel(error: DomainError | null): string | undefined {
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
    case "development-at-maximum": return "개발도가 최대입니다.";
    case "city-stat-at-maximum": return error.stat === "commerce" ? "상업이 최대입니다." : "치수가 최대입니다.";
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

function labelForCommand(command: GameCommand): string {
  switch (command.type) {
    case "assignAdvisor": return "책사 임명";
    case "dismissAdvisor": return "책사 해임";
    case "advisorDecision": return "국운 결재";
    case "proposeAdvisorDecision": return "국운 결재 요청";
    case "delegateRemaining": return "남은 행동력 위임";
    case "delegateBattle": return "남은 전투 위임";
    case "setBattleControl": return command.control === "automatic" ? "전투 자동 해결" : "직접 지휘";
    case "shootBattleUnit": return "원거리 공격";
    case "moveGeneral": return "장수 이동";
    case "declareHostility": return "선전포고";
    case "setCitiesDelegation": return "일괄 위임";
    case "developCity": return "도시 개발";
    case "improveCityCommerce": return "상업 확충";
    case "improveCityIrrigation": return "치수 정비";
    case "trainTroops": return "군사 훈련";
    case "recruitTroops": return `${formatNumber(command.count)}명 징병`;
    case "transportTroops": return "병력 수송";
    case "setCityDelegation": return "도시 위임 설정";
    case "searchGeneral": return "장수 탐색";
    case "recruitGeneral": return "장수 등용";
    case "negotiate": return command.objective === "truce" ? "휴전 교섭" : "동맹 교섭";
    case "breakAlliance": return "동맹 해제";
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
    advisorDecisionProposed: "국운 결재 요청",
    advisorDecisionResolved: "국운 결재",
    quarterlyBriefed: "분기 보고",
    capitalRelocated: "본거지 이동",
    factionEliminated: "세력 멸망",
    generalMoved: "장수 이동",
    hostilityDeclared: "선전포고",
    battleDelegated: "전투 위임",
    battleDeploymentConfirmed: "편성 확정",
    cityDevelopmentImproved: "개발 완료",
    cityCommerceImproved: "상업 확충",
    cityIrrigationImproved: "치수 정비",
    troopsRecruited: "병력 모집",
    troopsTrained: "군사 훈련",
    troopsTransported: "병력 수송",
    delegationChanged: "위임 변경",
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

function labelForEvent(type: DomainEvent["type"]): string {
  return eventLabels[type];
}

function axialCenter(position: HexCoordinate): { readonly x: number; readonly y: number } {
  return { x: 52 + position.q * 88 + position.r * 44, y: 52 + position.r * 76 };
}

const hexPoints = Array.from({ length: 6 }, (_, index) => {
  const angle = (Math.PI / 3) * index - Math.PI / 6;
  return `${Math.cos(angle) * 49},${Math.sin(angle) * 49}`;
}).join(" ");

function eventDetail(state: GameState) {
  if (state.pendingEventId === null) return undefined;
  return state.events.find((candidate) => candidate.id === state.pendingEventId);
}

function MonthCloseResumeNotice({ onResume, busy, manualDefenseEnabled, onToggleManualDefense }: {
  onResume: () => void;
  busy: boolean;
  manualDefenseEnabled: boolean;
  onToggleManualDefense: (enabled: boolean) => void;
}) {
  return <div className="context-content month-close-resume" data-testid="month-close-resume" data-state={busy ? "running" : "paused"}>
    <h3>{busy ? "월 마감 진행 중" : "월 마감 이어가기"}</h3>
    <p>마지막으로 저장된 명령 다음부터 남은 상대 행동과 월간 결산을 진행합니다.</p>
    {!busy && <><label className="manual-defense-toggle month-resume-defense-toggle">
      <input type="checkbox" checked={manualDefenseEnabled} onChange={(event) => onToggleManualDefense(event.currentTarget.checked)} />
      <span>남은 수비전도 직접 지휘</span>
    </label>
    <button type="button" className="turn-button" onClick={onResume} data-testid="resume-month-close">월 마감 이어가기</button></>}
  </div>;
}

interface PendingBattleSummary {
  readonly summary: BattleSummary;
  readonly battleSnapshot: BattleState | null;
  readonly shouldResumeMonthClose: boolean;
}

export function App() {
  const [session, setSession] = useState<BrowserGameSession | null>(null);
  const [choosing, setChoosing] = useState(defaultCampaign);
  const [showTitle, setShowTitle] = useState(true);
  const [helpOpen, setHelpOpen] = useState(false);
  const [presentationOpen, setPresentationOpen] = useState(false);
  const [settings, setSettings] = useState(loadPresentationSettings);
  const [audio] = useState(() => new CampaignAudio());
  const [activeTrack, setActiveTrack] = useState<ActiveTrackSnapshot | null>(() => audio.getTrackSnapshot());
  const [pacer] = useState(() => new TurnPacer());
  const settingsRef = useRef(settings);
  const [turnBeat, setTurnBeat] = useState<TurnBeat | null>(null);
  const [fireImpact, setFireImpact] = useState<FireImpact | null>(null);
  const [combatFx, setCombatFx] = useState<CombatAnimationEffect | null>(null);
  const combatFxSeqRef = useRef(0);
  const combatFxTimerRef = useRef<number | null>(null);
  const [pendingBattleSummary, setPendingBattleSummary] = useState<PendingBattleSummary | null>(null);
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
  const [viewMode, setViewMode] = useState<ViewMode>("map");
  const [pageMode, setPageMode] = useState<PageMode>("game");
  const [reviewReplay, setReviewReplay] = useState<ReplayDocument | null>(null);
  const auditFromTitle = useRef(false);
  const [replayStep, setReplayStep] = useState(0);
  const [savedReplay, setSavedReplay] = useState<ReplayDocument | null>(null);
  const [completedReplay, setCompletedReplay] = useState<ReplayDocument | null>(null);
  const [confirmNewGame, setConfirmNewGame] = useState(false);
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
    setPendingBattleSummary(null);
    setCombatFx(null);
    activeSessionIdRef.current = restored.persistence.sessionId;
    activeCommitIdRef.current = restored.commitId;
    resumeOnLoad.current = play;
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
    setViewMode("map");
    setReviewReplay(null);
    setPageMode("game");
    setShowTitle(!play);
  };

  const beginGame = async (campaign = choosing, factionId = selectedFactionId, nextSeed = seed) => {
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
      const candidate = await createBrowserSession(campaign.scenario, campaign.source, validSeed, factionId, persistence, difficulty);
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
  const visibleBattle = displayedState?.phase === "battle" && (displayedState.battle?.attackerFactionId === displayedState.playerFactionId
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
      "troopsTrained",
      "troopsRecruited",
      "troopsTransported",
      "generalMoved",
      "generalRecruited",
      "diplomacySucceeded",
      "battleStarted",
      "cityCaptured",
    ]);
    const entries: string[] = [];
    for (let index = replay.domainEvents.length - 1; index >= 0 && entries.length < 4; index -= 1) {
      const entry = replay.domainEvents[index]!;
      const { event: item } = entry;
      if (!relevantTypes.has(item.type)) continue;
      const isPlayerEvent = ("factionId" in item && item.factionId === playerId)
        || ("newFactionId" in item && item.newFactionId === playerId)
        || ("attackerFactionId" in item && item.attackerFactionId === playerId);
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
    let opponentsShown = command?.type === "endTurn";
    if (opponentsShown) {
      setTurnBeat({ factionId: undefined, group: "strategy", label: "다른 세력 차례를 준비합니다",
        duration: 0, cityIds: [], generalIds: [], sound: null });
    }
    const actions = advanceBrowserCommand(session, command, options);
    let step = actions.next();
    let current = session;
    const events: DomainEvent[] = [];
    let pendingSave: SavedGameRecord | null = null;

    const showCommittedProgress = () => {
      if (pendingSave === null) return;
      activeCommitIdRef.current = current.commitId;
      setSession(current);
      if (current.state.phase === "ended") setCompletedReplay(compactReplay(current.replay));
      setSaveStatus({ kind: "saved", checkpoint: checkpointFromRecord(pendingSave) });
      pendingSave = null;
    };

    const run = async () => {
      if (isApplyingRef.current) return;
      isApplyingRef.current = true;
      setIsApplying(true);
      setSaveFailureDialogOpen(false);
      try {
        while (!step.done) {
          const boundary: BrowserCommandBoundary = step.value;
          const candidate = { ...boundary.session, persistence: current.persistence };
          const save = await persistBrowserSession(candidate);
          if (activeSessionIdRef.current !== candidate.persistence.sessionId) return;
          if (save.status === "conflict") {
            showCommittedProgress();
            retrySaveRef.current = null;
            recoverySessionRef.current = candidate;
            saveConflictRef.current = true;
            setSaveStatus({ kind: "conflict", latest: save.latest === null ? null : checkpointFromRecord(save.latest) });
            setNotice("다른 탭의 최신 저장을 확인했습니다. 최신 진행을 다시 열 수 있습니다.");
            return;
          }
          if (save.status === "failed") {
            showCommittedProgress();
            retrySaveRef.current = () => void run();
            recoverySessionRef.current = candidate;
            setSaveStatus({ kind: "failed", reason: save.reason, lastSaved: save.lastSaved === null ? null : checkpointFromRecord(save.lastSaved) });
            setSaveFailureDialogOpen(true);
            setNotice("자동 저장을 완료하지 못했습니다. 마지막 확정 지점에서 다시 저장할 수 있습니다.");
            return;
          }
          retrySaveRef.current = null;
          recoverySessionRef.current = null;
          const before = current.state;
          current = {
            ...candidate,
            persistence: { ...candidate.persistence, revision: save.record.revision, allowReplacement: false },
          };
          events.push(...boundary.events);
          if (boundary.automatic && before.campaignRules.advisorCourt !== undefined) {
            const pulses = advisorActionPulses(before.playerFactionId, boundary.events);
            if (pulses.size > 0) setAdvisorPulses(pulses);
          }
          const fire = boundary.events.find((event) => event.type === "battleTacticResolved" && event.tactic === "fire" && event.success);
          if (fire?.type === "battleTacticResolved" && fire.targetGeneralId !== null && before.battle?.id === current.state.battle?.id) {
            const position = before.battle?.units[fire.targetGeneralId]?.position;
            if (position !== undefined) setFireImpact({ sessionId: current.persistence.sessionId, battleId: fire.battleId, position, casualties: fire.casualties });
          }
          const fx = extractCombatAnimation(
            current.persistence.sessionId,
            before,
            boundary.events,
            settingsRef.current.speed,
            settingsRef.current.reducedMotion,
            `fx-${++combatFxSeqRef.current}`,
          );
          if (fx !== null) {
            setCombatFx(fx);
            if (combatFxTimerRef.current !== null) window.clearTimeout(combatFxTimerRef.current);
            combatFxTimerRef.current = window.setTimeout(() => setCombatFx(null), fx.durationMs + 40);
          }
          const resolvedSummary = summarizeBattleEnd(before, current.state, boundary.events);
          const playerBattleSummary = resolvedSummary !== null
            && isPlayerInvolvedBattleSummary(resolvedSummary, current.state.playerFactionId)
            && current.state.phase !== "ended"
            ? resolvedSummary
            : null;
          pendingSave = save.record;
          showCommittedProgress();
          const domesticSteps = boundary.outcome.ok
            ? extractDomesticTurnSteps(boundary.command, before, current.state, boundary.events)
            : [];
          if (boundary.automatic) {
            if (!opponentsShown) {
              opponentsShown = true;
            }
            const beat = describeTurnBeat(boundary.command, before, boundary.events);
            setTurnBeat(beat);
            const eventCues = extractEventSfxCues(boundary.events, before.playerFactionId);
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
              }
            } else {
              setActiveDomesticStep(null);
              await pacer.wait(delay, () => settingsRef.current);
            }
          } else if (boundary.command.type !== "endTurn" && boundary.outcome.ok) {
            const eventCues = extractEventSfxCues(boundary.events, before.playerFactionId);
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
          if (playerBattleSummary !== null) {
            const resultCues = extractEventSfxCues(boundary.events, before.playerFactionId);
            const closingCue = resultCues.find((cue) => cue === "city-captured" || cue === "city-lost")
              ?? resultCues.find((cue) => cue === "battle-victory" || cue === "battle-defeat");
            if (closingCue !== undefined) audio.play(closingCue);
            setAutoPlaying(false);
            setPendingBattleSummary({
              summary: playerBattleSummary,
              battleSnapshot: before.battle,
              shouldResumeMonthClose: current.monthProgress !== null,
            });
            break;
          }
          if (boundary.events.some((event) => event.type === "eventTriggered" || event.type === "quarterlyBriefed") && !cues.has("event")) {
            cues.add("event");
            audio.play("event");
          }
          step = actions.next();
        }
        showCommittedProgress();
        const error = step.done ? step.value : null;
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
          : command === null ? "중단된 진행을 이어갔습니다." : `${labelForCommand(command)} 명령을 실행했습니다.`);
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
      if (autoControlsAvailable && event.code === "Space" && !target?.closest("button, [role=button]")) {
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
    auditFromTitle.current = showTitle;
    setReviewReplay(review);
    setReplayStep(Math.max(0, review.snapshots.length - 1));
    setShowTitle(false);
    setPageMode("audit");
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
    setShowTitle(true);
  };

  const startNewGame = () => {
    if (isApplyingRef.current) return;
    if (session !== null) {
      newGameDialogReturnFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      setConfirmNewGame(true);
    } else {
      void beginGame();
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

  const backgroundInactive = introductionOpen || advisorDecision != null || isEventDialogOpen || isSaveDialogOpen || confirmNewGame || isCampaignOutcomeOpen || activeBattleSummary !== null;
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
    setPageMode("game");
    setReviewReplay(null);
    if (auditFromTitle.current) setShowTitle(true);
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
                    <button type="button" role="tab" aria-selected={pageMode === "game" && !visibleBattle && viewMode === "map"} aria-label={visibleBattle && viewMode === "map" ? "지도 · 전투 종료 후 표시" : undefined} className={pageMode === "game" && !visibleBattle && viewMode === "map" ? "selected" : ""} data-state={visibleBattle && viewMode === "map" ? "after-battle" : undefined} onClick={() => { setPageMode("game"); setViewMode("map"); }} data-testid="view-map">지도</button>
                    <button type="button" role="tab" aria-selected={pageMode === "game" && !visibleBattle && viewMode === "people"} aria-label={visibleBattle && viewMode === "people" ? "장수 · 전투 종료 후 표시" : undefined} className={pageMode === "game" && !visibleBattle && viewMode === "people" ? "selected" : ""} data-state={visibleBattle && viewMode === "people" ? "after-battle" : undefined} onClick={() => { setPageMode("game"); setViewMode("people"); if (!visibleBattle) window.requestAnimationFrame(() => generalCommandsRef.current?.focus()); }} data-testid="view-people">장수</button>
                    {state?.campaignRules.strategy === "realm" && <button type="button" role="tab" aria-selected={viewMode === "fronts" && state.phase !== "battle"}
                      className={viewMode === "fronts" && state.phase !== "battle" ? "selected" : ""} onClick={() => setViewMode("fronts")} data-testid="view-fronts" title="국경·보급 현황">전황</button>}
                    <button type="button" role="tab" aria-selected={pageMode === "game" && !visibleBattle && viewMode === "diplomacy"} aria-label={visibleBattle && viewMode === "diplomacy" ? "외교 · 전투 종료 후 표시" : undefined} className={pageMode === "game" && !visibleBattle && viewMode === "diplomacy" ? "selected" : ""} data-state={visibleBattle && viewMode === "diplomacy" ? "after-battle" : undefined} onClick={() => { setPageMode("game"); setViewMode("diplomacy"); }} data-testid="view-diplomacy">외교</button>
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
          <div className="map-stage" data-testid="main-viewport" data-state={state?.phase ?? "loading"}>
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
          {courtEnabled && displayedState?.phase === "strategy" && <AdvisorCourt state={state!} disabled={monthClosePending || isApplying || advisorDecision != null || saveStatus.kind === "conflict"} apply={apply} candidateRef={advisorCandidateRef} />}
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
                  ? <PeopleInspector state={state} cityId={selectedCity?.id} generalId={selectedGeneralId} legal={legalCommands} apply={apply}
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
            <span>금 {formatSigned(monthOutcome.goldChange)} (정산 수입 +{formatNumber(monthOutcome.goldIncome)}) · 군량 순증 {formatSigned(monthOutcome.foodChange)} (수입 +{formatNumber(monthOutcome.foodIncome)} · 유지비 −{formatNumber(monthOutcome.maintenance)}{monthOutcome.spoiledFood > 0 && ` · 부패 −${formatNumber(monthOutcome.spoiledFood)}`})</span>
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
          <button className="quiet-button small" type="button" onClick={() => session && openAudit(session.replay)} disabled={!session} data-testid="open-replay">리플레이 보기</button>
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
                <span className="event-type">{labelForEvent(event.type)}</span>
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
          isInactive={confirmNewGame || isSaveDialogOpen}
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
              <button type="button" className="turn-button" onClick={() => void beginGame()}>새 게임 시작</button>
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
              <button type="button" className="turn-button" onClick={() => void beginGame()}>새 게임 시작</button>
            </div>
          </section>
        </div>
      )}
      {helpOpen && <CampaignHelp onClose={() => setHelpOpen(false)} />}
      {presentationOpen && <PresentationOptions settings={settings} activeTrack={activeTrack} onPreview={() => { audio.unlock(); audio.play("decision-request"); }} onChange={changeSettings} onClose={() => setPresentationOpen(false)} />}
    </div>
  );
}

function LoadingState() {
  return <div className="loading-state"><span className="loading-orb" /><p>시나리오 상태를 불러오는 중</p></div>;
}

const mapImpactBadges: Record<MapImpact, { glyph: string; label: string }> = {
  event: { glyph: "!", label: "사건" },
  diplomacy: { glyph: "交", label: "교섭" },
  battle: { glyph: "戰", label: "전투" },
};

function advisorActionPulses(factionId: FactionId, events: readonly DomainEvent[]): ReadonlyMap<CityId, string> {
  const pulses = new Map<CityId, string>();
  for (const event of events) {
    if (!("factionId" in event) || event.factionId !== factionId) continue;
    switch (event.type) {
      case "troopsTrained": pulses.set(event.cityId, `훈련 +${event.newTraining - event.previousTraining}`); break;
      case "troopsRecruited": pulses.set(event.cityId, `징병 +${formatNumber(event.count)}`); break;
      case "cityDevelopmentImproved": if (!pulses.has(event.cityId)) pulses.set(event.cityId, "개발"); break;
      case "cityCommerceImproved": if (!pulses.has(event.cityId)) pulses.set(event.cityId, "상업"); break;
      case "cityIrrigationImproved": if (!pulses.has(event.cityId)) pulses.set(event.cityId, "치수"); break;
    }
  }
  return pulses;
}

function useMapLabels(viewBox: string) {
  const ref = useRef<SVGSVGElement>(null);
  useLayoutEffect(() => {
    const svg = ref.current;
    if (svg === null) return;
    const measure = () => {
      const scale = svg.getScreenCTM()?.a ?? 0;
      if (scale <= 0) return;
      svg.style.setProperty("--map-label-min", `${11 / scale}px`);
      svg.dataset.compactLabels = String(scale < 0.75);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(svg);
    return () => observer.disconnect();
  }, [viewBox]);
  return ref;
}

function StrategicMap({ campaign, state, activeFactionId, selectedCityId, onSelect, highlights, recruits, advisorPulses, activeDomesticStep }: {
  activeDomesticStep: DomesticTurnStep | null;
  advisorPulses: ReadonlyMap<CityId, string> | null;
  highlights: ReadonlyMap<CityId, MapImpact>;
  recruits: readonly General[];
  campaign: CampaignAsset;
  state: GameState;
  activeFactionId: FactionId;
  selectedCityId: CityId | undefined;
  onSelect: (cityId: CityId) => void;
}) {
  const [query, setQuery] = useState("");
  const [zoom, setZoom] = useState(1);
  const cities = Object.values(state.cities);
  const { width, height, cities: layout } = campaign.map;
  const positions = new Map(layout.map((city) => [city.id, city]));
  const legacyConnections = cities.flatMap((city) => city.adjacentCityIds
    .filter((neighborId) => city.id < neighborId)
    .map((neighborId) => ({ a: city.id, b: neighborId, terrain: "plain" })));
  const roads = campaign.world ? campaign.roads : legacyConnections;
  const legal = useMemo(() => listLegalCommands(state, state.playerFactionId), [state]);
  const filter = query.trim().toLocaleLowerCase("ko");
  const matches = cities.filter((city) => [
    city.name, positions.get(city.id)?.region, state.factions[city.factionId]?.name,
  ].some((label) => label?.toLocaleLowerCase("ko").includes(filter)))
    .sort((left, right) => left.name.localeCompare(right.name, "ko"));
  const nodeRadius = campaign.world ? 13 : 26;
  const focus = positions.get((state.phase === "event" ? highlights.keys().next().value ?? selectedCityId : selectedCityId) ?? "");
  const viewWidth = width / zoom;
  const viewHeight = height / zoom;
  const viewLeft = Math.max(0, Math.min(width - viewWidth, (focus?.x ?? width / 2) - viewWidth / 2));
  const viewTop = Math.max(0, Math.min(height - viewHeight, (focus?.y ?? height / 2) - viewHeight / 2));
  const viewBox = `${viewLeft} ${viewTop} ${viewWidth} ${viewHeight}`;
  const mapRef = useMapLabels(viewBox);
  return (
    <div className={`strategic-map-wrap${campaign.world ? " world-map-wrap" : ""}`} data-testid="strategic-map" data-state={state.phase}>
      {campaign.world
        ? <div className="world-map-tools">
          <input type="search" aria-label="도시 검색" placeholder="도시·권역·세력 검색" value={query}
            data-testid="city-search" onInput={(event) => setQuery(event.currentTarget.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && matches.length > 0) { event.preventDefault(); onSelect(matches[0]!.id); }
            }} />
          <select aria-label="도시 목록" data-testid="city-search-results" value={selectedCityId !== undefined && matches.some(({ id }) => id === selectedCityId) ? selectedCityId : ""}
            onChange={(event) => { if (event.currentTarget.value !== "") onSelect(event.currentTarget.value as CityId); }}>
            <option value="" disabled>{matches.length === 0 ? "검색 결과 없음" : `도시 선택 · ${matches.length}곳`}</option>
            {matches.map((city) => <option key={city.id} value={city.id}>{city.name} · {state.factions[city.factionId]?.name}</option>)}
          </select>
          <div className="map-zoom" aria-label="지도 확대">
            <button type="button" className="quiet-button small" disabled={zoom === 1} onClick={() => setZoom(1)}>전역</button>
            <button type="button" className="quiet-button small" disabled={zoom === 1.75} onClick={() => setZoom(1.75)}>선택 도시 확대</button>
          </div>
          <span>{cities.length}도시 · {roads.length}연결로</span>
        </div>
        : <div className="map-caption"><span>허창에서 관도까지</span><span>도시 {cities.length} · 연결로 {roads.length}</span></div>}
      <svg className="strategic-map" ref={mapRef} viewBox={viewBox} role="group" aria-label={`${campaignName(campaign)} 전략 지도`}>
        <defs>
          <pattern id="map-dots" width="26" height="26" patternUnits="userSpaceOnUse"><circle cx="1" cy="1" r="1" fill="#8f927e" opacity="0.16" /></pattern>
          <linearGradient id="map-wash" x1="0" x2="1" y1="0" y2="1"><stop offset="0" stop-color="#c2ab80" stop-opacity="0.10" /><stop offset="1" stop-color="#283d42" stop-opacity="0.08" /></linearGradient>
        </defs>
        <rect width={width} height={height} fill="#233137" />
        <rect width={width} height={height} fill="url(#map-wash)" />
        <rect width={width} height={height} fill="url(#map-dots)" />
        {campaign.world
          ? <>
              <path d="M113 297 C208 185 329 245 401 307 S475 391 537 333 S630 251 696 267 S827 311 931 256 S1102 231 1180 249" className="river-stroke" />
              <path d="M112 618 C204 673 297 609 385 621 S484 651 547 623 S657 587 718 611 S843 692 925 631 S1090 585 1179 614" className="river-stroke" />
              <path d="M57 430 C218 367 271 460 422 440 S493 452 544 511" className="map-contour" />
              <text x="760" y="123" className="map-region">하북</text>
              <text x="127" y="166" className="map-region">서북</text>
              <text x="167" y="683" className="map-region">파촉</text>
              <text x="423" y="723" className="map-region">형주</text>
              <text x="947" y="797" className="map-region">강동</text>
            </>
          : <>
              <path d="M20 420 C180 315 210 525 370 428 S610 485 880 310" className="river-stroke" />
              <path d="M36 98 C195 160 245 34 395 96 S660 190 850 76" className="map-contour" />
              <text x="49" y="65" className="map-region">하남</text>
              <text x="740" y="540" className="map-region">기주 · 예주</text>
            </>}
        {roads.map(({ a, b, terrain }) => {
          const from = positions.get(a);
          const to = positions.get(b);
          if (from === undefined || to === undefined) return null;
          return <line key={`${a}-${b}`} x1={from.x} y1={from.y} x2={to.x} y2={to.y} className={`route-line road-${terrain}`} />;
        })}
        {cities.map((city) => {
          const position = positions.get(city.id);
          if (position === undefined) return null;
          const faction = state.factions[city.factionId];
          const selected = city.id === selectedCityId;
          const orderPulse = advisorPulses?.get(city.id);
          const impact = highlights.get(city.id);
          const badge = impact === undefined ? undefined : mapImpactBadges[impact];
          const active = city.factionId === activeFactionId;
          const here = recruits.filter((general) => general.cityId === city.id);
          const arrivals = here.some((general) => appearedThisMonth(state, general));
          const recruitmentState = arrivals ? "new" : here.length > 0 ? "available" : undefined;
          const actionAvailable = legal.some((command) => cityActionCityId(command) === city.id);
          const status = city.actedThisTurn ? "acted" : city.delegationPolicy !== null ? "delegated" : actionAvailable ? "actionable" : "idle";
          const statusLabel = status === "acted" ? "이번 달 행동 완료" : status === "delegated" ? "위임, 월 마감 때 행동" : status === "actionable" ? "이번 달 행동 가능" : "지금 직접 행동할 수 없음";
          const capital = (state.campaignRules.strategy === "realm" ? faction?.capitalCityId : campaign.capitals[city.factionId]) === city.id;
          const radius = capital ? nodeRadius + 4 : nodeRadius;
          const isTurnActive = activeDomesticStep?.cityId === city.id;
          const floatingBadgeText = isTurnActive && activeDomesticStep !== null
            ? `${city.name} · ${activeDomesticStep.badgeSummary}`
            : null;
          const badgeScale = campaign.world ? 1.55 : 1;
          const badgeWidth = floatingBadgeText === null ? 0 : Math.max(96, floatingBadgeText.length * 10 + 20) * badgeScale;
          const badgeHeight = 22 * badgeScale;
          return <g key={city.id} className="city-node" transform={`translate(${position.x} ${position.y})`} role="button" tabindex={0} aria-pressed={selected}
            aria-label={`${city.name}, ${faction?.name ?? "중립"}, ${active ? "현재 차례, " : ""}${capital ? "본거지, " : ""}${badge === undefined ? "" : `${badge.label}, `}${here.length === 0 ? "" : `재야 인재 ${here.length}명, `}${statusLabel}, 병력 ${formatNumber(city.troops)}`}
            data-testid={`city-node-${city.id}`} data-state={status} data-turn-active={isTurnActive ? "true" : undefined} data-emphasis={isTurnActive || selected || impact !== undefined || arrivals || orderPulse !== undefined ? "highlighted" : active ? "active" : "dimmed"}
            data-impact={impact} data-recruitment={recruitmentState} onClick={() => onSelect(city.id)}
            onKeyDown={(event) => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); onSelect(city.id); } }}>
              <circle r={radius + 9} className="selected-ring" />
              {isTurnActive && <circle r={radius + 14} className="turn-spotlight-ring" />}
              <circle r={radius + 7} className="city-halo" fill={faction?.color ?? "#68746e"} />
              <circle r={radius} className="city-core" fill={faction?.color ?? "#68746e"} />
              <circle r={radius - 4} className="city-inner" />
              {capital && <path className="capital-mark" d="M-12 7V-7l6 4 6-6 6 6 6-4V7Z" aria-hidden="true" />}
              {city.actedThisTurn && !capital && <path d="M-7 -1 L-2 5 L9 -8" className="acted-mark" />}
              {badge !== undefined && <g className="map-impact-badge" transform={`translate(${radius + 6} ${-radius - 6})`} aria-hidden="true" data-testid={`city-impact-${city.id}`} data-state={impact}>
                <circle r="12" /><text y=".35em">{badge.glyph}</text>
              </g>}
              {recruitmentState !== undefined && <g className="map-impact-badge map-recruit-badge" transform={`translate(${-radius - 7} ${-radius - 7})`}
                aria-hidden="true" data-testid={`city-recruits-${city.id}`} data-state={recruitmentState}>
                <circle r="12" /><text y=".35em">人</text>
              </g>}
              {orderPulse !== undefined && !isTurnActive && <g className="advisor-order-pulse" data-testid={`advisor-order-${city.id}`} data-state="active">
                <circle r={radius + 5} /><text y={-radius - 10}>{orderPulse}</text>
              </g>}
              {floatingBadgeText !== null && activeDomesticStep !== null && (
                <g
                  className={`domestic-floating-badge mode-${activeDomesticStep.actorMode}`}
                  transform={`translate(0 ${-radius - 18 * badgeScale})`}
                  data-testid="domestic-floating-badge"
                  data-city-id={city.id}
                  aria-hidden="true"
                >
                  <rect
                    x={-badgeWidth / 2}
                    y={-badgeHeight / 2}
                    width={badgeWidth}
                    height={badgeHeight}
                    rx={badgeHeight / 2}
                  />
                  <text y=".35em" fontSize={12 * badgeScale}>{floatingBadgeText}</text>
                </g>
              )}
              <text y={radius + (campaign.world ? 25 : 22)} className="city-label">{city.name}</text>
              {(!campaign.world || selected) && <text y={radius + (campaign.world ? 46 : 39)} className="city-troops">{formatNumber(city.troops)}</text>}
            </g>;
        })}
      </svg>
      {!campaign.world && <div className="map-note"><span className="note-glyph">✦</span>도시를 선택하면 내정·장수·출진 명령이 열립니다.</div>}
    </div>
  );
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

function PeopleInspector({ state, cityId, generalId, legal, apply, disabled, onSelectCity, searchCityRef, delegation }: {
  state: GameState;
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

function DiplomacyInspector({ state, targetFactionId, legal, apply, delegation }: {
  state: GameState;
  targetFactionId: FactionId;
  legal: readonly GameCommand[];
  apply: (command: GameCommand) => void;
  delegation: AdvisorDelegationView | null;
}) {
  const player = state.factions[state.playerFactionId];
  const target = state.factions[targetFactionId];
  const hostility = legal.find((command) => command.type === "declareHostility" && command.targetFactionId === targetFactionId);
  const relation = state.diplomacy.find((item) => (item.factionA === state.playerFactionId && item.factionB === targetFactionId)
    || (item.factionB === state.playerFactionId && item.factionA === targetFactionId));
  const status = relation?.status ?? "neutral";
  const envoy = Object.values(state.generals).filter((general) => general.factionId === state.playerFactionId)
    .sort((left, right) => right.stats.charisma - left.stats.charisma || left.id.localeCompare(right.id))[0];
  const targetRuler = target === undefined ? undefined : state.generals[target.rulerGeneralId];
  const diplomacyUsed = player?.diplomacyUsedThisTurn ?? true;
  const truce: GameCommand | null = target === undefined ? null : { type: "negotiate", targetFactionId: target.id, objective: "truce" };
  const alliance: GameCommand | null = target === undefined ? null : { type: "negotiate", targetFactionId: target.id, objective: "alliance" };
  const breakAlliance: GameCommand | null = target === undefined ? null : { type: "breakAlliance", targetFactionId: target.id };

  const breakAllianceAvailable = breakAlliance !== null && commandIsAvailable(legal, breakAlliance) && !diplomacyUsed;
  const trucePreview = previewNegotiation(state, targetFactionId, "truce");
  const alliancePreview = previewNegotiation(state, targetFactionId, "alliance");
  const truceAvailable = truce !== null && trucePreview.available && commandIsAvailable(legal, truce);
  const allianceAvailable = alliance !== null && alliancePreview.available && commandIsAvailable(legal, alliance);
  const truceAvailability = truceAvailabilityLabel(relation);
  const relationLabel = status === "hostile" ? "적대" : status === "allied" ? "동맹" : truceAvailability === null ? "중립" : "휴전";
  const diplomacyTags = target === undefined ? [] : diplomacyReasonTags(state, state.playerFactionId, target.id);

  const negotiationLabel = (preview: ReturnType<typeof previewNegotiation>, available: boolean) => {
    if (!preview.available) return negotiationUnavailableReason(preview.error, status, truceAvailability !== null);
    if (!available) return "우리 차례에 교섭할 수 있습니다";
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
      {truceAvailability !== null && <p className="truce-status-note" data-testid="diplomacy-truce-status">{target?.name ?? "상대 세력"}와 휴전 중 · {truceAvailability}</p>}
      {delegation !== null ? (
        <AdvisorDelegationCard {...delegation} compact />
      ) : (
        <section className="diplomacy-command-feature" aria-label={`${target?.name ?? "상대 세력"} 교섭 명령`}>
          <div className="subsection-heading"><span>교섭 명령</span><small>세력당 한 달 1회 · 금 200{state.campaignRules.cityActions === "ap5" ? " · 본거지 3 AP" : ""}</small></div>
          {status === "allied"
            ? <button className="secondary-button diplomacy-action-button" type="button" disabled={!breakAllianceAvailable} onClick={() => breakAlliance && apply(breakAlliance)} data-testid="break-alliance" data-state={breakAllianceAvailable ? "ready" : "disabled"}><strong>동맹 해제</strong><small>적대 관계 복귀 · 금 200</small></button>
            : <div className="diplomacy-actions">
              <button className="secondary-button" type="button" disabled={!truceAvailable} onClick={() => truce && apply(truce)} data-testid="propose-truce" data-state={truceAvailable ? "ready" : "disabled"}><strong>휴전 제안</strong><small>{negotiationLabel(trucePreview, truceAvailable)}</small></button>
              <button className="secondary-button" type="button" disabled={!allianceAvailable} onClick={() => alliance && apply(alliance)} data-testid="propose-alliance" data-state={allianceAvailable ? "ready" : "disabled"}><strong>동맹 제안</strong><small>{negotiationLabel(alliancePreview, allianceAvailable)}</small></button>
            </div>}
          {hostility !== undefined && <button type="button" className="secondary-button diplomacy-action-button" onClick={() => apply(hostility)} data-testid="declare-hostility">
            <strong>선전포고</strong><small>적대로 전환 · 금 200</small></button>}
          {diplomacyUsed && <p className="muted-note">이번 달 외교 행동을 사용했습니다. 다음 달에 다시 교섭할 수 있습니다.</p>}
        </section>
      )}
    </div>
  );
}

function AdvisorAdvice({ advisor, advice, onAction, testId }: {
  advisor: ReturnType<typeof campaignAdvisor>;
  advice: Advice;
  onAction?: () => void;
  testId?: string;
}) {
  return <div className="advisor-advice" data-testid="advisor-advice">
    <p className="advisor-name">{advisor === undefined ? "다음 행동" : `책사 ${advisor.name} · 지력 ${advisor.stats.intellect}`}</p>
    {onAction === undefined ? <strong>{advice.action}</strong>
      : <button className="month-recommendation" type="button" onClick={onAction} data-testid={testId}><strong>{advice.action}</strong><span aria-hidden="true">↗</span></button>}
    <p>{advice.detail}</p>
  </div>;
}

function CityInspector({ state, cityId, onSelectCity, recruits, onRecruit, firstCommand, remainingDirectCityCount, nextActionCity, nextOtherActionCity, generalId, legal, recruitCount, onRecruitCount, apply, saveReplay, downloadReplay, savedReplay, openAudit, delegation, siegeRules = true }: {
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
}) {
  const city = cityId === undefined ? undefined : state.cities[cityId];
  const owner = city === undefined ? undefined : state.factions[city.factionId];
  const isPlayerCity = city?.factionId === state.playerFactionId;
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
  const marchLegal = marchCommand !== null && marchError === null && soloMarch !== null && commandIsAvailable(legal, soloMarch);
  const terrain = city === undefined || marchTarget === undefined ? undefined
    : tactics?.roadKinds[[city.id, marchTarget.id].sort().join(":")];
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
  const transportLegal = transportCommand !== null && commandIsAvailable(legal, transportCommand);
  const transportUnavailableReason = transportLegal
    ? undefined
    : cityActionReason ?? actionPointsReason(city, "transportTroops", transportCount) ?? (transportCount === 0 ? "수송할 병력이 없거나 도착 도시가 가득 찼습니다." : "현재 수송할 수 없습니다.");
  const developmentIncome = city === undefined ? 0 : estimateCityImprovementIncomeChange(state, city.id, "development").gold;
  const commerceIncomeIncrease = city === undefined ? 0 : estimateCityImprovementIncomeChange(state, city.id, "commerce").gold;
  const irrigationIncomeIncrease = city === undefined ? 0 : estimateCityImprovementIncomeChange(state, city.id, "irrigation").food;
  const recruitableTroopCounts = city === undefined ? [] : listRecruitableTroopCounts(state, city.id);
  const effectiveRecruitCount = recruitableTroopCounts.includes(recruitCount) ? recruitCount : recruitableTroopCounts[0] ?? 0;
  const recruitCommand: GameCommand | null = city !== undefined && effectiveRecruitCount > 0
    ? { type: "recruitTroops", cityId: city.id, count: effectiveRecruitCount }
    : null;
  const recruitCommandAvailable = recruitCommand !== null && commandIsAvailable(legal, recruitCommand);
  const recruitUnavailableReason = recruitCommandAvailable
    ? undefined
    : cityActionReason ?? actionPointsReason(city, "recruitTroops") ?? recruitmentLimitReason(state, city, recruitableTroopCounts) ?? "현재 징병할 수 없습니다.";
  const showCompactFrontlineChoices = state.phase === "strategy" && isPlayerCity && cityActionReason === undefined && marchTargets.length > 0;
  const marchFeature = marchTargets.length === 0 ? null : (
    <div className={`march-command-feature ${showCompactFrontlineChoices ? "march-command-feature-compact" : ""}`} data-testid="march-feature" data-state={showCompactFrontlineChoices ? "operation-choice" : undefined}>
      <div className="subsection-heading"><span>군사 작전 · 인접 적 도시</span><small data-testid="march-availability">{marchLegal ? `${marchTargets.length}곳 작전 선택 가능` : marchUnavailableReason}</small></div>
      {marchTarget !== undefined && marchCount > 0 && marchTarget.troops > marchCount * 2 && <p className="march-risk-warning" role="status">수비 병력이 출진 병력의 두 배를 넘습니다. 출진 병력을 확인하세요.</p>}
      <div className="march-select-row">
        <label className="compact-select"><span>목표 도시</span><select value={marchTarget?.id ?? ""} onChange={(event) => setMarchTargetCityId(event.currentTarget.value as CityId)} data-testid="march-target">
          {marchTargets.map((targetCity) => <option value={targetCity.id}>{targetCity.name} · {formatNumber(targetCity.troops)}명</option>)}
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
        <span>{terrain === undefined ? "평야" : battlefieldLabels[terrain]} · 주력 {formatNumber(marchCount - share * orderedWings.length)}명</span>
        {wingOfficers.map((general) => {
          const assigned = orderedWings.some(({ id }) => id === general.id);
          return <label key={general.id}><input type="checkbox" checked={assigned}
            disabled={!assigned && orderedWings.length >= wingCapacity} onChange={(event) => {
              setWings(event.currentTarget.checked ? [...orderedWings.map(({ id }) => id), general.id] : wings.filter((id) => id !== general.id));
            }} /> {general.name}{assigned ? ` · 지원 ${formatNumber(share)}명` : " 지원"}</label>;
        })}
      </div>}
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

        <div className="city-stat-grid" data-training={city.training !== undefined}>
          <StatMeter label="개발" value={city.development} accent="cream" />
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
                <CommandTile command={{ type: "developCity", cityId: city.id }} label="개발" detail={`개발도 ${city.development} → ${Math.min(100, city.development + diminishingImprovementGain(city, city.development, cityEfficiency))} · ${developmentIncome > 0 ? `금 수입 +${formatNumber(developmentIncome)}/월` : "현재 결산 수입 변화 없음"}`} cost={`금 ${DEVELOPMENT_COST}${apCost("developCity")}`} legal={legal} unavailableReason={commandErrorLabel(validateCommand(state, { type: "developCity", cityId: city.id }))} apply={apply} />
                <CommandTile command={{ type: "improveCityCommerce", cityId: city.id }} label="상업" detail={`상업 ${city.commerce} → ${Math.min(100, city.commerce + diminishingImprovementGain(city, city.commerce, cityEfficiency))} · 금 수입 +${formatNumber(commerceIncomeIncrease)}/월`} cost={`금 ${DEVELOPMENT_COST}${apCost("improveCityCommerce")}`} legal={legal} unavailableReason={commandErrorLabel(validateCommand(state, { type: "improveCityCommerce", cityId: city.id }))} apply={apply} />
                <CommandTile command={{ type: "improveCityIrrigation", cityId: city.id }} label="치수" detail={`치수 ${city.irrigation} → ${Math.min(100, city.irrigation + diminishingImprovementGain(city, city.irrigation, cityEfficiency))} · 군량 수입 +${formatNumber(irrigationIncomeIncrease)}/월`} cost={`금 ${DEVELOPMENT_COST}${apCost("improveCityIrrigation")}`} legal={legal} unavailableReason={commandErrorLabel(validateCommand(state, { type: "improveCityIrrigation", cityId: city.id }))} apply={apply} />
                {city.training !== undefined && <CommandTile command={{ type: "trainTroops", cityId: city.id }} label="군사 훈련"
                  detail={`훈련도 ${city.training} → ${Math.min(100, city.training + trainingGain)}`} cost={`금 ${trainingCost}${apCost("trainTroops")}`}
                  legal={legal} unavailableReason={commandErrorLabel(validateCommand(state, { type: "trainTroops", cityId: city.id }))} apply={apply} />}
              </div>
              <div className="recruit-row">
                <label className="compact-select"><span>{recruitableTroopCounts.length > 0 ? `징병 최대 ${formatNumber(recruitableTroopCounts.at(-1)!)}명` : "징병 불가"}</span><select value={effectiveRecruitCount} disabled={recruitableTroopCounts.length === 0 || cityActionReason !== undefined} onChange={(event) => onRecruitCount(Number(event.currentTarget.value))} data-testid="recruit-troop-count">
                  {recruitableTroopCounts.length === 0
                    ? <option value={0}>가능한 규모 없음</option>
                    : recruitableTroopCounts.map((count) => <option value={count}>{formatNumber(count)}명</option>)}
                </select></label>
                <button className="secondary-button" type="button" disabled={!recruitCommandAvailable} onClick={() => recruitCommand && apply(recruitCommand)} data-testid="recruit-troops" data-state={recruitCommandAvailable ? "ready" : "disabled"} aria-label={recruitCommandAvailable ? `${formatNumber(effectiveRecruitCount)}명 징병` : `징병 불가 · ${recruitUnavailableReason}`}>
                  <strong>징병</strong><small>{effectiveRecruitCount > 0 ? `금 ${formatNumber(effectiveRecruitCount)} · 군량 ${formatNumber(effectiveRecruitCount * 2)}${apCost("recruitTroops")}` : "가능한 규모 없음"}</small>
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

function CommandTile({ command, label, detail, cost, legal, unavailableReason, apply }: { command: GameCommand; label: string; detail: string; cost: string; legal: readonly GameCommand[]; unavailableReason: string | undefined; apply: (command: GameCommand) => void }) {
  const enabled = commandIsAvailable(legal, command);
  return <button className="command-tile" type="button" disabled={!enabled} onClick={() => apply(command)} data-testid={`command-${command.type}`} data-state={enabled ? "ready" : "disabled"}>
      <span className="tile-symbol" aria-hidden="true">{command.type === "developCity" ? "築" : command.type === "improveCityCommerce" ? "市" : command.type === "trainTroops" ? "兵" : "水"}</span><strong>{label}</strong><small>{detail}</small><em>{cost}</em>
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

function battleSelection(state: GameState, actorId: GeneralId | null, targetId: GeneralId | null, legal: readonly GameCommand[]) {
  const units = Object.values(state.battle?.units ?? {}).filter((unit) => unit.troops > 0 && unit.morale > 0);
  const ready = legal.flatMap((command) => command.type === "waitBattleUnit"
    && state.battle?.units[command.generalId]?.factionId === state.playerFactionId ? [command.generalId] : []);
  const allies = units.filter((unit) => unit.factionId === state.playerFactionId);
  const enemies = units.filter((unit) => unit.factionId !== state.playerFactionId);
  const actor = allies.find((unit) => unit.generalId === actorId && ready.includes(unit.generalId))
    ?? allies.find((unit) => unit.generalId === ready[0]) ?? allies.find((unit) => unit.generalId === actorId) ?? allies[0];
  const attack = actor === undefined ? undefined : preferredBattleAttack(state, actor.generalId, legal);
  const target = enemies.find((unit) => unit.generalId === (targetId ?? attack?.command.targetGeneralId))
    ?? (actor === undefined ? enemies[0] : enemies.sort((left, right) =>
      hexDistance(actor.position, left.position) - hexDistance(actor.position, right.position)
      || left.generalId.localeCompare(right.generalId))[0]);
  return { units, actor, target, readyCount: ready.length };
}

const battleTargetActions: readonly { action: BattleTargetAction; label: string; testId: string; range: number }[] = [
  { action: "attackBattleUnit", label: "근접 공격", testId: "battle-attack", range: 1 },
  { action: "shootBattleUnit", label: "원거리 공격", testId: "battle-shoot", range: 2 },
  { action: "fire", label: "화계", testId: "battle-fire", range: 2 },
  { action: "confuse", label: "혼란", testId: "battle-confuse", range: 3 },
];

function battleTargetActionOf(command: GameCommand): BattleTargetAction | null {
  if (command.type === "attackBattleUnit" || command.type === "shootBattleUnit") return command.type;
  return command.type === "useBattleTactic" && command.tactic !== "rally" ? command.tactic : null;
}

function BattleMap({ advice, state, attritionEnabled, playerColor, selectedGeneralId, selectedTargetGeneralId, onSelectActor, onSelectTarget, onSelectHex, legal, highlight, fire, combatFx, targetAction, onApplyTarget, onCancelTarget }: {
  targetAction: BattleTargetAction | null;
  onApplyTarget: (command: GameCommand) => void;
  onCancelTarget: () => void;
  advice: Advice | null;
  highlight: readonly GeneralId[];
  fire: FireImpact | null;
  combatFx: CombatAnimationEffect | null;
  state: GameState;
  attritionEnabled: boolean;
  playerColor: string;
  selectedGeneralId: GeneralId | null;
  selectedTargetGeneralId: GeneralId | null;
  onSelectActor: (generalId: GeneralId) => void;
  onSelectTarget: (generalId: GeneralId) => void;
  onSelectHex: (generalId: GeneralId, destination: HexCoordinate) => void;
  legal: readonly GameCommand[];
}) {
  const [hoverTarget, setHoverTarget] = useState<GeneralId | null>(null);
  const [hoveredHex, setHoveredHex] = useState<string | null>(null);
  const [focusedHex, setFocusedHex] = useState<string | null>(null);
  const battle = state.battle;
  const viewBox = battle?.formation === undefined ? "0 0 630 408" : "0 0 892 560";
  const mapRef = useMapLabels(viewBox);
  if (battle === null) return <LoadingState />;
  const attrition = attritionEnabled && battle.formation !== undefined ? assessBattleAttrition(battle) : null;
  const { units, actor, target } = battleSelection(state, selectedGeneralId, selectedTargetGeneralId, legal);
  const unitsByHex = new Map(units.map((unit) => [coordinateKey(unit.position), unit]));
  const victoryObjective = findVictoryObjective(battle.formation);
  const objective = victoryObjective === undefined ? null : coordinateKey(victoryObjective);
  const stronghold = battle.formation?.stronghold === undefined ? null : coordinateKey(battle.formation.stronghold);
  const fortified = stronghold !== null;
  const objectiveUnit = objective === null ? undefined : unitsByHex.get(objective);
  const objectiveStatus = objectiveUnit === undefined ? "본성 비어 있음" : objectiveUnit.factionId === battle.attackerFactionId
    ? "공격군 본성 확보 중 · 수비 차례 종료까지 유지" : "수비군 본성 방어 중";
  const inspectedHex = hoveredHex ?? focusedHex ?? (actor === undefined ? null : coordinateKey(actor.position));
  const inspectedTile = battle.tiles.find((tile) => coordinateKey(tile.position) === inspectedHex);
  const inspectedUnit = inspectedHex === null ? undefined : unitsByHex.get(inspectedHex);
  const fireHex = fire === null ? null : coordinateKey(fire.position);
  const inspectFocusedHex = (key: string) => {
    setHoveredHex(null);
    setFocusedHex(key);
  };
  const moves = actor === undefined || targetAction !== null ? [] : legal.filter((command): command is Extract<GameCommand, { type: "moveBattleUnit" }> => command.type === "moveBattleUnit" && command.generalId === actor.generalId);
  const targets = actor === undefined || targetAction === null ? [] : listBattleTargets(state, actor.generalId, targetAction);
  const preview = targets.find(({ generalId }) => generalId === hoverTarget);
  const targetActionLabel = battleTargetActions.find(({ action }) => action === targetAction)?.label;
  const rangeText = (range: { minimum: number; maximum: number }) => range.minimum === range.maximum
    ? `${formatNumber(range.minimum)}명` : `${formatNumber(range.minimum)}–${formatNumber(range.maximum)}명`;
  const previewText = preview === undefined ? null : [
    state.generals[preview.generalId]?.name,
    `성공 ${preview.successChance}%`,
    preview.casualties === null ? "혼란 시 이번 라운드 행동 차단" : `피해 ${rangeText(preview.casualties)}`,
    ...(preview.reasonTags ?? []),
    preview.casualties !== null && actor?.training !== undefined ? `훈련 피해 +${actor.training / 4}%` : null,
    preview.casualties !== null && battle.units[preview.generalId]?.training !== undefined ? `대상 사기 손실 −${battle.units[preview.generalId]!.training! / 4}%` : null,
    `반격 피해 ${preview.counterCasualties === null ? "0명" : rangeText(preview.counterCasualties)}`,
  ].filter(Boolean).join(" · ");
  const isActivePlayer = battle.activeFactionId === state.playerFactionId;
  const actorName = actor === undefined ? "아군 부대" : state.generals[actor.generalId]?.name ?? "아군 부대";
  const guidance = battle.formation?.control === "pending" ? "오른쪽에서 편성과 지휘 방식을 선택하세요."
    : !isActivePlayer ? "상대 행동을 처리하고 있습니다."
    : targetAction !== null ? `${targetActionLabel} · 표시된 적 부대나 칸을 선택하세요`
    : advice === null ? "이번 라운드의 아군 행동을 마쳤습니다."
    : `${actorName} · ${advice.action}`;
  const chooseUnit = (generalId: GeneralId) => {
    const unit = battle.units[generalId];
    if (unit?.factionId === state.playerFactionId) onSelectActor(generalId);
    else if (targetAction === null) onSelectTarget(generalId);
    else {
      const selected = targets.find((candidate) => candidate.generalId === generalId);
      if (selected !== undefined) onApplyTarget(selected.command);
    }
  };

  return (
    <div className="battle-map-wrap" data-testid="battle-map" data-state={isActivePlayer ? "player-turn" : "opponent-turn"} onKeyDown={(event) => { if (event.key === "Escape") onCancelTarget(); }}>
      <div className="battle-map-meta"><div><span className="battle-round">{String(battle.round).padStart(2, "0")}</span><span><small>ROUND</small><strong>{battle.formation === undefined ? "전술 라운드" : `${battlefieldLabels[battle.formation.kind]} · ${battle.round}/${FORMATION_ROUND_LIMIT}`}</strong></span></div><div className="battle-frontline"><span>{state.cities[battle.sourceCityId]?.name ?? "출진지"}</span><i /><span>{state.cities[battle.targetCityId]?.name ?? "전장"}</span></div><span className={`state-pill ${isActivePlayer ? "ready" : "muted"}`}>{isActivePlayer ? "아군 차례" : "상대 차례"}</span></div>
      <div className="battle-victory-bar" data-testid="battle-victory-condition">
        <strong>적 전멸 또는 본성 점령</strong>
        {attrition !== null
          ? <span data-testid="battle-attrition" data-state={attrition.attackerWins ? "capture" : "hold"} title={attritionRuleCopy}>
            {formatAttrition(attrition)} · {FORMATION_ROUND_LIMIT}라운드 종료 예상 {attrition.attackerWins ? "소모전 함락" : "방어"}
          </span>
          : <span>{battle.formation === undefined ? "전투 승리 시 즉시 결산" : `${FORMATION_ROUND_LIMIT}라운드 종료 시 방어`}</span>}
      </div>
      <div className="battle-action-guidance" role="status" aria-live="polite" data-testid="battle-action-guidance"><span>{previewText ?? guidance}</span>{targetAction !== null && <button className="quiet-button" type="button" onClick={onCancelTarget}>대상 지정 취소</button>}</div>
      <svg className="battle-svg" ref={mapRef} viewBox={viewBox} role="group" aria-label="전술 헥스 전장" data-testid="hex-map">
        {battle.tiles.map((tile) => {
          const center = axialCenter(tile.position);
          const key = coordinateKey(tile.position);
          const isMove = moves.some((move) => coordinateKey(move.destination) === key);
          const occupied = unitsByHex.has(key);
          const isObjective = objective === key;
          const isOutpost = !isObjective && isTacticalOutpost(battle.formation, tile.position);
          const isStronghold = stronghold === key;
          const isFire = fireHex === key;
          const candidate = targets.find(({ position }) => coordinateKey(position) === key);
          const isRecommended = isMove && advice?.command?.type === "moveBattleUnit" && coordinateKey(advice.command.destination) === key;
          const isFocused = isFire || isRecommended || inspectedHex === key;
          const isAvailable = isMove || candidate !== undefined || isObjective || isOutpost || isStronghold;
          const terrainName = battleTerrainName(tile.terrain, fortified);
          const terrainDetail = battleTerrainDetails(tile.terrain, fortified);
          const siteName = isObjective ? "본성 · 점령 시 승리" : isOutpost ? "전술 거점 · 엄폐·사기 +3" : isStronghold ? "수비 성" : null;
          const tileLabel = isObjective
            ? (occupied ? `본성 · ${terrainName}` : "본성 · 점령 시 승리")
            : isOutpost
              ? "전술 거점"
              : isStronghold
                ? `수비 성 · ${terrainName}`
                : terrainName;
          const moveLabel = [siteName, terrainName, `좌표 ${tile.position.q}, ${tile.position.r}`, terrainDetail, isFire ? "화계 피격" : null].filter(Boolean).join(" · ");
          const activateHex = () => {
            if (candidate !== undefined) chooseUnit(candidate.generalId);
            else if (isMove && actor !== undefined) onSelectHex(actor.generalId, tile.position);
          };
          return <g key={key} transform={`translate(${center.x} ${center.y})`} className={`hex-tile terrain-${tile.terrain} ${isMove ? "reachable" : ""} ${candidate !== undefined ? "target-available" : ""} ${isObjective ? "battle-objective battle-castle" : ""} ${isOutpost ? "battle-outpost" : ""} ${isStronghold ? "battle-stronghold" : ""}`}
            role={isMove ? "button" : undefined} tabindex={isMove ? 0 : undefined} aria-label={isMove ? `이동 · ${moveLabel}` : undefined}
            data-testid={`hex-${tile.position.q}-${tile.position.r}`} data-terrain={tile.terrain}
            data-objective-kind={isObjective ? "castle" : isOutpost ? "outpost" : undefined}
            data-effect={isFire ? "fire" : undefined} data-recommended={isRecommended || undefined}
            data-state={candidate !== undefined ? "target-available" : isMove ? "move-available" : occupied ? "occupied" : tile.terrain}
            data-emphasis={isFocused ? "highlighted" : isAvailable ? "active" : "dimmed"}
            onMouseEnter={() => { setHoveredHex(key); setHoverTarget(candidate?.generalId ?? null); }}
            onMouseLeave={() => { setHoveredHex(null); setHoverTarget(null); }} onFocus={() => inspectFocusedHex(key)} onBlur={() => setFocusedHex(null)}
            onClick={activateHex} onKeyDown={(event) => { if (isMove && (event.key === "Enter" || event.key === " ")) { event.preventDefault(); activateHex(); } }}>
              <title>{moveLabel}</title>
              <polygon points={hexPoints} className="hex-ground" />
              <polygon points={hexPoints} className="hex-outline" />
              {!occupied && tile.terrain !== "plain" && <TerrainMark terrain={tile.terrain} />}
              {isObjective && (
                <g
                  className="battle-site-marker battle-castle-marker"
                  data-testid="battle-castle-marker"
                  transform={occupied ? "translate(0 -41) scale(0.55)" : "translate(0 -23)"}
                  aria-hidden="true"
                >
                  <rect x="-12" y="-9" width="24" height="17" rx="4" />
                  <path d="M-8 3 L-8 -4 L-4 -1 L0 -6 L4 -1 L8 -4 L8 3 Z" />
                </g>
              )}
              {isOutpost && (
                <g
                  className="battle-site-marker battle-outpost-marker"
                  data-testid="battle-outpost-marker"
                  transform={occupied ? "translate(0 -41) scale(0.55)" : "translate(0 -22)"}
                  aria-hidden="true"
                >
                  <polygon points="0,-10 10,0 0,10 -10,0" />
                  <path d="M0 -5 L0 5 M-3 -2 L4 -2" />
                </g>
              )}
              {isRecommended && <path className="hex-recommended" d="M-7-24l7-7 7 7M0-31v13" aria-hidden="true" />}
              {(isObjective || isOutpost || (tile.terrain !== "plain" && !occupied)) && <text className="hex-label" y={occupied ? 34 : 20}>{tileLabel}</text>}
            </g>;
        })}
        {units.map((unit) => {
          const center = axialCenter(unit.position);
          const general = state.generals[unit.generalId];
          const faction = state.factions[unit.factionId];
          const isActor = actor?.generalId === unit.generalId;
          const canTarget = targets.some(({ generalId }) => generalId === unit.generalId);
          const isTarget = target?.generalId === unit.generalId;
          const friendly = unit.factionId === state.playerFactionId;
          const allegiance = friendly ? "아군" : "적군";
          const status = battleUnitStatus(unit, battle.round);
          const lowMorale = unit.morale < 35;
          const impacted = highlight.includes(unit.generalId);
          const isLunging = combatFx !== null && combatFx.kind === "melee" && combatFx.attackerGeneralId === unit.generalId;
          const isHit = combatFx !== null && combatFx.targetGeneralId === unit.generalId;
          const lungeTarget = isLunging ? axialCenter(combatFx.to) : center;
          const lungeDx = lungeTarget.x - center.x;
          const lungeDy = lungeTarget.y - center.y;
          const lungeLen = Math.hypot(lungeDx, lungeDy) || 1;
          const motionStyle = (isLunging || isHit) && combatFx !== null ? {
            "--fx-duration": `${combatFx.durationMs}ms`,
            ...(isLunging ? {
              "--lunge-x": `${(lungeDx / lungeLen * 18).toFixed(1)}px`,
              "--lunge-y": `${(lungeDy / lungeLen * 18).toFixed(1)}px`,
            } : {}),
          } as JSX.IntrinsicElements["g"]["style"] : undefined;
          const ready = friendly && isActivePlayer && battle.formation?.control !== "pending" && status.state === "ready";
          const interaction = canTarget ? "지정 가능" : isActor ? "행동 부대" : isTarget ? "선택한 적" : "";
          const key = coordinateKey(unit.position);
          const terrain = battle.tiles.find((tile) => coordinateKey(tile.position) === key)?.terrain ?? "plain";
          return <g key={unit.generalId} className={`battle-unit ${friendly ? "friendly" : "hostile"} ${isActor ? "selected" : ""} ${isTarget ? "targeted" : ""} ${canTarget ? "target-available" : ""} ${impacted ? "turn-highlight" : ""}`}
            transform={`translate(${center.x} ${center.y})`} role="button" tabindex={0}
            aria-label={[general?.name ?? "장수", allegiance, status.label, interaction, battleTerrainName(terrain, fortified), `병력 ${formatNumber(unit.troops)}명`, `사기 ${unit.morale}`, lowMorale ? "낮은 사기" : null].filter(Boolean).join(", ")}
            data-testid={`battle-unit-${unit.generalId}`} data-unit-status={status.state} data-morale={lowMorale ? "low" : "steady"}
            data-state={canTarget ? "target-available" : isActor ? "actor" : isTarget ? "target" : status.state}
            data-emphasis={isActor || isTarget || impacted || inspectedHex === key ? "highlighted" : ready || canTarget ? "active" : "dimmed"}
            onMouseEnter={() => { setHoveredHex(key); setHoverTarget(canTarget ? unit.generalId : null); }} onMouseLeave={() => { setHoveredHex(null); setHoverTarget(null); }}
            onFocus={() => { inspectFocusedHex(key); setHoverTarget(canTarget ? unit.generalId : null); }} onBlur={() => { setFocusedHex(null); setHoverTarget(null); }}
            onClick={(event) => { event.stopPropagation(); chooseUnit(unit.generalId); }} onKeyDown={(event) => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); chooseUnit(unit.generalId); } }}>
              <g className={`battle-unit-motion${isLunging ? " combat-lunge" : ""}${isHit ? " combat-hit-shake" : ""}`} style={motionStyle}>
                <rect className="unit-selection-ring" x="-35" y="-39" width="70" height="62" rx={friendly ? 11 : 4} />
                <rect className="unit-token" x="-31" y="-35" width="62" height="54" rx={friendly ? 8 : 2} />
                <path className="unit-banner" d="M-22-35h44" stroke={faction?.color ?? playerColor} />
                <text className="unit-status" y="-20">{allegiance}·{status.label}</text>
                <text className="unit-name" y="-3">{general?.name ?? "수비대"}</text>
                <text className="unit-count" y="12">{formatNumber(unit.troops)}</text>
                <rect x="-24" y="15" width="48" height="4" rx="2" className="morale-track" />
                <rect x="-24" y="15" width={48 * unit.morale / 100} height="4" rx="2" className="morale-fill" />
              </g>
            </g>;
        })}
        {fire !== null && <FireMark center={axialCenter(fire.position)} />}
        {combatFx !== null && <CombatEffectOverlay effect={combatFx} centerOf={axialCenter} />}
      </svg>
      <div className="battle-map-caption">
        <div data-testid="battle-terrain-details">
          {inspectedTile !== undefined && <><strong>{battleTerrainName(inspectedTile.terrain, fortified)}</strong> · {battleTerrainDetails(inspectedTile.terrain, fortified)}
            {objective === inspectedHex && " · 본성 (점령 시 공격 측 승리)"}
            {objective !== inspectedHex && isTacticalOutpost(battle.formation, inspectedTile.position) && " · 전술 거점 (엄폐·사기 +3)"}
            {stronghold === inspectedHex && " · 수비군 사기 +5/라운드"}
            {inspectedUnit !== undefined && ` · ${state.generals[inspectedUnit.generalId]?.name ?? "부대"} ${battleUnitStatus(inspectedUnit, battle.round).detail} · 사기 ${inspectedUnit.morale}`}
          </>}
          {fire !== null && <span className="battle-fire-readout" role="status">화계 피격 · {formatNumber(fire.casualties)}명 손실</span>}
        </div>
        <div className="battle-map-summary">
          {objective !== null && <span data-testid="battle-objective-status">본성 점령 상태 · {objectiveStatus}</span>}
          <span>{targetAction === null ? `이동 ${moves.length}칸` : `지정 가능 ${targets.length}개`}</span>
        </div>
      </div>
    </div>
  );
}

function BattleInspector({ advice, advisor, state, selectedGeneralId, selectedTargetGeneralId, onSelectActor, onSelectTarget, legal, apply, targetAction, onTargetMode }: {
  targetAction: BattleTargetAction | null;
  onTargetMode: (actor: GeneralId, action: BattleTargetAction | null) => void;
  advice: Advice | null;
  advisor: ReturnType<typeof campaignAdvisor>;
  state: GameState;
  selectedGeneralId: GeneralId | null;
  selectedTargetGeneralId: GeneralId | null;
  onSelectActor: (generalId: GeneralId) => void;
  onSelectTarget: (generalId: GeneralId) => void;
  legal: readonly GameCommand[];
  apply: (command: GameCommand) => void;
}) {
  const [confirmRetreat, setConfirmRetreat] = useState(false);
  const battle = state.battle;
  if (battle === null) return <LoadingState />;
  const { actor: unit, target, readyCount } = battleSelection(state, selectedGeneralId, selectedTargetGeneralId, legal);
  const general = unit === undefined ? undefined : state.generals[unit.generalId];
  const targetGeneral = target === undefined ? undefined : state.generals[target.generalId];
  const rally = unit === undefined ? null : { type: "useBattleTactic" as const, generalId: unit.generalId, tactic: "rally" as const };
  const wait = unit === undefined ? null : { type: "waitBattleUnit" as const, generalId: unit.generalId };
  const active = battle.activeFactionId === state.playerFactionId;
  const retreatEstimate = estimateFormationRetreat(state, state.playerFactionId);
  const retreatForce = battle.units[battle.attackerGeneralId]?.troops ?? 0;
  const retreatCasualties = retreatEstimate?.casualties ?? Math.ceil(retreatForce / 10);
  const retreatSurvivors = retreatEstimate?.survivors ?? retreatForce - retreatCasualties;
  const retreatDestination = retreatEstimate === null ? "" : `${state.cities[retreatEstimate.destinationCityId]?.name ?? ""}로 `;
  const retreatPreview = `${retreatDestination}${formatNumber(retreatSurvivors)}명 귀환 · ${formatNumber(retreatCasualties)}명 손실`;
  const distance = unit === undefined || target === undefined ? null : hexDistance(unit.position, target.position);
  const selectedLegal = (command: GameCommand | null) => command !== null && commandIsAvailable(legal, command);
  const canMove = unit !== undefined && legal.some((command) => command.type === "moveBattleUnit" && command.generalId === unit.generalId);
  const canRally = selectedLegal(rally);
  const hasOtherReadyUnits = readyCount > 1;
  const advisedCommand = advice?.command;
  const availableActions = unit === undefined || !active ? [] : battleTargetActions.filter(({ action }) =>
    listBattleTargets(state, unit.generalId, action).length > 0).map(({ action }) => action);
  const selectedCommandGuidance = availableActions.length > 0 || canRally
    ? "action-available"
    : canMove ? "move-available" : "no-action";
  const disabledReason = (): string => {
    if (!active) return "상대 차례입니다.";
    if (unit === undefined) return "행동 부대를 선택하세요.";
    if (unit.confusedUntilRound === battle.round) return "혼란 상태입니다 · 다음 라운드에 행동할 수 있습니다.";
    if (unit.actedThisRound) return "이번 라운드 행동을 마쳤습니다.";
    if (unit.troops <= 0 || unit.morale <= 0) return "전투 불능 부대입니다.";
    return "현재 명령을 사용할 수 없습니다.";
  };
  const actionHint = (command: GameCommand | null, availableHint: string) => selectedLegal(command) ? availableHint : disabledReason();
  const targetTerrain = target === undefined ? "plain" : battle.tiles.find((tile) => tile.position.q === target.position.q && tile.position.r === target.position.r)?.terrain ?? "plain";
  const actorTerrain = unit === undefined ? "plain" : battle.tiles.find((tile) => tile.position.q === unit.position.q && tile.position.r === unit.position.r)?.terrain ?? "plain";
  const fortified = battle.formation?.stronghold !== undefined;
  const moraleGain = unit === undefined ? 0 : Math.min(100, unit.morale + 20) - unit.morale;
  const selectCombatant = (generalId: GeneralId) => {
    if (battle.units[generalId]?.factionId === state.playerFactionId) onSelectActor(generalId);
    else onSelectTarget(generalId);
  };

  return (
    <div className="context-content" data-testid="battle-inspector" data-state={active ? "player-turn" : "opponent-turn"}>
      <div className="panel-kicker"><span className="kicker-icon" aria-hidden="true">戰</span><span>전술 명령</span><span className={`state-pill ${active ? "ready" : "muted"}`}>{active ? "아군 차례" : "상대 차례"}</span></div>
      {targetAction === null && <section className="battle-guidance" data-testid="battle-guidance" data-state={selectedCommandGuidance}>
        {advice === null ? (active ? "선택할 전술 명령을 확인하세요." : "상대 차례입니다.") : <AdvisorAdvice advisor={advisor} advice={advice}
          {...(advisedCommand === undefined ? {} : { onAction: () => { const action = battleTargetActionOf(advisedCommand); if (action === null || unit === undefined) apply(advisedCommand); else onTargetMode(unit.generalId, action); }, testId: "recommended-tactic" })} />}
      </section>}
      {unit === undefined ? <p className="empty-inline">선택할 부대가 없습니다.</p> : <>
        <div className="battle-unit-card"><span className="unit-portrait" style={{ backgroundColor: state.factions[unit.factionId]?.color }}>{general?.name.slice(0, 1) ?? "軍"}</span><div><h3>{general?.name ?? "장수"}</h3><p>{state.factions[unit.factionId]?.name ?? "세력"} · {battleTerrainName(actorTerrain, fortified)} · 아군 행동 부대</p></div><span className="unit-round-status">{battleUnitStatus(unit, battle.round).label}</span></div>
        <div className="battle-readouts"><div><small>병력</small><strong>{formatNumber(unit.troops)}</strong></div><div><small>사기</small><strong>{unit.morale}<em>/100</em></strong></div><div><small>무력</small><strong>{general?.stats.might ?? "—"}</strong></div></div>
        {targetAction === null && <div className="preview-card" data-testid="battle-preview"><div className="subsection-heading"><span>선택한 적 대상</span><small>{targetGeneral?.name ?? "적 부대"}</small></div>
          {target === undefined ? <p>열람할 적 부대를 선택하세요.</p> : <p>{state.factions[target.factionId]?.name ?? "적 세력"} · {formatNumber(target.troops)}명 · 사기 {target.morale} · {battleTerrainName(targetTerrain, fortified)} · {battleUnitStatus(target, battle.round).label} · 거리 {distance}</p>}
        </div>}
        {battle.formation?.control === "automatic" ? (
          <div className="advisor-delegation-card compact" data-testid="battle-auto-notice">
            <div className="subsection-heading"><span>책사 위임 · 자동 전투 진행 중</span><small>자동 해결</small></div>
            <p className="muted-note">설정한 편성으로 아군과 적군이 교전하고 있습니다.</p>
          </div>
        ) : (
          <div className="command-section"><div className="subsection-heading"><span>전술 선택</span><small>행동 부대당 라운드 1회</small></div>
            <div className="tactic-grid">
              {battleTargetActions.filter(({ action }) => action !== "shootBattleUnit" || battle.formation !== undefined)
                .map(({ action, label, testId, range }) => {
                  const enabled = availableActions.includes(action);
                  const selected = targetAction === action;
                  return <button key={action} className="tactic-button" type="button" disabled={!enabled}
                    aria-pressed={selected} data-state={selected ? "targeting" : enabled ? "ready" : "unavailable"}
                    onClick={() => onTargetMode(unit.generalId, selected ? null : action)} data-testid={testId}>
                    <strong>{label}</strong><small>{selected ? "지도에서 대상 선택" : `사거리 ${range} · ${enabled ? "대상 지정" : "지정할 적 없음"}`}</small>
                  </button>;
                })}
              <button className="tactic-button" type="button" disabled={!selectedLegal(rally)} onClick={() => rally && apply(rally)} data-testid="battle-rally"><strong>고무</strong><small>{actionHint(rally, `사기 +${moraleGain}`)}</small></button>
              <button className="tactic-button" type="button" disabled={!selectedLegal(wait)} onClick={() => wait && apply(wait)} data-testid="battle-wait"><strong>대기</strong><small>{actionHint(wait, hasOtherReadyUnits ? "이 부대만 넘기고 다른 아군 부대를 지휘합니다" : "남은 아군 행동이 없어 상대 반응을 진행합니다")}</small></button>
            </div>
            {hasOtherReadyUnits && <button className="secondary-button wide" type="button" disabled={!active || !commandIsAvailable(legal, { type: "endBattleTurn" })} onClick={() => apply({ type: "endBattleTurn" })} data-testid="battle-end-turn"><strong>전술 턴 넘기기</strong><small>나머지 아군 행동을 생략하고 상대 차례로 진행합니다</small></button>}
            {commandIsAvailable(legal, { type: "delegateBattle" }) && <button className="secondary-button wide" type="button"
              onClick={() => apply({ type: "delegateBattle" })} data-testid="battle-delegate">남은 전투 위임</button>}
          </div>
        )}
      </>}
      <div className="battle-order">전투 지휘관: <button type="button" onClick={() => selectCombatant(battle.attackerGeneralId)}>{state.generals[battle.attackerGeneralId]?.name ?? "공격군"}</button><span> · </span><button type="button" onClick={() => selectCombatant(battle.defenderGeneralId)}>{state.generals[battle.defenderGeneralId]?.name ?? "수비군"}</button></div>
      {battle.formation?.control !== "automatic" && <button className="retreat-button" type="button"
        aria-label={`전장 퇴각 · ${retreatPreview}`} disabled={!active || !commandIsAvailable(legal, { type: "retreatBattle" })}
        onClick={() => setConfirmRetreat(true)} data-testid="battle-retreat"><strong>전장 퇴각</strong><small>{retreatPreview}</small></button>}
      {confirmRetreat && <BattleRetreatDialog preview={retreatPreview} cancel={() => setConfirmRetreat(false)}
        confirm={() => { setConfirmRetreat(false); apply({ type: "retreatBattle" }); }} />}
    </div>
  );
}

function BattleRetreatDialog({ preview, cancel, confirm }: { preview: string; cancel: () => void; confirm: () => void }) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const dialog = dialogRef.current;
    dialog?.showModal();
    cancelRef.current?.focus();
    return () => { dialog?.close(); };
  }, []);
  return <dialog ref={dialogRef} className="event-dialog" aria-labelledby="retreat-title" aria-describedby="retreat-preview"
    data-testid="battle-retreat-dialog" onCancel={(event) => { event.preventDefault(); cancel(); }}>
    <h2 id="retreat-title">전장에서 퇴각하시겠습니까?</h2>
    <p id="retreat-preview">{preview}</p>
    <div className="replace-actions">
      <button ref={cancelRef} className="quiet-button" type="button" onClick={cancel} data-testid="battle-retreat-cancel">취소</button>
      <button className="retreat-button" type="button" onClick={confirm} data-testid="battle-retreat-confirm">퇴각 확정</button>
    </div>
  </dialog>;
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
  const player = state.playerFactionId;
  const events = replay?.domainEvents.map(({ event }) => event) ?? [];
  const taken = events.filter((event) => event.type === "cityCaptured" && event.newFactionId === player).length;
  const lost = events.filter((event) => event.type === "cityCaptured" && event.previousFactionId === player).length;
  const wins = events.filter((event) => event.type === "battleResolved" && event.winnerFactionId === player).length;
  const losses = events.filter((event) => event.type === "battleResolved" && event.loserFactionId === player).length;
  const recruits = events.filter((event) => event.type === "generalRecruited" && event.factionId === player).length;
  const epilogue = campaign.epilogue?.[outcome.result];

  return (
    <div className="dialog-backdrop campaign-outcome-backdrop" data-testid="campaign-outcome" data-state={outcome.result} aria-hidden={isInactive ? "true" : undefined} inert={isInactive}>
      <section ref={dialogRef} className={`event-dialog campaign-outcome-dialog ${outcome.result}`} role="dialog" aria-modal="true" aria-labelledby="campaign-outcome-title" aria-describedby="campaign-outcome-description" tabIndex={-1} onKeyDown={trapOutcomeFocus}>
        <span className="campaign-result-seal" aria-hidden="true">{isVictory ? "統" : "失"}</span>
        <p className="eyebrow">{isVictory ? "승리" : "패배"} · {campaignName(campaign)}</p>
        <h2 id="campaign-outcome-title">{title}</h2>
        <p className="event-narrative" id="campaign-outcome-description">{isVictory ? "모든 도시를 장악했습니다." : `마지막 영토 ${cityName}을 잃어 캠페인이 끝났습니다.`}</p>
        {epilogue !== undefined && <p className="campaign-epilogue" data-testid="campaign-epilogue">{epilogue}</p>}
        <CampaignOutcomeMap state={state} campaign={campaign} />
        <div className="campaign-outcome-details">
          <div><span>마지막 변동 도시</span><strong>{cityName}</strong></div>
          <div><span>플레이 기간</span><strong>{elapsedMonths}개월 · {outcome.year}년 {outcome.month}월</strong></div>
          <div><span>종료 시 영토</span><strong>{territoryCount} / {Object.keys(state.cities).length}</strong></div>
          <div><span>도시 획득·상실</span><strong>{taken}곳 · {lost}곳</strong></div>
          <div><span>전투 승패</span><strong>{wins}승 {losses}패</strong></div>
          <div><span>합류 장수</span><strong>{recruits}명</strong></div>
        </div>
        <div className="campaign-outcome-actions">
          <button type="button" className="quiet-button" onClick={onReviewReplay} data-testid="review-completed-replay">완료된 판 리플레이 보기</button>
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
  const viewRef = useRef<HTMLDivElement>(null);
  const rows = replay.commands;
  const eventsByCommand = useMemo(() => {
    const byCommand = new Map<number, string[]>();
    for (const { commandIndex, event } of replay.domainEvents) {
      const labels = byCommand.get(commandIndex) ?? [];
      labels.push(labelForEvent(event.type));
      byCommand.set(commandIndex, labels);
    }
    return byCommand;
  }, [replay]);
  useLayoutEffect(() => {
    if (step === 0) viewRef.current?.scrollTo({ top: 0 });
    else viewRef.current?.querySelector('[data-state="selected"]')?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [replay, step]);
  return <div ref={viewRef} className="replay-view" data-testid="replay-viewer" data-state="reviewing">
      <div className="replay-cover"><span className="replay-glyph">回</span><div><p className="eyebrow">시드 {replay.seed} · {campaignCatalog.get(replay.scenarioId)?.scenario.title ?? replay.scenarioId}</p><h3>{state.year}년 {state.month}월 · {state.phase === "battle" ? "전투" : state.phase === "event" ? "사건" : state.phase === "ended" ? "캠페인 종료" : "전략"}</h3><p>현재 단계의 명령과 상태 스냅샷을 확인합니다.</p></div></div>
      <div className="replay-timeline">{rows.length === 0 ? <p className="empty-inline">저장된 명령이 없습니다.</p> : rows.map((entry, index) => {
        const events = eventsByCommand.get(entry.index);
        return <button type="button" className="timeline-row" key={entry.index} onClick={() => onStep(index + 1)} data-testid={`replay-command-${entry.index}`} data-state={step === index + 1 ? "selected" : index + 1 < step ? "past" : "future"}>
            <span className="timeline-index">{String(index + 1).padStart(2, "0")}</span><span className="timeline-command">{labelForCommand(entry.command)}</span><span className={`timeline-outcome ${entry.outcome.ok ? "success" : "failed"}`}>{entry.outcome.ok ? "완료" : "거절"}</span><small>{events?.join(" · ") || "상태 전이"}</small>
          </button>;
      })}</div>
    </div>;
}

function AuditInspector({ replay, step }: { replay: ReplayDocument; step: number }) {
  const command = replay.commands[step - 1];
  const events = replay.domainEvents.filter((item) => item.commandIndex === step - 1);
  const stateAfter = replay.snapshots[step]?.state ?? replay.snapshots[0]!.state;
  const stateBefore = replay.snapshots[step - 1]?.state;
  return <div className="context-content" data-testid="audit-inspector"><div className="panel-kicker"><span className="kicker-icon" aria-hidden="true">回</span><span>재생 감사</span><span className="state-pill muted">{step === 0 ? "시작 상태" : `${step} / ${replay.commands.length}`}</span></div><h3>{command === undefined ? "시작 스냅샷" : labelForCommand(command.command)}</h3><p className="panel-copy">명령 결과와 연결된 도메인 사건을 시간 순서대로 살펴봅니다.</p>{command !== undefined && <div className="audit-command"><small>COMMAND {String(command.index + 1).padStart(2, "0")}</small><pre>{JSON.stringify(command.command, null, 2)}</pre><span className={command.outcome.ok ? "outcome-good" : "outcome-bad"}>{command.outcome.ok ? "명령 성공" : `거절: ${command.outcome.error.code}`}</span></div>}<div className="audit-events"><div className="subsection-heading"><span>연결된 사건</span><small>{events.length}건</small></div>{events.length === 0 ? <p className="empty-inline">이 단계에서 발생한 도메인 사건이 없습니다.</p> : events.map(({ event }) => <div className="audit-event"><span className="timeline-node" /><div><strong>{labelForEvent(event.type)}</strong><small>{eventSummary(event, stateAfter, stateBefore)}</small></div></div>)}</div><div className="audit-digest"><span>시나리오 다이제스트</span><code>{replay.scenarioDigest.slice(0, 20)}…</code></div></div>;
}

function eventSummary(event: DomainEvent, state?: GameState, before?: GameState): string {
  return summarizeDomainEvent(event, state, before);
}
