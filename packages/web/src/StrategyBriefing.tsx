import { absoluteMonth } from "../../core/src/calendar.js";
import { useMemo, useState } from "preact/hooks";
import { defaultStrategyPolicy, planStrategyPolicy } from "../../core/src/automation.js";
import { strategyBriefingReasonTags } from "../../core/src/game.js";
import { assessStrategyPolicies } from "../../core/src/strategy.js";
import { strategyPolicies, type GameCommand, type GameState, type General, type StrategyPolicy } from "../../core/src/model.js";
import { advisorStyleLabels, appearedThisMonth, campaignAdvisor, describeStrategyForecast, strategyPolicyLabels } from "./advice.js";

const number = new Intl.NumberFormat("ko-KR");

export function StrategyBriefing({ state, disabled, apply, recruits, onRecruit }: {
  state: GameState;
  disabled: boolean;
  apply: (command: GameCommand) => void;
  recruits: readonly General[];
  onRecruit: (general: General) => void;
}) {
  const faction = state.factions[state.playerFactionId]!;
  const approved = faction.approvedStrategyMonth === absoluteMonth(state.year, state.month);
  const advisor = useMemo(() => campaignAdvisor(state), [state]);
  const assessments = useMemo(() => approved ? [] : assessStrategyPolicies(state, faction.id), [state, faction.id, approved]);
  const recommended = useMemo(() => state.campaignRules.strategyBriefing === "lookahead"
    ? assessments[0]?.policy ?? null : defaultStrategyPolicy(state, faction.id), [state, faction.id, assessments]);
  const [chosen, setChosen] = useState<StrategyPolicy | null>(null);
  const policy = chosen ?? recommended ?? "stabilize";
  const plans = useMemo(() => strategyPolicies.map((id) => ({ id, ...planStrategyPolicy(state, faction.id, id) })), [state, faction.id]);
  const assessment = assessments.find((item) => item.policy === policy);
  const plan = plans.find(({ id }) => id === policy)!;
  const labels = plan.events.flatMap((event) => {
    switch (event.type) {
      case "cityDevelopmentImproved": return [`${state.cities[event.cityId]!.name} ${(state.realmEconomyRulesVersion ?? 0) >= 2 ? "농업" : "개발"} +${event.newDevelopment - event.previousDevelopment}`];
      case "cityCommerceImproved": return [`${state.cities[event.cityId]!.name} 상업 +${event.newCommerce - event.previousCommerce}`];
      case "cityIrrigationImproved": return [`${state.cities[event.cityId]!.name} 치수 +${event.newIrrigation - event.previousIrrigation}`];
      case "cityStabilized": return [`${state.cities[event.cityId]!.name} 민충성 +${event.newMorale - event.previousMorale}`];
      case "troopsTrained": return [`${state.cities[event.cityId]!.name} 훈련 +${event.newTraining - event.previousTraining}`];
      case "troopsRecruited": return [`${state.cities[event.cityId]!.name} 징병 +${number.format(event.count)}명`];
      case "troopsTransported": return [`${state.cities[event.sourceCityId]!.name} → ${state.cities[event.targetCityId]!.name} ${number.format(event.count)}명 수송`];
      default: return [];
    }
  });
  const resources = plan.nextState.factions[faction.id]!;
  const cost = [
    ...(faction.gold > resources.gold ? [`금 ${number.format(faction.gold - resources.gold)}`] : []),
    ...(faction.food > resources.food ? [`군량 ${number.format(faction.food - resources.food)}`] : []),
  ].join(" · ");
  const arrivals = recruits.filter((general) => appearedThisMonth(state, general));
  return <section className="strategy-briefing" aria-label="책사 전략 브리핑" data-testid="strategy-briefing"
    data-state={approved ? "approved" : recommended === null ? "unavailable" : "ready"}>
    <div className="subsection-heading"><span>전략 브리핑</span><small>{advisor === undefined ? "책사" : `${advisor.name} · 지력 ${advisor.stats.intellect}${advisor.advisorStyle === undefined ? "" : ` · ${advisorStyleLabels[advisor.advisorStyle]}`}`}</small></div>
    {recruits.length > 0 && <details className="recruitment-briefing" data-testid="recruitment-briefing" data-state={arrivals.length > 0 ? "new" : "available"}>
      <summary>{arrivals.length > 0
        ? `${state.cities[arrivals[0]!.cityId]?.name} · ${arrivals[0]!.name} 출현${arrivals.length > 1 ? ` 외 ${arrivals.length - 1}명` : ""}`
        : `영토 내 재야 인재 ${recruits.length}명`}</summary>
      <div className="recruitment-links">
        {recruits.map((general) => <button type="button" key={general.id} className="quiet-button" disabled={disabled}
          data-testid={`briefing-recruit-${general.id}`} data-state={appearedThisMonth(state, general) ? "new" : "available"}
          onClick={() => onRecruit(general)}>{state.cities[general.cityId]?.name} · {general.name}</button>)}
      </div>
    </details>}
    {approved ? <p>이번 달 지침을 집행했습니다.</p> : recommended === null ? <p>이번 달에 실행할 위임 명령이 없습니다.</p> : <>
      <div className="strategy-policies" role="group" aria-label="전략 지침">
        {plans.map(({ id, commands }) => <button key={id} type="button" className="quiet-button" disabled={disabled}
          aria-pressed={policy === id} onClick={() => setChosen(id)} data-testid={`strategy-policy-${id}`}>
          <strong>{strategyPolicyLabels[id]}</strong><small>{id === recommended ? "추천 · " : ""}{commands.length}건</small>
        </button>)}
      </div>
      {assessment !== undefined && <p className="muted-note strategy-forecast" data-testid="strategy-forecast">{[describeStrategyForecast(state, assessment), ...strategyBriefingReasonTags(state, faction.id)].join(" · ")}</p>}
      <p className="strategy-policy-summary" data-testid="strategy-policy-preview">{labels.length === 0 ? "실행할 명령이 없습니다."
        : labels.slice(0, 3).join(" · ")}{labels.length > 3 && ` 외 ${labels.length - 3}건`}</p>
      {labels.length > 3 && <details><summary>전체 명령 보기</summary><ul>{labels.map((label, index) => <li key={index}>{label}</li>)}</ul></details>}
      {cost !== "" && <p className="muted-note">소비 · {cost}</p>}
      <button className="secondary-button" type="button" disabled={disabled || labels.length === 0}
        onClick={() => apply({ type: "approveStrategyPolicy", policy })} data-testid="approve-strategy-policy">지침 결재</button>
      <p className="muted-note">결재 없이 월을 마치면 추천 지침을 집행합니다.</p>
    </>}
  </section>;
}
