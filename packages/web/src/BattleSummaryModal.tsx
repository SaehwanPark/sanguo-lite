import { useEffect, useRef } from "preact/hooks";
import type { BattleSummary, FactionId, GameState } from "../../core/src/model.js";

const number = new Intl.NumberFormat("ko-KR");

const causeLabels: Readonly<Record<BattleSummary["cause"], string>> = {
  routed: "부대 패주",
  retreat: "전장 퇴각",
  objective: "거점 점령",
  timeLimit: "월말 12라운드 경과",
  empty: "무혈 입성",
};

const fateLabels = {
  escaped: "도주",
  captured: "포획",
  kia: "전사",
} as const;

export interface BattleSummaryPresentation {
  readonly header: string;
  readonly outcome: "victory" | "defense" | "defeat" | "carryover";
  readonly territoryStatus: string;
}

/** Derives player-perspective header, outcome tag, and territory status for a BattleSummary. */
export function presentBattleSummary(summary: BattleSummary, playerFactionId: FactionId): BattleSummaryPresentation {
  if (summary.carriedOver) {
    return {
      header: "전투 이월 (다음 달 계속)",
      outcome: "carryover",
      territoryStatus: "방어 측 거점 유지 · 다음 달 재교전 가능",
    };
  }
  const playerWon = summary.winnerFactionId === playerFactionId;
  if (playerWon && summary.capturedCity) {
    return {
      header: "승리 (거점 점령)",
      outcome: "victory",
      territoryStatus: "아군이 거점을 점령했습니다",
    };
  }
  if (playerWon) {
    return {
      header: "방어 성공",
      outcome: "defense",
      territoryStatus: summary.cause === "retreat" ? "적군 퇴각 · 아군 거점 방어" : "거점을 지켜냈습니다",
    };
  }
  return {
    header: "패배",
    outcome: "defeat",
    territoryStatus: summary.capturedCity
      ? "적군에게 거점을 빼앗겼습니다"
      : summary.cause === "retreat"
        ? "전장에서 퇴각했습니다"
        : "공격이 격퇴되었습니다",
  };
}

/** Modal summary shown after player-involved battles resolve or carry over to the next month. */
export function BattleSummaryModal({
  summary,
  state,
  onConfirm,
}: {
  summary: BattleSummary;
  state: GameState;
  onConfirm: () => void;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const confirmRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    dialog?.showModal();
    confirmRef.current?.focus();
    return () => {
      if (dialog?.open) dialog.close();
    };
  }, [summary.battleId]);

  const presentation = presentBattleSummary(summary, state.playerFactionId);
  const sourceCity = state.cities[summary.sourceCityId]?.name ?? summary.sourceCityId;
  const targetCity = state.cities[summary.targetCityId]?.name ?? summary.targetCityId;
  const attackerFaction = state.factions[summary.attackerFactionId]?.name ?? "공격군";
  const defenderFaction = state.factions[summary.defenderFactionId]?.name ?? "수비군";
  const attackerLoss = Math.max(0, summary.initialAttackerTroops - summary.remainingAttackerTroops);
  const defenderLoss = Math.max(0, summary.initialDefenderTroops - summary.remainingDefenderTroops);

  return (
    <dialog
      ref={dialogRef}
      className="event-dialog battle-summary-modal"
      aria-labelledby="battle-summary-title"
      aria-describedby="battle-summary-territory"
      data-testid="battle-summary-modal"
      data-outcome={presentation.outcome}
      data-carryover={String(summary.carriedOver)}
      onCancel={(event) => event.preventDefault()}
      onKeyDown={(event) => {
        if ((event.key === "Enter" || event.key === " ")
          && !(event.target instanceof HTMLButtonElement)) {
          event.preventDefault();
          onConfirm();
        }
      }}
    >
      <div className="dialog-ornament">戰 · {sourceCity} → {targetCity}</div>
      <p className="eyebrow">{causeLabels[summary.cause]}</p>
      <h2 id="battle-summary-title" data-testid="battle-summary-header">{presentation.header}</h2>
      <p id="battle-summary-territory" className="battle-summary-territory" data-testid="battle-summary-territory">
        {presentation.territoryStatus}
      </p>

      <div className="battle-summary-forces" data-testid="battle-summary-forces">
        <div className="battle-summary-side">
          <div className="subsection-heading">
            <span>공격군 · {attackerFaction}</span>
            <small>{summary.winnerFactionId === summary.attackerFactionId ? "우세" : "열세"}</small>
          </div>
          <p>
            병력 {number.format(summary.initialAttackerTroops)}명 → <strong>{number.format(summary.remainingAttackerTroops)}명</strong>
            <span> (−{number.format(attackerLoss)}명)</span>
          </p>
          <p className="muted-note">사기 {summary.initialAttackerMorale} → {summary.attackerMorale}</p>
        </div>
        <div className="battle-summary-side">
          <div className="subsection-heading">
            <span>수비군 · {defenderFaction}</span>
            <small>{summary.winnerFactionId === summary.defenderFactionId ? "우세" : "열세"}</small>
          </div>
          <p>
            병력 {number.format(summary.initialDefenderTroops)}명 → <strong>{number.format(summary.remainingDefenderTroops)}명</strong>
            <span> (−{number.format(defenderLoss)}명)</span>
          </p>
          <p className="muted-note">사기 {summary.initialDefenderMorale} → {summary.defenderMorale}</p>
        </div>
      </div>

      <section className="battle-summary-fates" aria-label="장수 처우 결과" data-testid="battle-summary-fates">
        <div className="subsection-heading">
          <span>장수 처우 결과</span>
          <small>{summary.generalFates.length}명</small>
        </div>
        {summary.generalFates.length === 0 ? (
          <p className="muted-note">전투 참여 장수의 도주·포획·전사 변동이 없습니다.</p>
        ) : (
          <ul>
            {summary.generalFates.map((entry) => (
              <li key={entry.generalId}>
                <strong>{state.generals[entry.generalId]?.name ?? entry.generalId}</strong>
                <span> ({state.factions[entry.factionId]?.name ?? "무소속"}) · {fateLabels[entry.fate]}</span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <div className="replace-actions">
        <button
          ref={confirmRef}
          type="button"
          className="turn-button"
          onClick={onConfirm}
          data-testid="confirm-battle-summary"
        >
          확인
        </button>
      </div>
    </dialog>
  );
}
