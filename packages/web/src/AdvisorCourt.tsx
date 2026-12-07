import { useEffect, useRef, useState } from "preact/hooks";
import { DIPLOMACY_COST, estimateMarchFoodCost, listLegalCommands, planStrategyPolicy, previewGeneralRecruitment, previewNegotiation, strategyAdvisor } from "../../core/src/game.js";
import { estimateMarchStrength } from "../../core/src/automation.js";
import { assessDecisionRisks, type DecisionRiskItem } from "../../core/src/decision-risks.js";
import { assessMarchBattlefield } from "../../core/src/battle-map.js";
import { assessStrategyPolicies } from "../../core/src/strategy.js";
import type { StepGameOptions } from "../../core/src/game.js";
import { strategistEligible } from "../../core/src/advisor-court.js";
import { recaptureTarget } from "../../core/src/recapture-memory.js";
import { previewSupportRequest } from "../../core/src/support-contracts.js";
import { COOPERATION_CONFIG } from "../../core/src/cooperation-config.js";
import { absoluteMonth } from "../../core/src/calendar.js";
import type { AdvisorDecisionOrder, AdvisorStyle, CouncilAgendaItem, FactionId, GameCommand, GameState, GeneralId, PendingDecision, ScenarioData } from "../../core/src/model.js";
import { advisorStyleLabels, describeCourtDirective, describeStrategyForecast, strategyPolicyLabels } from "./advice.js";
import { battlefieldArchetypeLabel } from "./BattleDeployment.js";
import { CourtDirectiveEditor } from "./CourtDirectiveEditor.js";
import { commandIsAvailable } from "./command-availability.js";

const number = new Intl.NumberFormat("ko-KR");
const decisionOptionHeadings = { solo: "단독 출진", support: "물자 지원", cooperation: "합공", defense: "방비", truce: "휴전", other: "책사 대안" } as const;
const councilRoleLabels = { "front-governor": "접경 태수", "rear-governor": "후방 태수", advisor: "책사", "high-intellect": "고지력 장수" } as const;
const councilStatusLabels = { open: "대기", resolved: "집행", ignored: "무시", expired: "만료" } as const;
const absoluteMonthLabel = (month: number) => `${Math.floor((month - 1) / 12)}년 ${(month - 1) % 12 + 1}월`;
const intents = { reinforce: "접경 병력과 보급을 보강하겠습니다.", develop: "내정과 병력 훈련에 힘쓰겠습니다.", expand: "우세한 전선에서 다음 거점을 확보하겠습니다." };
const styleSummaries: Record<AdvisorStyle, string> = {
  balanced: "내정과 군비를 고르게 돌보고 기회가 열리면 출진합니다.",
  domestic: "내정·훈련·보급을 우선하며 무리한 공세를 자제합니다.",
  offensive: "군비와 전선 압박을 우선하며 적극적인 공세를 펼칩니다.",
  defensive: "수비 병력과 훈련도를 다지며 방어 거점을 지킵니다.",
  diplomatic: "외교 안정과 내정 성장을 병행하며 유리한 때를 노립니다.",
};

