export function MonthCloseResumeNotice({ onResume, busy, manualDefenseEnabled, onToggleManualDefense }: {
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
