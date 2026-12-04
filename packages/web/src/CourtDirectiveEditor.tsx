import { useState } from "preact/hooks";
import { courtRivalIsPresent } from "../../core/src/court-directive.js";
import { courtObjectives, courtRiskLevels } from "../../core/src/model.js";
import type { CourtDirective, FactionId, GameCommand, GameState } from "../../core/src/model.js";
import { courtObjectiveLabels, courtRiskLabels, describeCourtDirective } from "./advice.js";

export function CourtDirectiveEditor({ state, applied, disabled, advancing, apply }: {
  state: GameState;
  applied: CourtDirective | undefined;
  disabled: boolean;
  advancing: boolean;
  apply: (command: GameCommand) => void;
}) {
  const [objective, setObjective] = useState<CourtDirective["objective"]>(applied?.objective ?? "discretion");
  const [risk, setRisk] = useState<CourtDirective["risk"]>(applied?.risk ?? "standard");
  const [rival, setRival] = useState<FactionId | "">(applied?.rivalFactionId ?? "");
  const [protectedId, setProtectedId] = useState<FactionId | "">(applied?.protectedFactionId ?? "");
  const factions = Object.values(state.factions).filter(({ id }) => courtRivalIsPresent(state, id));
  const validRival = rival !== "" && courtRivalIsPresent(state, rival) ? rival : undefined;
  const validProtection = protectedId !== "" && courtRivalIsPresent(state, protectedId) ? protectedId : undefined;
  const stale = (applied?.rivalFactionId !== undefined && !courtRivalIsPresent(state, applied.rivalFactionId))
    || (applied?.protectedFactionId !== undefined && !courtRivalIsPresent(state, applied.protectedFactionId));
  const command: GameCommand = { type: "setCourtDirective",
    directive: objective === "discretion" && risk === "standard" && validRival === undefined && validProtection === undefined
      ? null : { version: 1, objective, risk,
        ...(validRival === undefined ? {} : { rivalFactionId: validRival }),
        ...(validProtection === undefined ? {} : { protectedFactionId: validProtection }),
      },
  };

  return <details className="court-directive" data-testid="court-directive" data-state={applied === undefined ? "default" : "saved"}>
    <summary data-testid="open-court-directive">국정 방침 · {describeCourtDirective(state, applied)}</summary>
    <p className="muted-note">직접 조종과 책사 교체 중에도 저장됩니다. 공격 금지는 책사의 출진, 선전포고와 동맹 해제에 적용됩니다.</p>
    {stale && <p role="status">멸망한 대상은 제외됩니다. 방침의 대상을 다시 고를 수 있습니다.</p>}
    {advancing && <p role="status">방침을 바꾸려면 자동 진행을 일시정지하세요.</p>}
    <form onSubmit={(event) => { event.preventDefault(); apply(command); }}>
      <fieldset disabled={disabled || advancing}>
        <label className="compact-select"><span>목표</span>
          <select value={objective} data-testid="court-objective" onChange={(event) => setObjective(event.currentTarget.value as typeof objective)}>
            {courtObjectives.map((item) => <option key={item} value={item}>{courtObjectiveLabels[item]}</option>)}
          </select>
        </label>
        <label className="compact-select"><span>위험 감수</span>
          <select value={risk} data-testid="court-risk" onChange={(event) => setRisk(event.currentTarget.value as typeof risk)}>
            {courtRiskLevels.map((item) => <option key={item} value={item}>{courtRiskLabels[item]}</option>)}
          </select>
        </label>
        <label className="compact-select"><span>주된 견제 세력</span>
          <select value={validRival ?? ""} data-testid="court-rival" onChange={(event) => setRival(event.currentTarget.value as typeof rival)}>
            <option value="">지정 안 함</option>
            {factions.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
          </select>
        </label>
        <label className="compact-select"><span>공격 금지 세력</span>
          <select value={validProtection ?? ""} data-testid="court-protection" onChange={(event) => setProtectedId(event.currentTarget.value as typeof protectedId)}>
            <option value="">지정 안 함</option>
            {factions.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
          </select>
        </label>
        <button type="submit" className="quiet-button small" data-testid="save-court-directive">방침 적용</button>
      </fieldset>
    </form>
  </details>;
}
