import { useEffect, useRef } from "preact/hooks";

export function CampaignHelp({ onClose }: { readonly onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => { element?.close(); };
  }, []);
  return <dialog ref={dialog} className="event-dialog campaign-help" aria-labelledby="campaign-help-title"
    onCancel={(event) => { event.preventDefault(); onClose(); }} data-testid="campaign-help">
    <h2 id="campaign-help-title">조작 도움말</h2>
    <dl>
      <dt>첫 달</dt><dd>타이틀의 군주 브리핑에서 첫 목표를 확인하세요. 지도에서 아군 도시를 고르고 상업·개발, 수송, 장수 이동 중 한 가지 주요 행동을 실행할 수 있습니다.</dd>
      <dt>전황</dt><dd>본거지로 이어지는 아군 도로가 보급을 유지합니다. 전황에서 미보급 도시를 확인하고 후방 여러 곳을 선택해 위임하세요.</dd>
      <dt>전투</dt><dd>다부대 전투에서 공격군은 거점을 수비 차례가 끝날 때까지 지키면 승리합니다. 수비군은 12라운드를 버티면 승리합니다. 책사가 권한 진격 칸에는 화살표가 표시됩니다. 타일이나 부대에 마우스를 올리거나 포커스를 주면 지형 효과와 부대 상태를 볼 수 있습니다.</dd>
      <dt>외교</dt><dd>외교 행동은 한 달에 한 번입니다. 휴전은 만료되면 적대로 돌아갑니다. 중립 세력에는 선전포고한 뒤 출진할 수 있습니다.</dd>
      <dt>저장</dt><dd>자동 저장은 명령이 확정될 때 갱신됩니다. 타이틀·저장에서 이어하기 또는 수동 슬롯을 선택하세요. 전략·아군 전술·사건 선택에서 수동 저장을 만들 수 있습니다.</dd>
      <dt>키보드</dt><dd>Tab으로 도시, 명령과 전술 칸으로 이동하고 Enter 또는 Space로 선택하세요. Esc로 도움말을 닫을 수 있습니다.</dd>
      <dt>책사</dt><dd>군주 외에 소속 장수 중 지력이 가장 높은 인물이 조언합니다. 지력이 높을수록 추천 명령의 예상 수치와 조건을 자세히 볼 수 있습니다.</dd>
    </dl>
    <button type="button" className="turn-button" onClick={onClose} data-testid="close-campaign-help">닫기</button>
  </dialog>;
}
