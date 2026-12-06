import { useEffect, useRef } from "preact/hooks";
import { attritionRuleCopy, defenseRuleCopy } from "./battle-rules-copy.js";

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
      <dt>첫 달</dt><dd>타이틀의 군주 브리핑에서 첫 목표를 확인하세요. 새 전역은 시작 화면에서 책사 위임이나 직접 조종을 고릅니다. 농업은 군량을 생산하고 치수는 수확 재해를 줄입니다. 동맹·유효 휴전 세력과 보급 도로가 맞닿으면 교역 금이 매월 결산됩니다. v4 전역의 도시는 전문화를 자동으로 배정하며, 도시 패널에서 한 달에 한 번 고정하거나 책사 자동으로 돌릴 수 있습니다. 구 저장은 시작 당시의 경제 규칙을 유지합니다.</dd>
      <dt>전황</dt><dd>본거지로 이어지는 아군 도로가 보급을 유지합니다. 전황에서 미보급 도시를 확인하고 후방 여러 곳을 선택해 위임하세요.</dd>
      <dt>전투</dt><dd>다부대 전투에서 공격군은 적 전멸 또는 수비 측 본성을 한 라운드 끝까지 점령하면 승리합니다. {defenseRuleCopy} 소모전 규칙이 적용되는 전역에서 라운드 제한에 이르면 {attritionRuleCopy} 책사가 권한 진격 칸에는 화살표가 표시됩니다. 타일이나 부대에 마우스를 올리거나 포커스를 주면 지형 효과와 부대 상태를 볼 수 있습니다.</dd>
      <dt>외교</dt><dd>외교 행동은 한 달에 한 번입니다. 휴전은 만료되면 적대로 돌아갑니다. 중립 세력에는 선전포고한 뒤 출진할 수 있습니다. 새 전역에서는 동맹에 원거리까지, 인접한 중립 세력에 금·군량을 요청할 수 있습니다. 요청과 수락은 외교 행동을 쓰며, 자원은 제공자가 이행할 때 옮깁니다. 수락 후에도 이행 전까지 자원과 관계를 다시 확인합니다.</dd>
      <dt>저장</dt><dd>자동 저장은 명령이 확정될 때 갱신됩니다. 타이틀·저장에서 이어하기 또는 수동 슬롯을 선택하세요. 전략·아군 전술·사건 선택에서 수동 저장을 만들 수 있습니다.</dd>
      <dt>키보드</dt><dd>책사 위임 중 Space로 자동 진행을 일시정지하거나 재개합니다. Tab으로 도시나 명령에 초점을 맞춘 상태에서는 Enter 또는 Space로 선택하세요. Esc로 도움말을 닫을 수 있습니다.</dd>
      <dt>책사</dt><dd>새 전역에서는 [책사 교체] 또는 [직접 조종으로 전환]을 선택할 수 있습니다. 국운 결재와 결전에서는 진행이 멈춥니다. 오른쪽에서 3개월마다 갱신되는 분기 보고를 확인하세요.</dd>
    </dl>
    <h3>용어집</h3>
    <dl data-testid="campaign-glossary">
      <dt>국운 결재</dt><dd>책사가 중요한 명령을 올리면 군주가 승인하거나 보류합니다.</dd>
      <dt>전황·미보급</dt><dd>전황은 국경과 보급 상태를 확인하는 화면입니다. 미보급 도시는 본거지까지 이어지는 아군 도로가 끊긴 도시입니다.</dd>
      <dt>결전·친정</dt><dd>결전은 지휘 방법을 결정할 중요한 전투입니다. 친정은 군주가 직접 도시를 운영하는 방식입니다.</dd>
      <dt>AP·시드</dt><dd>AP는 도시가 이번 달 쓸 수 있는 행동력입니다. 같은 시드와 같은 명령 순서는 같은 난수 판정을 재현합니다.</dd>
      <dt>책사 성향</dt><dd>왕도·내실은 발전, 패도·속전은 공세, 종횡·모략은 외교, 정병·수성은 수비를 우선합니다. 균형·실리는 내정과 군비를 고르게 돌봅니다.</dd>
    </dl>
    <button type="button" className="turn-button" onClick={onClose} data-testid="close-campaign-help">닫기</button>
  </dialog>;
}
