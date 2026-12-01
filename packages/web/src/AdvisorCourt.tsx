import { useEffect, useRef, useState } from "preact/hooks";
import { strategistEligible } from "../../core/src/advisor-court.js";
import type { AdvisorDecisionOrder, AdvisorStyle, GameCommand, GameState, GeneralId, PendingDecision } from "../../core/src/model.js";
import { advisorStyleLabels, strategyPolicyLabels } from "./advice.js";

const number = new Intl.NumberFormat("ko-KR");
const intents = { reinforce: "접경 병력과 보급을 보강하겠습니다.", develop: "내정과 병력 훈련에 힘쓰겠습니다.", expand: "우세한 전선에서 다음 거점을 확보하겠습니다." };
const styleSummaries: Record<AdvisorStyle, string> = {
  balanced: "내정과 군비를 고르게 돌보고 기회가 열리면 출진합니다.",
  domestic: "내정·훈련·보급을 우선하며 무리한 공세를 자제합니다.",
  offensive: "군비와 전선 압박을 우선하며 적극적인 공세를 펼칩니다.",
  defensive: "수비 병력과 훈련도를 다지며 방어 거점을 지킵니다.",
  diplomatic: "외교 안정과 내정 성장을 병행하며 유리한 때를 노립니다.",
};

export function AdvisorCourt({ state, disabled, apply, candidateRef }: {
  state: GameState;
  disabled: boolean;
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
    <section className="quarterly-brief" aria-label="분기 보고" data-testid="quarterly-briefing" data-state={quarter === undefined ? "waiting" : "reported"} aria-live="polite">
      {quarter === undefined ? <small>분기 보고는 3개월마다 갱신됩니다.</small> : <>
        <strong>{quarter.year}년 {quarter.month}월 분기 보고</strong>
        <p>명령 {quarter.orders}건 · 훈련 {quarter.trained}회 · 징병 {number.format(quarter.newTroops)}명 · 점령 {quarter.citiesTaken}곳</p>
        <p>국력 {quarter.strengthChange >= 0 ? "▲" : "▼"} {number.format(Math.abs(quarter.strengthChange))} · {intents[quarter.intent]}</p>
      </>}
    </section>
  </section>;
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

function describeOrder(state: GameState, order: AdvisorDecisionOrder): string {
  switch (order.type) {
    case "march": return `${state.cities[order.sourceCityId]?.name} → ${state.cities[order.targetCityId]?.name} · ${number.format(order.troops)}명 출진`;
    case "negotiate": return `${state.factions[order.targetFactionId]?.name}에 ${order.objective === "alliance" ? "동맹" : "휴전"} 제안 · 금 200`;
    case "breakAlliance": return `${state.factions[order.targetFactionId]?.name}과 동맹 해제 · 금 200`;
    case "declareHostility": return `${state.factions[order.targetFactionId]?.name}에 선전포고 · 금 200`;
    case "recruitGeneral": return `${state.generals[order.generalId]?.name} 등용 · ${order.offer?.terms === "honors" ? "후한 예우 · 금 600" : "기본 초빙 · 금 300"}`;
    case "approveStrategyPolicy": return strategyPolicyLabels[order.policy];
  }
}

export function AdvisorDecisionDialog({ state, decision, disabled, apply }: {
  state: GameState; decision: PendingDecision; disabled: boolean; apply: (command: GameCommand) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);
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
    </> : <>
      <p>{describeOrder(state, decision.order)}</p>
      {decision.alternative !== undefined && <p>다른 선택 · {describeOrder(state, decision.alternative)}</p>}
      <div className="replace-actions">{action("approve", "승인")}
        {decision.alternative !== undefined && action("alternative", "다른 선택 승인")}
        {action("decline", "보류")}</div>
    </>}
  </dialog>;
}