export function AdvisorCourt({ state, disabled, advancing, apply, candidateRef }: {
  state: GameState;
  disabled: boolean;
  advancing: boolean;
  apply: (command: GameCommand) => void;
  candidateRef?: { current: HTMLSelectElement | null };
}) {
  const faction = state.factions[state.playerFactionId]!;
  const advisor = faction.activeAdvisorId == null ? undefined : state.generals[faction.activeAdvisorId];
  const eligible = Object.values(state.generals).filter(({ id }) => id !== advisor?.id && strategistEligible(state, id, faction.id))
    .sort((a, b) => b.stats.intellect - a.stats.intellect || a.id.localeCompare(b.id));
  const [selected, setSelected] = useState<GeneralId | null>(null);
  const choice = eligible.find(({ id }) => id === selected) ?? eligible[0];
  const quarter = state.quarterlyBriefing;
  const remembered = recaptureTarget(state);
  const cooldown = faction.advisorCooldownTurns ?? 0;
  const legal = listLegalCommands(state, faction.id);
  const incomingSupport = (state.supportContracts ?? []).filter((contract) => contract.providerFactionId === faction.id && contract.status === "pending");
  const incomingCooperation = (state.cooperationOperations ?? []).filter((operation) => operation.providerFactionId === faction.id && operation.status === "pending");
  return <section className="strategy-briefing advisor-court" data-testid="advisor-court" data-state={advisor === undefined ? "manual" : "delegated"}>
    <div className="subsection-heading"><span>{advisor === undefined ? "직접 조종 (친정)" : `책사 위임 · ${advisor.name}`}</span>
      {advisor !== undefined && <small>{advisorStyleLabels[advisor.advisorStyle ?? "balanced"]} · 지력 {advisor.stats.intellect}</small>}</div>
    <div className="advisor-court-actions">
      <label className="compact-select"><span>{advisor === undefined ? "위임할 책사" : "교체할 책사"}</span><select {...(candidateRef === undefined ? {} : { ref: candidateRef })} aria-label="책사 후보"
        value={choice?.id ?? ""} disabled={disabled || eligible.length === 0} data-testid="advisor-candidate" data-state={disabled ? "waiting" : "ready"}
        onChange={(event) => setSelected(event.currentTarget.value as GeneralId)}>
        {eligible.length === 0 && <option value="">후보 없음</option>}
        {eligible.map((general) => <option key={general.id} value={general.id}>
          {general.name} · {advisorStyleLabels[general.advisorStyle ?? "balanced"]}
        </option>)}
      </select></label>
      <button type="button" className="quiet-button small" data-testid="assign-advisor" data-state={cooldown > 0 ? "cooldown" : "ready"}
        disabled={disabled || choice === undefined || cooldown > 0}
        onClick={() => choice && apply({ type: "assignAdvisor", generalId: choice.id })}>{advisor === undefined ? "책사에게 위임" : "책사 교체"}</button>
      {advisor !== undefined && <button type="button" className="quiet-button small" data-testid="dismiss-advisor" data-state="ready"
        disabled={disabled} onClick={() => apply({ type: "dismissAdvisor" })}>직접 조종으로 전환</button>}
    </div>
    {cooldown > 0 && <p className="muted-note">재임명까지 {cooldown}개월</p>}
    <CourtDirectiveEditor state={state} applied={faction.courtDirective} disabled={disabled} advancing={advancing} apply={apply} />
    {remembered !== undefined && <p className="muted-note" data-testid="recapture-memory">책사의 탈환 검토 · {state.cities[remembered.cityId]?.name}</p>}
    <section className="quarterly-brief" aria-label="분기 보고" data-testid="quarterly-briefing" data-state={quarter === undefined ? "waiting" : "reported"} aria-live="polite">
      {quarter === undefined ? <small>분기 보고는 3개월마다 갱신됩니다.</small> : <>
        <strong>{quarter.year}년 {quarter.month}월 분기 보고</strong>
        <p>명령 {quarter.orders}건 · 훈련 {quarter.trained}회 · 징병 {number.format(quarter.newTroops)}명 · 점령 {quarter.citiesTaken}곳</p>
        <p>국력 {quarter.strengthChange >= 0 ? "▲" : "▼"} {number.format(Math.abs(quarter.strengthChange))}</p>
        {quarter.directiveReview !== undefined && <details className="court-observations" data-testid="court-observations">
          <summary>방침 기간 관측 · {describeCourtDirective(state, quarter.directiveReview.directive)}</summary>
          <p>{quarter.directiveReview.sinceYear}년 {quarter.directiveReview.sinceMonth}월 이후 · 위임 상태 월 결산 {quarter.directiveReview.delegatedMonths}회</p>
          <CourtObservations review={quarter.directiveReview} />
        </details>}
        <p>책사의 다음 의도 · {intents[quarter.intent]}</p>
        {quarter.councilAgenda !== undefined && <section className="council-agenda" aria-label="어전회의 안건" data-testid="council-agenda">
          <div className="subsection-heading"><span>어전회의 안건</span><small>분기당 최대 2건 · 열기를 선택하면 결재가 시작됩니다</small></div>
          {quarter.councilAgenda.length === 0 && <p className="muted-note">현재 검토할 새 안건이 없습니다.</p>}
          {quarter.councilAgenda.map((item) => <CouncilAgendaCard key={item.id} item={item} state={state} legal={legal}
            disabled={disabled} apply={apply} />)}
        </section>}
      </>}
    </section>
    {(incomingSupport.length > 0 || incomingCooperation.length > 0) && <section className="court-request-inbox" aria-label="긴급 외교 요청" data-testid="court-request-inbox">
      <div className="subsection-heading"><span>긴급 외교 요청</span><small>응답 기한이 있는 동맹 약속</small></div>
      {incomingSupport.map((contract) => {
        const partner = state.factions[contract.requesterFactionId];
        const accept = { type: "respondSupport" as const, requestId: contract.requestId, response: "accept" as const };
        const reject = { type: "respondSupport" as const, requestId: contract.requestId, response: "reject" as const };
        return <div className="court-request-row" key={contract.requestId} data-testid="court-support-request">
          <span><strong>{partner?.name ?? "동맹"} 물자 지원</strong><small>금 {number.format(contract.gold)} · 군량 {number.format(contract.food)} · {contract.expiresAtMonth}월 만료</small></span>
          <div>{commandIsAvailable(legal, accept) && <button type="button" className="secondary-button small" disabled={disabled}
            onClick={() => apply(accept)} data-testid="court-accept-support">수락</button>}
            {commandIsAvailable(legal, reject) && <button type="button" className="quiet-button small" disabled={disabled}
              onClick={() => apply(reject)} data-testid="court-reject-support">거절</button>}</div>
        </div>;
      })}
      {incomingCooperation.map((operation) => {
        const partner = state.factions[operation.requesterFactionId];
        const target = state.factions[operation.targetFactionId];
        const accept = { type: "respondCooperation" as const, operationId: operation.operationId, response: "accept" as const };
        const reject = { type: "respondCooperation" as const, operationId: operation.operationId, response: "reject" as const };
        return <div className="court-request-row" key={operation.operationId} data-testid="court-cooperation-request">
          <span><strong>{partner?.name ?? "동맹"} 합공 요청</strong><small>{target?.name ?? "적"} · {state.cities[operation.requesterTargetCityId]?.name ?? "별도 전선"} · {operation.expiresAtMonth}월 만료</small></span>
          <div>{commandIsAvailable(legal, accept) && <button type="button" className="secondary-button small" disabled={disabled}
            onClick={() => apply(accept)} data-testid="court-accept-cooperation">수락</button>}
            {commandIsAvailable(legal, reject) && <button type="button" className="quiet-button small" disabled={disabled}
              onClick={() => apply(reject)} data-testid="court-reject-cooperation">거절</button>}</div>
        </div>;
      })}
    </section>}
  </section>;
}

