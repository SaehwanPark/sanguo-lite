import type { Advice, campaignAdvisor } from "./advice.js";

export function AdvisorAdvice({ advisor, advice, onAction, testId }: {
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
