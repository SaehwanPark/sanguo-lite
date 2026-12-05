import type { JSX } from "preact";
import { battleTerrainMovementCost } from "../../core/src/battle-map.js";
import type { BattleTerrain, BattleUnit, HexCoordinate } from "../../core/src/model.js";
import type { CombatAnimationEffect } from "./presentation.js";

const terrainLabels: Record<BattleTerrain, string> = { plain: "평지", forest: "숲", hill: "언덕", river: "강", fort: "성채" };
const terrainSymbols: Record<BattleTerrain, string> = {
  plain: "M-13 5h26M-9 4l-3-5M-5 4l1-9M1 4l5-6M8 4l3-4",
  forest: "M-12 5l6-10L0 5h-12m6 0v4M-2 5l8-14 8 14H-2m8 0v4",
  hill: "M-15 8L-3-10 3-1l4-6 9 15zM-7-4l4 2 4-2",
  river: "M-15-5q5-5 10 0t10 0 10 0M-15 4q5-5 10 0t10 0 10 0",
  fort: "M-13 8v-16h6v5h4v-5h6v5h4v-5h6V8zM-3 8V2h6v6",
};

export function battleTerrainName(terrain: BattleTerrain, fortified: boolean): string {
  return terrain === "hill" && fortified ? "산지" : terrainLabels[terrain];
}

export function battleTerrainDetails(terrain: BattleTerrain, fortified: boolean, crossingExposed = false): string {
  const cost = battleTerrainMovementCost(terrain, fortified);
  if (!Number.isFinite(cost)) return "통과 불가";
  const movement = `이동 비용 ${cost}`;
  if (terrain === "forest") return `${movement} · 일반 피해 감소 · 화계 피해 증가`;
  if (terrain === "river") {
    return crossingExposed
      ? `${movement} · 도하 중 원거리(+18%)·화계(+20%) 피해 증가`
      : `${movement} · 일반·화계 피해 감소`;
  }
  if (terrain === "fort" || terrain === "hill") return `${movement} · 일반 피해 감소`;
  return movement;
}

export function battleUnitStatus(unit: BattleUnit, round: number) {
  if (unit.confusedUntilRound === round) return { state: "confused", label: "혼란", detail: "이번 라운드 행동 불가" };
  if (unit.actedThisRound) return { state: "acted", label: "완료", detail: "행동 완료" };
  return { state: "ready", label: "준비", detail: "행동 준비" };
}

export function TerrainMark({ terrain }: { terrain: BattleTerrain }) {
  return <path d={terrainSymbols[terrain]} transform="translate(0 -6)" className="hex-terrain-mark" aria-hidden="true" />;
}

export function FireMark({ center }: { center: { x: number; y: number } }) {
  return <g className="hex-fire-mark" transform={`translate(${center.x + 33} ${center.y - 29})`} data-testid="battle-fire-impact" aria-hidden="true">
    <circle r="14" />
    <path d="M-2 9C-9 8-10 1-5-4c0 4 2 4 2 4 2-4 1-8 4-11 1 5 8 8 7 14 0 3-2 5-5 6 2-4 0-5-2-7 1 3-1 4-3 7Z" />
  </g>;
}

const number = new Intl.NumberFormat("ko-KR");

/** Renders lightweight SVG/CSS combat overlays for melee slashes, ranged arrows, and fire bursts. */
export function CombatEffectOverlay({
  effect,
  centerOf,
}: {
  effect: CombatAnimationEffect;
  centerOf: (position: HexCoordinate) => { x: number; y: number };
}) {
  const from = centerOf(effect.from);
  const to = centerOf(effect.to);
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const angle = Math.atan2(dy, dx) * 180 / Math.PI;
  const style = { "--fx-duration": `${effect.durationMs}ms` } as JSX.IntrinsicElements["g"]["style"];
  const flightStyle = {
    "--fx-from-x": `${from.x}px`,
    "--fx-from-y": `${from.y}px`,
    "--fx-to-x": `${to.x}px`,
    "--fx-to-y": `${to.y}px`,
    "--fx-angle": `${angle}deg`,
  } as JSX.IntrinsicElements["g"]["style"];

  return (
    <g
      key={effect.id}
      className={`battle-combat-fx kind-${effect.kind}`}
      style={style}
      data-testid="battle-combat-fx"
      data-kind={effect.kind}
      aria-hidden="true"
    >
      {effect.kind === "melee" && (
        <g transform={`translate(${to.x} ${to.y})`}>
          <g className="combat-slash-burst">
            <circle r="24" className="combat-flash-ring" />
            <path d="M-24 -20 L22 18 M-18 22 L20 -18" className="combat-slash-stroke" />
          </g>
        </g>
      )}
      {effect.kind === "ranged" && (
        <>
          <line x1={from.x} y1={from.y} x2={to.x} y2={to.y} className="combat-arrow-trail" />
          <g className="combat-arrow-flight" style={flightStyle}>
            <path d="M-14 0 L12 0 M6 -5 L14 0 L6 5" className="combat-arrow-shaft" />
          </g>
          <g transform={`translate(${to.x} ${to.y})`}>
          <g className="combat-impact-spark">
            <circle r="18" className="combat-flash-ring" />
            <path d="M-12 -12 L12 12 M-12 12 L12 -12 M0 -16 L0 16 M-16 0 L16 0" className="combat-spark-lines" />
          </g>
          </g>
        </>
      )}
      {effect.kind === "fire" && (
        <g transform={`translate(${to.x} ${to.y})`}>
          <g className="combat-fire-burst">
            <circle r="38" className="combat-fire-glow" />
            <circle r="26" className="combat-fire-wave" />
            <path d="M-3 18C-16 15-18 2-9-8c0 7 4 7 4 7 4-7 2-15 8-20 2 9 14 14 12 25 0 6-4 9-9 11 4-7 0-9-4-12 2 5-1 7-5 13Z" className="combat-fire-flame" />
          </g>
        </g>
      )}
      <text
        x={to.x}
        y={to.y - 34}
        className="combat-damage-float"
        data-testid="battle-damage-float"
      >
        {effect.casualties > 0 ? `-${number.format(effect.casualties)}` : "방어"}
      </text>
      {effect.counterCasualties > 0 && (
        <text x={from.x} y={from.y - 34} className="combat-damage-float counter">
          -{number.format(effect.counterCasualties)}
        </text>
      )}
    </g>
  );
}