function CouncilAgendaCard({ item, state, legal, disabled, apply }: {
  item: CouncilAgendaItem;
  state: GameState;
  legal: readonly GameCommand[];
  disabled: boolean;
  apply: (command: GameCommand) => void;
}) {
  const expired = item.status === "open" && item.expiresAtMonth < absoluteMonth(state.year, state.month);
  const status = expired ? "expired" : item.status;
  const command: GameCommand = { type: "proposeCourtAgendaDecision", agendaItemId: item.id };
  const available = status === "open" && commandIsAvailable(legal, command);
  return <article className="council-agenda-card" data-testid="council-agenda-item" data-state={status}>
    <header><strong>{item.title}</strong><span>{councilStatusLabels[status]}</span></header>
    <p>{item.context}</p>
    {item.confidence !== undefined && <small>관측 신뢰도 {item.confidence}% · {absoluteMonthLabel(item.expiresAtMonth)}까지</small>}
    {status === "open" && <div className="council-agenda-actions">
      {available ? <button type="button" className="secondary-button small" data-testid="open-council-agenda"
        disabled={disabled} onClick={() => apply(command)}>회의 열기</button>
        : state.pendingDecision != null ? <small>필수 결재를 마친 뒤 열 수 있습니다.</small>
          : expired ? <small>응답 기한이 지나 만료되었습니다.</small> : <small>현재 실행할 수 있는 합법 선택지가 없습니다.</small>}
    </div>}
  </article>;
}

function CourtObservations({ review: { starting, observed } }: {
  review: NonNullable<NonNullable<GameState["quarterlyBriefing"]>["directiveReview"]>;
}) {
  const change = (start: number, end: number) => `${number.format(start)} → ${number.format(end)}`;
  return <>
    <p>영토 {change(starting.cities, observed.cities)}곳 · 주둔 {change(starting.troops, observed.troops)}명</p>
    <p>보유 금 {change(starting.gold, observed.gold)} · 군량 {change(starting.food, observed.food)}</p>
    {starting.rivalFrontTroops !== undefined && observed.rivalFrontTroops !== undefined
      && <p>견제 세력 접경 주둔 {change(starting.rivalFrontTroops, observed.rivalFrontTroops)}명</p>}
  </>;
}

