import { useEffect, useRef } from "preact/hooks";

export function CampaignIntroduction({ onDelegate, onManual }: { onDelegate: () => void; onManual: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const surface = dialog.current;
    surface?.showModal();
    return () => surface?.close();
  }, []);
  return <dialog ref={dialog} className="event-dialog campaign-introduction" aria-labelledby="introduction-title"
    onCancel={(event) => event.preventDefault()} data-testid="campaign-introduction">
    <h2 id="introduction-title">첫 달을 어떻게 지휘할까요?</h2>
    <p>책사에게 맡기면 내정과 전투를 자동으로 진행합니다. 중요한 출진이나 결재 요청이 오면 진행이 멈춥니다.</p>
    <ol>
      <li>지도에서 내 도시를 고릅니다.</li>
      <li>상업 확충이나 군사 훈련에 도시 행동력을 씁니다.</li>
      <li>이번 달을 마치면 다른 세력이 행동하고 수입·유지비가 정산됩니다. 동맹·휴전 세력과 보급 도로가 연결되면 교역 수입도 생깁니다.</li>
      <li>결재에서는 제안의 근거와 예상 결과를 보고 승인하거나 보류합니다.</li>
    </ol>
    <div className="replace-actions">
      <button className="turn-button" type="button" onClick={onDelegate} data-testid="introduction-delegate">책사에게 맡기기</button>
      <button className="quiet-button" type="button" onClick={onManual} data-testid="introduction-manual">직접 해보기</button>
    </div>
  </dialog>;
}
