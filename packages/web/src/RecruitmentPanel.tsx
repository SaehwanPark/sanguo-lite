import { useState } from "preact/hooks";
import { previewGeneralRecruitment, recruitmentOffers } from "../../core/src/game.js";
import { recruitmentTerms, type DomainError, type GameState, type General, type GeneralId, type RecruitGeneralCommand, type RecruitmentTerms } from "../../core/src/model.js";
import { campaignAdvisor } from "./advice.js";

const termsLabels: Record<RecruitmentTerms, string> = { standard: "기본 초빙", honors: "후한 예우" };
const number = new Intl.NumberFormat("ko-KR");

function blockedReason(error: DomainError): string {
  switch (error.code) {
    case "city-action-repeated": return "이번 달에 이미 등용을 시도했습니다.";
    case "insufficient-action-points": return `행동력 ${error.required} 필요 · 남은 행동력 ${error.available}`;
    case "city-already-acted": return "도시가 이번 달 행동을 마쳤습니다.";
    case "insufficient-gold": return `금 ${number.format(error.required)} 필요 · 보유 ${number.format(error.available)}`;
    case "invalid-phase": return "전략 단계에서 등용할 수 있습니다.";
    default: return "현재 이 제안으로 등용할 수 없습니다.";
  }
}

export function RecruitmentPanel({ state, candidate, disabled, onSubmit, envoyRef }: {
  state: GameState;
  candidate: General;
  disabled: boolean;
  onSubmit: (command: RecruitGeneralCommand) => void;
  envoyRef: { current: HTMLSelectElement | null };
}) {
  const [selectedEnvoy, setSelectedEnvoy] = useState<GeneralId | null>(null);
  const [terms, setTerms] = useState<RecruitmentTerms>("standard");
  const city = state.cities[candidate.cityId]!;
  const commandFor = (envoyId: GeneralId): RecruitGeneralCommand => ({
    type: "recruitGeneral", cityId: city.id, generalId: candidate.id, offer: { envoyId, terms },
  });
  const choices = Object.values(state.generals)
    .filter((general) => general.cityId === city.id && general.factionId === state.playerFactionId && !general.actedThisTurn)
    .map((envoy) => {
      const command = commandFor(envoy.id);
      return { envoy, command, preview: previewGeneralRecruitment(state, command) };
    });
  const recommended = choices.reduce<(typeof choices)[number] | undefined>((best, choice) => {
    if (!choice.preview.ok) return best;
    return best?.preview.ok && best.preview.successChance >= choice.preview.successChance ? best : choice;
  }, undefined);
  const selection = choices.find(({ envoy }) => envoy.id === selectedEnvoy) ?? recommended ?? choices[0];
  const preview = selection?.preview;
  const advisor = campaignAdvisor(state);
  return <section className="people-command-feature recruit-feature" aria-label={`${candidate.name} 등용`} data-testid="recruitment-panel"
    data-state={preview?.ok ? "ready" : "blocked"}>
    <div className="people-feature-heading"><div><span className="eyebrow">재야 인재 등용</span><strong>{city.name} · {candidate.name}</strong></div></div>
    <label className="compact-select"><span>사신</span><select ref={envoyRef} data-testid="recruit-envoy" value={selection?.envoy.id ?? ""}
      disabled={disabled || choices.length === 0} onChange={(event) => setSelectedEnvoy(event.currentTarget.value as GeneralId)}>
      {choices.length === 0 && <option value="">행동 가능한 장수 없음</option>}
      {choices.map(({ envoy }) => <option value={envoy.id} key={envoy.id}>{envoy.name} · 매력 {envoy.stats.charisma}</option>)}
    </select></label>
    <label className="compact-select"><span>초빙 조건</span><select data-testid="recruit-terms" value={terms} disabled={disabled}
      onChange={(event) => setTerms(event.currentTarget.value as RecruitmentTerms)}>
      {recruitmentTerms.map((option) => <option value={option} key={option}>{termsLabels[option]} · 금 {number.format(recruitmentOffers[option].gold)}</option>)}
    </select></label>
    <div role="status" className="recruitment-preview" data-testid="recruit-preview" data-state={preview?.ok ? "ready" : "blocked"}>
      {preview?.ok ? <><strong>예상 성공률 {preview.successChance}%</strong>
        <span>{advisor?.name ?? "책사"} · 사신 매력 {preview.recruiter.stats.charisma} · 상성 {preview.affinity >= 0 ? "+" : ""}{preview.affinity} · 합류 충성 최소 {preview.terms.loyalty}</span></>
        : <span>{preview === undefined ? "이 도시에 이번 달 행동할 수 있는 아군 장수가 필요합니다." : blockedReason(preview.error)}</span>}
    </div>
    <button type="button" className="secondary-button people-action-button" disabled={disabled || !preview?.ok} data-testid={`recruit-${candidate.id}`}
      data-state={preview?.ok && !disabled ? "ready" : "disabled"} onClick={() => { if (selection !== undefined) onSubmit(selection.command); }}>
      <strong>{candidate.name} 등용 시도</strong><small>금 {number.format(recruitmentOffers[terms].gold)} · 도시와 사신의 이번 달 행동 사용</small>
    </button>
  </section>;
}