/** Replacement card shown in place of hidden manual command panels while delegated to an advisor. */
export function AdvisorDelegationCard({
  state,
  autoPlaying,
  recentLogs,
  disabled,
  onSwitchAdvisor,
  onDismissAdvisor,
  compact = false,
}: {
  state: GameState;
  autoPlaying: boolean;
  recentLogs: readonly string[];
  disabled: boolean;
  onSwitchAdvisor: () => void;
  onDismissAdvisor: () => void;
  compact?: boolean;
}) {
  const faction = state.factions[state.playerFactionId];
  const advisor = faction?.activeAdvisorId == null ? undefined : state.generals[faction.activeAdvisorId];
  const style = advisor?.advisorStyle ?? "balanced";
  const quarter = state.quarterlyBriefing;
  const currentIntent = quarter === undefined ? styleSummaries[style] : intents[quarter.intent];
  const lowLoyaltyGenerals = Object.values(state.generals)
    .filter((general) => general.factionId === state.playerFactionId
      && (general.status === undefined || general.status === "active")
      && general.id !== faction?.rulerGeneralId
      && general.loyalty < 75)
    .sort((left, right) => left.loyalty - right.loyalty || left.id.localeCompare(right.id));
  return (
    <section
      className={`advisor-delegation-card${compact ? " compact" : ""}`}
      aria-label="책사 위임 현황"
      data-testid="advisor-delegation-card"
      data-state={autoPlaying ? "playing" : "paused"}
    >
      <div className="subsection-heading">
        <span>{advisor === undefined ? "책사 위임" : `책사 위임 · ${advisor.name}`}</span>
        <small>{autoPlaying ? "자동 진행 중 ▶" : "일시정지 ⏸"} · {advisorStyleLabels[style]}</small>
      </div>
      <p className="advisor-delegation-stance" data-testid="advisor-delegation-stance">
        {currentIntent}
      </p>
      {lowLoyaltyGenerals.length > 0 && (
        <p className="loyalty-warning-alert" role="status" data-testid="loyalty-warning-alert">
          충성도 주의 ({lowLoyaltyGenerals.map((general) => `${general.name} ${general.loyalty}`).join(", ")}) — 여유 자금 시 책사가 자동 포상합니다.
        </p>
      )}
      {!compact && (
        <div className="advisor-delegation-logs" data-testid="advisor-recent-summary">
          <span className="eyebrow">최근 위임 실행 요약</span>
          {recentLogs.length === 0
            ? <p className="muted-note">자동 진행이 켜지면 책사의 내정·보급·출진 기록이 여기에 표시됩니다.</p>
            : <ul>{recentLogs.map((entry, index) => <li key={index}>{entry}</li>)}</ul>}
        </div>
      )}
      <div className="advisor-delegation-actions">
        <button
          type="button"
          className="quiet-button small"
          disabled={disabled}
          onClick={onSwitchAdvisor}
          data-testid="advisor-card-switch"
        >
          책사 교체
        </button>
        <button
          type="button"
          className="secondary-button small"
          disabled={disabled}
          onClick={onDismissAdvisor}
          data-testid="advisor-card-dismiss"
        >
          직접 조종으로 전환
        </button>
      </div>
    </section>
  );
}

