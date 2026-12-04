import { useEffect, useRef, useState } from "preact/hooks";
import { DIPLOMACY_COST, estimateMarchFoodCost, previewGeneralRecruitment, previewNegotiation } from "../../core/src/game.js";
import { estimateMarchStrength } from "../../core/src/automation.js";
import { assessStrategyPolicies } from "../../core/src/strategy.js";
import type { StepGameOptions } from "../../core/src/game.js";
import { strategistEligible } from "../../core/src/advisor-court.js";
import type { AdvisorDecisionOrder, AdvisorStyle, GameCommand, GameState, GeneralId, PendingDecision } from "../../core/src/model.js";
import { advisorStyleLabels, describeCourtDirective, describeStrategyForecast, strategyPolicyLabels } from "./advice.js";
import { CourtDirectiveEditor } from "./CourtDirectiveEditor.js";

const number = new Intl.NumberFormat("ko-KR");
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
  const cooldown = faction.advisorCooldownTurns ?? 0;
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
      </>}
    </section>
  </section>;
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
  const targetName = "targetFactionId" in order ? state.factions[order.targetFactionId]?.name ?? "상대 세력" : "";
  switch (order.type) {
    case "march": {
      const source = state.cities[order.sourceCityId];
      const target = state.cities[order.targetCityId];
      const estimate = estimateMarchStrength(state, order);
      return {
        order: `${source?.name} → ${target?.name} · ${number.format(order.troops)}명 출진`,
        reason: `적 주둔 병력 ${number.format(target?.troops ?? 0)}명${estimate === null ? "" : ` · 병력·훈련·사기를 반영한 양군 전력 중 아군 비중 약 ${Math.round(100 * estimate.attack / (estimate.attack + estimate.defense))}%`}`,
        approved: `군량 ${number.format(estimateMarchFoodCost(state, order.sourceCityId, order.targetCityId, order.troops, rules.simulationModelingRules !== false))}을 써서 출진합니다.`,
            declined: "제안한 도시에 출진하지 않고 다음 명령을 검토합니다.",
      };
    }
    case "negotiate": {
      const preview = previewNegotiation(state, order.targetFactionId, order.objective, rules.simulationModelingRules !== false);
      return {
        order: `${targetName}에 ${order.objective === "alliance" ? "동맹" : "휴전"} 제안 · 금 ${DIPLOMACY_COST}`,
        reason: preview.available ? [preview.reasonTags?.join(" · "), `성공 가능성 ${preview.successChance}%`].filter(Boolean).join(" · ") : "현재 교섭 조건을 확인하세요.",
        approved: order.objective === "alliance" ? "금을 쓰고 동맹을 제안합니다."
          : `금을 쓰고 ${preview.available && preview.durationMonths !== null ? `${preview.durationMonths}개월 ` : ""}휴전을 제안합니다.`,
        declined: "금과 이번 달 외교 행동을 보존합니다.",
      };
    }
    case "breakAlliance": return {
      order: `${targetName}과 동맹 해제 · 금 ${DIPLOMACY_COST}`, reason: "동맹을 해제하면 해당 세력과 교전할 수 있습니다.",
      approved: "상대와 적대 관계가 됩니다.", declined: "현재 동맹을 유지합니다.",
    };
    case "declareHostility": return {
      order: `${targetName}에 선전포고 · 금 ${DIPLOMACY_COST}`, reason: "적대 관계가 되어야 상대 도시로 출진할 수 있습니다.",
      approved: "상대와 적대 관계가 됩니다.", declined: "현재 관계를 유지하고 금을 보존합니다.",
    };
    case "recruitGeneral": {
      const preview = previewGeneralRecruitment(state, order);
      return {
        order: `${state.generals[order.generalId]?.name} 등용${preview.ok ? ` · 금 ${preview.terms.gold}` : ""}`,
        reason: preview.ok ? `${preview.recruiter.name}이 교섭합니다 · 성공 가능성 ${preview.successChance}%` : "장수와 초빙 조건을 확인하세요.",
        approved: "초빙을 시도합니다. 성공하면 아군 장수가 됩니다.", declined: "초빙을 건너뛰고 금을 보존합니다.",
      };
    }
    case "approveStrategyPolicy": {
      const assessment = assessStrategyPolicies(state, state.playerFactionId, rules.advisorBalanceConfig).find(({ policy }) => policy === order.policy);
      return {
        order: strategyPolicyLabels[order.policy],
        reason: assessment === undefined ? "위임 도시의 내정·군비를 조정하는 지침입니다." : describeStrategyForecast(state, assessment),
        approved: "책사가 선택한 지침으로 위임 도시의 행동력을 씁니다.", declined: "이 지침에 따른 도시 명령을 이번 달 건너뜁니다.",
      };
    }
  }
}

export function AdvisorDecisionDialog({ state, decision, disabled, apply, rules }: {
  state: GameState; decision: PendingDecision; disabled: boolean; apply: (command: GameCommand) => void; rules: StepGameOptions;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);
  const preview = decision.kind === "strategy" ? describeAdvisorDecision(state, decision.order, rules.legacyNestedRules ? {} : rules) : null;
  const alternative = decision.kind === "strategy" && decision.alternative !== undefined
    ? describeAdvisorDecision(state, decision.alternative, rules.legacyNestedRules ? {} : rules) : null;
  const action = (choice: Extract<GameCommand, { type: "advisorDecision" }>["choice"], label: string) =>
    <button className={choice === "approve" || choice === "invite" ? "turn-button" : "quiet-button"} type="button"
      disabled={disabled} data-testid={`advisor-decision-${choice}`} data-state={disabled ? "waiting" : "ready"}
      onClick={() => apply({ type: "advisorDecision", choice })}>{label}</button>;
  return <dialog ref={dialog} className="event-dialog advisor-decision" aria-labelledby="advisor-decision-title"
    data-testid="advisor-decision" data-state={decision.kind}
    onCancel={(event) => event.preventDefault()}>
    <h2 id="advisor-decision-title">국운 결재</h2>
    {decision.kind === "prisoners" ? <>
      <p>{state.cities[decision.cityId]?.name}에서 {decision.generalIds.map((id) => state.generals[id]?.name).join(", ")}을 확보했습니다.</p>
      <p>옛 세력에 대한 충성도가 55 이하인 장수는 등용 제안을 받아들입니다.</p>
      <div className="replace-actions">{action("invite", "등용 제안")}{action("release", "석방")}</div>
    </> : preview !== null && <>
      <section data-testid="advisor-decision-preview">
        <strong>{preview.order}</strong><p>{preview.reason}</p>
        <dl><dt>승인</dt><dd>{preview.approved}</dd><dt>보류</dt><dd>{preview.declined}</dd></dl>
      </section>
      {alternative !== null && <section data-testid="advisor-decision-alternative-preview">
        <strong>다른 선택 · {alternative.order}</strong><p>{alternative.reason}</p><p>{alternative.approved}</p>
      </section>}
      <div className="replace-actions">{action("approve", "승인")}
        {decision.alternative !== undefined && action("alternative", "다른 선택 승인")}
        {action("decline", "보류")}</div>
    </>}
  </dialog>;
}
