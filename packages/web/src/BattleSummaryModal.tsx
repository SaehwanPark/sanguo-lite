import { useEffect, useRef } from "preact/hooks";
import { estimatePrisonerRecruitChance } from "../../core/src/game.js";
import { assessBattleAttrition } from "../../core/src/siege-concentration.js";
import { formatAttrition, timeLimitDefenseLabel } from "./battle-rules-copy.js";
import type { BattleState, BattleSummary, FactionId, GameCommand, GameState } from "../../core/src/model.js";

const number = new Intl.NumberFormat("ko-KR");

const causeLabels: Readonly<Record<BattleSummary["cause"], string>> = {
  routed: "적군 전멸",
  retreat: "전장 퇴각",
  objective: "본성 점령",
  timeLimit: timeLimitDefenseLabel,
  attrition: "소모전 함락",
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
export function presentBattleSummary(summary: BattleSummary, playerFactionId: FactionId, battleSnapshot: BattleState | null = null): BattleSummaryPresentation {
  if (summary.carriedOver) {
    return {
      header: `${timeLimitDefenseLabel} (다음 달 재교전 가능)`,
      outcome: "carryover",
      territoryStatus: "방어 측 본성 유지 · 다음 달 재교전 가능",
    };
  }
  const playerWon = summary.winnerFactionId === playerFactionId;
  if (summary.cause === "attrition") {
    const attrition = battleSnapshot === null ? null : assessBattleAttrition(battleSnapshot);
    return {
      header: playerWon ? "승리 (소모전 함락)" : "패배 (소모전 함락)",
      outcome: playerWon ? "victory" : "defeat",
      territoryStatus: attrition === null ? "라운드 종료 시 병력 조건을 충족해 본성이 함락되었습니다."
        : `라운드 종료 시 본성 함락 · ${formatAttrition(attrition)}`,
    };
  }
  if (playerWon && summary.capturedCity) {
    const victoryReason = summary.cause === "routed" ? "적군 전멸" : "본성 점령";
    return {
      header: `승리 (${victoryReason})`,
      outcome: "victory",
      territoryStatus: summary.cause === "routed"
        ? "적 부대를 전멸시키고 본성을 점령했습니다"
        : "아군이 적 본성을 점령했습니다",
    };
  }
  if (playerWon) {
    return {
      header: "방어 성공",
      outcome: "defense",
      territoryStatus: summary.cause === "retreat" ? "적군 퇴각 · 아군 본성 방어" : "아군 본성을 지켜냈습니다",
    };
  }
  return {
    header: "패배",
    outcome: "defeat",
    territoryStatus: summary.capturedCity
      ? "적군에게 본성을 빼앗겼습니다"
      : summary.cause === "retreat"
        ? "전장에서 퇴각했습니다"
        : "공격이 격퇴되었습니다",
  };
}

/** Modal summary shown after player-involved battles resolve or carry over to the next month. */
export function BattleSummaryModal({
  summary,
  battleSnapshot,
  state,
  onConfirm,
  apply,
  busy = false,
}: {
  summary: BattleSummary;
  battleSnapshot: BattleState | null;
  state: GameState;
  onConfirm: () => void;
  apply?: (command: GameCommand) => void;
  busy?: boolean;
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

  const presentation = presentBattleSummary(summary, state.playerFactionId, battleSnapshot);
  const sourceCity = state.cities[summary.sourceCityId]?.name ?? summary.sourceCityId;
  const targetCity = state.cities[summary.targetCityId]?.name ?? summary.targetCityId;
  const attackerFaction = state.factions[summary.attackerFactionId]?.name ?? "공격군";
  const defenderFaction = state.factions[summary.defenderFactionId]?.name ?? "수비군";
  const attackerLoss = Math.max(0, summary.initialAttackerTroops - summary.remainingAttackerTroops);
  const defenderLoss = Math.max(0, summary.initialDefenderTroops - summary.remainingDefenderTroops);
  const hasUnresolvedPrisoner = summary.generalFates.some((entry) => {
    const general = state.generals[entry.generalId];
    return entry.fate === "captured"
      && general?.status === "captured"
      && general.capturedByFactionId === state.playerFactionId;
  });
  const confirmBlocked = hasUnresolvedPrisoner || busy;

  const playerWon = summary.winnerFactionId === state.playerFactionId;
  const causeLabel = summary.cause === "routed" && !playerWon ? "부대 전멸" : causeLabels[summary.cause];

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
          if (!confirmBlocked) onConfirm();
        }
      }}
    >
      <div className="dialog-ornament">戰 · {sourceCity} → {targetCity}</div>
      <p className="eyebrow">{causeLabel}</p>
      <h2 id="battle-summary-title" data-testid="battle-summary-header">{presentation.header}</h2>
      <p id="battle-summary-territory" className="battle-summary-territory" data-testid="battle-summary-territory">
        {presentation.territoryStatus}
      </p>

      <div className="battle-summary-forces" data-testid="battle-summary-forces">
        <div className="battle-summary-side">
          <div className="subsection-heading">
            <span>공격군 · {attackerFaction}</span>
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
            {summary.generalFates.map((entry) => {
              const general = state.generals[entry.generalId];
              const isPlayerPrisoner = entry.fate === "captured"
                && general?.status === "captured"
                && general.capturedByFactionId === state.playerFactionId;
              const wasCapturedAndResolved = entry.fate === "captured"
                && general !== undefined
                && general.status !== "captured"
                && apply !== undefined;
              const recruitChance = isPlayerPrisoner && general !== undefined && !general.recruitRefused
                ? estimatePrisonerRecruitChance(state, state.playerFactionId, general.id)
                : null;
              return (
                <li key={entry.generalId} className="prisoner-fate-row" data-testid={`battle-fate-${entry.generalId}`} data-state={general?.status ?? entry.fate}>
                  <div className="prisoner-fate-info">
                    <strong>{general?.name ?? entry.generalId}</strong>
                    <span>
                      ({state.factions[entry.factionId]?.name ?? "무소속"}) · {fateLabels[entry.fate]}
                      {general !== undefined && entry.fate === "captured" && ` · 무 ${general.stats.might} / 지 ${general.stats.intellect} / 매 ${general.stats.charisma}`}
                    </span>
                  </div>
                  {isPlayerPrisoner && apply !== undefined && general !== undefined && (
                    <div className="prisoner-fate-actions" data-testid={`prisoner-actions-${entry.generalId}`}>
                      {!general.recruitRefused ? (
                        <button
                          type="button"
                          className="secondary-button small"
                          disabled={busy}
                          onClick={() => apply({ type: "resolvePrisoner", generalId: entry.generalId, disposition: "recruit" })}
                          data-testid={`prisoner-recruit-${entry.generalId}`}
                        >
                          등용 ({recruitChance ?? 0}%)
                        </button>
                      ) : (
                        <span className="prisoner-outcome-badge refused" data-testid={`prisoner-refused-${entry.generalId}`}>등용 거절</span>
                      )}
                      <button
                        type="button"
                        className="quiet-button small"
                        disabled={busy}
                        onClick={() => apply({ type: "resolvePrisoner", generalId: entry.generalId, disposition: "execute" })}
                        data-testid={`prisoner-execute-${entry.generalId}`}
                      >
                        처형
                      </button>
                      <button
                        type="button"
                        className="quiet-button small"
                        disabled={busy}
                        onClick={() => apply({ type: "resolvePrisoner", generalId: entry.generalId, disposition: "release" })}
                        data-testid={`prisoner-release-${entry.generalId}`}
                      >
                        석방
                      </button>
                    </div>
                  )}
                  {wasCapturedAndResolved && general !== undefined && (
                    <span className="prisoner-outcome-badge" data-testid={`prisoner-outcome-${entry.generalId}`}>
                      {general.status === "active" && general.factionId === state.playerFactionId
                        ? `등용 합류 (충성 ${general.loyalty})`
                        : general.status === "dead"
                          ? "처형됨"
                          : general.factionId !== null
                            ? `석방됨 (${state.factions[general.factionId]?.name ?? "원소속"} 복귀)`
                            : "석방됨 (재야)"}
                    </span>
                  )}
                </li>
              );
            })}
          </ul>
        )}
        {hasUnresolvedPrisoner && (
          <p className="muted-note loyalty-warning-text" data-testid="prisoner-resolution-required">
            포획한 포로를 등용·처형·석방 중 하나로 처분한 뒤 확인할 수 있습니다.
          </p>
        )}
      </section>

      <div className="replace-actions">
        <button
          ref={confirmRef}
          type="button"
          className="turn-button"
          disabled={confirmBlocked}
          onClick={onConfirm}
          data-testid="confirm-battle-summary"
        >
          확인
        </button>
      </div>
    </dialog>
  );
}