export function describeAdvisorDecision(current: GameState, order: AdvisorDecisionOrder, rules: StepGameOptions = {}) {
  const state = { ...current, pendingDecision: null };
  const intellect = strategyAdvisor(state, state.playerFactionId)?.stats.intellect ?? 0;
  const targetName = "targetFactionId" in order ? state.factions[order.targetFactionId]?.name ?? "상대 세력" : "";
  switch (order.type) {
    case "march": {
      const source = state.cities[order.sourceCityId];
      const target = state.cities[order.targetCityId];
      const battlefieldRules = rules.battlefieldRules !== false;
      const crossingActive = battlefieldRules
        && (state.campaignRules.battlefieldArchetypes === "archetypes-v2"
          || state.campaignRules.battlefieldArchetypes === "archetypes-v3");
      const fortressActive = battlefieldRules && state.campaignRules.battlefieldArchetypes === "archetypes-v3";
      const assessment = assessMarchBattlefield(state, order.sourceCityId, order.targetCityId, battlefieldRules);
      const terrainLabel = battlefieldArchetypeLabel(assessment.kind, state.campaignRules.battlefieldArchetypes !== undefined && battlefieldRules, crossingActive, fortressActive);
      const estimate = estimateMarchStrength(state, order, battlefieldRules);
      const remembered = recaptureTarget(state)?.cityId === order.targetCityId ? "최근 잃은 거점의 탈환 · " : "";
      const committedFromSource = order.troops - (order.reinforcements?.reduce((sum, entry) => sum + entry.troops, 0) ?? 0);
      const bypassNames = assessment.alternateRoutes
        .map((route) => `${state.cities[route.sourceCityId]?.name ?? route.sourceCityId}(${battlefieldArchetypeLabel(route.kind, true, crossingActive, fortressActive)})`)
        .join(" · ");
      const chokepointNote = assessment.isChokepoint
        ? bypassNames.length > 0
          ? ` ${terrainLabel} 요충지로 수비가 유리합니다(우회로: ${bypassNames}).`
          : assessment.kind === "crossing"
            ? ` ${terrainLabel} 요충지로 도하 중 원거리·화계 피해가 커 수비가 유리합니다.`
            : assessment.kind === "fortress"
              ? ` ${terrainLabel} 요충지로 제한된 진입로와 성벽 방어가 견고합니다.`
              : ` ${terrainLabel} 요충지로 정면 돌파 시 수비가 유리합니다.`
        : "";
      const risks = assessDecisionRisks(state, order, rules.simulationModelingRules !== false);
      return {
        order: `${source?.name} → ${target?.name} · ${number.format(order.troops)}명 출진`,
        reason: `${remembered}${assessment.isChokepoint ? `${terrainLabel} · ` : ""}적 주둔 병력 ${number.format(target?.troops ?? 0)}명${estimate === null || intellect < 90 ? "" : ` · 관측 전력 중 아군 비중 약 ${Math.round(100 * estimate.attack / (estimate.attack + estimate.defense))}%`}`,
        cost: `군량 ${number.format(estimateMarchFoodCost(state, order.sourceCityId, order.targetCityId, order.troops, rules.simulationModelingRules !== false))} · 출진 도시 행동력`,
        approved: `${target?.name ?? "상대 거점"}을 확보하기 위해 출진합니다.`,
        risk: `${source?.name ?? "출진 도시"}에 주둔 ${number.format(Math.max(0, (source?.troops ?? 0) - committedFromSource))}명이 남습니다.${chokepointNote}`,
        risks,
        declined: "제안한 도시에 출진하지 않고 나머지 월 명령을 검토합니다.",
      };
    }
    case "negotiate": {
      const preview = previewNegotiation(state, order.targetFactionId, order.objective, rules.simulationModelingRules !== false);
      return {
        order: `${targetName}에 ${order.objective === "alliance" ? "동맹" : "휴전"} 제안`,
        reason: preview.available && intellect >= 70
          ? [preview.reasonTags?.join(" · "), intellect >= 90 ? `성공 가능성 ${preview.successChance}%` : ""].filter(Boolean).join(" · ")
          : "교섭이 성사되면 해당 전선에서 교전을 피할 수 있습니다.",
        cost: `금 ${DIPLOMACY_COST} · 이번 달 외교 행동`,
        approved: order.objective === "alliance" ? "금을 쓰고 동맹을 제안합니다."
          : `금을 쓰고 ${preview.available && preview.durationMonths !== null ? `${preview.durationMonths}개월 ` : ""}휴전을 제안합니다.`,
        risk: "교섭이 결렬돼도 금과 외교 행동을 씁니다. 성립한 기간에는 해당 세력으로의 출진이 막힙니다.",
        declined: "금과 이번 달 외교 행동을 보존합니다.",
      };
    }
    case "breakAlliance": return {
      order: `${targetName}과 동맹 해제`, reason: "동맹을 해제하면 해당 세력과 교전할 수 있습니다.",
      cost: `금 ${DIPLOMACY_COST} · 이번 달 외교 행동`, approved: "상대와 적대 관계가 됩니다.", risk: "상대 병력이 아군 거점으로 출진할 수 있습니다.",
      declined: "현재 동맹을 유지합니다.",
    };
    case "declareHostility": return {
      order: `${targetName}에 선전포고`, reason: "적대 관계가 되어야 상대 도시로 출진할 수 있습니다.",
      cost: `금 ${DIPLOMACY_COST} · 이번 달 외교 행동`, approved: "상대와 적대 관계가 됩니다.", risk: "상대 병력이 아군 거점으로 출진할 수 있습니다.",
      declined: "현재 관계를 유지합니다.",
    };
    case "requestSupport": {
      const preview = previewSupportRequest(state, state.playerFactionId, order.providerFactionId, { gold: order.gold, food: order.food });
      const provider = state.factions[order.providerFactionId];
      return {
        order: `${provider?.name ?? "동맹"}에 금·군량 요청`,
        reason: preview.available ? `이행 시 금 ${number.format(order.gold)} · 군량 ${number.format(order.food)}를 받습니다.` : "요청 조건을 다시 확인해야 합니다.",
        cost: "요청 자체 비용 없음 · 이행하면 양자 채무 반영",
        approved: "수락과 실제 자원 이행은 별도 단계이며, 이행 시 양쪽 잔액과 관계를 재검증합니다.",
        risk: "거절되면 관계 신뢰도가 낮아질 수 있습니다.",
        declined: "지원 요청을 보내지 않습니다.",
      };
    }
    case "requestCooperation": {
      const provider = state.factions[order.providerFactionId];
      const target = state.factions[order.targetFactionId];
      const providerLegal = listLegalCommands({ ...state, activeFactionId: order.providerFactionId }, order.providerFactionId);
      const providerCityId = providerLegal.find((candidate) => candidate.type === "march"
        && candidate.targetCityId !== order.requesterTargetCityId
        && state.cities[candidate.targetCityId]?.factionId === order.targetFactionId);
      return {
        order: `${provider?.name ?? "동맹"}과 ${target?.name ?? "적"} 별도 전선 합공 요청`,
        reason: `우리 출진 전선 ${state.cities[order.requesterTargetCityId]?.name ?? "적 도시"}${providerCityId?.type === "march" ? ` · 동맹 후보 전선 ${state.cities[providerCityId.targetCityId]?.name ?? "별도 도시"}` : ""}`,
        cost: `금 ${COOPERATION_CONFIG.requestGoldCost} · 이번 달 외교 행동`,
        approved: "동맹이 수락해도 각자 기존 합법 명령으로 따로 출진해야 이행됩니다.",
        risk: `${COOPERATION_CONFIG.expiresAfterMonths}개월 안에 양쪽이 출진하지 않으면 불이행자의 신뢰도가 낮아집니다. 합공 요청은 출진을 보장하지 않습니다.`,
        declined: "금을 보존하고 현재 전선을 유지합니다.",
      };
    }
    case "transportTroops": {
      const source = state.cities[order.sourceCityId];
      const target = state.cities[order.targetCityId];
      return {
        order: `${source?.name ?? "후방"} → ${target?.name ?? "전선"} · ${number.format(order.count)}명 수송`,
        reason: "인접한 아군 도시에 병력을 옮겨 전선을 보강합니다.", cost: "도시 행동력 · 추가 금 비용 없음",
        approved: "기존 병력만 이동합니다.", risk: `${source?.name ?? "출발 도시"}의 주둔 병력이 줄어듭니다.`, declined: "현재 주둔 배치를 유지합니다.",
      };
    }
    case "recruitGeneral": {
      const preview = previewGeneralRecruitment(state, order);
      return {
        order: `${state.generals[order.generalId]?.name} 등용`,
        reason: preview.ok ? `${preview.recruiter.name}이 교섭합니다${intellect >= 90 ? ` · 성공 전망 ${preview.successChance}%` : ""}` : "장수와 초빙 조건을 확인하세요.",
        cost: preview.ok ? `금 ${preview.terms.gold} · 도시와 사신 행동` : "초빙 조건 확인 필요",
        approved: "초빙을 시도합니다. 성공하면 아군 장수가 됩니다.", risk: "초빙이 결렬돼도 비용을 씁니다.",
        declined: "초빙을 건너뛰고 금을 보존합니다.",
      };
    }
    case "approveStrategyPolicy": {
      const assessment = assessStrategyPolicies(state, state.playerFactionId, rules.advisorBalanceConfig).find(({ policy }) => policy === order.policy);
      const plan = planStrategyPolicy(state, state.playerFactionId, order.policy, false, rules.simulationModelingRules !== false, rules.advisorBalanceConfig);
      const before = state.factions[state.playerFactionId]!;
      const after = plan.nextState.factions[state.playerFactionId]!;
      const gains = Object.values(state.cities).filter((city) => city.factionId === before.id).flatMap((city) => {
        const delta = (plan.nextState.cities[city.id]?.troops ?? 0) - city.troops;
        return delta > 0 ? [`${city.name} +${number.format(delta)}명`] : [];
      }).slice(0, 2).join(" · ");
      return {
        order: strategyPolicyLabels[order.policy],
        reason: assessment === undefined || intellect < 90 ? "위임 도시에서 당월 지침을 집행합니다." : describeStrategyForecast(state, assessment),
        cost: `명령 ${plan.commands.length}건 · 금 ${number.format(before.gold - after.gold)} · 군량 ${number.format(before.food - after.food)} · 위임 도시 행동력`,
        approved: gains === "" ? "내정과 군비에 도시 행동력을 배분합니다." : `집행 예상 주둔 변화 · ${gains}`,
        risk: "집결과 징병을 우선하면 후방 주둔이나 이번 달 다른 내정에 쓸 자원이 줄어들 수 있습니다.",
        declined: "제안된 전선 집결을 보류하고 다른 월 명령을 검토합니다.",
      };
    }
  }
}

export function InitialAdvisorDialog({ scenario, factionId, onConfirm, onCancel }: {
  scenario: ScenarioData;
  factionId: FactionId;
  onConfirm: (advisorId: GeneralId | null) => void;
  onCancel: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const faction = scenario.factions.find((item) => item.id === factionId);
  const rulerId = faction?.rulerGeneralId;
  const candidates = scenario.generals
    .filter((general) => general.factionId === factionId && general.id !== rulerId)
    .sort((left, right) => right.stats.intellect - left.stats.intellect || left.id.localeCompare(right.id));
  const recommendedId = candidates[0]?.id ?? null;
  const [selectedId, setSelectedId] = useState<GeneralId | null>(recommendedId);

  useEffect(() => {
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const element = dialog.current;
    element?.showModal();
    return () => {
      element?.close();
      previous?.focus();
    };
  }, []);

  const traitById = new Map(scenario.traits.map((trait) => [trait.id, trait]));
  const depthLabel = (intellect: number) => intellect >= 90 ? "탐색 3개월" : intellect >= 70 ? "탐색 2개월" : "탐색 1개월";

  return <dialog ref={dialog} className="event-dialog initial-advisor-dialog" aria-labelledby="initial-advisor-title"
    data-testid="initial-advisor-dialog"
    onCancel={(event) => {
      event.preventDefault();
      onCancel();
    }}>
    <span className="eyebrow">{faction?.name ?? "출정 준비"} · 첫 월 진행 전 임명</span>
    <h2 id="initial-advisor-title">초대 책사 선택</h2>
    <p className="muted-note">첫 월을 시작하기 전에 국정을 맡길 책사를 임명하거나 군주 친정(직접 조종)을 선택하세요. 초기 임명은 비용과 교체 대기 없이 적용됩니다.</p>
    {candidates.length === 0 && <p className="muted-note" data-testid="initial-advisor-empty">임명 가능한 책사 후보가 없습니다. 군주 친정으로 시작합니다.</p>}
    <div className="initial-advisor-list" role="radiogroup" aria-label="초대 책사 후보">
      {candidates.map((general) => {
        const style = general.advisorStyle ?? "balanced";
        const trait = general.traitId === null ? undefined : traitById.get(general.traitId);
        const isRecommended = general.id === recommendedId;
        const checked = selectedId === general.id;
        return <label key={general.id} className={`initial-advisor-option${checked ? " selected" : ""}${isRecommended ? " recommended" : ""}`}
          data-testid={`initial-advisor-option-${general.id}`} data-selected={checked ? "true" : "false"}>
          <input type="radio" name="initial-advisor" value={general.id} checked={checked}
            onChange={() => setSelectedId(general.id)} />
          <div className="initial-advisor-body">
            <header>
              <strong>{general.name}</strong>
              {isRecommended && <span className="advisor-badge-recommended">추천</span>}
              <small>지력 {general.stats.intellect} · {advisorStyleLabels[style]} · {depthLabel(general.stats.intellect)}{trait === undefined ? "" : ` · ${trait.name}`}</small>
            </header>
            <p>{styleSummaries[style]}</p>
          </div>
        </label>;
      })}
      <label className={`initial-advisor-option${selectedId === null ? " selected" : ""}`}
        data-testid="initial-advisor-option-direct" data-selected={selectedId === null ? "true" : "false"}>
        <input type="radio" name="initial-advisor" value="" checked={selectedId === null}
          onChange={() => setSelectedId(null)} />
        <div className="initial-advisor-body">
          <header>
            <strong>직접 조종 (친정)</strong>
            <small>위임 없음 · 모든 도시 직접 명령</small>
          </header>
          <p>책사를 두지 않고 군주가 직접 내정과 출진을 지휘합니다. 이후 언제든 책사를 임명할 수 있습니다.</p>
        </div>
      </label>
    </div>
    <div className="replace-actions">
      <button type="button" className="quiet-button" data-testid="cancel-initial-advisor" onClick={onCancel}>취소</button>
      <button type="button" className="turn-button" data-testid="confirm-initial-advisor"
        onClick={() => onConfirm(selectedId)}>{selectedId === null ? "친정으로 출정" : "임명 후 출정"}</button>
    </div>
  </dialog>;
}

export function AdvisorDecisionDialog({ state, decision, disabled, apply, rules }: {
  state: GameState; decision: PendingDecision; disabled: boolean; apply: (command: GameCommand) => void; rules: StepGameOptions;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const element = dialog.current;
    element?.showModal();
    return () => {
      element?.close();
      previous?.focus();
    };
  }, []);
  const preview = decision.kind === "strategy" ? describeAdvisorDecision(state, decision.order, rules.legacyNestedRules ? {} : rules) : null;
  const choices = decision.kind === "strategy" ? decision.choices : undefined;
  const alternative = decision.kind === "strategy" && decision.alternative !== undefined
    ? describeAdvisorDecision(state, decision.alternative, rules.legacyNestedRules ? {} : rules) : null;
  const agendaDecision = decision.kind === "strategy" && decision.agendaItemId !== undefined;
  const agendaItem = agendaDecision
    ? state.quarterlyBriefing?.councilAgenda?.find((item) => item.id === decision.agendaItemId)
    : undefined;
  const action = (choice: Extract<GameCommand, { type: "advisorDecision" }>["choice"], label: string) =>
    <button className={choice === "approve" || choice === "invite" || choice === "delegate" ? "turn-button" : "quiet-button"} type="button"
      disabled={disabled} data-testid={`advisor-decision-${choice}`} data-state={disabled ? "waiting" : "ready"}
      onClick={() => apply({ type: "advisorDecision", choice })}>{label}</button>;
  return <dialog ref={dialog} className={`event-dialog advisor-decision${alternative === null ? "" : " with-alternative"}${agendaItem === undefined ? "" : " council-meeting-dialog"}`}
    aria-labelledby="advisor-decision-title" data-testid="advisor-decision" data-state={decision.kind}
    onCancel={(event) => event.preventDefault()}>
    <h2 id="advisor-decision-title">{agendaItem === undefined ? "국운 결재" : `어전회의 · ${agendaItem.title}`}</h2>
    {agendaItem !== undefined && <section className="council-meeting-brief" data-testid="council-meeting-brief">
      <p>{agendaItem.context}</p>
      {agendaItem.confidence !== undefined && <small>관측 신뢰도 {agendaItem.confidence}% · {absoluteMonthLabel(agendaItem.expiresAtMonth)}까지</small>}
      <ul className="council-opinions">{agendaItem.opinions.map((opinion) => <li key={`${opinion.generalId}-${opinion.role}`}>
        <strong>{state.generals[opinion.generalId]?.name ?? "중신"} · {councilRoleLabels[opinion.role]}</strong><span>{opinion.text}</span>
      </li>)}</ul>
      <p className="council-advisor-summary"><strong>책사 종합</strong> · {agendaItem.advisorSummary}</p>
    </section>}
    {decision.kind === "prisoners" ? <>
      <p>{state.cities[decision.cityId]?.name}에서 {decision.generalIds.map((id) => state.generals[id]?.name).join(", ")}을 확보했습니다.</p>
      <p>옛 세력에 대한 충성도가 55 이하인 장수는 등용 제안을 받아들입니다.</p>
      <div className="replace-actions">{action("invite", "등용 제안")}{action("release", "석방")}</div>
    </> : preview !== null && <>
      {choices !== undefined ? <div className="advisor-decision-choices multi" data-testid="advisor-decision-options">
        {choices.map((option) => <section className="advisor-decision-option" key={option.id} data-option-id={option.id}>
          <DecisionPreview preview={describeAdvisorDecision(state, option.order, rules.legacyNestedRules ? {} : rules)}
            heading={decisionOptionHeadings[option.kind]} testId={`advisor-decision-preview-${option.id}`} />
          <button className="secondary-button" type="button" disabled={disabled} data-testid={`advisor-decision-option-${option.id}`}
            onClick={() => apply({ type: "advisorDecision", choice: "select", optionId: option.id })}>이 안 집행</button>
        </section>)}
      </div> : <div className="advisor-decision-choices">
        <DecisionPreview preview={preview} heading="책사 추천" testId="advisor-decision-preview" />
        {alternative !== null && <DecisionPreview preview={alternative} heading="대안" testId="advisor-decision-alternative-preview" />}
      </div>}
      <p className="muted-note">{agendaDecision ? "이 진언을 무시해도 장수 충성도는 변하지 않습니다." : `보류 · ${preview.declined}`}</p>
      <div className="replace-actions">{choices !== undefined
        ? action("delegate", "일임 · 책사 추천안")
        : <>{action("approve", alternative === null ? "승인" : "추천안 집행")}
          {decision.alternative !== undefined && action("alternative", "대안 집행")}</>}
        {action("decline", agendaDecision ? "진언 무시" : "보류")}</div>
    </>}
  </dialog>;
}

function DecisionPreview({ preview, heading, testId }: {
  preview: ReturnType<typeof describeAdvisorDecision> & { readonly risks?: readonly DecisionRiskItem[] };
  heading: string;
  testId: string;
}) {
  const risks = preview.risks ?? [];
  return <section data-testid={testId}>
    <span className="eyebrow">{heading}</span>
    <h3>{preview.order}</h3>
    {preview.reason !== "" && <p>{preview.reason}</p>}
    <dl>
      <dt>비용</dt><dd>{preview.cost}</dd>
      <dt>집행</dt><dd>{preview.approved}</dd>
      {risks.length > 0 && <dt>위험</dt>}
      {risks.length > 0 && <dd data-testid={`${testId}-risks`}>
        <ul className="decision-risk-list">
          {risks.map((item, idx) => <li key={idx}>
            <strong>{item.evidence}</strong> — {item.impact}{item.mitigation === undefined ? "" : ` (${item.mitigation})`}
          </li>)}
        </ul>
      </dd>}
    </dl>
  </section>;
}
